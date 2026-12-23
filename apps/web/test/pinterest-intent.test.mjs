import assert from 'node:assert/strict';
import test from 'node:test';
import {visualCues, visualIntent} from '../lib/pinterest-intent.ts';

test('mantém as descrições do ensaio Business, mesmo com caixa, pontuação e ordem diferentes', () => {
  const sports = 'dynamic sports campaign, runner accelerating on a track, diagonal movement, motion blur, dramatic low camera angle';
  for (const query of ['Nike', '  CORRIDA Nike! ', 'Nike, corrida', 'corrida da Nike']) {
    assert.equal(visualIntent(query), sports);
  }
  assert.equal(visualIntent('Cartaz'), 'graphic design poster with bold typography and a strong graphic layout');
  assert.equal(visualIntent('Produto'), 'editorial still life photograph of an object or a product in a staged setting, no people');
  assert.equal(visualIntent('Submarino'), 'an underwater photograph of a military submarine at sea');
});

test('reaproveita o pedido do compositor sem exigir que a pessoa isole a palavra-chave', () => {
  assert.equal(visualIntent('Quero criar um post para a Nike.'), visualIntent('Nike'));
  assert.equal(visualIntent('Faça uma campanha da Nike com luz suave'), visualIntent('Nike')+', soft light');
  assert.equal(visualIntent('Um post sobre cartaz'), visualIntent('cartaz'));
  for (const detail of ['produto em repouso','ciclismo','retrato','tênis sem movimento','basquete']) {
    assert.doesNotMatch(visualIntent('Quero uma campanha da Nike de '+detail), /runner|motion blur/);
  }
  assert.equal(visualIntent('Quero um post sobre Campanha Mineira'),'Campanha Mineira');
});

test('um objeto estático explícito prevalece sobre a hipótese da marca', () => {
  for (const query of ['tênis Nike parado', 'Tênis Nike sem movimento', 'Nike, tênis em repouso', 'Tênis Nike sem corrida']) {
    const intent = visualIntent(query);
    assert.match(intent, /sneaker/);
    assert.match(intent, /still life/);
    assert.doesNotMatch(intent, /runner|motion blur|accelerat|track|logo|price/i);
  }
});

test('evita interpretar termos negados ou preços como pistas de composição', () => {
  const intent = visualIntent('retrato sem luz dura, em cores, sem logotipo');
  assert.match(intent, /portrait/);
  assert.doesNotMatch(intent, /hard light|logotipo/);
  assert.doesNotMatch(visualIntent('produto de baixo custo'), /camera angle/);
});

test('compõe sinais de cena, suporte, ângulo, movimento, luz e cor sem repetir sinônimos', () => {
  const intent = visualIntent('Cartaz de ciclismo em Recife, câmera baixa, luz suave, vermelho e velocidade, dinamismo');
  for (const cue of ['poster', 'cycling', 'Recife', 'low camera angle', 'soft light', 'red', 'motion blur']) {
    assert.ok(intent.includes(cue), intent);
  }
  assert.equal(intent.match(/motion blur/g).length, 1);
  assert.equal(visualIntent('CÂMERA baixa em preto e branco'), visualIntent('camera baixa em preto e branco'));
});

test('preserva assuntos fora do vocabulário, inclusive Unicode, sem repetir palavras nem extrapolar o limite', () => {
  assert.equal(visualIntent('Manguebeat em São Luís, MANGUEBEAT'), 'Manguebeat São Luís');
  assert.match(visualIntent('retrato de 宇多田ヒカル'), /宇多田ヒカル/);
  assert.equal(visualIntent('  '), '');
  const long = visualIntent('𐐷'.repeat(450));
  assert.ok(long.length > 0 && long.length <= 600 && long.isWellFormed());
});

test('oferece pistas visuais distintas e compatíveis com o contrato do CLIP', () => {
  assert.ok(visualCues.length >= 8 && visualCues.length <= 12);
  for (const key of ['label', 'prompt']) {
    assert.equal(new Set(visualCues.map(cue => cue[key])).size, visualCues.length);
    assert.ok(visualCues.every(cue => cue[key].trim() && cue[key].length <= (key === 'label' ? 32 : 180)));
  }
});
