import {createReferenceAuthorityClient} from './reference-authority-client.ts';
import {registerReferenceAuthorityInvalidator} from './reference-authority-invalidation.ts';

type Consent={userId:string;consentId:string;capability:string};
type Withdrawal={userId:string;consentId:string;status:'withdrawing'|'unknown'|'active'|'revoked'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let current:Consent|null=null,epoch=0;
let withdrawal:Withdrawal|null=null;
let pendingGrant:{userId:string;epoch:number;promise:Promise<Consent>}|null=null;
/** Only the current loaded tab holds the capability; a new request can obtain fresh authority after reload. */
export function readReferenceAuthorityConsent(userId:string):Consent|null{return current?.userId===userId?{...current}:null;}
export function readReferenceAuthorityWithdrawal(userId:string):Withdrawal|null{return withdrawal?.userId===userId?{...withdrawal}:null;}
export function clearReferenceAuthorityConsent(){epoch++;current=null;withdrawal=null;}
registerReferenceAuthorityInvalidator(clearReferenceAuthorityConsent);
/** Issue one capability for a new authorized request. */
export async function grantReferenceAuthorityConsent(userId:string,client=createReferenceAuthorityClient(),isCurrent:()=>boolean=()=>true){
 if(!uuid.test(userId)||!isCurrent())throw Error('reference_authority_invalid_user');
 if(withdrawal?.userId===userId&&withdrawal.status!=='revoked')throw Error('reference_authority_withdrawal_unconfirmed');
 const attempt=++epoch,consentId=crypto.randomUUID(),result=await client.grant(consentId);
 if(attempt!==epoch||!isCurrent()||result.status!=='granted')throw Error('reference_authority_unconfirmed');
 current={userId,consentId,capability:result.capability};withdrawal=null;
 return {...current};
}

/** A new user-initiated request with selected pins acquires or reuses tab authority. */
export async function ensureReferenceAuthorityConsent(userId:string,isCurrent:()=>boolean,client=createReferenceAuthorityClient()):Promise<Consent>{
 if(!isCurrent())throw Error('reference_authority_scope_changed');
 const existing=readReferenceAuthorityConsent(userId);
 if(existing)return existing;
 let pending=pendingGrant;
 if(pending?.userId!==userId||pending.epoch!==epoch){
  const promise=grantReferenceAuthorityConsent(userId,client,isCurrent);
  pending={userId,epoch,promise};
  pendingGrant=pending;
 }
 try{
  const granted=await pending.promise;
  if(!isCurrent()||pending.epoch!==epoch)throw Error('reference_authority_scope_changed');
  return granted;
 }finally{if(pendingGrant===pending)pendingGrant=null;}
}

/** Discard the capability synchronously; a lost response never restores it. */
export async function withdrawReferenceAuthorityConsent(userId:string,client=createReferenceAuthorityClient()){
 const consentId=current?.userId===userId?current.consentId:withdrawal?.userId===userId?withdrawal.consentId:null;
 if(!consentId||withdrawal?.userId===userId&&withdrawal.status==='withdrawing')throw Error('reference_authority_withdrawal_unavailable');
 const attempt=++epoch,record:Withdrawal={userId,consentId,status:'withdrawing'};
 current=null;withdrawal=record;
 try{
  const result=await client.revoke(consentId);
  if(attempt!==epoch||withdrawal!==record)throw Error('reference_authority_scope_changed');
  if(result.status!=='revoked'||result.consentId!==consentId)throw Error('reference_authority_unconfirmed');
  withdrawal={...record,status:'revoked'};return {...withdrawal};
 }catch(error){if(attempt===epoch&&withdrawal===record){withdrawal={...record,status:'unknown'};}throw error;}
}

/** An explicit state query only; active/absent cannot reconstruct permission. */
export async function inspectReferenceAuthorityWithdrawal(userId:string,client=createReferenceAuthorityClient()){
 const record=withdrawal,attempt=epoch;
 if(!record||record.userId!==userId||record.status==='withdrawing')throw Error('reference_authority_withdrawal_unavailable');
 try{
  const result=await client.consentState(record.consentId);
  if(attempt!==epoch||withdrawal!==record)throw Error('reference_authority_scope_changed');
  if(result.consentId!==record.consentId||!['active','revoked','absent'].includes(result.state))throw Error('reference_authority_unconfirmed');
  withdrawal={...record,status:result.state==='absent'?'unknown':result.state};return {...withdrawal};
 }catch(error){if(attempt===epoch&&withdrawal===record){withdrawal={...record,status:'unknown'};}throw error;}
}
