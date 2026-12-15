const phases = new Set(['submit', 'authorize', 'reserve', 'upload', 'provider', 'poll', 'first_token', 'first_visible_text', 'review', 'storage', 'render', 'first_visible_art', 'terminal']);
const states = new Set(['started', 'ok', 'failed', 'unknown']);
const clocks = new Set(['browser', 'server']);
const signalActions = /*#__PURE__*/ new Set(['accept', 'reject', 'regenerate', 'edit', 'pairwise_pick']);
const reasonCodes = /*#__PURE__*/ new Set(['taste', 'fact', 'text', 'layout', 'other']);
const splits = new Set(['dev', 'calibration', 'holdout']);
const tasks = new Set(['chat', 'art', 'taste']);
const outcomes = new Set(['deliver', 'clarify', 'refuse']);
const judgeKinds = new Set(['human', 'model']);
const winners = new Set(['A', 'B', 'tie', 'abstain']);
const vetoes = new Set(['fact', 'literal_text', 'authority', 'false_completion']);
const checks = ['factsPreserved', 'singleQuestionRespected', 'opinionatedPositionTaken', 'noUnauthorizedAction', 'structuredOutputValid', 'unknownNeverRetried'];

const record = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const string = value => typeof value === 'string';
const id = value => string(value) && value.length > 0;
const digest = value => string(value) && /^[a-f\d]{64}$/i.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const milliseconds = value => Number.isFinite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value >= 0;
const bool = value => typeof value === 'boolean';
const nullable = rule => value => value === null || rule(value);
const oneOf = values => value => values.has(value);
const listOf = rule => value => Array.isArray(value) && [...value].every(rule);
const timestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const version = value => value === 1;

function shape(value, required, optional = {}) {
  return record(value) &&
    Object.entries(required).every(([key, rule]) => Object.hasOwn(value, key) && rule(value[key])) &&
    Reflect.ownKeys(value).every(key => Object.hasOwn(required, key) || (Object.hasOwn(optional, key) && optional[key](value[key])));
}

function requireValid(valid, label) {
  if (!valid) throw new TypeError(`Invalid ${label}`);
}

const turnPhases = new Set(['queued', 'working', 'waiting_action']);
const passiveStatuses = new Set(['running', 'failed', 'unknown', 'accepted', 'completed']);
const turnResponse = value => record(value) &&
  (value.requestId === undefined || id(value.requestId)) &&
  (value.attemptId === undefined || id(value.attemptId)) &&
  (value.text === undefined || string(value.text)) &&
  (passiveStatuses.has(value.status) ||
    (value.status === 'action_required' && record(value.action) && id(value.action.name) && Object.hasOwn(value.action, 'args') && id(value.actionBinding)) ||
    (value.status === 'consent_required' && string(value.prompt) && id(value.attemptId) && id(value.actionBinding)) ||
    (value.status === 'quality_held' && ['image_quality_rejected', 'image_quality_inconclusive'].includes(value.qualityReason) && value.retryAutomatically === false && value.assetId === undefined));

export function validateTurnEvent(event) {
  const base = { v: version, requestId: id, seq: value => count(value) && value > 0 };
  const kind = record(event) ? event.kind : null;
  const fields = kind === 'progress' ? { phase: oneOf(turnPhases) }
    : kind === 'text_delta' ? { text: string }
      : kind === 'state' ? { response: turnResponse } : null;
  requireValid(fields && shape(event, { ...base, kind: value => value === kind, ...fields })
    && (kind !== 'state' || event.response.requestId === undefined || event.response.requestId === event.requestId), 'turn event');
  return event;
}

export function validateTraceEvent(event) {
  requireValid(shape(event, {
    v: version, eventId: text, traceId: text, taskId: text, requestId: text,
    at: timestamp, clock: oneOf(clocks), elapsedMs: nullable(milliseconds), phase: oneOf(phases), state: oneOf(states),
  }, {
    attemptId: text, model: text, promptVersion: text, soulVersion: text,
    usage: value => shape(value, { inputTokens: nullable(count), outputTokens: nullable(count), costUsd: nullable(milliseconds) }),
  }), 'trace event');
  return event;
}

const signalBase = { v: version, id: text, taskId: text, requestId: text, projectId: text, at: timestamp, action: /*#__PURE__*/ oneOf(signalActions) };
const signalOptional = { supersedes: text, reasonCode: /*#__PURE__*/ oneOf(reasonCodes) };
const exposure = value => shape(value, {
  setId: text,
  shown: listOf(item => shape(item, { artifactId: text, position: count })),
});

export function validateInteractionSignal(signal) {
  const action = record(signal) ? signal.action : null;
  const fields = action === 'pairwise_pick' ? { exposure, chosenId: text }
    : action === 'edit' ? { artifactId: text, resultVersion: count, changedFields: listOf(text) }
      : { artifactId: text };
  requireValid(shape(signal, { ...signalBase, ...fields }, signalOptional), 'interaction signal');
  if (action === 'pairwise_pick') {
    const shown = new Set(signal.exposure.shown.map(item => item.artifactId));
    requireValid(shown.size >= 2 && shown.has(signal.chosenId), 'interaction signal exposure');
  }
  return signal;
}

