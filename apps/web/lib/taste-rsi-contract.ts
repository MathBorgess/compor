import * as z from './schema.ts';

export const id = z.string().check(z.regex(/^[A-Za-z0-9_-]{1,100}$/));
export const digest = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const count = z.number().check(z.int(), z.minimum(0));
const confidence = z.number().check(z.minimum(0), z.maximum(1));
const tasteText = z.string().check(z.trim(), z.minLength(1), z.maxLength(300),
  z.refine(value => !/[\x00-\x1f\x7f]|:\/\/|\bsk-[\w-]+/i.test(value)));
const source = z.enum(['curated', 'pinterest', 'behance', 'allume', 'agent_import']);
const scope = z.enum(['read', 'analyze_metadata', 'analyze_pixels', 'generation']);
export const coverageSchema = z.strictObject({eligible:z.nullable(count), sampled:count, analyzed:count, clusters:count});
export const triageJobSchema = z.strictObject({
  v:z.literal(1), jobId:id, connectionId:id, ownerId:id, collections:z.array(id), source, scopes:z.array(scope),
  grantVersion:id, cursorRef:z.optional(id), coverage:coverageSchema,
  status:z.enum(['queued', 'running', 'partial', 'complete', 'failed', 'revoked']),
});
const grantSchema = z.strictObject({
  connectionId:id, ownerId:id, collections:z.array(id), source, scopes:z.array(scope), grantVersion:id,
  status:z.enum(['granted', 'revoked']),
});
const itemSchema = z.strictObject({
  id, connectionId:id, collectionId:id, observedAt:z.iso.datetime({offset:true}), digest, grantVersion:id,
  selection:z.enum(['saved', 'selected', 'counterexample']),
  attributes:z.array(z.strictObject({dimension:id, value:tasteText})).check(z.maxLength(12)),
});
export const triageInputSchema = z.strictObject({
  job:triageJobSchema, grant:z.optional(grantSchema), items:z.array(itemSchema),
  limit:count.check(z.minimum(1), z.maximum(100)),
});
export const evidenceSchema = z.strictObject({
  kind:z.enum(['reference', 'signal']), id, observedAt:z.iso.datetime({offset:true}),
  polarity:z.enum(['support', 'counter']), digest:z.optional(digest), grantVersion:z.optional(id),
});
const attribute = z.strictObject({dimension:id, value:tasteText, confidence});
export const tasteDescriptorSchema = z.strictObject({
  v:z.literal(1), id, evidence:evidenceSchema, extractorVersion:id, clusterId:z.optional(id),
  input:z.enum(['metadata', 'pixels']), embeddingRef:z.optional(id), attributes:z.array(attribute),
});
export const triageOutputSchema = z.strictObject({
  job:triageJobSchema, descriptors:z.array(tasteDescriptorSchema),
  excluded:z.strictObject({unauthorized:count, duplicate:count, missingAttributes:count, sampleLimit:count}),
});
export const claimSchema = z.strictObject({
  id, state:z.enum(['hypothesis', 'confirmed', 'withdrawn']), statement:tasteText,
  subject:z.enum(['creator', 'audience']), facet:z.enum(['visual', 'message']), context:id,
  confidence, evidence:z.array(evidenceSchema).check(z.minLength(1), z.maxLength(32)), rationale:tasteText,
});
export const soulRecordSchema = z.strictObject({
  v:z.literal(1), ownerId:id, version:id, parent:z.optional(id), policyVersion:id,
  createdAt:z.iso.datetime({offset:true}), status:z.enum(['draft', 'active', 'superseded', 'invalidated']),
  coverage:coverageSchema, claims:z.array(claimSchema).check(z.maxLength(100)), markdownDigest:digest,
});
export const changeSchema = z.discriminatedUnion('op', [
  z.strictObject({op:z.literal('add'), claim:claimSchema}),
  z.strictObject({op:z.literal('revise'), claim:claimSchema}),
  z.strictObject({op:z.literal('withdraw'), claimId:id, evidence:z.array(evidenceSchema).check(z.minLength(1), z.maxLength(32)), rationale:tasteText}),
]);
export const soulPatchProposalSchema = z.strictObject({
  v:z.literal(1), id, baseVersion:id, candidateVersion:id, triggerIds:z.array(id),
  changes:z.array(changeSchema).check(z.minLength(1), z.maxLength(5)),
  evalRunId:z.optional(id), review:z.enum(['pending', 'approved', 'rejected', 'stale']),
});
export const soulDocumentSchema = z.strictObject({
  record:soulRecordSchema, versionNumber:count.check(z.minimum(1)), markdown:z.string(),
  changes:z.array(changeSchema),
});
export const feedbackSchema = z.strictObject({
  id, ownerId:id, generationId:id, observedAt:z.iso.datetime({offset:true}), context:id,
  action:z.enum(['accept', 'reject', 'edit']), reason:z.optional(tasteText), supersedes:z.optional(id),
});
export const evalCaseSchema = z.strictObject({
  v:z.literal(1), id, fixtureDigest:digest, split:z.enum(['dev', 'calibration', 'holdout']),
  task:z.enum(['chat', 'art', 'taste']), inputRef:id,
  expected:z.strictObject({outcome:z.enum(['deliver', 'clarify', 'refuse']), factIds:z.array(id), referenceIds:z.array(id)}),
});
export const judgeResultSchema = z.strictObject({
  v:z.literal(1), caseId:id, rubricVersion:id, judgeVersion:id, kind:z.enum(['human', 'model']),
  artifacts:z.array(digest).check(z.minLength(2), z.maxLength(2)),
  winner:z.enum(['A', 'B', 'tie', 'abstain']),
  dimensions:z.array(z.strictObject({id, score:z.nullable(z.union([z.literal(0), z.literal(1), z.literal(2)])), evidenceIds:z.array(id)})),
  vetoes:z.array(z.enum(['fact', 'literal_text', 'authority', 'false_completion'])),
});
export const rsiStepInputSchema = z.strictObject({
  runId:id, createdAt:z.iso.datetime({offset:true}), current:soulDocumentSchema,
  triage:z.array(triageInputSchema), feedback:z.array(feedbackSchema), holdout:z.array(evalCaseSchema).check(z.minLength(1)),
});

export type TriageJob = z.infer<typeof triageJobSchema>;
export type TriageInput = z.infer<typeof triageInputSchema>;
export type TriageOutput = z.infer<typeof triageOutputSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type TasteDescriptor = z.infer<typeof tasteDescriptorSchema>;
export type Claim = z.infer<typeof claimSchema>;
export type SoulRecord = z.infer<typeof soulRecordSchema>;
export type SoulDocument = z.infer<typeof soulDocumentSchema>;
export type SoulPatchProposal = z.infer<typeof soulPatchProposalSchema>;
export type Feedback = z.infer<typeof feedbackSchema>;
export type EvalCase = z.infer<typeof evalCaseSchema>;
export type JudgeResult = z.infer<typeof judgeResultSchema>;
export type RsiStepInput = z.infer<typeof rsiStepInputSchema>;
export type Change = z.infer<typeof changeSchema>;
export type Coverage = z.infer<typeof coverageSchema>;
