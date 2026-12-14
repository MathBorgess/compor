import assert from 'node:assert/strict';
import test from 'node:test';
import {projectPostItems} from '../studio/project-post-items.ts';

const draft=(pieceId,baseVersion,headline)=>({pieceId,baseVersion,content:{headline},dirty:false});
const saved=(piece_id,version,headline,status='unapproved')=>({piece_id,version,content:{headline},metadata:{approval:{status}}});
const post=(pieceId,name,deleted=false)=>({pieceId,name,deleted});
const turn=(pieceId,status)=>({context:{pieceId},status});

test('o catálogo mantém a ordem, os desempates, os nomes e os estados dos cartões',()=>{
  const state={
    workflow:{referencePieceId:'reference',selections:{selected:2,fallback:99}},
    posts:{selected:{name:'Nome local'},hidden:{deleted:true},preparing:{prepared:false}},
    drafts:[
      draft('reference',0,'Referências'),draft('selected',2,'Selecionado'),draft('fallback',1,'Primeiro'),
      {...draft('selected',2,'Empate posterior'),dirty:true},draft('selected',3,'Último, não selecionado'),
      draft('fallback',4,'Último'),draft('preparing',1,'Preparação'),draft('hidden',0,'Oculto'),
      draft('deleted',0,'Excluído no servidor'),
    ],
    adjustments:[turn('selected','completed'),turn('fallback','failed'),turn('selected','pending')],
  };
  const versions=[
    saved('saved',1,'Mais antigo'),saved('selected',1,'Remoto'),saved('saved',3,'Primeiro empate'),
    saved('saved',3,'Segundo empate','approved'),saved('hidden',2,'Oculto'),
    saved('approved',3,'Pronto','approved'),
  ];
  const posts=[
    post('selected','Nome remoto'),post('fallback',''),post('fallback','Nome posterior'),
    post('deleted','Visível'),post('deleted','Excluído',true),post('remote','Nome do servidor'),
    post('remote','Outro nome'),post('unnamed',''),
  ];
  const previews=[];
  const items=projectPostItems(state,versions,posts,(id,version)=>{
    previews.push([id,version]);
    return id==='fallback';
  });

  assert.deepEqual(items,[
    {id:'selected',name:'Nome local',pending:true,status:'saved',statusLabel:'Salvo · v2 (1 versão salva)',thumbVersion:2,prepared:true},
    {id:'fallback',name:'Último',pending:false,status:'draft',statusLabel:'Em criação neste navegador',thumbVersion:4,prepared:true},
    {id:'preparing',name:'Preparação',pending:false,status:'draft',statusLabel:'Preparação em andamento',thumbVersion:1,prepared:false},
    {id:'saved',name:'Primeiro empate',pending:false,status:'saved',statusLabel:'Salvo · v3 (3 versões salvas)',thumbVersion:3,prepared:true},
    {id:'approved',name:'Pronto',pending:false,status:'approved',statusLabel:'★ Pronto para postar',thumbVersion:3,prepared:true},
    {id:'remote',name:'Nome do servidor',pending:false,status:'draft',statusLabel:'Em criação neste navegador',thumbVersion:0,prepared:true},
    {id:'unnamed',name:'Post 7',pending:false,status:'draft',statusLabel:'Em criação neste navegador',thumbVersion:0,prepared:true},
  ]);
  assert.deepEqual(previews,[['selected',2],['fallback',4],['saved',3],['approved',3],['remote',0],['unnamed',0]]);
});
