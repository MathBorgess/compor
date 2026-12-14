import * as z from './schema.ts';

export const campaignFileLimit = 256 * 1024;
const text = (limit: number) => z.string().check(z.maxLength(limit));
const required = (limit: number) => text(limit).check(z.trim(), z.minLength(1));
export const campaignLinkSchema = text(2048).check(z.refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  } catch { return false; }
}));
const imageSchema = z.strictObject({
  mime: z.enum(['image/png', 'image/jpeg']),
  data: text(Math.ceil(campaignFileLimit / 3) * 4).check(z.regex(/^[A-Za-z0-9+/]+={0,2}$/)),
});
export const campaignContentSchema = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('text'), text: required(8000)}),
  z.strictObject({kind: z.literal('image'), image: imageSchema}),
]);
const fileSchema = z.strictObject({name: required(255), content: campaignContentSchema});
const referenceSchema = z.strictObject({
  id: z.uuid(), note: text(1200), url: text(2048), file: z.nullable(fileSchema),
});
const uniqueIds = (items: {id: string}[]) => new Set(items.map(item => item.id)).size === items.length;
export const campaignInputSchema = z.strictObject({
  brief: text(8000), audience: text(1000), example: text(6000), exampleAuthorized: z.boolean(),
  references: z.array(referenceSchema).check(z.maxLength(5), z.refine(uniqueIds)),
});
export const campaignIntakeSchema = campaignInputSchema.check(z.refine(input =>
  Boolean(input.brief.trim() && input.example.trim() && input.exampleAuthorized &&
    input.references.length >= 3 && input.references.every(ref => ref.note.trim() &&
      (ref.file ? !ref.url : campaignLinkSchema.safeParse(ref.url).success)))));
const creditFields = {
  id: z.uuid(), label: required(2048), note: required(1200),
  url: z.nullable(campaignLinkSchema),
};
export const campaignSourceSchema = z.strictObject({
  ...creditFields, content: z.nullable(campaignContentSchema),
});
export const campaignSourcesSchema = z.array(campaignSourceSchema).check(z.minLength(3), z.maxLength(5), z.refine(uniqueIds));
export const campaignReviewedSchema = z.strictObject({
  brief: required(8000), audience: required(1000), example: required(6000), sources: campaignSourcesSchema,
});
export const campaignReadRequestSchema = z.strictObject({
  projectId: z.uuid(), links: z.array(z.strictObject({id: z.uuid(), url: campaignLinkSchema})).check(z.minLength(1), z.maxLength(5), z.refine(uniqueIds)),
});
export const campaignReadResponseSchema = z.array(z.strictObject({
  id: z.uuid(), content: z.nullable(campaignContentSchema),
})).check(z.maxLength(5), z.refine(uniqueIds));
export const campaignGenerationRequestSchema = z.strictObject({
  projectId: z.uuid(), requestId: z.uuid(), reviewed: campaignReviewedSchema,
});
const sourceCredit = z.strictObject(creditFields);
const decisionSchema = z.strictObject({text: required(1200), sourceId: z.nullable(z.uuid())});
export const campaignDirectionSchema = z.strictObject({
  concept: required(1200), rationale: required(2200),
  use: z.array(decisionSchema).check(z.minLength(1), z.maxLength(5)), avoid: z.array(decisionSchema).check(z.minLength(1), z.maxLength(5)),
  composition: required(2200), opening: required(1600), tone: required(1600),
});
const versionSchema = z.strictObject({
  id: z.uuid(), direction: campaignDirectionSchema, sources: z.array(sourceCredit).check(z.maxLength(5), z.refine(uniqueIds)),
});
export const campaignRecordSchema = z.strictObject({
  revision: z.int().check(z.nonnegative()),
  input: campaignInputSchema,
  summary: z.nullable(campaignSourcesSchema),
  attemptId: z.nullable(z.uuid()),
  versions: z.array(versionSchema).check(z.refine(uniqueIds)),
  approvedIds: z.array(z.uuid()), refusedIds: z.array(z.uuid()),
}).check(z.refine(record => {
  const ids = new Set(record.versions.map(item => item.id));
  return record.approvedIds.every(id => ids.has(id) && !record.refusedIds.includes(id)) &&
    record.refusedIds.every(id => ids.has(id));
}));
export type CampaignRecord = z.infer<typeof campaignRecordSchema>;
export type CampaignInput = z.infer<typeof campaignInputSchema>;
export type CampaignSource = z.infer<typeof campaignSourceSchema>;
export type CampaignReviewed = z.infer<typeof campaignReviewedSchema>;
export type CampaignDirection = z.infer<typeof campaignDirectionSchema>;
export type CampaignVersion = z.infer<typeof versionSchema>;
export type CampaignFile = z.infer<typeof fileSchema>;
export type CampaignContent = z.infer<typeof campaignContentSchema>;

