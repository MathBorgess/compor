"""One pre-labelled, synthetic sports brief. All drawings stay in memory."""
import argparse
import base64
import io
import json
from time import perf_counter

from PIL import Image, ImageDraw

from clip_local import Clip
from evaluate import NIKE, benchmark
from retrieval import expand, measure, terms

# (searchable metadata, fixed relevance, theme for diversity diagnostics).
# Neither grades nor theme labels are passed to the retriever.
CASES = [
    ('Nike', 0, 'type'), ('Aurora', 3, 'sprint'), ('Cerâmica', 0, 'object'),
    ('Corrida sprint', 3, 'sprint'), ('Velocidade', 0, 'object'), ('Rajada', 1, 'lines'),
    ('Impulso', 2, 'shoe'), ('Praça', 0, 'geometry'), ('Dupla', 3, 'sprint'),
    ('Track', 1, 'venue'), ('Pedal', 2, 'cycling'), ('Padrão', 0, 'lines'),
    ('Atleta esporte', 2, 'hurdles'), ('Flecha', 3, 'sprint'), ('Calçado', 1, 'shoe'),
    ('Barro', 0, 'object'),
]
INK, PAPER, RED, AQUA = '#15172b', '#fffbf0', '#ee4328', '#00bdb9'


def runner(d, x, y, scale, shirt):
    def stroke(points, color, width):
        d.line([(x + u * scale, y + v * scale) for u, v in points], color,
               round(scale * width), joint='curve')

    d.ellipse((x + 24*scale, y - 84*scale, x + 50*scale, y - 58*scale), INK)
    stroke([(28, -43), (35, -63)], INK, 11)
    stroke([(20, -44), (-14, -50), (-39, -24)], INK, 10)
    stroke([(0, 0), (-30, 39), (-74, 20), (-80, 31)], INK, 13)
    stroke([(0, 0), (49, -16), (63, 36), (79, 37)], INK, 14)
    stroke([(24, -49), (0, 1)], shirt, 27)
    stroke([(25, -45), (49, -28), (77, -59)], INK, 11)


def drawing(i):
    image = Image.new('RGB', (224, 224), PAPER)
    d = ImageDraw.Draw(image)
    if i in (3, 5, 6, 13):
        for j in range(9):
            y = 55 + 21*j
            d.line([(0, y), (105 + 17*(j % 4), y - (78 if i == 13 else 33))],
                   RED if j % 2 else AQUA, 3 + j % 5)
    if i in (8, 9, 12):
        d.rectangle((0, 92, 224, 224), '#c85c48')
        for x in range(-100, 401, 60):
            d.line([(88 + x//6, 92), (x, 224)], PAPER, 3)

    if i == 0:  # Plain block letters only.
        for path in [[(20, 146), (20, 78), (50, 146), (50, 78)],
                     [(77, 78), (77, 146)], [(105, 78), (105, 146)],
                     [(143, 78), (105, 112), (143, 146)],
                     [(207, 78), (168, 78), (168, 146), (207, 146)],
                     [(168, 112), (198, 112)]]:
            d.line(path, INK, 9, joint='curve')
    elif i in (1, 3, 13):
        if i == 1:
            d.ellipse((33, 21, 191, 179), '#ffa027')
        runner(d, 112, 135, 1.12, AQUA if i == 1 else INK)
        d.line([(7, 202), (220, 175)], INK, 4)
    elif i == 8:
        runner(d, 151, 88, 0.59, RED)
        runner(d, 93, 153, 0.94, AQUA)
    elif i == 12:
        d.line([(111, 204), (111, 143), (194, 143), (194, 204)], PAPER, 7)
        runner(d, 113, 91, 0.99, RED)
    elif i == 10:
        for x in (56, 170):
            d.ellipse((x - 39, 109, x + 39, 187), outline=INK, width=6)
        d.line([(56, 148), (92, 94), (110, 148), (56, 148), (146, 94),
                (170, 148), (140, 76)], RED, 5)
        d.line([(110, 148), (130, 119), (86, 88), (60, 124)], INK, 12)
        d.line([(85, 88), (119, 54)], AQUA, 20)
        d.line([(119, 54), (157, 83)], INK, 10)
        d.ellipse((121, 29, 147, 55), INK)
    elif i in (6, 14):
        d.polygon([(42, 84), (73, 104), (94, 72), (153, 122), (196, 132),
                   (199, 158), (31, 158)], INK)
        d.line([(31, 158), (199, 158)], RED, 10)
        for x in (0, 12, 24):
            d.line([(80+x, 111+x), (101+x, 93+x)], PAPER, 4)
    elif i == 2:
        d.ellipse((119, 81, 190, 149), outline=INK, width=12)
        d.rounded_rectangle((38, 61, 149, 167), 16, AQUA)
    elif i == 4:
        d.ellipse((29, 29, 195, 195), outline=INK, width=10)
        d.line([(112, 47), (112, 112), (165, 140)], RED, 7)
    elif i == 7:
        d.rectangle((26, 54, 136, 164), AQUA)
        d.ellipse((84, 81, 195, 192), RED)
    elif i == 11:
        for x in range(10, 225, 25):
            d.line([(x, 0), (x, 224)], INK, 10)
    elif i == 15:
        d.ellipse((50, 69, 174, 187), RED)
        d.rectangle((85, 38, 139, 115), RED)
    out = io.BytesIO()
    image.save(out, 'PNG')
    return base64.b64encode(out.getvalue()).decode('ascii')


def run(folder):
    rows = [{'title': title, 'caption': '', 'image': drawing(i)}
            for i, (title, _, _) in enumerate(CASES)]
    grades = [g for _, g, _ in CASES]
    hidden = {i for i, (t, g, _) in enumerate(CASES) if g and not terms(t) & expand(NIKE[0])}
    if len(hidden) != 7 or len({r['image'] for r in rows}) != len(rows):
        raise ValueError('control changed')

    start = perf_counter()
    clip = Clip(folder)
    loaded = perf_counter()
    result = benchmark(clip, rows)
    end = perf_counter()
    if result['retained'] != list(range(len(rows))) or result['summary']['queries']:
        raise ValueError('unexpected corpus or extra queries')
    metrics = {}
    for method, order in result['positions'].items():
        top = order[:5]
        metrics[method] = {
            **measure(order, grades), 'top5': top, 'hiddenHits5': len(hidden.intersection(top)),
            'falseAbstention': not order,
            'duplicateImages5': len(top) - len({rows[i]['image'] for i in top}),
            'repeatedThemes5': len(top) - len({CASES[i][2] for i in top}),
        }
    return {'model': result['summary']['model'], 'loadSeconds': round(loaded - start, 3),
            'benchmarkSeconds': round(end - loaded, 3), 'metrics': metrics}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model_directory')
    print(json.dumps(run(parser.parse_args().model_directory), indent=2, allow_nan=False))
