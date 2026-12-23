import base64
import math
import unittest

import numpy as np

from control import corpus
from evaluate import benchmark
from retrieval import expand, fused, lexical, measure, rank, terms


class RetrievalTests(unittest.TestCase):
    def test_text_control_expands_visual_terms_without_changing_literal(self):
        docs = [terms('dinamismo e velocidade'), terms('corrida'), terms('tipografia')]
        orders = rank('Nike', docs, [0.4, 0.2, 0.6])
        self.assertEqual(orders['literal'], [])
        self.assertEqual(orders['expanded'], [0, 1])
        self.assertEqual(orders['semantic'], [2, 0, 1])
        self.assertEqual(orders['hybrid'][0], 0)
        self.assertEqual(terms('PIN Cerâmica, com cerâmica'), {'ceramica'})
        self.assertIn('barro', expand('CERÂMICA'))

    def test_empty_text_and_optional_abstention(self):
        self.assertEqual(lexical(set(), [set(), set()]), [])
        orders = rank('Nike', [set(), set()], [0.01, 0.02], semantic_floor=0.2)
        self.assertTrue(all(measure(v, [0, 0])['abstained'] for v in orders.values()))
        # The default evaluator has no calibrated threshold.
        self.assertFalse(measure(rank('Nike', [set()], [0.01])['semantic'], [0])['abstained'])

    def test_ties_keep_input_order_and_repeated_entries_cannot_vote_twice(self):
        docs = [terms('vermelho'), terms('vermelho')]
        orders = rank('vermelho', docs, [0.1, 0.1])
        for order in orders.values():
            self.assertEqual(order, [0, 1])
        self.assertEqual(fused([1, 1, 0], [0]), [0, 1])

    def test_measure_handles_rank_discount_cutoffs_and_missing_results(self):
        grades = [0] * 11
        grades[1], grades[5], grades[10] = 2, 1, 1
        measured = measure(list(range(11)), grades)
        self.assertAlmostEqual(measured['ndcg5'], (3 / math.log2(3)) / (3 + 1 / math.log2(3) + 0.5))
        self.assertEqual(measured['hit5'], 1)
        self.assertAlmostEqual(measured['recall10'], 2 / 3)
        self.assertEqual(measure([0, 2, 3, 4, 6, 1], grades)['hit5'], 0)
        self.assertEqual(measure([], grades), {'ndcg5': 0, 'recall10': 0, 'hit5': 0})

    def test_measure_rejects_duplicates_and_out_of_bounds(self):
        for order in ([0, 0], [-1], [1]):
            with self.assertRaises(ValueError):
                measure(order, [1])

    def test_control_has_same_pixels_and_distinct_prompts_per_language(self):
        pt, en = corpus('pt'), corpus('en')
        self.assertEqual([r['image'] for r in pt], [r['image'] for r in en])
        self.assertEqual(len(set(r['image'] for r in pt)), 24)
        for rows in (pt, en):
            queries = [terms(r['title']) for r in rows]
            docs = [terms(r['caption']) for r in rows]
            self.assertEqual(len({frozenset(q) for q in queries}), 24)
            orders = [lexical(q, docs) for q in queries]
            self.assertEqual(sum(not o for o in orders), 12)
            for i, order in enumerate(orders):
                if order:
                    self.assertEqual(order, [j for j, doc in enumerate(docs) if doc == docs[i]])
                    self.assertEqual(len(order), 4)

    def test_benchmark_keeps_positions_and_holds_out_every_title(self):
        class FakeClip:
            def image(self, data):
                if data == b'bad':
                    raise OSError()
                return np.array([1, 0]) if data == b'one' else np.array([0, 1])

            def encode(self, text):
                return np.array([1, 0])

        clip = FakeClip()
        clip.np = np
        rows = [{'image': base64.b64encode(data).decode(), 'title': title, 'caption': ''}
                for data, title in [(b'bad', 'red blue green'), (b'one', 'green yellow blue'),
                                    (b'two', 'red'), (b'three', 'blue green red'),
                                    (b'four', 'RED green blue')]]
        result = benchmark(clip, rows)
        self.assertEqual(result['retained'], [1, 2, 3, 4])
        self.assertEqual(result['positions']['semantic'], [1, 2, 3, 4])
        summary = result['summary']
        self.assertEqual(summary['queries'], 1)
        self.assertEqual(summary['knownItem']['semantic']['hit5'], 1)
        self.assertEqual(summary['knownItem']['literal']['hit5'], 0)
        self.assertIsNone(summary['nikeHumanRelevance'])
        with self.assertRaises(ValueError):
            benchmark(clip, rows[:1])


if __name__ == '__main__':
    unittest.main()
