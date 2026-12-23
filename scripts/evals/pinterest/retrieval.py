"""Four independent rankings over exactly the same ordered candidate set."""
from collections import Counter
import math
import re
import unicodedata


def terms(s):
    value = unicodedata.normalize('NFKD', s.casefold())
    value = ''.join(c for c in value if not unicodedata.combining(c))
    return set(re.findall(r'[a-z0-9]{3,}', value)) - {
        'the', 'and', 'with', 'for', 'from', 'this', 'para', 'uma', 'com',
        'que', 'dos', 'das', 'por', 'seu', 'sua', 'pin', 'pinterest',
    }


# Frozen small vocabulary for the expansion control. No information from the account.
VOCAB = [
    ('nike corrida correr running runner atleta esporte', 'athletic speed motion blur sprint track stadium dinamismo velocidade movimento largada'),
    ('editorial revista design poster cartaz', 'typography type layout graphic bold grid tipografia contraste'),
    ('ceramica ceramic pottery', 'handmade clay craft artesanal barro argila'),
    ('luz light', 'shadow illumination sombra natural sunlight'),
    ('arquitetura architecture', 'building geometric perspective linhas fachada'),
    ('minimalista minimalism', 'clean neutral negative space branco simples'),
]


def expand(query):
    keys = terms(query)
    return keys.union(*(terms(a + ' ' + b) for a, b in VOCAB if keys & terms(a)))


def lexical(keys, docs):
    counts = Counter(k for doc in docs for k in doc)
    scores = [sum(math.log((1 + len(docs)) / counts[t]) for t in sorted(keys & d))
              / math.sqrt(max(1, len(d))) for d in docs]
    return sorted((i for i, s in enumerate(scores) if s > 0), key=lambda i: -scores[i])


def fused(*lists, k=10):
    scores = Counter()
    for order in lists:
        for pos, item in enumerate(dict.fromkeys(order), 1):
            scores[item] += 1 / (k + pos)
    return [i for i, _ in scores.most_common()]


def rank(query, docs, similarities, semantic_floor=None):
    literal = lexical(terms(query), docs)
    expanded = lexical(expand(query), docs)
    semantic = sorted((i for i, v in enumerate(similarities)
                       if semantic_floor is None or v >= semantic_floor),
                      key=lambda i: -similarities[i])
    return dict(literal=literal, expanded=expanded, semantic=semantic,
                hybrid=fused(semantic, expanded))


def measure(order, grades):
    if len(set(order)) != len(order) or any(i < 0 or i >= len(grades) for i in order):
        raise ValueError('invalid ranking')
    relevant = sum(g > 0 for g in grades)
    if not relevant:
        return {'abstained': not order}

    def dcg(values):
        return sum((2 ** val - 1) / math.log2(k + 2) for k, val in enumerate(values[:5]))

    return {
        'ndcg5': dcg([grades[i] for i in order]) / dcg(sorted(grades, reverse=True)),
        'recall10': sum(grades[i] > 0 for i in order[:10]) / relevant,
        'hit5': int(any(grades[i] > 0 for i in order[:5])),
    }
