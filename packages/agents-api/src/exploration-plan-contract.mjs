import {validateVisualInputManifest,validateVisualReferenceSelection} from './visual-input-contract.mjs';
import {validChoice,compileVisualItems} from './exploration-visual-choice.mjs';
import {isPostFormat} from './creative-skills/format-limits.mjs';
const object=x=>Boolean(x)&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,required,optional=[])=>object(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k));
const safe=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|sk-[^\s]+/i.test(value);
const text=(value,max)=>safe(value,max)&&value.trim().length>0;

export function validateExplorationContext(context){
 if(!exact(context,['idea','offer','audience','goal','direction','offerFacts','accepted','rejected','feedback'],['postFormat','brandVoice','visualChoice'])||!safe(context.idea,4000)||!safe(context.offer,4000)||!safe(context.audience,2000)||!safe(context.goal,2000)||!safe(context.direction,2000)||!Array.isArray(context.offerFacts)||context.offerFacts.length>20)return false;
 if(context.postFormat!==undefined&&!isPostFormat(context.postFormat))return false;
 if(context.brandVoice!==undefined&&(!exact(context.brandVoice,['tone','examples','avoid'])||!['tone','examples','avoid'].every(k=>safe(context.brandVoice[k],1000))))return false;
 if(Object.hasOwn(context,'visualChoice')){
  if(!validChoice(context.visualChoice,exact,text))return false;
 }else if(!context.idea.trim()&&!context.offer.trim()&&!context.direction.trim())return false;
 if(!['accepted','rejected'].every(k=>Array.isArray(context[k])&&context[k].length<=8&&context[k].every(v=>text(v,1000))))return false;
 if(!Array.isArray(context.feedback)||context.feedback.length>8||!context.feedback.every(f=>exact(f,['action','comment','composition','contrast'])&&['selected','rejected','comment'].includes(f.action)&&['comment','composition','contrast'].every(k=>safe(f[k],1000))))return false;
 return context.offerFacts.every(f=>exact(f,['id','label','value','status'])&&text(f.id,100)&&text(f.label,100)&&safe(f.value,4000)&&['confirmed','pending','omitted'].includes(f.status))&&new Set(context.offerFacts.map(f=>f.id.toLowerCase())).size===context.offerFacts.length;
}
// A context may be checked in isolation for storage. Dispatch also needs
// the exact ordered manifest whose images the person assigned roles to.
export function validateExplorationInput(context,visualInput){
 if(!validateExplorationContext(context)||visualInput!==undefined&&!validateVisualInputManifest(visualInput))return false;
 const choice=context.visualChoice;
 if(!choice)return true;
 if(visualInput?.version!==2)return false;
 // The signed choice includes local provenance. Only originals have transport slots.
 const files=choice.sources.filter(source=>!source.description);
 return files.length===visualInput.entries.length&&files.every((source,index)=>source.id===visualInput.entries[index].id);
}
const normalize=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('pt-BR');
export function validateExplorationPlan(value,context,visualInput){
 if(!validateExplorationInput(context,visualInput))return null;
 const triaged=visualInput?.version===2;
 if(!exact(value,['version','items',...(triaged?['referenceIds']:[])])||value.version!==(triaged?2:1)||!Array.isArray(value.items)||value.items.length!==3)return null;
 if(triaged&&!validateVisualReferenceSelection(visualInput,value.referenceIds))return null;
 const choice=context.visualChoice;
 if(choice?.sources.some(source=>!source.description&&source.aspect!=='inspiration'&&!value.referenceIds.includes(source.id)))return null;
 const ordered=[];
 for(const item of value.items){
  if(!exact(item,['position','creativePrompt','composition','contrast','differenceFromOthers'])||
     ![1,2,3].includes(item.position)||ordered[item.position-1]||
     !text(item.creativePrompt,4000)||!text(item.composition,300)||!text(item.contrast,300)||!text(item.differenceFromOthers,500))return null;
  ordered[item.position-1]=item;
 }
 // Only gestures are authored per position in convergence. Other axes
 // have distinct levels assigned by the compiler, not by the planner.
 const distinct=choice?.vary==='gesture'?['differenceFromOthers']:
  choice&&choice.vary!=='explore'?[]:['creativePrompt','composition','contrast'];
 if(distinct.some(key=>new Set(ordered.map(item=>normalize(item[key]))).size!==3))return null;
 const facts=context.offerFacts.filter(f=>f.status==='confirmed').map(({label,value})=>({label,value}));
 // The block is application-owned. Structural checks cannot establish that the
 // model did not invent or contradict a fact elsewhere in free text.
 const items=choice?compileVisualItems(ordered,choice,value.referenceIds,facts):ordered.map(item=>({...item,prompt:`${item.creativePrompt}\n\nFatos declarados obrigatórios (preserve literalmente; não invente fatos):\n${facts.length?facts.map(f=>`${f.label}: ${f.value}`).join('\n'):'Nenhum fato confirmado.'}`}));
 const plan={version:triaged?2:1,items,...(triaged?{referenceIds:[...value.referenceIds]}:{})};
 if(choice?.sources.some(s=>s.description)&&!value.referenceIds.length&&
    items.some(i=>/\b(?:refer[eê]ncia|image[mn]|foto|anexo|reference|image)\s*(?:n[º°.]?\s*)?#?\s*\d+|(?:imagem|foto)\s+anexada/iu.test(i.prompt)))return null;
 return plan.items.every(item=>item.prompt.length<=8000)?plan:null;
}


/** Validate a stored completed plan, including its application-owned fact block. */
export function validateCompletedExplorationPlan(plan,context,visualInput){
 try{
  const triaged=visualInput?.version===2;
  if(!exact(plan,['version','items',...(triaged?['referenceIds']:[])])||!Array.isArray(plan.items))return false;
  const items=plan.items.map(item=>{if(!exact(item,['position','creativePrompt','composition','contrast','differenceFromOthers','prompt']))throw Error('invalid');const rest={...item};delete rest.prompt;return rest;});
  const expected=validateExplorationPlan({version:plan.version,items,...(triaged?{referenceIds:plan.referenceIds}:{})},context,visualInput);
  return Boolean(expected)&&expected.items.every((item,i)=>Object.keys(item).every(key=>item[key]===plan.items[i][key]));
 }catch{return false;}
}
