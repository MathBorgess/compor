import {createHash} from 'node:crypto';
import {
  judgeResultSchema, rsiStepInputSchema, soulPatchProposalSchema, soulRecordSchema, soulDocumentSchema,
  type Change, type Claim, type Coverage, type EvalCase, type Evidence, type Feedback, type JudgeResult,
  type RsiStepInput, type SoulDocument, type SoulPatchProposal, type SoulRecord, type TasteDescriptor, type TriageInput,
} from './taste-rsi-contract.ts';
import {order, triageProfile} from './taste-triage.ts';

const hash = (value:string) => createHash('sha256').update(value).digest('hex');
const text = (value:string) => value.replace(/[-&<>"'!#()*+.:@[\]_`|~\\]/g, character => `&#${character.charCodeAt(0)};`);
const evidenceKey = (evidence:Evidence) => `${evidence.kind}:${evidence.id}`;
const byId = <T extends {id:string},>(a:T, b:T) => order(a.id, b.id);
const orderedClaim = (claim:Claim):Claim => ({...claim, evidence:[...claim.evidence].sort(
  (a, b) => order(evidenceKey(a), evidenceKey(b)))});

function renderSoul(record:Omit<SoulRecord, 'markdownDigest'>, versionNumber:number, changes:Change[]):SoulDocument {
  const claims = record.claims.map(orderedClaim).sort(byId);
  const lines = ['---', 'schema: 1', `version: ${record.version}`, `number: ${versionNumber}`,
    `parent: ${record.parent ?? 'null'}`, `policy: ${record.policyVersion}`,
    `coverage: ${JSON.stringify(record.coverage)}`, '---', '# Gosto confirmado e hipóteses'];
  for (const claim of claims) {
    lines.push(`- ${text(claim.id)} | ${claim.state} | ${claim.confidence} | ${claim.subject}/${claim.facet} | ${text(claim.context)}`,
      `  ${text(claim.statement)}`, `  Motivo: ${text(claim.rationale)}`,
      `  Evidências: ${claim.evidence.map(item => `${item.kind}:${text(item.id)} (${item.polarity})`).join(', ')}`);
  }
  lines.push('## Mudanças');
  for (const change of changes) {
    lines.push(change.op === 'withdraw' ? `- withdraw: ${text(change.claimId)}` : `- ${change.op}: ${text(change.claim.id)}`);
  }
  const markdown = lines.join('\n') + '\n';
  return {record:{...record, claims, markdownDigest:hash(markdown)}, versionNumber, markdown, changes};
}

export function createEmptySoul(ownerId:string, policyVersion:string, createdAt:string):SoulDocument {
  const record = soulRecordSchema.parse({
    v:1, ownerId, version:'soul-001', policyVersion, createdAt, status:'active',
    coverage:{eligible:null, sampled:0, analyzed:0, clusters:0}, claims:[], markdownDigest:'0'.repeat(64),
  });
  return renderSoul(record, 1, []);
}

export function bootstrapSoulDraft(ownerId:string, createdAt:string, inputs:TriageInput[]):SoulDocument|null {
  const coverage:Coverage = {eligible:0,sampled:0,analyzed:0,clusters:0};
  const attributes = new Map<string,Claim>();
  for (const input of [...inputs].sort((a,b)=>order(a.job.connectionId,b.job.connectionId))) {
    if (input.job.ownerId !== ownerId) throw Error('invalid_bootstrap_owner');
    const {job,descriptors} = triageProfile({...input,items:input.items.filter(item=>item.selection!=='counterexample')});
    coverage.eligible = (coverage.eligible ?? 0) + (job.coverage.eligible ?? 0);
    coverage.sampled += job.coverage.sampled;
    coverage.analyzed += job.coverage.analyzed;
    for (const descriptor of descriptors.sort(byId)) {
      if (descriptor.evidence.polarity !== 'support') continue;
      for (const {dimension,value,confidence} of descriptor.attributes) {
        const id = 'attr-' + hash(JSON.stringify([dimension,value])).slice(0,32);
        const existing = attributes.get(id);
        if (existing) {
          if (existing.evidence.length < 32 && !existing.evidence.some(item=>item.id===descriptor.evidence.id)) existing.evidence.push(descriptor.evidence);
          existing.confidence = Math.max(existing.confidence,confidence);
        } else {
          attributes.set(id,{id,state:'hypothesis',statement:value,subject:'creator',facet:'visual',context:dimension,
            confidence,evidence:[descriptor.evidence],rationale:'Atributo de referência aprovada; ainda não confirmado como preferência.'});
        }
      }
    }
  }
  const claims = [...attributes.values()].sort(byId).slice(0,100);
  if (!claims.length) return null;
  return soulDocumentSchema.parse(renderSoul({v:1,ownerId,createdAt,version:'soul-bootstrap-001',policyVersion:'bootstrap-v1',
    status:'draft',coverage,claims},1,claims.map(claim=>({op:'add',claim}))));
}

type DraftInput = {
  current:Omit<SoulRecord, 'ownerId'>; triggerIds:string[];
  descriptors:TasteDescriptor[]; feedback:Omit<Feedback, 'ownerId'>[];
};
type BlindArtifact = { digest:string; claims:Claim[] };

export interface TasteRsiProvider {
  propose(input:DraftInput):Promise<unknown>;
  judge(input:{ case:EvalCase; artifacts:[BlindArtifact, BlindArtifact] }):Promise<unknown>;
}

type Comparison = { caseId:string; order:'current-first' | 'candidate-first'; judge:JudgeResult };
type Measure = { currentAdherence:number | null; candidateAdherence:number | null;
  tastePreference:number | null; assessed:number; total:number; abstained:number; vetoed:number };
export type RsiStepOutput = { current:SoulDocument } & (
  { decision:'no_proposal'; reason:'empty_patch' | 'invalid_patch' } |
  { decision:'review_required' | 'rejected'; reason:'improved' | 'veto' | 'incomplete' | 'no_improvement';
    candidate:SoulDocument; proposal:SoulPatchProposal; evaluations:Comparison[]; metrics:Measure }
);

function resolveEvidence(
  claim:Claim, ledger:Map<string, { evidence:Evidence; context?:string }>,
) {
  const seen = new Set<string>();
  for (const item of claim.evidence) {
    const key = evidenceKey(item), known = ledger.get(key);
    if (!known || seen.has(key) || item.observedAt !== known.evidence.observedAt ||
        item.polarity !== known.evidence.polarity || item.digest !== known.evidence.digest ||
        item.grantVersion !== known.evidence.grantVersion ||
        (known.context !== undefined && known.context !== claim.context)) return false;
    seen.add(key);
  }
  return claim.state === 'withdrawn' || claim.evidence.some(item => item.polarity === 'support');
}

function applyChanges(current:Claim[], changes:Change[], ledger:Parameters<typeof resolveEvidence>[1]) {
  const claims = new Map(current.map(claim => [claim.id, claim]));
  const edited = new Set<string>();
  for (const change of changes) {
    const id = change.op === 'withdraw' ? change.claimId : change.claim.id;
    const original = claims.get(id);
    if (edited.has(id) || original?.state === 'confirmed' || (change.op === 'add') === !!original) return;
    if (change.op === 'withdraw' && !original) return;
    let claim:Claim;
    if (change.op === 'withdraw') {
      if (!original) return;
      claim = {...original, state:'withdrawn', evidence:change.evidence, rationale:change.rationale};
    } else {
      claim = change.claim;
    }
    if ((change.op !== 'withdraw' && claim.state !== 'hypothesis') || !resolveEvidence(claim, ledger)) return;
    claims.set(id, orderedClaim(claim));
    edited.add(id);
  }
  if (claims.size <= 100 && [...claims.values()].every(claim => resolveEvidence(claim, ledger))) {
    return [...claims.values()].sort(byId);
  }
}

function prepare(input:RsiStepInput) {
  const {current, triage, feedback, holdout} = input;
  if (current.record.status !== 'active' || new Set(current.record.claims.map(claim => claim.id)).size !== current.record.claims.length ||
      renderSoul(current.record, current.versionNumber, current.changes).markdown !== current.markdown ||
      hash(current.markdown) !== current.record.markdownDigest) throw new Error('Invalid active SOUL');
  if (holdout.some(item => item.split !== 'holdout' || item.task !== 'taste') ||
      new Set(holdout.map(item => item.id)).size !== holdout.length ||
      new Set(holdout.map(item => item.fixtureDigest)).size !== holdout.length) throw new Error('Invalid taste holdout');
  const referenceIds = new Set(holdout.flatMap(item => item.expected.referenceIds));
  const fixtureDigests = new Set(holdout.map(item => item.fixtureDigest));
  const ledger:Parameters<typeof resolveEvidence>[1] = new Map();
  const descriptors: TasteDescriptor[] = [];
  const connections = new Set<string>();
  const coverage:Coverage = {eligible:0, sampled:0, analyzed:0, clusters:0};
  for (const source of triage) {
    if (source.job.ownerId !== current.record.ownerId) throw new Error('Triage owner mismatch');
    if (connections.has(source.job.connectionId)) throw new Error('Duplicate connection');
    connections.add(source.job.connectionId);
    const result = triageProfile(source);
    if (source.job.source === 'curated') continue;
    const counts = result.job.coverage;
    coverage.eligible = coverage.eligible === null || counts.eligible === null ? null : coverage.eligible + counts.eligible;
    coverage.sampled += counts.sampled;
    coverage.analyzed += counts.analyzed;
    for (const descriptor of result.descriptors) {
      const item = descriptor.evidence;
      if (referenceIds.has(item.id) || (item.digest && fixtureDigests.has(item.digest))) throw new Error('Taste holdout overlap');
      const key = evidenceKey(item);
      if (ledger.has(key)) throw new Error('Duplicate evidence');
      descriptors.push(descriptor);
      ledger.set(key, {evidence:item});
    }
  }
  const byFeedbackId = new Map(feedback.map(item => [item.id, item]));
  if (byFeedbackId.size !== feedback.length || feedback.some(item => item.ownerId !== current.record.ownerId)) {
    throw new Error('Invalid feedback owner or ID');
  }
  const superseded = new Set<string>(), handled = new Set<string>();
  for (const item of feedback) {
    if (!item.supersedes) continue;
    const previous = byFeedbackId.get(item.supersedes);
    if (!previous || previous.generationId !== item.generationId || previous.context !== item.context ||
        Date.parse(previous.observedAt) >= Date.parse(item.observedAt)) throw new Error('Invalid feedback supersession');
    superseded.add(previous.id);
  }
  const signals = [...feedback].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt) || byId(a, b))
    .filter(item => {
      if (superseded.has(item.id) || handled.has(item.generationId)) return false;
      handled.add(item.generationId);
      return true;
    });
  const signalEvidence = (item:Feedback):[string, {context:string; evidence:Evidence}] => [
    `signal:${item.id}`, {context:item.context,
      evidence:{kind:'signal', id:item.id, observedAt:item.observedAt, polarity:item.action === 'reject' ? 'counter' : 'support'}},
  ];
  const historicalLedger = new Map([...ledger, ...feedback.map(signalEvidence)]);
  if (current.record.claims.some(claim => !resolveEvidence(claim, historicalLedger))) throw new Error('Active SOUL evidence unavailable');
  for (const item of signals) {
    const [key, value] = signalEvidence(item);
    ledger.set(key, value);
  }
  return {coverage, descriptors:descriptors.sort(byId), signals, ledger};
}