export function campaignStart(brief: string, audience: string): CampaignRecord {
  return {
    revision: 0, input: {brief, audience, example: '', exampleAuthorized: false, references: []},
    summary: null, attemptId: null, versions: [], approvedIds: [], refusedIds: [],
  };
}

const words = (value: string): string[] => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const directionTexts = (direction: CampaignDirection) =>
  [direction.concept, direction.rationale, direction.composition, direction.opening, direction.tone,
    ...[...direction.use, ...direction.avoid].map(item => item.text)];

function forbiddenColors(brief: string) {
  const palette = ['vermelh', 'azul', 'verd', 'amarel', 'laranj', 'rox', 'ros', 'pret', 'branc', 'cinz', 'marrom'];
  const restrictions = words(brief).join(' ').matchAll(/\b(?:sem|evite|nao (?:use|usar|utilize|utilizar|inclua|incluir)) (?:a |o |as |os |tons? (?:de )?|a cor |cor )?(\w+)/g);
  return [...restrictions].flatMap(match => palette.filter(stem => match[1].startsWith(stem)));
}

export function validateCampaignDirection(value: unknown, input: CampaignReviewed): CampaignDirection {
  const direction = campaignDirectionSchema.parse(value);
  assertCampaignSources(direction, input.sources);
  const texts = directionTexts(direction).map(words);
  if (forbiddenColors(input.brief).some(color => texts.some(tokens => tokens.some(token => token.startsWith(color)))))
    throw Error('campaign_brief_conflict');
  const exampleWords = words(input.example);
  const brief = ` ${words(input.brief + ' ' + input.audience).join(' ')} `;
  const passages = exampleWords.slice(0, -4).map((_, index) => ` ${exampleWords.slice(index, index + 5).join(' ')} `);
  const numbers = exampleWords.filter(token => /^\d+$/.test(token) && token.length >= 2 && !brief.includes(` ${token} `));
  if (texts.some(tokens => {
    const normalized = ` ${tokens.join(' ')} `;
    return numbers.some(number => tokens.includes(number)) ||
      passages.some(passage => !brief.includes(passage) && normalized.includes(passage));
  })) throw Error('campaign_example_copied');
  return direction;
}

export function assertCampaignSources(direction: CampaignDirection, sources: CampaignSource[]) {
  if ([...direction.use, ...direction.avoid].some(item => item.sourceId !== null &&
    !sources.some(source => source.id === item.sourceId && source.content))) throw Error('campaign_source_unread');
}

export function campaignCredits(sources: CampaignSource[]): CampaignVersion['sources'] {
  return sources.filter(source => source.content).map(({id, label, url, note}) => ({id, label, url, note}));
}

const md = (value: string) => value.replace(/[\\`*_{}\[\]<>#+!|]/g, '\\$&').trim();
export const campaignDirectionFields = [
  ['concept', 'Conceito recomendado', 1200], ['rationale', 'Justificativa para marca e público', 2200],
  ['composition', 'Esboço de composição', 2200], ['opening', 'Abertura de texto', 1600], ['tone', 'Exemplos de tom', 1600],
] as const;
export const campaignDecisionFields = [['use', 'O que aproveitar'], ['avoid', 'O que evitar']] as const;

export function campaignMarkdown(version: CampaignVersion): string {
  const {direction, sources} = version;
  const decision = (item: CampaignDirection['use'][number]) => {
    const source = sources.find(source => source.id === item.sourceId);
    return `- ${md(item.text).replace(/\n/g, '\n  ')} — ${source ? md(source.label) : 'Briefing da campanha'}`;
  };
  const headings = campaignDirectionFields.map(([key, title]) => ['## ' + title, md(direction[key])]);
  headings.splice(2, 0, ...campaignDecisionFields.map(([key, title]) => ['## ' + title, direction[key].map(decision).join('\n')]));
  return [
    '# Direção criativa de campanha', ...headings.flat(),
    '## Fontes e notas', sources.map(source => {
      const label = md(source.label);
      return `- ${source.url ? `[${label}](<${new URL(source.url).href.replace(/[<>]/g, encodeURIComponent)}>)` : label} — ${md(source.note).replace(/\n/g, '\n  ')}`;
    }).join('\n') || 'Nenhuma referência lida.',
  ].join('\n\n') + '\n';
}
