"use client";
import StudioIcon from "./studio-icon";

import {type FormEvent,useEffect,useId,useRef,useState} from 'react';
import {useProjectNameDisclosure} from './project-name-tooltip';

type Action = {
  id:'posts'|'project'|'post'|'review'|'save'|'delete';
  label:string;
  onClick:()=>void;
  disabled?:boolean;
  current?:boolean;
};
export default function StudioNavigation({actions,projectTitle='',onRenameProject,locked=false}:{actions:Action[];locked?:boolean;projectTitle?:string;onRenameProject?:(title:string)=>boolean|void|Promise<boolean|void>}) {
  const [expanded,setExpanded]=useState(false);
  const [editing,setEditing]=useState(false),[draftTitle,setDraftTitle]=useState(projectTitle);
  const [renaming,setRenaming]=useState(false),renameLock=useRef(false);
  const renameId=useId();
  useEffect(()=>{if(!expanded)setEditing(false);},[expanded]);
  const id=useId(),root=useRef<HTMLElement>(null),toggle=useRef<HTMLButtonElement>(null);
  const projectName=useProjectNameDisclosure(projectTitle,{escapeHandledByParent:expanded});
  useEffect(()=>{
    const compact=window.matchMedia('(max-width:800px)');
    const collapse=()=>{if(compact.matches)setExpanded(false);};
    compact.addEventListener('change',collapse);
    return()=>compact.removeEventListener('change',collapse);
  },[]);
  useEffect(()=>{
    if(!expanded)return;
    function outside(event:Event){if(window.matchMedia('(max-width:800px)').matches&&!root.current?.contains(event.target as Node))setExpanded(false);}
    document.addEventListener('pointerdown',outside);
    document.addEventListener('focusin',outside);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
  },[expanded]);
  async function submitRename(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const title=draftTitle.trim();
    if(!onRenameProject||!title||renameLock.current)return;
    renameLock.current=true;
    setRenaming(true);
    try{
      if(await onRenameProject(title)!==false)setEditing(false);
    }finally{
      renameLock.current=false;
      setRenaming(false);
    }
  }
  const renderAction=(action:Action)=><button key={action.id} type="button" aria-label={action.label} title={action.label} aria-current={action.current?'page':undefined} disabled={action.disabled} className={action.id==='save'?'studio-navigation-save':undefined} onClick={()=>{action.onClick();if(window.matchMedia('(max-width:800px)').matches)setExpanded(false);}}>
    <StudioIcon name={action.id}/><span>{action.label}</span>
  </button>;
  return <aside className="studio-navigation-shell" inert={locked} data-expanded={expanded}>
    <nav ref={root} className="studio-navigation" aria-label="Menu do projeto" onKeyDown={event=>{if(event.key==='Escape'&&expanded){event.preventDefault();setExpanded(false);toggle.current?.focus();}}}>
      <button ref={toggle} type="button" className="studio-navigation-toggle" aria-label={expanded?'Recolher menu':'Expandir menu'} title={expanded?'Recolher menu':'Expandir menu'} aria-expanded={expanded} aria-controls={id} onClick={()=>setExpanded(value=>!value)}>
        <StudioIcon name="menu"/><span>Menu do projeto</span>
      </button>
      {/* Linha fixa do projeto: o lápis fica na coluna de ícones nos dois estados; aberto, mostra o nome ao lado. */}
      {projectTitle ? editing&&expanded&&onRenameProject ? <form className="studio-navigation-project" onSubmit={submitRename}>
          <StudioIcon name="rename"/>
          <label htmlFor={renameId} className="studio-visually-hidden">Renomear</label>
          <input id={renameId} value={draftTitle} maxLength={200} autoFocus onChange={event=>setDraftTitle(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setEditing(false);}}}/>
          <button type="submit" className="studio-rename-save" aria-label="Salvar nome" title="Salvar nome" disabled={renaming||!draftTitle.trim()}><StudioIcon name="check"/></button>
        </form> : <button {...projectName.handlers()} type="button" className="studio-navigation-project" aria-label={onRenameProject?`Renomear projeto ${projectTitle}`:projectTitle} title={projectTitle} disabled={!onRenameProject} onClick={()=>{setDraftTitle(projectTitle);setExpanded(true);setEditing(true);}}>
          <StudioIcon name="rename"/><span><small>Projeto</small><strong>{projectTitle}</strong></span>
        </button> : null}
      {projectName.tooltip}
      <div id={id} className="studio-navigation-actions">{actions.map(renderAction)}
      </div>
    </nav>
  </aside>;
}