async function compare(
  current:Claim[], candidate:Claim[], holdout:EvalCase[], provider:TasteRsiProvider,
) {
  const artifact = (claims:Claim[]):BlindArtifact => ({claims, digest:hash(JSON.stringify(claims))});
  const baseline = artifact(current), challenger = artifact(candidate);
  const evaluations: Comparison[] = [];
  let currentTotal = 0, candidateTotal = 0, points = 0, assessed = 0, abstained = 0, vetoed = 0;
  let version:string | undefined;
  for (const testCase of [...holdout].sort(byId)) {
    for (const swapped of [false, true]) {
      const artifacts:[BlindArtifact, BlindArtifact] = swapped ? [challenger, baseline] : [baseline, challenger];
      const judge = judgeResultSchema.parse(await provider.judge(structuredClone({case:testCase, artifacts})));
      const judgeVersion = JSON.stringify([judge.kind, judge.rubricVersion, judge.judgeVersion]);
      if (judge.caseId !== testCase.id || judge.artifacts.some((item, i) => item !== artifacts[i].digest) ||
          (version && judgeVersion !== version) || new Set(judge.dimensions.map(item => item.id)).size !== judge.dimensions.length) {
        throw new Error('Mismatched taste judge result');
      }
      version = judgeVersion;
      evaluations.push({caseId:testCase.id, order:swapped ? 'candidate-first' : 'current-first', judge});
      if (judge.vetoes.length) vetoed++;
      const score = (id:string) => judge.dimensions.find(item => item.id === id && item.evidenceIds.length &&
        item.evidenceIds.every(evidence => testCase.expected.referenceIds.includes(evidence)))?.score;
      const a = score('reference_adherence_A'), b = score('reference_adherence_B');
      if (judge.winner === 'abstain' || a == null || b == null) {
        abstained++;
        continue;
      }
      assessed++;
      currentTotal += swapped ? b : a;
      candidateTotal += swapped ? a : b;
      points += judge.winner === 'tie' ? 0.5 : judge.winner === (swapped ? 'A' : 'B') ? 1 : 0;
    }
  }
  const metrics:Measure = {assessed, total:evaluations.length, abstained, vetoed,
    currentAdherence:assessed ? currentTotal / (2 * assessed) : null,
    candidateAdherence:assessed ? candidateTotal / (2 * assessed) : null,
    tastePreference:assessed ? points / assessed : null};
  const reason = vetoed ? 'veto' : assessed !== evaluations.length ? 'incomplete'
    : candidateTotal > currentTotal && points > assessed / 2 ? 'improved' : 'no_improvement';
  return {metrics, evaluations, reason} as const;
}

