import * as z from './schema.ts';
import {criterionChoice} from './studio-direction.ts';
import type {StudioState} from './studio-domain.ts';
import {generatedSignalsSchema} from './generated-feedback-contract.ts';

const gateSchema=z.object({status:z.enum(['active','awaiting_feedback'])});

export async function readExplorationGate(projectId:string, signal?:AbortSignal) {
  const response=await fetch('/api/studio/explorations/status',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId}),signal,
  });
  if(!response.ok)throw Error('gate_unavailable');
  return gateSchema.parse(await response.json()).status;
}

/** Only generated images inform new plans. Legacy Pinterest signals remain in the profile. */
export async function readExplorationSignals(projectId:string, conversationId:string, fetchApi:typeof fetch, signal?:AbortSignal) {
  async function read(scope:'account'|'project') {
    const response=await fetchApi('/api/studio/explorations/signals',{method:'POST',headers:{'content-type':'application/json'},signal,
      body:JSON.stringify({projectId,scope,...(scope==='project'?{pieceId:conversationId}:{})}),
    });
    if(!response.ok)throw Error('feedback_unavailable');
    return generatedSignalsSchema.parse(await response.json()).signals;
  }
  if(conversationId==='references')return read('account');
  return (await Promise.all([read('account'),read('project')])).flat();
}

export function planningCriteria(direction:StudioState['direction']) {
  const statements=(decision:'accept'|'reject')=>direction.criteria
    .filter(item=>criterionChoice(direction,item.id)===decision).slice(0,4).map(item=>item.statement.slice(0,160));
  return {accepted:statements('accept'),rejected:statements('reject')};
}
