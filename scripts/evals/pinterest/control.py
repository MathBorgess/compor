"""Deterministic offline control for the same evaluator used by the live sample."""
import argparse
import base64
from functools import cache
import io
import json

from clip_local import Clip
from evaluate import benchmark
from retrieval import measure


class _ControlClip(Clip):
    # This one-shot control only ever sees its fixed synthetic corpus.
    # Inspect the exact same vectors used for ranking in both language runs.
    image = cache(Clip.image)
    encode = cache(Clip.encode)


# Captions deliberately give a weak cue (color only), sometimes in another language.
COLORS = (
    ('red', 'vermelho', 'red'), ('blue', 'azul', 'blue'), ('yellow', 'amarelo', 'yellow'),
    ('green', 'verde', 'verde'), ('purple', 'roxo', 'roxo'), ('orange', 'laranja', 'laranja'),
)
SHAPES = {'circle': 'círculo', 'square': 'quadrado', 'triangle': 'triângulo', 'star': 'estrela'}


def fixture(color, shape):
    from PIL import Image, ImageDraw
    image = Image.new('RGB', (224, 224), 'white')
    draw = ImageDraw.Draw(image)
    if shape == 'circle':
        draw.ellipse((32, 32, 192, 192), fill=color)
    elif shape == 'square':
        draw.rectangle((32, 32, 192, 192), fill=color)
    elif shape == 'triangle':
        draw.polygon([(112, 24), (20, 184), (204, 184)], fill=color)
    elif shape == 'star':
        draw.polygon([(112, 20), (134, 84), (202, 84), (147, 124), (168, 190),
                      (112, 150), (56, 190), (77, 124), (22, 84), (90, 84)], fill=color)
    else:
        raise ValueError('unknown shape')
    out = io.BytesIO()
    image.save(out, 'PNG')
    return base64.b64encode(out.getvalue()).decode('ascii')


def corpus(language):
    return [{'image': fixture(color, shape),
             'title': {'en': f'a {color} {shape} on a white background',
                       'pt': f'{translated} em {cor} sobre fundo branco'}[language],
             'caption': caption}
            for color, cor, caption in COLORS for shape, translated in SHAPES.items()]


def run(clip, language):
    rows = corpus(language)
    result = benchmark(clip, rows)
    summary = result['summary']
    if summary['queries'] != len(rows) or summary['noOverlap'] != len(rows) // 2:
        raise ValueError('unexpected control coverage')

    # Inspect ties independently without altering the evaluator's tie-breaking.
    vectors = clip.np.stack([clip.image(base64.b64decode(row['image'])) for row in rows])
    tied = sum(len(set(vectors @ clip.encode(row['title']))) < len(rows) for row in rows)
    # No fixture depicts the brand or sports. Returning five is not a success here.
    absent = {k: measure(order, [0] * len(rows))['abstained']
              for k, order in result['positions'].items()}
    return {key: summary[key] for key in ('model', 'candidates', 'queries', 'noOverlap',
                                          'knownItem', 'withoutSharedTerms')} | {
        'source': 'synthetic-color-shape', 'queriesWithExactSemanticTies': tied,
        'nikeAbsentAbstained': absent,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model_directory')
    model = _ControlClip(parser.parse_args().model_directory)
    print(json.dumps({lang: run(model, lang) for lang in ('pt', 'en')}, indent=2, allow_nan=False))