export async function runTasteRsiStep(input:RsiStepInput, provider:TasteRsiProvider):Promise<RsiStepOutput> {
  const parsed = rsiStepInputSchema.parse(input);
  const {current, runId, createdAt, holdout} = parsed;
  const {coverage, descriptors, signals, ledger} = prepare(parsed);
  const {ownerId, ...proposerCurrent} = current.record;
  const triggerIds = signals.map(item => item.id);
  if (!triggerIds.length && (current.record.claims.length || !descriptors.length)) {
    return {current, decision:'no_proposal', reason:'empty_patch'};
  }
  const raw = await provider.propose(structuredClone({
    current:proposerCurrent, triggerIds, descriptors, feedback:signals.map(({ownerId, ...item}) => item),
  }));
  if (raw === null) return {current, decision:'no_proposal', reason:'empty_patch'};
  const validated = soulPatchProposalSchema.safeParse(raw);
  if (!validated.success || validated.data.baseVersion !== current.record.version || validated.data.review !== 'pending' ||
      validated.data.evalRunId || validated.data.candidateVersion === current.record.version ||
      JSON.stringify([...validated.data.triggerIds].sort(order)) !== JSON.stringify([...triggerIds].sort(order))) {
    return {current, decision:'no_proposal', reason:'invalid_patch'};
  }
  const proposal = validated.data;
  const claims = applyChanges(current.record.claims, proposal.changes, ledger);
  if (!claims) return {current, decision:'no_proposal', reason:'invalid_patch'};
  if (JSON.stringify(claims) === JSON.stringify(current.record.claims)) {
    return {current, decision:'no_proposal', reason:'empty_patch'};
  }
  const candidate = renderSoul({v:1, ownerId, version:proposal.candidateVersion, parent:current.record.version,
    policyVersion:current.record.policyVersion, createdAt, status:'draft', coverage, claims},
  current.versionNumber + 1, proposal.changes);
  const result = await compare(current.record.claims, candidate.record.claims, holdout, provider);
  const improved = result.reason === 'improved';
  return {current, candidate, ...result, decision:improved ? 'review_required' : 'rejected',
    proposal:{...proposal, evalRunId:runId, review:improved ? 'pending' : 'rejected'}};
}
