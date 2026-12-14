const fixtureSeed = 'a1'.repeat(32);
const axes = ['fidelidade', 'rastreabilidade', 'justificativa', 'utilidade', 'formato'];

export function fixtureRound(split = 'piloto') {
  const runs = Array.from({ length: 6 }, (_, index) => ['A', 'B'].flatMap(arm => [1, 2].map(run => ({
    caseId: `${split}-0${index + 1}`, arm, run,
    metadata: {
      author: `private-author-${arm}`, condition: `private-condition-${arm}`,
      model: `private-model-${arm}`, effort: 'private-effort', budget: 'private-budget',
      revision: `private-revision-${arm}`, elapsedMs: 8675309,
    },
    output: {
      markdown: '## Conceito\n\nEspaço para imaginar.\n\nA data fica na última linha.  \n',
      sources: [{ name: 'Ficha sintética', note: 'Ritmo e respiro.', url: 'https://fonte.invalid/exemplo' }],
    },
  })))).flat();
  return { split, seed: fixtureSeed, runs };
}

export function fixtureAssessment(id, score, critical = []) {
  const scores = Object.fromEntries(axes.map(axis => [axis, {
    score, evidence: 'Trecho da ficha de teste.', reason: 'Motivo sintético.',
  }]));
  return { id, scores, critical };
}
