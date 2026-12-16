import test from 'node:test';
import assert from 'node:assert/strict';
import { composeStudioPng } from '../lib/studio-compose.ts';

function jpeg(orientation, width = 64, height = 32) {
  const exif = Uint8Array.of(
    0xff, 0xd8, 0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0,
    0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1,
    1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0,
  );
  const frame = Uint8Array.of(0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0);
  const dimensions = new DataView(frame.buffer);
  dimensions.setUint16(5, height);
  dimensions.setUint16(7, width);
  return new Blob([exif, frame], { type: 'image/jpeg' });
}

test('Exportação JPEG exige EXIF que justifique a troca de dimensões e mantém os limites', async t => {
  const { createImageBitmap, document } = globalThis;
  t.after(() => { Object.assign(globalThis, { createImageBitmap, document }); });

  let decoded = 0, closed = 0;
  const bitmap = { width: 32, height: 64, close() { closed++; } };
  globalThis.createImageBitmap = async () => { decoded++; return bitmap; };
  const png = new Blob(['png'], { type: 'image/png' });
  const canvas = {
    getContext: () => ({ drawImage: (image, x, y) => assert.deepEqual([image, x, y], [bitmap, 0, 0]) }),
    toBlob: (callback, type) => { assert.equal(type, 'image/png'); callback(png); },
  };
  globalThis.document = { createElement: () => canvas };

  await assert.rejects(composeStudioPng({ base: jpeg(1) }), /Dimensões de imagem inválidas/);
  assert.equal(closed, 1);
  for (const orientation of [5, 6, 7, 8]) {
    assert.equal(await composeStudioPng({ base: jpeg(orientation) }), png);
    assert.deepEqual([canvas.width, canvas.height], [32, 64]);
  }
  assert.equal(closed, 5);

  await assert.rejects(composeStudioPng({ base: jpeg(6, 4097) }), /Dimensões de imagem fora do limite/);
  assert.equal(decoded, 5);
});
