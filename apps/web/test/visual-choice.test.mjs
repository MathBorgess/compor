import test from 'node:test';
import assert from 'node:assert/strict';
import {createStudioState,createPost,parseStudioState} from '../lib/studio-state.ts';
import {selectScopedReference,unselectScopedReference,updatePostContext,conversationContext} from '../lib/studio-post-context.ts';
import {visualChoiceOf,setVisualChoice,undoVisualChoice,canUndoVisualChoice} from '../lib/visual-choice.ts';
import {startPostPreparation,updatePostPreparation,completePostPreparation,updateWorkflow} from '../lib/studio-workflow.ts';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const scope={userId:id(1),projectId:id(2)}, post=id(3), other=id(4);
const upload={id:id(10),name:'Foto',mime:'image/png',size:20,width:2,height:2,source:{kind:'local-upload'}};
const generated={...upload,id:id(11),source:{kind:'generated',projectId:scope.projectId,imageId:id(50),ordinal:5}};
const choice={version:3,intent:'show',textMode:'none',vary:'explore',sources:[{id:upload.id,aspect:'subject'}]};
const initial=()=>selectScopedReference(createPost(createPost(createStudioState(scope),{pieceId:post}),{pieceId:other}),upload);
const reload=state=>parseStudioState(JSON.parse(JSON.stringify(state)));

test('a decisão visual é local ao post, sobrevive à recarga e pode ser desfeita sem alterar as seleções',()=>{
  const first=setVisualChoice(initial(),post,choice);
  assert.equal(visualChoiceOf(first,other),undefined);
  assert.equal(visualChoiceOf(first,'references'),undefined);
  assert.equal(setVisualChoice(first,post,choice),first);
  const second=setVisualChoice(first,post,{...choice,intent:'process',vary:'distance'});
  const disabled=reload(setVisualChoice(second,post,undefined));
  assert.equal(visualChoiceOf(disabled,post),undefined);
  assert.equal(canUndoVisualChoice(disabled,post),true);
  const restored=undoVisualChoice(disabled,post);
  assert.equal(visualChoiceOf(restored,post).vary,'distance');
  const before=undoVisualChoice(restored,post);
  assert.deepEqual(visualChoiceOf(before,post),choice);
  const empty=undoVisualChoice(before,post);
  assert.equal(visualChoiceOf(empty,post),undefined);
  assert.equal(canUndoVisualChoice(empty,post),false);
  assert.equal(undoVisualChoice(empty,post),empty);
  assert.deepEqual(empty.references,[upload]);
  assert.deepEqual(empty.messages,[]);
});

test('a ordem do manifesto prevalece e remover uma imagem não reativa o atributo antigo ao desfazer ou escolher de novo',()=>{
  let state=setVisualChoice(initial(),post,choice);
  state=selectScopedReference(state,generated,post);
  const newSource={id:generated.id,aspect:'inspiration'};
  assert.deepEqual(visualChoiceOf(state,post).sources,[...choice.sources,newSource]);
  state=setVisualChoice(state,post,{...choice,sources:[...choice.sources,{...newSource,aspect:'gesture'}]});
  state=setVisualChoice(state,post,{...visualChoiceOf(state,post),vary:'angle'});
  state=unselectScopedReference(state,generated.id,post);
  state=selectScopedReference(reload(state),generated,post);
  assert.deepEqual(visualChoiceOf(conversationContext(state,post),post).sources,[...choice.sources,newSource]);
  assert.deepEqual(visualChoiceOf(undoVisualChoice(state,post),post).sources,[...choice.sources,newSource]);
  state=unselectScopedReference(unselectScopedReference(state,generated.id,post),upload.id,post);
  assert.equal(visualChoiceOf(state,post),undefined);
  assert.equal(canUndoVisualChoice(state,post),false);
  assert.equal(visualChoiceOf(selectScopedReference(state,upload,post),post),undefined);
});

test('aprovar exige a mensagem atual e a alteração revoga o texto em todo o histórico',()=>{
  let state=updatePostContext(initial(),post,{message:'  Inscrições até amanhã  '});
  const approved={...choice,textMode:'approved',approvedText:'Inscrições até amanhã'};
  state=setVisualChoice(state,post,approved);
  state=setVisualChoice(state,post,{...approved,vary:'light'});
  assert.deepEqual(visualChoiceOf(reload(state),post),{...approved,vary:'light'});
  state=updatePostContext(state,post,{message:'Outra mensagem'});
  assert.deepEqual(visualChoiceOf(state,post),{...choice,vary:'light'});
  state=updatePostContext(reload(state),post,{message:approved.approvedText});
  assert.deepEqual(visualChoiceOf(undoVisualChoice(state,post),post),choice);
  assert.equal(JSON.stringify(state.workflow.visualChoices).includes(approved.approvedText),false);
});

