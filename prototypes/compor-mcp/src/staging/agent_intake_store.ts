import { randomUUID } from 'node:crypto';

export interface ReferenceInput {
  kind: 'link' | 'text';
  value: string;
  title?: string;
  origin?: string;
}

export interface Provenance {
  sourceClient: string;
  createdAt: string;
}

interface Hint extends Provenance {
  kind: 'hypothesis';
  method: 'sampling' | 'manual';
  text: string;
  model?: string;
}

interface Reference extends ReferenceInput, Provenance {
  referenceId: string;
  hints: Hint[];
}

type PrototypeState = 'pending' | 'declined' | 'running' | 'completed' | 'unknown';
interface Prototype {
  requestId: string;
  referenceIds: string[];
  brief: string;
  state: PrototypeState;
  draft?: { kind: 'synthetic'; brief: string; referenceIds: string[] };
}

export class AgentIntakeStore {
  private readonly references = new Map<string, Reference>();
  private readonly adds = new Map<string, { reference: Reference; fingerprint: string }>();
  private readonly prototypes = new Map<string, { prototype: Prototype; fingerprint: string }>();

  add(operationId: string, input: ReferenceInput, sampleHint: boolean, provenance: Provenance) {
    const fingerprint = JSON.stringify([input.kind, input.value, input.title, input.origin, sampleHint]);
    const prior = this.adds.get(operationId);
    if (prior) return prior.fingerprint === fingerprint ? { reference: prior.reference, created: false } : null;
    const reference = { referenceId: randomUUID(), ...input, ...provenance, hints: [] };
    this.references.set(reference.referenceId, reference);
    this.adds.set(operationId, { reference, fingerprint });
    return { reference, created: true };
  }

  addHint(referenceId: string, hint: Omit<Hint, 'kind'>) {
    const reference = this.references.get(referenceId);
    if (!reference) return null;
    const record: Hint = { kind: 'hypothesis', ...hint };
    reference.hints.push(record);
    return record;
  }

  referenceLabel(referenceId: string) {
    const reference = this.references.get(referenceId);
    return reference?.title ?? reference?.value.slice(0, 160) ?? referenceId;
  }

  list(after: string | undefined, limit: number) {
    const references = [...this.references.values()];
    const index = after ? references.findIndex(reference => reference.referenceId === after) : -1;
    if (after && index === -1) return null;
    const page = references.slice(index + 1, index + 1 + limit);
    return { references: page, nextCursor: index + 1 + limit < references.length ? page.at(-1)?.referenceId : null };
  }

  request(requestId: string, referenceIds: string[], brief: string) {
    const fingerprint = JSON.stringify([referenceIds, brief]);
    const prior = this.prototypes.get(requestId);
    if (prior) return prior.fingerprint === fingerprint ? { prototype: prior.prototype, created: false } : null;
    if (!referenceIds.every(id => this.references.has(id))) return null;
    const prototype: Prototype = { requestId, referenceIds, brief, state: 'pending' };
    this.prototypes.set(requestId, { prototype, fingerprint });
    return { prototype, created: true };
  }

  getPrototype(requestId: string) {
    return this.prototypes.get(requestId)?.prototype;
  }
}
