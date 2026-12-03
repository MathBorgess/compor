export type ActiveStudioImageHold = {
  screen: 'running_with_lease' | 'result_unknown';
  projectId: string;
  projectTitle: string;
  sameProject: boolean;
  pieceId?: string;
  postTitle?: string;
  requestId?: string;
  startedAt?: string;
  kind?: 'post' | 'references';
};
export type StudioImageHold = { screen: 'none' } | ActiveStudioImageHold;
export type StudioAttemptOrigin = { projectId: string; pieceId: string | null };
export type PostAttemptInspection = 'running' | 'action_required' | 'completed' | 'failed' | 'quality_held' | 'unknown' | 'unavailable';
export type StudioPostRecovery = { inspect: (requestId: string) => Promise<PostAttemptInspection> };

const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export async function readStudioImageHold(projectId: string, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<StudioImageHold | null> {
  if (!uuid(projectId)) return null;
  try {
    const timeout = AbortSignal.timeout(5000);
    const response = await fetchImpl('/api/agent/image/hold', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('screen' in body)) return null;
    if (body.screen === 'none') return { screen: 'none' };
    if ((body.screen !== 'running_with_lease' && body.screen !== 'result_unknown') ||
        !('projectId' in body) || !uuid(body.projectId) ||
        !('projectTitle' in body) || typeof body.projectTitle !== 'string' ||
        !('sameProject' in body) || body.sameProject !== (body.projectId.toLowerCase() === projectId.toLowerCase())) return null;
    const pieceId = 'pieceId' in body && uuid(body.pieceId) ? body.pieceId.toLowerCase() : undefined;
    return {
      screen: body.screen, projectId: body.projectId.toLowerCase(), projectTitle: body.projectTitle, sameProject: body.sameProject,
      ...(pieceId && { pieceId }),
      ...(pieceId && 'requestId' in body && uuid(body.requestId) && { requestId: body.requestId.toLowerCase() }),
      ...(pieceId && 'postTitle' in body && typeof body.postTitle === 'string' && { postTitle: body.postTitle }),
      ...('startedAt' in body && typeof body.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(body.startedAt) &&
        Number.isFinite(Date.parse(body.startedAt)) && { startedAt: body.startedAt }),
      ...('kind' in body && (body.kind === 'post' || body.kind === 'references') && { kind: body.kind }),
    };
  } catch {
    return null;
  }
}