test('variar o gesto e corrigir as mãos exige uma origem fixada e permite desfazer por post',()=>{
  const proposal={...choice,intent:'process',vary:'gesture',repair:'hands'};
  const state=setVisualChoice(initial(),post,proposal);
  assert.deepEqual(visualChoiceOf(reload(state),post),proposal);
  assert.equal(visualChoiceOf(state,other),undefined);
  const changed=setVisualChoice(state,post,{...choice,intent:'process',vary:'gesture'});
  assert.equal(Object.hasOwn(visualChoiceOf(changed,post),'repair'),false);
  assert.deepEqual(visualChoiceOf(undoVisualChoice(reload(changed),post),post),proposal);
  for(const invalid of [
    {...proposal,sources:[{id:upload.id,aspect:'gesture'}]},
    {...proposal,sources:[{id:upload.id,aspect:'inspiration'}]},
    {...proposal,sources:[{id:upload.id,aspect:'inspiration'}],vary:'explore'},
    {...proposal,repair:undefined},{...proposal,repair:null},{...proposal,repair:'free text'},
  ])assert.throws(()=>setVisualChoice(state,post,invalid));
});

test('remover uma fonte fixada revoga a correção em todo o histórico mesmo ao recolocar a proposta',()=>{
  let state=selectScopedReference(initial(),generated,post);
  const refined={...choice,intent:'process',vary:'gesture',repair:'hands',
    sources:[{id:upload.id,aspect:'colors'},{id:generated.id,aspect:'subject'}]};
  state=setVisualChoice(state,post,refined);
  state=setVisualChoice(state,post,{...refined,vary:'angle'});
  state=selectScopedReference(reload(unselectScopedReference(state,generated.id,post)),generated,post);
  assert.equal(visualChoiceOf(state,post).sources[1].aspect,'inspiration');
  assert.equal(visualChoiceOf(state,post).repair,undefined);
  assert.equal(visualChoiceOf(undoVisualChoice(state,post),post).repair,undefined);
  assert.equal(JSON.stringify(state.workflow.visualChoices).includes('hands'),false);
});

test('escolhas exigem fontes da própria conversa, forma estrita e texto compatível',()=>{
  const state=selectScopedReference(initial(),generated,post);
  const full={...choice,sources:[...choice.sources,{id:generated.id,aspect:'light'}]};
  for(const invalid of [choice,{...full,sources:[]},{...full,sources:[...full.sources].reverse()},
    {...full,sources:[...choice.sources,...choice.sources]},{...full,intent:'sell'}, {...full,version:2},
    {...full,model:'manual'}, {...full,approvedText:'Não aprovado'}, {...full,textMode:'approved'},
    {...full,textMode:'approved',approvedText:'Outra mensagem'}]){
    assert.throws(()=>setVisualChoice(state,post,invalid));
  }
  assert.throws(()=>setVisualChoice(state,'references',full));
  assert.throws(()=>setVisualChoice(state,id(99),choice));
  const withLegacy=selectScopedReference(initial(),{...upload,id:id(12),source:undefined},post);
  assert.deepEqual(visualChoiceOf(setVisualChoice(withLegacy,post,choice),post),choice);
  const invalid=structuredClone(setVisualChoice(state,post,full));
  invalid.workflow.visualChoices[post][1].sources[0].aspect='inject';
  assert.throws(()=>parseStudioState(invalid));
});

test('só a passagem explícita da preparação transfere a direção atual ao novo post',()=>{
  const prep=setVisualChoice(selectScopedReference(createStudioState(scope),upload),'references',choice);
  assert.equal(visualChoiceOf(createPost(prep,{pieceId:post}),post),undefined);
  const handoff=updateWorkflow(prep,{referenceHandoff:'references'});
  const postReady=completePostPreparation(updatePostPreparation(startPostPreparation(handoff,post),{name:'Protótipo'}));
  assert.deepEqual(visualChoiceOf(reload(postReady),post),choice);
  const local=setVisualChoice(postReady,post,{...choice,vary:'distance'});
  assert.deepEqual(visualChoiceOf(local,'references'),choice);
  assert.equal(visualChoiceOf(createPost(updateWorkflow(local,{referenceHandoff:null}),{pieceId:other}),other),undefined);
});

test('sem a última fonte de convergência, a direção volta a explorar sem recuperar a hipótese antiga',()=>{
  let state=selectScopedReference(initial(),generated,post);
  const inputs={...choice,vary:'distance',sources:[...choice.sources,{id:generated.id,aspect:'inspiration'}]};
  state=setVisualChoice(state,post,inputs);
  state=unselectScopedReference(state,upload.id,post);
  assert.equal(visualChoiceOf(reload(state),post).vary,'explore');
  assert.throws(()=>setVisualChoice(state,post,{...visualChoiceOf(state,post),vary:'distance'}));
  assert.throws(()=>setVisualChoice(state,post,{...choice,vary:'light',sources:[{id:generated.id,aspect:'light'}]}));
  const multiline='Uma linha\noutra linha';
  const message=updatePostContext(state,post,{message:multiline});
  assert.throws(()=>setVisualChoice(message,post,{...visualChoiceOf(message,post),textMode:'approved',approvedText:multiline}));
});
