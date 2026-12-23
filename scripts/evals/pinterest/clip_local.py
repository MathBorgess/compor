"""Frozen CLIP inference for the isolated benchmark and loopback worker."""
import hashlib
import io
from pathlib import Path
import sys

REV = '6b7c523703ae26e39be4b03774966f8571c7f523'
FILES = {
    'tokenizer.json': 'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd',
    'onnx/text_model_quantized.onnx': '73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a',
    'onnx/vision_model_quantized.onnx': '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299',
}


def verify(path, expected):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest() == expected


def prepare(root):
    import urllib.request
    for name, digest in FILES.items():
        target = root / name
        if target.exists() and verify(target, digest):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/{REV}/{name}'
        with urllib.request.urlopen(url, timeout=120) as stream:
            data = stream.read(100_000_001)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('unexpected model digest')
        target.write_bytes(data)


class Clip:
    def __init__(self, folder):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer
        root = Path(folder)
        if not all(verify(root / n, d) for n, d in FILES.items()):
            raise ValueError('invalid model')
        self.np = np
        self.tokenizer = Tokenizer.from_file(str(root / 'tokenizer.json'))
        self.tokenizer.enable_truncation(max_length=77)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        # Yield idle threads to other CPU work between operators, especially under contention.
        options.add_session_config_entry('session.intra_op.allow_spinning', '0')
        self.text, self.visual = [
            ort.InferenceSession(str(root / 'onnx' / f'{part}_model_quantized.onnx'),
                                 options, providers=['CPUExecutionProvider'])
            for part in ('text', 'vision')
        ]

    def _unit(self, a):
        n = self.np.linalg.norm(a)
        if not self.np.isfinite(n) or n <= 0:
            raise ValueError('invalid embedding')
        return a / n

    def encode(self, phrase):
        ids = self.np.array([self.tokenizer.encode(phrase).ids], dtype=self.np.int64)
        return self._unit(self.text.run(['text_embeds'], {'input_ids': ids})[0][0])

    def image(self, data):
        from PIL import Image, ImageOps
        np = self.np
        # PIL can reject excessive dimensions before our own pixel limit runs.
        try:
            source = Image.open(io.BytesIO(data), formats=('PNG', 'JPEG'))
        except Image.DecompressionBombError as error:
            raise ValueError('invalid dimensions') from error
        with source as src:
            if src.width * src.height > 8_000_000 or getattr(src, 'n_frames', 1) != 1:
                raise ValueError('invalid dimensions')
            rgb = ImageOps.exif_transpose(src).convert('RGB')
            crop = ImageOps.fit(rgb, (224, 224), method=Image.Resampling.BICUBIC)
            x = np.asarray(crop, dtype=np.float32) / 255
        x = (x - [0.48145466, 0.4578275, 0.40821073]) / [0.26862954, 0.26130258, 0.27577711]
        tensor = x.transpose(2, 0, 1)[None].astype(np.float32)
        return self._unit(self.visual.run(['image_embeds'], {'pixel_values': tensor})[0][0])


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] != 'prepare':
        raise SystemExit('clip_local.py prepare MODEL_DIRECTORY')
    prepare(Path(sys.argv[2]))
