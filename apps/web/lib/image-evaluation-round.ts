import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {ImageEvaluationResult} from '@compor/images-api/evaluation';
import type {Actor} from './agent-auth.ts';
import type {EvaluationReceipt} from './image-model-evaluation.ts';

const microUsd=z.int().positive().max(3_000_000);
const sha256=z.string().regex(/^[0-9a-f]{64}$/);
const approval=z.strictObject({
  userId:z.uuid(),projectId:z.uuid(),controlDigest:sha256,
  control:z.strictObject({
    model:z.literal('gpt-image-2.6-flare'),status:z.literal('completed'),
    imageId:z.uuid(),reviewed:z.literal(true),maxMicroUsd:microUsd,
  }),
  trials:z.array(z.strictObject({
    profile:z.enum(['muse','flux','seedream','gemini']),requestId:z.uuid(),
    digest:sha256,maxMicroUsd:microUsd,
  })).min(1).max(4),
});
const hash=(data:string)=>createHash('sha256').update(data).digest('hex');
const privateFile={mode:0o600,flag:'wx',flush:true} as const;
type VerifiedApproval=(actor:Actor,receipt:EvaluationReceipt)=>Promise<unknown>;

/**
 * One offline comparison on one trusted host. The directory is a fixed,
 * persistent path for the entire authorization. Never derive it from a request.
 * loadApproval must check fresh server-side receipts, prices and consent.
 * Neither approval nor a cost estimate can come from the browser.
 */
export function privateEvaluationRound(directory:string,loadApproval:VerifiedApproval) {
  if(!isAbsolute(directory))throw Error('private_directory_required');
  const file=(name:string)=>join(directory,name);
  const pending=new Map<EvaluationReceipt,{index:number;limit:number;fingerprint:string;started:number}>();
  async function reserveTrial(actor:Actor,receipt:EvaluationReceipt){
    const parsed=approval.safeParse(await loadApproval(actor,receipt));
    if(!parsed.success)return false;
    const grant=parsed.data;
    const trials=grant.trials;
    if(grant.userId!==actor.userId||grant.projectId!==receipt.projectId||grant.controlDigest!==receipt.controlDigest||
      new Set(trials.map(t=>t.requestId)).size!==trials.length||new Set(trials.map(t=>t.profile)).size!==trials.length||
      trials.reduce((sum,t)=>sum+t.maxMicroUsd,grant.control.maxMicroUsd)>3_000_000)return false;
    const index=trials.findIndex(t=>t.requestId===receipt.requestId&&t.profile===receipt.profile&&t.digest===receipt.digest);
    if(index<0)return false;
    try{
      // First claim creates the round exactly once. Later claims require a
      // terminal success for the preceding slot under the identical grant.
      const fingerprint=hash(JSON.stringify(grant));
      if(index===0){
        await mkdir(directory,{mode:0o700});
        await writeFile(file('approval.json'),JSON.stringify(grant),privateFile);
      }else if(hash(await readFile(file('approval.json'),'utf8'))!==fingerprint||
        await readFile(file((index-1)+'.complete'),'utf8')!==fingerprint)return false;
      const limit=trials[index].maxMicroUsd;
      await writeFile(file(index+'.claim'),JSON.stringify({receipt,limit,fingerprint}),privateFile);
      pending.set(receipt,{index,limit,fingerprint,started:performance.now()});
      return true;
    }catch{return false;}
  }
  async function finishTrial(receipt:EvaluationReceipt,result:ImageEvaluationResult){
    const slot=pending.get(receipt);
    if(!slot)throw Error('missing_reservation');
    pending.delete(receipt);
    const {index,limit,fingerprint,started}=slot;
    const elapsedMs=Math.round(performance.now()-started);
    const completed=result.status==='completed';
    if(completed){
      if(result.model!==receipt.model||result.provider!==receipt.provider||result.profile!==receipt.profile)throw Error('unexpected_provider');
      await writeFile(file(index+'.png'),Buffer.from(result.imageBase64,'base64'),privateFile);
    }
    const usage=completed?result.usage:null;
    await writeFile(file(index+'.json'),JSON.stringify({status:result.status,usage,elapsedMs}),privateFile);
    // Unknown billing retains the full, independently verified ceiling.
    // A reported overrun or a missing result blocks every subsequent claim.
    if(completed&&(usage?.costUsd==null||usage.costUsd*1_000_000<=limit)){
      await writeFile(file(index+'.complete'),fingerprint,privateFile);
    }
  }
  return {reserveTrial,finishTrial};
}
