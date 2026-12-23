"""Private loopback scorer. A single warm CLIP instance, no per-account index."""
import argparse
import base64
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import math
import os
from pathlib import Path
import re
import sys
import time
from time import monotonic
import warnings

# Use exactly the verified weights and preprocessing measured in the benchmark.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'evals' / 'pinterest'))
from clip_local import Clip

MAX_BODY = 16 * 1024 * 1024
MAX_IMAGE = 512 * 1024
MAX_BASE64 = 4 * ((MAX_IMAGE + 2) // 3)
MAX_RANK_MS = 20_000  # The 21 s studio operation reserves its final second for the response.


def text(value, limit):
    return (isinstance(value, str) and 0 < len(value) <= limit and bool(value.strip())
            and not re.search(r'[\ud800-\udfff]', value))


def valid(batch):
    if not isinstance(batch, dict) or set(batch) - {'intent', 'images', 'cues', 'anchors'}:
        return False
    images, cues = batch.get('images'), batch.get('cues')
    return (text(batch.get('intent'), 600)
            and isinstance(images, list) and 1 <= len(images) <= 32
            and all(isinstance(x, str) for x in images)
            and ('cues' not in batch or (isinstance(cues, list) and 2 <= len(cues) <= 12
                                        and all(text(x, 180) for x in cues))))


def embedding(model, encoded):
    if not 0 < len(encoded) <= MAX_BASE64:
        return None
    try:
        raw = base64.b64decode(encoded, validate=True)
        if 0 < len(raw) <= MAX_IMAGE:
            return model.image(raw)
    except (ValueError, OSError, SyntaxError):
        return None


def cosine(image, query):
    # Clip normalizes both towers. Roundoff must not cross the wire limits.
    score = float(image @ query)
    if not math.isfinite(score):
        raise ArithmeticError('invalid score')
    return max(-1.0, min(1.0, score))


class InvalidAnchor(Exception):
    pass


def encode_batch(model, batch, deadline):
    images = batch['images']
    anchors = batch.get('anchors', [])
    if 'anchors' in batch and not (
        isinstance(anchors, list) and 1 <= len(anchors) <= 6
        and all(type(i) is int and 0 <= i < len(images) for i in anchors)
        and len(set(anchors)) == len(anchors)
    ):
        raise InvalidAnchor()
    # Decode anchors first. A selection is indivisible, even if only one image failed.
    vectors = [None] * len(images)
    for i in dict.fromkeys([*anchors, *range(len(images))]):
        if monotonic() >= deadline:
            raise TimeoutError()
        vectors[i] = embedding(model, images[i])
        if vectors[i] is None and i in anchors:
            raise InvalidAnchor()
    return vectors, [vectors[i] for i in anchors]


def rank(model, batch, deadline):
    images, anchors = encode_batch(model, batch, deadline)
    prompts = [batch['intent'], *batch.get('cues', [])]
    vectors = {}
    for prompt in dict.fromkeys(prompts):
        if monotonic() >= deadline:
            raise TimeoutError()
        vectors[prompt] = model.encode(prompt)
    result = {'scores': []}
    if 'cues' in batch:
        result['cues'] = []
    if anchors:
        result['affinity'] = []
    for image in images:
        values = [cosine(image, vectors[s]) for s in prompts] if image is not None else None
        result['scores'].append(values[0] if values else None)
        if 'cues' in result:
            result['cues'].append(values[1:] if values else None)
        if anchors:
            result['affinity'].append(
                sum(cosine(image, a) for a in anchors) / len(anchors) if image is not None else None)
    if monotonic() >= deadline:
        raise TimeoutError()
    return result


class RankHandler(BaseHTTPRequestHandler):
    timeout = 3

    def log_message(self, *args):
        pass  # Never log a request line, header, body or user-supplied error.

    def reply(self, code, value):
        data = json.dumps(value, allow_nan=False).encode()
        self.send_response_only(code)
        self.send_header('Connection', 'close')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.close_connection = True
        if self.command != 'HEAD':
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {'error': 'unavailable'})

    def do_POST(self):
        if self.path != '/rank':
            return self.send_error(404)
        auth = self.headers.get_all('Authorization', [])
        if len(auth) != 1 or not hmac.compare_digest(auth[0].encode(), self.server.authorization):
            return self.send_error(401)
        if self.headers.get_content_type() != 'application/json' or 'Content-Encoding' in self.headers:
            return self.send_error(415)
        lengths = self.headers.get_all('Content-Length', [])
        if ('Transfer-Encoding' in self.headers or len(lengths) != 1
                or not re.fullmatch('[0-9]{1,10}', lengths[0])):
            return self.send_error(400)
        size = int(lengths[0])
        if size > MAX_BODY:
            return self.send_error(413)
        # An absolute deadline includes time spent waiting behind another request.
        # Convert once to a bounded monotonic clock. Old clients had a local 8 s limit.
        started = monotonic()
        deadlines = self.headers.get_all('X-Compor-Deadline-Ms', [])
        budget_ms = 8_000
        if deadlines:
            if len(deadlines) != 1 or not re.fullmatch(r'[0-9]{13}', deadlines[0]):
                return self.send_error(400)
            budget_ms = min(MAX_RANK_MS, int(deadlines[0]) - time.time_ns() // 1_000_000)
            if budget_ms <= 0:
                return self.send_error(503)
        deadline = started + budget_ms / 1000
        try:
            data = self.rfile.read(size)
            if len(data) != size:
                return self.send_error(400)
            batch = json.loads(data.decode('utf-8'))
            del data
        except (ValueError, RecursionError):
            return self.send_error(400)
        if not valid(batch):
            return self.send_error(400)
        try:
            # Malformed image metadata can trigger warnings containing private text.
            with warnings.catch_warnings():
                warnings.simplefilter('ignore')
                result = rank(self.server.model, batch, deadline)
        except InvalidAnchor:
            return self.send_error(422)
        except Exception:
            return self.send_error(503)
        self.reply(200, result)


class RankServer(HTTPServer):
    request_queue_size = 2  # Single inference at a time. No unbounded thread pool.

    def __init__(self, model, token, port):
        if not re.fullmatch(r'[!-~]{32,256}', token):
            raise ValueError('invalid worker configuration')
        self.model = model
        self.authorization = ('Bearer ' + token).encode()
        super().__init__(('127.0.0.1', port), RankHandler)

    def handle_error(self, request, client_address):
        pass  # Closed sockets and malformed requests must not print tracebacks.


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('model_directory')
    parser.add_argument('--port', type=int, default=os.getenv('PINTEREST_CLIP_PORT', '8787'))
    args = parser.parse_args()
    try:
        if not 1 <= args.port <= 65535:
            raise ValueError('invalid worker configuration')
        clip = Clip(args.model_directory)
        # Pinned tokenizers 0.21.4 normally retains BPE results between requests.
        clip.tokenizer.model._resize_cache(0)
        with RankServer(clip, os.environ.pop('PINTEREST_CLIP_TOKEN', ''), args.port) as server:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except Exception:
        raise SystemExit('CLIP unavailable. Check model files, token and port.')
