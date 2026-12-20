"use client";

import type {VisualChoice} from '../lib/visual-choice';
import styles from './visual-choice-panel.module.css';

type Source = VisualChoice['sources'][number];
type Props = {
  images: {id:string; name:string; url?:string; product:boolean}[];
  message:string;
  choice?:VisualChoice;
  disabled:boolean;
  canUndo:boolean;
  onChange:(choice?:VisualChoice)=>void;
  onUndo:()=>void;
};
const intents = {show:'Mostrar o produto',process:'Mostrar o processo',invite:'Convidar'};
const aspects = {subject:'Produto ou pessoa',gesture:'Gesto',colors:'Cores',composition:'Composição',light:'Luz',inspiration:'Só inspiração'};
const axes = {explore:'Explorar ideias',distance:'Distância',angle:'Ângulo',light:'Luz',gesture:'Gesto'};
const levels = {explore:'Três cenas diferentes',distance:'Do detalhe ao plano aberto',angle:'De frente, três quartos e perfil',light:'Luz frontal, lateral e contraluz',gesture:'Três gestos na mesma cena'};
const keys = <T extends object,>(options:T)=>Object.keys(options) as (keyof T)[];

export default function VisualChoicePanel({images,message,choice,disabled,canUndo,onChange,onUndo}:Props) {
  const copy=message.trim();
  const initialSources:Source[]=images.map(({id,product})=>({id,aspect:product?'subject':'inspiration'}));
  const sources=choice?.sources??initialSources;
  const kept=sources.flatMap(({aspect},i)=>aspect==='inspiration'?[]:[aspects[aspect]+' da referência '+(i+1)]);
  function selectAspect(index:number,aspect:Source['aspect']){
    if(!choice)return;
    const next=sources.map((entry,i)=>index===i?{...entry,aspect}:entry);
    const updated={...choice,sources:next};
    if(aspect==='inspiration')delete updated.repair;
    if(choice.vary===aspect||next.every(s=>s.aspect==='inspiration'))updated.vary='explore';
    onChange(updated);
  }
  return <fieldset className={styles.panel} disabled={disabled}>
    <legend>O que a imagem deve fazer?</legend>
    <div className={styles.row}>
      {keys(intents).map(intent=><button key={intent} type="button" aria-pressed={choice?.intent===intent}
        onClick={()=>onChange(choice?{...choice,intent}:{version:3,intent,textMode:'none',vary:'explore',sources})}>{intents[intent]}</button>)}
    </div>
    {choice&&<>
      <strong>O que manter de cada referência?</strong>
      <div className={styles.sources}>
        {images.map(({id,name,url},index)=><label key={id}>
          {url&&<img alt="" src={url}/>}
          <span><small>{index+1} · {name}</small>
            <select aria-label={`Manter da referência ${index+1}`} value={sources[index]?.aspect}
              onChange={event=>selectAspect(index,event.target.value as Source['aspect'])}>
              {keys(aspects).map(aspect=><option key={aspect} value={aspect}>{aspects[aspect]}</option>)}
            </select>
          </span>
        </label>)}
      </div>
      {copy&&copy.length<=500&&!/[\r\n\u2028\u2029]/.test(copy)&&<label className={styles.copy}>
        <input type="checkbox" checked={choice.textMode==='approved'} onChange={event=>{
          if(event.target.checked)onChange({...choice,textMode:'approved',approvedText:copy});
          else {
            const next={...choice,textMode:'none' as const};
            delete next.approvedText;
            onChange(next);
          }
        }}/>Usar na arte a frase “{copy}”
      </label>}
      {kept.length>0&&<>
        <strong>O que variar entre as três propostas?</strong>
        <div className={styles.row}>
          {keys(axes).map(vary=><button key={vary} type="button" aria-pressed={choice.vary===vary}
            disabled={sources.some(s=>s.aspect===vary)}
            onClick={()=>onChange({...choice,vary})}>{axes[vary]}</button>)}
        </div>
        <label className={styles.copy}>
          <input type="checkbox" checked={choice.repair==='hands'} onChange={event=>{
            const next={...choice};
            if(event.target.checked)next.repair='hands';
            else delete next.repair;
            onChange(next);
          }}/>Corrigir as mãos
        </label>
      </>}
      <p aria-live="polite">{intents[choice.intent]}. {kept.length?kept.join(' · ')+'.':'As imagens servem de inspiração.'} {levels[choice.vary]}. {choice.repair&&'Corrigir as mãos. '}{choice.textMode==='none'?'Sem texto de campanha.':'Somente a frase escolhida.'}</p>
    </>}
    {(canUndo||choice)&&<div className={styles.row}>
      {canUndo&&<button type="button" onClick={onUndo}>Desfazer escolha</button>}
      {choice&&<button type="button" onClick={()=>onChange()}>Limpar direção</button>}
    </div>}
  </fieldset>;
}
