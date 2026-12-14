import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAdjudicationSheet, renderReport, unblind } from './adjudication.mjs';
import { digest, requireValid } from './corpus.mjs';
import { evaluators, preparePackets } from './packets.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, content) => writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
const json = (path, value) => write(path, JSON.stringify(value, null, 2) + '\n');
const directory = path => mkdirSync(path, { mode: 0o700 });
const packetFile = (root, id) => join(root, `avaliador-${id}`, 'pacote.json');

function prepare([split, producerFile, seedFile, out]) {
  const runs = read(producerFile);
  const seed = readFileSync(seedFile, 'utf8').trim();
  const { packets, sealedMapping } = preparePackets({ split, seed, runs });
  directory(out);
  directory(join(out, 'privado'));
  json(join(out, 'privado', 'mapa.json'), sealedMapping);
  for (const id of evaluators) {
    const packet = packets[id];
    directory(join(out, `avaliador-${id}`));
    json(packetFile(out, id), packet);
    json(join(out, `avaliador-${id}`, 'ficha-em-branco.json'), {
      version: 1, evaluator: id, packetSha256: digest(packet),
      pairs: packet.pairs.map(({ pairId, outputs }) => ({
        pairId, assessments: outputs.map(({ id }) => ({
          id, scores: Object.fromEntries(Object.keys(packet.rubric.axes)
            .map(axis => [axis, { score: null, evidence: '', reason: '' }])), critical: [],
        })),
      })),
    });
  }
}

function reviewInput(root, first, second) {
  return {
    sealedMapping: read(join(root, 'privado', 'mapa.json')),
    packets: Object.fromEntries(evaluators.map(id => [id, read(packetFile(root, id))])),
    scores: { '1': read(first), '2': read(second) },
  };
}

function adjudicate([root, first, second, out]) {
  const sheet = buildAdjudicationSheet(reviewInput(root, first, second));
  directory(out);
  json(join(out, 'folha.json'), sheet);
  json(join(out, 'resolucoes-em-branco.json'), {
    version: 1, sheetSha256: digest(sheet), reviewer: '',
    pairs: sheet.pairs.map(({ pairId, outputs }) => ({
      pairId, reason: '', assessments: outputs.map(({ id }) => ({
        id, scores: Object.fromEntries(Object.keys(sheet.rubric.axes)
          .map(axis => [axis, { score: null, evidence: '', reason: '' }])), critical: [],
      })),
    })),
  });
}

function reveal([root, first, second, resolutions, out]) {
  const report = unblind(reviewInput(root, first, second), resolutions === '-' ? undefined : read(resolutions));
  directory(out);
  json(join(out, 'resultado.json'), report);
  write(join(out, 'resultado.md'), renderReport(report));
}

const commands = {
  preparar: [4, prepare], adjudicar: [4, adjudicate], abrir: [5, reveal],
};
const [command, ...args] = process.argv.slice(2);
try {
  requireValid(Object.hasOwn(commands, command) && args.length === commands[command][0],
    'Uso: preparar <piloto|reserva> <producoes.json> <semente.txt> <nova-saida>\n'
    + '     adjudicar <rodada> <ficha-1.json> <ficha-2.json> <nova-saida>\n'
    + '     abrir <rodada> <ficha-1.json> <ficha-2.json> <resolucoes.json|-> <nova-saida>');
  commands[command][1](args);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
