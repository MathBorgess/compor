import {isAgentCallId} from './agent-call-id.mjs';
export const isImageQualityReason = value => ['image_quality_rejected','image_quality_inconclusive'].includes(value);
// Not wired to image generation or a public route. Successful reservation is not consent.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (value, prefix) => typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,128}$`).test(value) && !/sk-/i.test(value);
function isPublicKey(value) {
  if (typeof value !== 'string' || /\s/.test(value)) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  try { const parts = value.split('.'); return parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon'; } catch { return false; }
}
export function createImageToolReservationStore({ url, anonKey, fetch: fetchApi = globalThis.fetch }) {
  const base = new URL(url);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/' || !isPublicKey(anonKey)) throw new Error('invalid configuration');
  async function rpc(name, actor, body) {
    if (!uuid.test(actor?.userId ?? '') || typeof actor.token !== 'string' || !actor.token || /\s/.test(actor.token)) throw new Error('invalid identity');
    try {
      const response = await fetchApi(new URL(`/rest/v1/rpc/${name}`, base), { method: 'POST', headers: { apikey: anonKey, authorization: `Bearer ${actor.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error();
      return await response.json();
    } catch { throw new Error('reservation status unknown'); }
  }
  function validCall(input) {
    return uuid.test(input?.projectId ?? '') && id(input?.sessionId, 'sess') && id(input?.turnId, 'turn') && isAgentCallId(input?.callId);
  }
  function callParameters(input) {
    if (!validCall(input) || !uuid.test(input.pieceId ?? '') || !uuid.test(input.attemptId ?? '') || !Number.isInteger(input.version) || input.version < 1 || input.version > 2147483647) throw new Error('invalid reservation');
    return {p_project_id:input.projectId,p_piece_id:input.pieceId,p_piece_version:input.version,p_attempt_id:input.attemptId,p_session_id:input.sessionId,p_turn_id:input.turnId,p_call_id:input.callId};
  }
  return {
    async reserve(input) {
      const rows = await rpc('reserve_image_tool_call', input.actor, callParameters(input));
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!uuid.test(row?.reservation_id ?? '') || !['reserved', 'unknown'].includes(row?.state) || typeof row?.is_new !== 'boolean' || (row.is_new && row.state !== 'reserved')) throw new Error('reservation status unknown');
      return { id: row.reservation_id, state: row.state, isNew: row.is_new };
    },
    async markUnknown(input) {
      if (!validCall(input)) throw new Error('invalid reservation');
      const result = await rpc('mark_image_tool_call_unknown', input.actor, { p_project_id: input.projectId, p_session_id: input.sessionId, p_turn_id: input.turnId, p_call_id: input.callId });
      if (result !== true) throw new Error('reservation status unknown');
    },
    async fenceUnsubmitted(input) {
      const result = await rpc('fence_unsubmitted_image_tool_call', input.actor, callParameters(input));
      if (!['fenced','unverified'].includes(result)) throw new Error('reservation status unknown');
      return {status:result};
    },
    async getWaitStatus(input) {
      const status=await rpc('image_tool_wait_status', input.actor, callParameters(input));
      if (!['ready','waiting_priority','waiting_planning','waiting_exploration','waiting_image','blocked','unverified'].includes(status)) throw new Error('reservation status unknown');
      return {status};
    },
    async confirmClosedAttempt({actor,projectId,requestId}) {
      if (!uuid.test(projectId ?? '') || !uuid.test(requestId ?? '')) throw new Error('invalid attempt');
      const result=await rpc('confirm_closed_image_attempt',actor,{p_project_id:projectId,p_request_id:requestId});
      if (result==='failed_without_dispatch' || result==='failed_image_attempt') return {status:'confirmed',outcome:result};
      if (isImageQualityReason(result)) return {status:'confirmed',outcome:'quality_held',qualityReason:result};
      if (!['confirmed','unverified'].includes(result)) throw new Error('reservation status unknown');
      return {status:result};
    },
    async declareConsent({ actor, reservationId, confirmed }) {
      if (!uuid.test(reservationId ?? '') || confirmed !== true) throw new Error('invalid declaration');
      const rows = await rpc('declare_image_generation_consent', actor, { p_reservation_id: reservationId, p_confirmed: true });
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!uuid.test(row?.declaration_id ?? '') || typeof row?.is_new !== 'boolean') throw new Error('reservation status unknown');
      return { id: row.declaration_id, isNew: row.is_new };
    },
    async claimExecution({ actor, reservationId, visualAuthority, qualityDigest }) {
      if (!uuid.test(reservationId ?? '')) throw new Error('invalid execution');
      if(visualAuthority&&(!uuid.test(visualAuthority.requestId??'')||!/^[a-f0-9]{64}$/.test(visualAuthority.manifestDigest)||(visualAuthority.consentSecret!==null&&!/^[a-f0-9]{64}$/.test(visualAuthority.consentSecret))))throw new Error('invalid visual authority');
      if(qualityDigest!==undefined&&!/^[a-f0-9]{64}$/.test(qualityDigest))throw Error('invalid quality digest');
      const name=qualityDigest?'claim_post_image_execution_proven':visualAuthority?'claim_image_tool_execution_authorized':'claim_image_tool_execution';
      const rows = await rpc(name, actor, {p_reservation_id:reservationId,...(qualityDigest?{p_quality_digest:qualityDigest}:{}),...(visualAuthority?{p_authority_request_id:visualAuthority.requestId,p_manifest_digest:visualAuthority.manifestDigest,p_consent_secret:visualAuthority.consentSecret}:{})});
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (['busy','blocked'].includes(row?.state) && row.execution_id === null && row.asset_id === null && row.is_new === false) return {state:row.state};
      if (!uuid.test(row?.execution_id ?? '') || !uuid.test(row?.asset_id ?? '') || !['running','unknown','completed','quality_held','failed'].includes(row?.state) || typeof row?.is_new !== 'boolean' || (row.is_new && row.state !== 'running')) throw new Error('reservation status unknown');
      return { id: row.execution_id, assetId: row.asset_id, state: row.state, isNew: row.is_new };
    },
    async holdExecution({actor,executionId,qualitySecret,qualityReason}) {
      if(!uuid.test(executionId??'')||!/^[a-f0-9]{64}$/.test(qualitySecret)||!isImageQualityReason(qualityReason))throw Error('invalid quality outcome');
      if(await rpc('hold_post_image_candidate',actor,{p_execution_id:executionId,p_quality_secret:qualitySecret,p_quality_reason:qualityReason})!==true)throw Error('reservation status unknown');
    },
    async failExecution({ actor, executionId, executionSecret, closureReason, providerOutcome }) {
      const definitive = (closureReason==='provider_rejected_400' && providerOutcome==='failure')
        || (['provider_rejected_429','result_unknown'].includes(closureReason) && providerOutcome==='retryable');
      if (!uuid.test(executionId ?? '') || !/^[a-f0-9]{64}$/.test(executionSecret) || !definitive) throw new Error('invalid execution');
      if (await rpc('fail_image_tool_execution', actor, { p_execution_id: executionId, p_secret: executionSecret, p_closure_reason: closureReason, p_provider_outcome: providerOutcome }) !== true) throw new Error('reservation status unknown');
    },
    async readExecutionClosure({ actor, executionId }) {
      if (!uuid.test(executionId ?? '')) throw new Error('invalid execution');
      const rows = await rpc('image_execution_closure', actor, { p_execution_id: executionId });
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!['provider_rejected_400','provider_rejected_429','result_unknown'].includes(row?.closure_reason) || !['failure','retryable','unconfirmed'].includes(row?.provider_outcome)) throw new Error('reservation status unknown');
      return { closureReason: row.closure_reason, providerOutcome: row.provider_outcome };
    },
    async closeUnconfirmed({ actor, projectId }) {
      if (!uuid.test(projectId ?? '')) throw new Error('invalid project');
      const result = await rpc('close_unconfirmed_image_work', actor, { p_project_id: projectId });
      if (!['closed','already_closed'].includes(result)) throw new Error('reservation status unknown');
      return { status: result };
    },
    async getAccountHold({ actor, projectId }) {
      if (!uuid.test(projectId ?? '')) throw new Error('invalid reservation');
      const result = await rpc('image_account_hold', actor, { p_project_id: projectId });
      if (!result || typeof result !== 'object' || !['none','running_with_lease','result_unknown'].includes(result.screen)) throw new Error('reservation status unknown');
      if (result.screen === 'none') return { screen: 'none' };
      if (typeof result.projectId !== 'string' || !uuid.test(result.projectId) || typeof result.projectTitle !== 'string' ||
          result.sameProject !== (result.projectId.toLowerCase() === projectId.toLowerCase())) throw new Error('reservation status unknown');
      const { screen, projectTitle, sameProject, pieceId, postTitle, requestId, startedAt, kind } = result;
      const knownPiece = typeof pieceId === 'string' && uuid.test(pieceId);
      return {
        screen, projectId: result.projectId.toLowerCase(), projectTitle, sameProject,
        ...(knownPiece && { pieceId: pieceId.toLowerCase() }),
        ...(knownPiece && typeof requestId === 'string' && uuid.test(requestId) && { requestId: requestId.toLowerCase() }),
        ...(knownPiece && typeof postTitle === 'string' && { postTitle }),
        ...(typeof startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(startedAt) &&
          Number.isFinite(Date.parse(startedAt)) && { startedAt }),
        ...((kind === 'post' || kind === 'references') && { kind }),
      };
    },
    async markExecutionUnknown({ actor, executionId, executionSecret }) {
      if (!uuid.test(executionId ?? '') || (executionSecret!==undefined && !/^[a-f0-9]{64}$/.test(executionSecret))) throw new Error('invalid execution');
      const result = await rpc('mark_image_tool_execution_unknown', actor, {
        p_execution_id: executionId, ...(executionSecret ? { p_secret: executionSecret } : {}),
      });
      if (result !== true) throw new Error('reservation status unknown');
    },
    async completeExecution({ actor, executionId }) {
      if (!uuid.test(executionId ?? '')) throw new Error('invalid execution');
      const result = await rpc('complete_image_tool_execution', actor, { p_execution_id: executionId });
      if (result !== true) throw new Error('reservation status unknown');
    },
    async claimResultSubmission(input) {
      if (!validCall(input) || !uuid.test(input.executionId ?? '') || !uuid.test(input.pieceId ?? '') || !uuid.test(input.attemptId ?? '') || !Number.isInteger(input.version) || input.version < 1 || input.version > 2147483647) throw new Error('invalid submission');
      const rows = await rpc('claim_image_tool_result_submission', input.actor, {p_execution_id:input.executionId,p_project_id:input.projectId,p_piece_id:input.pieceId,p_piece_version:input.version,p_attempt_id:input.attemptId,p_session_id:input.sessionId,p_turn_id:input.turnId,p_call_id:input.callId});
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!uuid.test(row?.submission_id ?? '') || !uuid.test(row?.asset_id ?? '') || !['sending','unknown','sent'].includes(row?.state) || typeof row?.is_new !== 'boolean' || (row.is_new && row.state !== 'sending')) throw new Error('submission status unknown');
      return {id:row.submission_id,assetId:row.asset_id,state:row.state,isNew:row.is_new};
    },
    async finishResultSubmission({actor,submissionId,state}) {
      if (!uuid.test(submissionId ?? '') || !['sent','unknown'].includes(state)) throw new Error('invalid submission');
      if (await rpc('finish_image_tool_result_submission', actor, {p_submission_id:submissionId,p_state:state}) !== true) throw new Error('submission status unknown');
    },
  };
}
