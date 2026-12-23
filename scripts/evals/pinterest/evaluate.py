"""Read one bounded, anonymous in-memory batch. Emit metrics and transient local positions only."""
import base64
from collections import defaultdict
import json
import math
import statistics
import sys
from time import perf_counter

from clip_local import Clip, REV
from retrieval import terms, measure, rank

NIKE = ('Nike', 'dynamic sports campaign, runner accelerating on a track, '
        'diagonal movement, motion blur, dramatic low camera angle')


def means(rows):
    return {name: {metric: round(statistics.mean(r[metric] for r in values), 4)
                   for metric in values[0]} for name, values in rows.items()}


def benchmark(clip, rows):
    images, retained = [], []
    for i, row in enumerate(rows):
        try:
            embedding = clip.image(base64.b64decode(row['image'], validate=True))
        except (ValueError, OSError, SyntaxError):
            continue
        retained.append(i)
        images.append(embedding)
    if not images:
        raise ValueError('empty corpus')
    docs = [rows[i] for i in retained]
    # Known-item proxy. Hold out ALL titles from the searchable text, not only the target title.
    texts = [terms(d['caption']) for d in docs]
    visual = clip.np.stack(images)
    titles = [terms(d['title']) for d in docs]
    all_rows, no_overlap = defaultdict(list), defaultdict(list)
    query_ms = []
    for target, keys in enumerate(titles):
        if len(keys) < 3 or titles.count(keys) != 1:
            continue
        query = docs[target]['title']
        start = perf_counter()
        ranked = rank(query, texts, visual @ clip.encode(query))
        query_ms.append(1000 * (perf_counter() - start))
        grades = [int(i == target) for i in range(len(docs))]
        for name, order in ranked.items():
            result = measure(order, grades)
            all_rows[name].append(result)
            if not (keys & texts[target]):
                no_overlap[name].append(result)
    p = sorted(query_ms)
    # The operational example uses full metadata. Its relevance needs independent human labels.
    docs_full = [terms(d['title'] + ' ' + d['caption']) for d in docs]
    nike = rank(NIKE[0], docs_full, visual @ clip.encode(NIKE[1]))
    raw = rank(NIKE[0], docs_full, visual @ clip.encode(NIKE[0]))
    nike['semantic_raw'] = raw['semantic']
    return {
        'summary': {
            'model': 'CLIP ViT-B/32 int8 ' + REV[:8],
            'candidates': len(docs), 'queries': len(p),
            'noOverlap': len(no_overlap.get('hybrid', [])),
            'knownItem': means(all_rows), 'withoutSharedTerms': means(no_overlap),
            'queryMs': [round(p[math.ceil(len(p)*q)-1], 2) for q in (.5, .95)] if p else None,
            'nikeTop5Counts': {k: len(v[:5]) for k, v in nike.items()},
            'nikeSemanticOnlyInTop5': len(set(nike['semantic'][:5]) - set(nike['expanded'])),
            'nikeHumanRelevance': None,
        },
        'positions': {k: [retained[i] for i in v] for k, v in nike.items()},
        'retained': retained,
    }


if __name__ == '__main__':
    try:
        start = perf_counter()
        inputs = json.load(sys.stdin)
        if not isinstance(inputs, list) or not 1 <= len(inputs) <= 48:
            raise ValueError('invalid batch')
        report = benchmark(Clip(sys.argv[1]), inputs)
        report['summary']['inferenceSeconds'] = round(perf_counter() - start, 2)
        print(json.dumps(report, allow_nan=False))
    except Exception:
        raise SystemExit('Evaluation unavailable. Check weights, dependencies and decodable inputs.')
