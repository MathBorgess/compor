import base64
from contextlib import redirect_stderr
from http.client import HTTPConnection
import io
import json
import os
import threading
import unittest
from unittest.mock import patch

from worker import Clip, MAX_BODY, MAX_IMAGE, RankServer


TOKEN = 'synthetic-test-only-' * 2
BASE = {'intent': 'red circles', 'images': ['YQ==', 'Yg==']}
HEADERS = {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + TOKEN}


class OneHot:
    def __init__(self, index):
        self.index = index

    def __matmul__(self, other):
        return 1.0 if self.index == other.index else -0.25


class FakeModel:
    def __init__(self):
        self.images = self.texts = 0

    def image(self, data):
        self.images += 1
        if data == b'bad':
            raise OSError('private image')
        return OneHot(data == b'a')

    def encode(self, phrase):
        self.texts += 1
        if phrase == 'private failure':
            raise RuntimeError(phrase)
        return OneHot(phrase == BASE['intent'])


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.model = FakeModel()
        self.server = server = RankServer(self.model, TOKEN, 0)
        self.assertEqual(server.server_address[0], '127.0.0.1')
        self.address = server.server_address
        thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 3)
        self.addCleanup(server.shutdown)

    def post(self, body=BASE, headers=HEADERS, path='/rank', method='POST', status=200):
        client = HTTPConnection(*self.address, timeout=5)
        try:
            client.request(method, path, body if isinstance(body, bytes) else json.dumps(body), headers)
            response = client.getresponse()
            self.assertEqual(response.status, status)
            self.assertEqual(response.getheader('Cache-Control'), 'no-store')
            values = json.loads(response.read())
            if status != 200:
                self.assertEqual(values, {'error': 'unavailable'})
            return values
        finally:
            client.close()

    def test_reuse_is_limited_to_the_current_query(self):
        for n in (1, 2):
            result = self.post({**BASE, 'cues': ['blue', 'red circles', 'blue']})
            self.assertEqual(result, {'scores': [1, -0.25], 'cues': [[-0.25, 1, -0.25], [1, -0.25, 1]]})
            self.assertEqual((self.model.images, self.model.texts), (2 * n, 2 * n))
        self.assertEqual(self.post(), {'scores': [1, -0.25]})

    def test_invalid_images_leave_both_lists_aligned(self):
        limit = base64.b64encode(b'a' * MAX_IMAGE).decode()
        over = base64.b64encode(b'a' * (MAX_IMAGE + 1)).decode()
        body = {**BASE, 'cues': ['yellow', 'red circles'],
                'images': ['', '%%%!', 'YQ==', 'YmFk', 'Yg==', over, limit]}
        result = self.post(body)
        self.assertEqual(result['scores'], [None, None, 1, None, -0.25, None, -0.25])
        self.assertEqual(result['cues'], [None, None, [-0.25, 1], None, [1, -0.25], None, [1, -0.25]])

    def test_anchor_affinity_uses_the_same_vectors_in_input_order(self):
        batch = {**BASE, 'images': ['Yg==', 'YmFk', 'YQ==', 'YQ=='], 'anchors': [2, 0]}
        self.assertEqual(self.post(batch), {
            'scores': [-0.25, None, 1, 1], 'affinity': [0.375, None, 0.375, 0.375]})
        self.assertEqual(self.model.images, 4)
        self.assertEqual(self.post({**batch, 'anchors': [2]})['affinity'], [-0.25, None, 1, 1])
        self.assertNotIn('affinity', self.post())

    def test_bad_anchor_aborts_the_whole_batch_before_scoring(self):
        for anchors in [None, 'a', [], [-1], [True], [0.5], ['1'], [0, 0], [2], [[1]]]:
            self.post({**BASE, 'anchors': anchors}, status=422)
        self.post({**BASE, 'images': ['YQ=='] * 7, 'anchors': list(range(7))}, status=422)
        self.assertEqual(self.model.images, 0)
        self.post({**BASE, 'images': ['YQ==', 'YmFk', 'Yg=='], 'anchors': [2, 1]}, status=422)
        self.assertEqual((self.model.images, self.model.texts), (2, 0))

    def test_auth_transport_and_limits_before_inference(self):
        with self.assertRaises(ValueError):
            RankServer(self.model, 'x' * 31, 0)
        self.post(path='/rank?other=1', status=404)
        self.post(method='GET', status=501)
        self.post(headers={}, status=401)
        for header, value, status in [
            ('Authorization', 'Bearer ' + TOKEN[:-1], 401),
            ('Content-Type', 'text/plain', 415),
            ('Content-Encoding', 'gzip', 415),
            ('Content-Length', str(MAX_BODY + 1), 413),
            ('Content-Length', '-1', 400),
            ('Transfer-Encoding', 'chunked', 400),
        ]:
            self.post(headers={**HEADERS, header: value}, status=status)
        self.assertEqual((self.model.images, self.model.texts), (0, 0))

    def test_schema_before_inference(self):
        for key, bad in [
                ('intent', ['', ' ', 5, 'a' * 601, '\ud800']),
                ('images', [[], [0], ['a'] * 33, 'YQ==']),
                ('cues', [None, [], ['a'], ['a'] * 13, ['a', ' '], ['a', 'b' * 181], [0, 'b']]),
                ('ids', [['123']])]:
            for value in bad:
                self.post({**BASE, key: value}, status=400)
        for bad in [b'{', b'\xff', None, []]:
            self.post(bad, status=400)
        self.assertEqual((self.model.images, self.model.texts), (0, 0))
        result = self.post({'intent': 'a' * 600, 'images': ['YQ=='] * 32, 'cues': ['b' * 180] * 12})
        self.assertEqual(result['cues'], [[-0.25] * 12] * 32)

    def test_no_reflection_or_logging_on_deadline_or_failure(self):
        with redirect_stderr(io.StringIO()) as log:
            self.post(path='/private', status=404)
            self.post({**BASE, 'intent': 'private failure'}, status=503)
            before_timeout = self.model.images
            with patch('worker.monotonic', side_effect=[0, 9]):
                self.post(status=503)
        self.assertEqual(log.getvalue(), '')
        self.assertEqual(self.model.images, before_timeout)
        self.assertEqual(self.post(), {'scores': [1, -0.25]})

    def test_slow_refinement_uses_the_remaining_request_budget(self):
        # 24 images at 400 ms each took longer than the old independent 8 s timer.
        now = 0
        image = self.model.image

        def slow(data):
            nonlocal now
            now += 0.4
            return image(data)

        headers = {**HEADERS, 'X-Compor-Deadline-Ms': '1800000015000'}
        body = {**BASE, 'images': BASE['images'] * 12, 'anchors': [0],
                'cues': [f'cue {i}' for i in range(10)]}
        with patch('worker.monotonic', lambda: now), patch('time.time_ns', return_value=1800000000000000000), \
                patch.object(self.model, 'image', slow):
            result = self.post(body, headers)
        self.assertEqual(result['scores'], [1, -0.25] * 12)
        self.assertEqual(result['affinity'], [1, -0.25] * 12)
        self.assertEqual([len(row) for row in result['cues']], [10] * 24)
        self.assertEqual((self.model.images, self.model.texts), (24, 11))

    def test_queue_time_is_deducted_before_starting_the_next_batch(self):
        # Hold the first inference until a second client has sent its entire request.
        entered, release = threading.Event(), threading.Event()
        first, second = (HTTPConnection(*self.address, timeout=5) for _ in range(2))
        self.addCleanup(first.close)
        self.addCleanup(second.close)
        now = 0
        image = self.model.image

        def slow(data):
            nonlocal now
            if not entered.is_set():
                entered.set()
                if not release.wait(5):
                    raise TimeoutError()
                now += 9
            else:
                now += 0.4
            return image(data)

        headers = {**HEADERS, 'X-Compor-Deadline-Ms': '1800000010000'}
        with patch('worker.monotonic', lambda: now), patch.object(self.model, 'image', slow), \
                patch('time.time_ns', lambda: 1800000000000000000 + round(now * 1e9)):
            first.request('POST', '/rank', json.dumps({**BASE, 'images': ['YQ==']}), headers)
            try:
                self.assertTrue(entered.wait(5))
                second.request('POST', '/rank', json.dumps({**BASE, 'images': BASE['images'] * 5}), headers)
            finally:
                release.set()
            with first.getresponse() as response:
                self.assertEqual(response.status, 200)
            with second.getresponse() as response:
                self.assertEqual(response.status, 503)
        # The second call had one second left and stopped after three 400 ms images.
        self.assertEqual((self.model.images, self.model.texts), (4, 1))

    def test_expired_work_does_not_block_the_next_call(self):
        headers = {**HEADERS, 'X-Compor-Deadline-Ms': '1800000001000'}
        with patch('time.time_ns', return_value=1800000001000000000):
            self.post(headers=headers, status=503)
        self.assertEqual((self.model.images, self.model.texts), (0, 0))
        self.assertEqual(self.post(), {'scores': [1, -0.25]})

    def test_deadline_is_bounded_and_checked_between_prompts(self):
        headers = {**HEADERS, 'X-Compor-Deadline-Ms': '9999999999999'}
        now = 0
        encode = self.model.encode

        def slow(phrase):
            nonlocal now
            now += 21
            return encode(phrase)

        with patch('worker.monotonic', lambda: now), patch.object(self.model, 'encode', slow):
            self.post({**BASE, 'cues': ['one', 'two']}, headers, status=503)
        self.assertEqual(self.model.texts, 1)
        for value in ('', '-1', 'nan', '12345678901234', '1, 2'):
            self.post(headers={**HEADERS, 'X-Compor-Deadline-Ms': value}, status=400)

    @unittest.skipUnless(os.getenv('CLIP_TEST_MODEL_DIRECTORY'), 'requires preverified local weights')
    def test_real_clip_scores_synthetic_shapes_and_skips_corrupt_image(self):
        from control import fixture
        self.model = Clip(os.environ['CLIP_TEST_MODEL_DIRECTORY'])
        self.server.model = self.model
        body = {'intent': 'a red circle on a white background',
                'anchors': [2],
                'cues': ['red circle', 'blue square'],
                'images': [fixture('blue', 'square'), 'YmFk', fixture('red', 'circle')]}
        result = self.post(body)
        self.assertGreater(result['scores'][2], result['scores'][0])
        self.assertGreater(result['cues'][2][0], result['cues'][2][1])
        self.assertGreater(result['cues'][0][1], result['cues'][0][0])
        self.assertIsNone(result['scores'][1])
        self.assertIsNone(result['cues'][1])
        self.assertAlmostEqual(result['affinity'][2], 1.0, places=5)
        self.assertGreater(result['affinity'][2], result['affinity'][0])
        self.assertIsNone(result['affinity'][1])


if __name__ == '__main__':
    unittest.main()