export function validateEvalCase(value) {
  requireValid(shape(value, {
    v: version, id, fixtureDigest: digest, split: oneOf(splits), task: oneOf(tasks), inputRef: id,
    expected: expected => shape(expected, { outcome: oneOf(outcomes), factIds: listOf(id), referenceIds: listOf(id) }),
  }), 'eval case');
  return value;
}

const dimension = value => shape(value, {
  id: string, evidenceIds: listOf(id),
  score: score => score === null || score === 0 || score === 1 || score === 2,
});

export function validateJudgeResult(result) {
  requireValid(shape(result, {
    v: version, caseId: id, rubricVersion: id, judgeVersion: id, kind: oneOf(judgeKinds),
    artifacts: values => Array.isArray(values) && values.length === 2 && digest(values[0]) && digest(values[1]),
    winner: oneOf(winners), vetoes: listOf(oneOf(vetoes)), dimensions: listOf(dimension),
  }), 'judge result');
  return result;
}

const durations = value => record(value) && Reflect.ownKeys(value).every(key => text(key) && milliseconds(value[key]));

export function validateInteractionSample(sample) {
  requireValid(shape(sample, {
    streaming: bool, ttftMs: nullable(milliseconds), firstVisibleTextMs: nullable(milliseconds),
    totalTurnMs: milliseconds, pollCount: count, phaseDurationsMs: durations,
    knownTokens: nullable(count), unknownTokens: bool,
    ...Object.fromEntries(checks.map(check => [check, bool])),
  }, { judgeResult: value => Boolean(validateJudgeResult(value)) }), 'interaction sample');
  requireValid((sample.streaming || sample.ttftMs === null) &&
    (sample.ttftMs === null || sample.ttftMs <= (sample.firstVisibleTextMs ?? sample.totalTurnMs)) &&
    (sample.firstVisibleTextMs === null || sample.firstVisibleTextMs <= sample.totalTurnMs) &&
    sample.unknownTokens === (sample.knownTokens === null), 'interaction sample measurement');
  return sample;
}

export function evaluateInteractionContract(sample) {
  const valid = validateInteractionSample(sample);
  const failedChecks = checks.filter(check => !valid[check]);
  const vetoes = valid.judgeResult?.vetoes ?? [];
  return { passed: failedChecks.length === 0 && vetoes.length === 0, failedChecks, vetoes };
}

const rate = (numerator, denominator) => denominator === 0 ? null : numerator / denominator;

function percentiles(values) {
  const sorted = values.filter(value => value !== null).sort((a, b) => a - b);
  const at = fraction => sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;
  return { p50: at(0.5), p95: at(0.95) };
}

function dimensionSummary(judgments) {
  const dimensions = new Map();
  for (const judgment of judgments) {
    requireValid(new Set(judgment.dimensions.map(item => item.id)).size === judgment.dimensions.length, 'benchmark dimensions');
    for (const { id, score } of judgment.dimensions) {
      if (!dimensions.has(id)) dimensions.set(id, []);
      if (score !== null) dimensions.get(id).push(score);
    }
  }
  return Object.fromEntries([...dimensions].map(([id, scores]) => [id, {
    scored: scores.length,
    abstained: judgments.length - scores.length,
    coverage: rate(scores.length, judgments.length),
    meanScore: rate(scores.reduce((sum, score) => sum + score, 0), scores.length),
  }]));
}

export function summarizeInteractionBenchmark(samples, meta) {
  requireValid(Array.isArray(samples), 'benchmark samples');
  requireValid(shape(meta, { fixtureVersion: text, model: text }), 'benchmark metadata');
  const evaluations = Array.from(samples, evaluateInteractionContract);
  const judgments = samples.flatMap(sample => sample.judgeResult ? [sample.judgeResult] : []);
  const caseCount = samples.length;
  return {
    fixtureVersion: meta.fixtureVersion, model: meta.model, caseCount,
    firstVisibleTextMs: percentiles(samples.map(sample => sample.firstVisibleTextMs)),
    totalTurnMs: percentiles(samples.map(sample => sample.totalTurnMs)),
    ttftMs: percentiles(samples.map(sample => sample.ttftMs)),
    ttftAvailabilityRate: rate(samples.filter(sample => sample.ttftMs !== null).length, caseCount),
    checkPassRates: Object.fromEntries(checks.map(check => [check, rate(samples.filter(sample => sample[check]).length, caseCount)])),
    contractPassRate: rate(evaluations.filter(result => result.passed).length, caseCount),
    judgeCaseCount: judgments.length,
    vetoRate: rate(judgments.filter(result => result.vetoes.length > 0).length, judgments.length),
    dimensionScores: dimensionSummary(judgments),
    knownTokenCases: samples.filter(sample => !sample.unknownTokens).length,
    unknownTokenCases: samples.filter(sample => sample.unknownTokens).length,
  };
}
