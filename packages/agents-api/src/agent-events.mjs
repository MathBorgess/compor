const MAX_STREAM = 1024 * 1024;

export async function readAgentEvents(stream, stopForAction, onSession, { expectedSession, onDelta, onWorking, onAction, stopAtTerminal, priorTurnId } = {}) {
  if (!stream) throw new Error('missing stream');
  const reader = stream.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', size = 0, sessionId = expectedSession ?? null, created = false, completed = false, rootTurnId = null, terminal = false;
  const parts = new Map();
  async function processBlock(block) {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return false;
    const event = JSON.parse(data);
    if (event.type === 'agent.session.created') {
      if (created || (sessionId && event.session?.id !== sessionId) || typeof event.session?.id !== 'string' || !/^sess_[A-Za-z0-9_-]{1,128}$/.test(event.session.id)) throw new Error('invalid session');
      created = true;
      sessionId = event.session.id;
      if (onSession) await onSession(sessionId);
    }
    if (event.type === 'agent.session.requires_action' && stopForAction) {
      if (!sessionId || event.session?.id !== sessionId) throw new Error('invalid action event');
      onAction?.();
      return 'action';
    }
    if (event.session_id != null && sessionId && event.session_id !== sessionId) throw new Error('invalid event session');
    const turnId = typeof event.turn_id === 'string' ? event.turn_id : null;
    if (sessionId && (event.type === 'agent.session.in_progress' || event.type === 'agent.session.turn.in_progress')) {
      const eventSession = event.session?.id ?? event.turn?.session_id;
      const activeTurn = event.turn?.id ?? turnId;
      if (eventSession != null && eventSession !== sessionId) throw new Error('invalid event session');
      if ((activeTurn == null || activeTurn !== priorTurnId) && event.turn?.subagent_id == null) onWorking?.();
    }
    const part = JSON.stringify([turnId, event.item_id ?? '', event.output_index ?? 0, event.content_index ?? 0]);
    if (event.type === 'agent.session.turn.output_text.delta' && typeof event.delta === 'string') {
      parts.set(part, {turnId, text:(parts.get(part)?.text ?? '') + event.delta});
      if (sessionId) onDelta?.(event.delta, turnId);
    }
    if (event.type === 'agent.session.turn.output_text.done' && typeof event.text === 'string') parts.set(part, {turnId, text:event.text});
    const root = event.turn && event.turn.subagent_id === null && typeof event.turn.id === 'string' && event.turn.id.length > 0 && event.turn.id.length <= 256 && event.turn.id !== priorTurnId;
    if (event.type === 'agent.session.turn.completed' && root) {
      if (rootTurnId && rootTurnId !== event.turn.id) throw new Error('multiple root turns');
      rootTurnId = event.turn.id; completed = true; terminal = true;
    }
    if (((event.type === 'agent.session.turn.failed' || event.type === 'agent.session.turn.cancelled') && root) || event.type === 'agent.session.failed') {completed = false; terminal = true;}
    return stopAtTerminal && terminal ? 'terminal' : false;
  }
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) { buffer += decoder.decode(); break; }
      size += value.byteLength; if (size > MAX_STREAM) throw new Error('stream too large');
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const stop = await processBlock(block);
        if (stop === 'action') return { action: true, sessionId };
        if (stop === 'terminal') return { action: false, sessionId, terminal, completed, rootTurnId };
      }
    }
    if (buffer.trim() && await processBlock(buffer) === 'action') return { action: true, sessionId };
    return { action: false, sessionId, completed, terminal, rootTurnId, output: [...parts.values()].filter(part => rootTurnId && part.turnId === rootTurnId).map(part => part.text).join('') };
  } finally {
    // Some transports never settle cancel(); initiate it without blocking the action.
    try { Promise.resolve(reader.cancel()).catch(() => {}); } catch { /* Cleanup is best-effort. */ }
    try { reader.releaseLock(); } catch { /* No pending reads should remain. */ }
  }
}
