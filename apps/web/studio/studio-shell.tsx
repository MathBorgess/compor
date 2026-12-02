"use client";
import StudioIcon from "./studio-icon";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { Project } from "./studio-ui-types";
import AccountMenu from "./account-menu";
import {useProjectNameDisclosure} from "./project-name-tooltip";

const assets = "/studio/";
export type StudioTab = "post" | "moodboard" | "direction" | "facts" | "history";
export type StudioStage = "projects" | "brief" | "briefing" | "persona" | "connect" | "confirm" | "review" | "export" | "studio";
export type StudioDrawer = "bases" | "marca" | null;
export type StudioLayout = "b" | "c";
export type StudioShellProps = {
  stage?: StudioStage;
  navigationLocked?: boolean;
  projectId?: string;
  projectTitle?: string;
  projects?: Project[];
  onOpenProject?: (project: Project) => void;
  onNavigate?: (stage: StudioStage) => void;
  onTabChange?: (tab: StudioTab) => void;
  onNewProject?: () => void;
  onReview?: () => void;
  canOpenStudio?: boolean;
  userLabel?: string;
  accountLabel?: string;
  localAccount?: boolean;
  onSignOut?: () => void | Promise<void>;
  onOpenProfile?: () => void;
  statusText?: string;
  children?: ReactNode;
  canvas?: ReactNode;
  chat?: ReactNode;
  conversationFocus?: boolean;
  chatMessageCount?: number;
  headerActions?: ReactNode;
  sidebar?: ReactNode;
  context?: ReactNode;
  footer?: ReactNode;
  overlays?: ReactNode;
  bases?: ReactNode;
  marca?: ReactNode;
  basesCount?: number;
  drawer?: StudioDrawer;
  onDrawerChange?: (drawer: StudioDrawer) => void;
  viewingArt?: boolean;
  onCloseArt?: () => void;
  onLayoutChange?: (layout: StudioLayout) => void;
  guided?:boolean;
};
const stageTitles: Partial<Record<StudioStage, string>> = {
  projects: "Seus projetos",
  brief: "Conte a sua ideia",
  briefing: "Conte a sua ideia",
  persona: "Conhecendo quem vai comprar",
  connect: "Conectar sua IA",
  confirm: "Confirmar antes de começar",
  review: "Revisar post e legenda",
  export: "Exportar arte e legenda",
};

const connectives = new Set(["a", "o", "as", "os", "e", "de", "da", "do", "das", "dos", "em", "na", "no", "nas", "nos", "para", "por", "com", "um", "uma"]);
/** Up to two initials from the project title, skipping connectives: "Campanha de teste" → "CT", "Mentoria Veloz — Campanha 1" → "MV". */
export function projectInitials(title: string) {
  const all = title.normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const meaningful = all.filter(word => !connectives.has(word.toLocaleLowerCase("pt-BR")));
  const words = meaningful.length ? meaningful : all;
  const letters = (words.length > 1 ? words.slice(0, 2).map(word => [...word][0]) : [...(words[0] ?? "?")].slice(0, 2)).join("");
  return letters.toLocaleUpperCase("pt-BR") || "?";
}

/** Option C (ADR 0056): every project one click away; the open one stays marked. */
function ProjectRail({ projects, projectId, onOpenProject, onNewProject, onAllProjects, locked }: {
  projects: Project[];
  projectId: string;
  onOpenProject?: (project: Project) => void;
  onNewProject?: () => void;
  onAllProjects?: () => void;
  locked: boolean;
}) {
  return (
    <nav className="studio-project-rail" aria-label="Projetos" inert={locked}>
      <div className="studio-project-rail-inner">
      {onAllProjects ? (
        <button type="button" className="studio-rail-home" aria-label="Todos os projetos" title="Todos os projetos" onClick={onAllProjects}>
          <StudioIcon name="posts"/>
        </button>
      ) : null}
      <ul>
        {projects.map(project => (
          <ProjectRailButton key={project.id} project={project} current={project.id === projectId} onOpen={onOpenProject} />
        ))}
      </ul>
      {onNewProject ? (
        <button type="button" className="studio-rail-new" aria-label="Novo projeto" title="Novo projeto" onClick={onNewProject}>
          <StudioIcon name="add"/>
        </button>
      ) : null}
      </div>
    </nav>
  );
}

function ProjectRailButton({project, current, onOpen}: {project: Project; current: boolean; onOpen?: (project: Project) => void}) {
  const name = useProjectNameDisclosure(project.title, {longPressOnTouch: true});
  return (
    <li>
      <button
        {...name.handlers()}
        type="button"
        className="studio-rail-project"
        aria-label={project.title}
        title={project.title}
        aria-current={current ? "page" : undefined}
        onClick={() => { if (name.consumeLongPress()) return; if (!current) onOpen?.(project); }}
      >
        {projectInitials(project.title)}
      </button>
      {name.tooltip}
    </li>
  );
}

function layoutKey(projectId: string) {
  return projectId ? `compor-studio-chat-layout:v2:${projectId}` : "";
}

export default function StudioShell({
  stage = "projects",
  navigationLocked = false,
  projectId = "",
  projectTitle = "",
  projects = [],
  onOpenProject,
  onNavigate,
  onTabChange,
  onNewProject,
  onReview,
  canOpenStudio = false,
  userLabel = "",
  accountLabel = "",
  localAccount = false,
  onSignOut,
  onOpenProfile,
  statusText = "",
  children,
  canvas,
  chat,
  conversationFocus = false,
  chatMessageCount = 0,
  headerActions,
  sidebar,
  context,
  footer,
  overlays,
  bases = null,
  marca = null,
  basesCount = 0,
  drawer = undefined,
  onDrawerChange,
  viewingArt = false,
  onCloseArt,
  onLayoutChange,
  guided = false,
}: StudioShellProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const basesTrigger = useRef<HTMLButtonElement>(null);
  const marcaTrigger = useRef<HTMLButtonElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const chatPanel = useRef<HTMLElement>(null);
  const resizeDrag = useRef<{pointerId:number;startY:number;startHeight:number}|null>(null);
  const [chatHeight,setChatHeight] = useState<number|null>(null);
  const [availableHeight,setAvailableHeight] = useState(620);
  const [chatDetailsVisible,setChatDetailsVisible] = useState(true);
  const [fixedChatHeight,setFixedChatHeight] = useState(0);
  const lastMessageCount = useRef(chatMessageCount);
  const [unread, setUnread] = useState(false);
  const [compactReferences, setCompactReferences] = useState(false);
  // Two quick breakpoint changes can cancel out inside one React batch; this
  // counter still re-runs the focus effect after each media query change.
  const [breakpointChanges, setBreakpointChanges] = useState(0);
  const [referenceChatCollapsed, setReferenceChatCollapsed] = useState(false);
  const [compactChatOpen, setCompactChatOpen] = useState(false);
  const breakpointFocus = useRef<{element: Element; compact: boolean; projectId: string | undefined} | null>(null);
  // CSS for the new width can hide the focused control before the media query
  // listener runs, leaving focus on the body. Remember the last focus inside the
  // shell; it is used only when focus is on the body, and the effect below acts
  // only on areas that the compact conversation view hides.
  const lastFocus = useRef<Element | null>(null);
  useEffect(() => {
    const root = barRef.current?.closest(".compor-studio");
    if (!root) return;
    const focusIn = (event: Event) => { lastFocus.current = event.target instanceof Element ? event.target : null; };
    root.addEventListener("focusin", focusIn);
    return () => { root.removeEventListener("focusin", focusIn); lastFocus.current = null; };
  }, [projectId]);
  useLayoutEffect(() => {
    const media = window.matchMedia("(max-width: 1000px)");
    const update = () => {
      const active = document.activeElement;
      const element = active && active !== document.body ? active : lastFocus.current;
      breakpointFocus.current = element && element.isConnected && barRef.current?.closest(".compor-studio")?.contains(element)
        ? {element, compact: media.matches, projectId} : null;
      setCompactReferences(media.matches);
      setBreakpointChanges(count => count + 1);
    };
    breakpointFocus.current = null;
    setCompactReferences(media.matches);
    media.addEventListener("change", update);
    return () => { media.removeEventListener("change", update); breakpointFocus.current = null; };
  }, [projectId]);
  useLayoutEffect(() => {
    const update=()=>setAvailableHeight(Math.max(1,Math.floor((window.visualViewport?.height ?? window.innerHeight)-32)));
    update();window.addEventListener('resize',update);window.visualViewport?.addEventListener('resize',update);
    return ()=>{window.removeEventListener('resize',update);window.visualViewport?.removeEventListener('resize',update);};
  },[]);
  const minimumChatHeight=Math.min(availableHeight,Math.max(fixedChatHeight,chatDetailsVisible && availableHeight+32<=550 ? 260 : 180));
  const maximumChatHeight=availableHeight;
  const currentChatHeight=Math.min(maximumChatHeight,Math.max(minimumChatHeight,chatHeight ?? Math.min(620,Math.round((availableHeight+32)*0.48))));
  const resizeChat=(height:number)=>setChatHeight(Math.min(maximumChatHeight,Math.max(minimumChatHeight,Math.round(height))));
  useLayoutEffect(() => {
    setChatHeight(height => {
      const selected=height ?? Math.min(620,Math.round((availableHeight+32)*0.48));
      const next=Math.min(maximumChatHeight,Math.max(minimumChatHeight,selected));
      return height===null && next===selected ? null : next;
    });
  },[minimumChatHeight,maximumChatHeight,availableHeight]);
  const layoutListener = useRef(onLayoutChange);
  layoutListener.current = onLayoutChange;
  const isStudio = stage === "studio";
  const showChrome = !guided && (bases != null || marca != null);
  const showChat = Boolean(chat) && isStudio;
  const referenceWorkspace = showChat && conversationFocus;
  const [barHeight, setBarHeight] = useState(64);
  const [internalDrawer, setInternalDrawer] = useState<StudioDrawer>(null);
  const [persistedCollapsed, setPersistedCollapsed] = useState(true);
  const controlledDrawer = onDrawerChange != null;
  const activeDrawer = controlledDrawer ? (drawer ?? null) : internalDrawer;
  const layoutC = showChat && (Boolean(viewingArt) || (referenceWorkspace
    ? compactReferences ? !compactChatOpen : referenceChatCollapsed
    : persistedCollapsed));
  useLayoutEffect(() => {
    const panel=chatPanel.current;
    if(!showChat||!panel)return;
    const header=panel.querySelector<HTMLElement>('.studio-chat-header');
    const meta=panel.querySelector<HTMLElement>('.studio-chat-meta');
    const composer=panel.querySelector<HTMLElement>('.studio-chat-composer');
    if(!header||!meta||!composer)return;
    const update=()=>{
      setChatDetailsVisible(!meta.hidden);
      setFixedChatHeight(Math.ceil(header.offsetHeight+meta.offsetHeight+composer.offsetHeight+18));
    };
    update();
    const observer=new ResizeObserver(update);
    for(const element of [header,meta,composer])observer.observe(element);
    return()=>observer.disconnect();
  },[showChat,projectId]);
  const displayedChatHeight=currentChatHeight;

  function persistCollapse(collapsed: boolean) {
    setPersistedCollapsed(collapsed);
    const key = layoutKey(projectId);
    if (key) {
      try {
        sessionStorage.setItem(key, collapsed ? "collapsed" : "open");
      } catch {
        /* The choice stays in memory when the browser rejects storage. */
      }
    }
    layoutListener.current?.(collapsed ? "c" : "b");
  }
  function setChatCollapsed(collapsed: boolean) {
    if (referenceWorkspace) {
      if (compactReferences) setCompactChatOpen(!collapsed);
      else setReferenceChatCollapsed(collapsed);
      layoutListener.current?.(collapsed ? "c" : "b");
    } else persistCollapse(collapsed);
  }
  function openChat() {
    setChatCollapsed(false);
    onCloseArt?.();
    requestAnimationFrame(() => {
      if (document.activeElement !== chatTrigger.current && document.activeElement !== document.body) return;
      const input = chatPanel.current?.querySelector<HTMLTextAreaElement>("textarea:not([disabled])");
      if (input) input.focus(); else chatPanel.current?.focus();
    });
  }
  useEffect(() => {
    setReferenceChatCollapsed(false);
    setCompactChatOpen(false);
  }, [projectId]);
  useLayoutEffect(() => {
    // Layout observers can flush styles and blur a hidden control before this
    // effect. Preserve its pre-breakpoint target without replacing newer focus.
    const active = document.activeElement;
    const snapshot = breakpointFocus.current;
    breakpointFocus.current = null;
    const previous = snapshot?.compact === compactReferences && snapshot.projectId === projectId && snapshot.element.isConnected ? snapshot.element : null;
    const focused = active && active !== document.body ? active : previous;
    if (!barRef.current?.closest(".compor-studio")?.contains(focused)) return;
    if (referenceWorkspace && layoutC && chatPanel.current?.contains(focused)) chatTrigger.current?.focus();
    if (referenceWorkspace && compactReferences && !layoutC && focused?.closest("#studio-main, .studio-context, .studio-topbar-end")) chatTrigger.current?.focus();
  }, [referenceWorkspace, compactReferences, layoutC, projectId, breakpointChanges]);
  function updateDrawer(next: StudioDrawer) {
    if (!controlledDrawer) setInternalDrawer(next);
    onDrawerChange?.(next);
    if (!next) {
      const trigger = activeDrawer === "bases" ? basesTrigger : marcaTrigger;
      trigger.current?.focus();
    }
  }
  function openStudio() {
    onNavigate?.("studio");
    onTabChange?.("post");
  }

  useEffect(() => {
    if (layoutC && chatMessageCount > lastMessageCount.current) setUnread(true);
    if (!layoutC) setUnread(false);
    lastMessageCount.current = chatMessageCount;
  }, [chatMessageCount, layoutC]);
  useEffect(() => {
    const key = layoutKey(projectId);
    let stored = true;
    if (key) {
      try {
        stored = sessionStorage.getItem(key) !== "open";
      } catch {
        stored = true;
      }
    }
    persistCollapse(stored || Boolean(viewingArt));
  }, [projectId, viewingArt]);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const update = () => setBarHeight(bar.getBoundingClientRect().height);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!activeDrawer) return;
    drawerRef.current?.focus();
  }, [activeDrawer]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      if (activeDrawer) {
        updateDrawer(null);
        return;
      }
      if (showChat && !layoutC) {
        setChatCollapsed(true);
        requestAnimationFrame(() => chatTrigger.current?.focus());
        return;
      }
      if (viewingArt) onCloseArt?.();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [activeDrawer, viewingArt, projectId, showChat, layoutC, referenceWorkspace, compactReferences]);

  const fallbackActions =
    headerActions || (!guided &&
    (stage === "projects" && onNewProject ? (
      <button className="studio-button" type="button" onClick={onNewProject}>
        Novo projeto
      </button>
    ) : isStudio && onReview ? (
      <button className="studio-button" type="button" onClick={onReview}>
        Revisar post
      </button>
    ) : null));

  return (
    <div
      className="compor-studio"
      data-guided={guided?'true':undefined}
      data-stage={stage}
      data-conversation-focus={conversationFocus ? "true" : "false"}
      data-chat-presentation={referenceWorkspace ? "sidebar" : "floating"}
      data-reference-compact={referenceWorkspace && compactReferences ? "true" : "false"}
      data-layout={layoutC ? "c" : "b"}
      data-art={viewingArt ? "open" : "closed"}
      style={{ "--studio-bar": `${barHeight}px`, "--studio-viewport-height": `${availableHeight + 32}px` } as CSSProperties}
    >
      <a className="studio-skip" href={referenceWorkspace && compactReferences && !layoutC ? "#studio-floating-chat" : "#studio-main"}>
        Ir para o conteúdo
      </a>
      <StudioBar barRef={barRef} locked={navigationLocked} projectId={projectId} projectTitle={projectTitle} stage={stage}
        accountLabel={accountLabel||userLabel||"Conta"} localAccount={localAccount} onNavigate={onNavigate}
        onSignOut={onSignOut} onOpenProfile={onOpenProfile} statusText={statusText} actions={<>
          {fallbackActions}
          {canOpenStudio && !isStudio && onNavigate ? (
            <button className="studio-button-secondary" type="button" onClick={openStudio}>
              Estúdio
            </button>
          ) : null}
          {showChrome ? (
            <>
              <button
                ref={basesTrigger}
                type="button"
                className="studio-chip"
                aria-expanded={activeDrawer === "bases"}
                onClick={() => updateDrawer(activeDrawer === "bases" ? null : "bases")}
              >
                Bases ({basesCount})
              </button>
              <button
                ref={marcaTrigger}
                type="button"
                className="studio-chip"
                aria-expanded={activeDrawer === "marca"}
                onClick={() => updateDrawer(activeDrawer === "marca" ? null : "marca")}
              >
                Marca
              </button>
            </>
          ) : null}
        </>}/>
      {isStudio ? context : null}
      {referenceWorkspace && (compactReferences || layoutC) ? (
        <nav className="studio-reference-switcher" aria-label="Áreas da criação">
          {compactReferences ? <button type="button" aria-controls="studio-main" aria-pressed={layoutC} onClick={() => setChatCollapsed(true)}>Referências</button> : <span>Conversa recolhida</span>}
          <button ref={chatTrigger} type="button" aria-label="Abrir conversa" aria-controls="studio-floating-chat" aria-expanded={!layoutC} onClick={openChat}>
            <img src="/studio/compor-avatar.svg" alt="" width="20" height="20" />
            Conversa
            {unread && <span className="studio-chat-unread" aria-live="polite">Nova mensagem</span>}
          </button>
        </nav>
      ) : null}
      <div className="studio-frame">
      {guided && projectId ? (
        <ProjectRail
          locked={navigationLocked}
          projects={projects}
          projectId={projectId}
          onOpenProject={onOpenProject}
          onNewProject={onNewProject}
          onAllProjects={onNavigate ? () => onNavigate("projects") : undefined}
        />
      ) : null}
      {sidebar}
      <div className="studio-body" data-chat={showChat && !layoutC ? "open" : "collapsed"}>
        <main id="studio-main" tabIndex={-1} className={isStudio ? "studio-canvas-column" : "studio-page-content"} hidden={referenceWorkspace && compactReferences && !layoutC}>
          {isStudio ? (canvas ?? children) : children}
        </main>
        {showChat ? (
          <div className="studio-chat-slot" style={referenceWorkspace ? undefined : {height:`min(${currentChatHeight}px, calc(100dvh - 32px))`}}>
            <aside ref={chatPanel} id="studio-floating-chat" tabIndex={-1} className="studio-conversation" aria-label="Conversa com a IA">
              {!referenceWorkspace && <div className="studio-chat-resize" role="slider" tabIndex={0} aria-label="Altura da conversa" aria-orientation="vertical" aria-valuemin={minimumChatHeight} aria-valuemax={maximumChatHeight} aria-valuenow={displayedChatHeight} aria-valuetext={`${displayedChatHeight} pixels`} onPointerDown={event=>{resizeDrag.current={pointerId:event.pointerId,startY:event.clientY,startHeight:chatPanel.current?.offsetHeight ?? displayedChatHeight};event.currentTarget.setPointerCapture(event.pointerId);}} onPointerMove={event=>{const drag=resizeDrag.current;if(drag?.pointerId===event.pointerId)resizeChat(drag.startHeight+drag.startY-event.clientY);}} onPointerUp={event=>{if(resizeDrag.current?.pointerId===event.pointerId)resizeDrag.current=null;}} onPointerCancel={()=>{resizeDrag.current=null;}} onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowRight')resizeChat(displayedChatHeight+32);else if(event.key==='ArrowDown'||event.key==='ArrowLeft')resizeChat(displayedChatHeight-32);else if(event.key==='Home')resizeChat(minimumChatHeight);else if(event.key==='End')resizeChat(maximumChatHeight);else return;event.preventDefault();}} />}
              <button
                type="button"
                className="studio-collapse"
                aria-label="Recolher conversa"
                onClick={() => { setChatCollapsed(true); requestAnimationFrame(() => chatTrigger.current?.focus()); }}
              >
                Recolher
              </button>
              {chat}
            </aside>
          </div>
        ) : null}
      </div>
      </div>
      {showChat && !referenceWorkspace ? (
        <div className="studio-floating-bar" hidden={!layoutC}>
          <button
            ref={chatTrigger}
            type="button"
            className="studio-floating-input"
            aria-label="Abrir conversa"
            aria-expanded={!layoutC}
            aria-controls="studio-floating-chat"
            onClick={openChat}
          >
            <img src="/studio/compor-avatar.svg" alt="" width="24" height="24" />
            <span className="studio-floating-placeholder">Escreva uma mensagem…</span>
            {unread && <span className="studio-chat-unread" aria-live="polite">Nova mensagem</span>}
            <span className="studio-floating-arrow" aria-hidden="true">↑</span>
          </button>
        </div>
      ) : null}
      {viewingArt ? (
        <button type="button" className="studio-art-close" onClick={() => onCloseArt?.()}>
          Fechar arte
        </button>
      ) : null}
      {activeDrawer ? (
        <>
          <button type="button" className="studio-drawer-backdrop" aria-label="Fechar painel" onClick={() => updateDrawer(null)} />
          <div
            ref={drawerRef}
            role="dialog"
            tabIndex={-1}
            aria-label={activeDrawer === "bases" ? "Bases" : "Marca"}
            className="studio-drawer"
          >
            {activeDrawer === "bases" ? bases : marca}
          </div>
        </>
      ) : null}
      {footer ? <footer className="studio-footer">{footer}</footer> : null}
      {overlays}
    </div>
  );
}

type BarProps = Pick<StudioShellProps,'onNavigate'|'onSignOut'|'onOpenProfile'|'statusText'> & {
  barRef: RefObject<HTMLElement|null>;
  stage: StudioStage;
  locked: boolean;
  projectId: string;
  projectTitle: string;
  accountLabel: string;
  localAccount: boolean;
  actions?: ReactNode;
};

function StudioBar({barRef,stage,locked,projectId,projectTitle,accountLabel,localAccount,onNavigate,onSignOut,onOpenProfile,statusText,actions}:BarProps) {
  return (
      <header className="studio-topbar" ref={barRef} inert={locked}>
        <div className="studio-topbar-start">
          {/* A marca leva à página inicial; dentro de um projeto, pelo onNavigate, que preserva o projeto antes de sair. */}
          <a
            className="studio-brand"
            href="/"
            aria-label="Compor — página inicial"
            title="Página inicial"
            onClick={(event) => {
              if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              onNavigate("projects");
            }}
          >
            <span className="studio-logo-mark">
              <img src={`${assets}brand-symbol.svg`} alt="" width="22" height="22" />
            </span>
            <img
              className="studio-wordmark"
              src={`${assets}brand-wordmark.svg`}
              alt=""
              width="84"
              height="17"
            />
          </a>
        </div>
        <h1 className={projectId && projectTitle ? "studio-open-project" : "studio-visually-hidden"}>{projectTitle || stageTitles[stage] || "Estúdio"}</h1>
        <div className="studio-topbar-end">
          {actions}
          <div className="studio-account">
            <AccountMenu label={accountLabel} local={localAccount} onSignOut={onSignOut} onOpenProfile={onOpenProfile} />
            {statusText ? (
              <span className="studio-save-status" role="status">
                {statusText}
              </span>
            ) : null}
          </div>
        </div>
      </header>
  );
}

type AppShellProps = Pick<StudioShellProps,
  'stage'|'navigationLocked'|'projectId'|'projectTitle'|'projects'|'onOpenProject'|'onNavigate'|'onTabChange'|
  'onNewProject'|'canOpenStudio'|'accountLabel'|'localAccount'|'onSignOut'|'onOpenProfile'|
  'children'|'canvas'|'sidebar'|'footer'|'overlays'
>;

/** The guided app owns its conversation and dialogs inside the canvas. */
export function StudioAppShell({
  stage='projects',navigationLocked=false,projectId='',projectTitle='',projects=[],onOpenProject,onNavigate,
  onTabChange,onNewProject,canOpenStudio,accountLabel='Conta',localAccount=false,onSignOut,onOpenProfile,
  children,canvas,sidebar,footer,overlays,
}:AppShellProps) {
  const barRef=useRef<HTMLElement>(null);
  const [barHeight,setBarHeight]=useState(64);
  useLayoutEffect(()=>{
    const bar=barRef.current;
    if(!bar)return;
    const update=()=>setBarHeight(bar.getBoundingClientRect().height);
    update();
    const observer=new ResizeObserver(update);
    observer.observe(bar);
    return ()=>observer.disconnect();
  },[]);
  const isStudio=stage==='studio';
  const actions=stage==='projects'&&onNewProject
    ? <button className="studio-button" type="button" onClick={onNewProject}>Novo projeto</button>
    : canOpenStudio&&!isStudio&&onNavigate
      ? <button className="studio-button-secondary" type="button" onClick={()=>{onNavigate('studio');onTabChange?.('post');}}>Estúdio</button>
      : null;
  return <div className="compor-studio" data-guided={projectId?'true':undefined} data-stage={stage} data-conversation-focus="false"
    data-chat-presentation="floating" data-reference-compact="false" data-layout="b" data-art="closed" style={{'--studio-bar':`${barHeight}px`} as CSSProperties}>
    <a className="studio-skip" href="#studio-main">Ir para o conteúdo</a>
    <StudioBar barRef={barRef} stage={stage} locked={navigationLocked} projectId={projectId} projectTitle={projectTitle}
      accountLabel={accountLabel||'Conta'} localAccount={localAccount} onNavigate={onNavigate} onOpenProfile={onOpenProfile} onSignOut={onSignOut} actions={actions}/>
    <div className="studio-frame">
      {projectId&&<ProjectRail locked={navigationLocked} projects={projects} projectId={projectId} onOpenProject={onOpenProject}
        onNewProject={onNewProject} onAllProjects={onNavigate?()=>onNavigate('projects'):undefined}/>}
      {sidebar}
      <div className="studio-body" data-chat="collapsed">
        <main id="studio-main" tabIndex={-1} className={isStudio?'studio-canvas-column':'studio-page-content'}>{isStudio?canvas??children:children}</main>
      </div>
    </div>
    {footer&&<footer className="studio-footer">{footer}</footer>}
    {overlays}
  </div>;
}

export function StudioPanel({
  eyebrow,
  title,
  description,
  children,
  actions,
}: {eyebrow?: string;title?: string;description?: string;children?: ReactNode;actions?: ReactNode}) {
  return (
    <section className="studio-panel">
      {eyebrow && <p className="studio-eyebrow">{eyebrow}</p>}
      {title && <h2>{title}</h2>}
      {description && <p className="studio-panel-description">{description}</p>}
      <div className="studio-panel-content">{children}</div>
      {actions && <div className="studio-panel-actions">{actions}</div>}
    </section>
  );
}

export function CreativeBoard({
  title = "Vamos encontrar a sua direção.",
  description = "Explore as ideias e versões do projeto.",
  children,
  actions,
  onCurrentPost,
  surfaceWidth = 1500,
  surfaceHeight = 1060,
}: {title?: string;description?: string;children?: ReactNode;actions?:ReactNode;onCurrentPost?: () => void;surfaceWidth?: number;surfaceHeight?: number}) {
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  function fit() {
    const area = viewport.current;
    if (!area) return;
    setZoom(
      Math.max(
        0.25,
        Math.min(
          1,
          (area.clientWidth - 24) / surfaceWidth,
          (area.clientHeight - 24) / surfaceHeight,
        ),
      ),
    );
    area.scrollTo({ left: 0, top: 0, behavior: "smooth" });
  }
  return (
    <section className="studio-board">
      <div className="studio-board-heading">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions ?? <span className="studio-badge">Quadro criativo</span>}
      </div>
      <div
        ref={viewport}
        className="studio-board-viewport"
        tabIndex={0}
        aria-label="Quadro criativo, use as barras de rolagem para explorar"
      >
        <div
          className="studio-board-size"
          style={{ width: surfaceWidth * zoom, height: surfaceHeight * zoom }}
        >
          <div
            className="studio-board-surface"
            style={{
              width: surfaceWidth,
              height: surfaceHeight,
              transform: `scale(${zoom})`,
            }}
          >
            <div
              className="studio-board-dots"
              style={{
                gridTemplateColumns: `repeat(${Math.ceil(surfaceWidth / 72)}, 72px)`,
              }}
              aria-hidden="true"
            >
              {Array.from(
                {
                  length:
                    Math.ceil(surfaceWidth / 72) *
                    Math.ceil(surfaceHeight / 72),
                },
                (_, index) => (
                  <span key={index}>
                    <img
                      src={`${assets}dot.svg`}
                      alt=""
                      width="1.5"
                      height="1.5"
                    />
                  </span>
                ),
              )}
            </div>
            <div className="studio-board-content">{children}</div>
          </div>
        </div>
      </div>
      <div
        className="studio-board-controls"
        role="group"
        aria-label="Controles do quadro"
      >
        <button
          type="button"
          aria-label="Diminuir zoom"
          disabled={zoom <= 0.25}
          onClick={() =>
            setZoom((value) =>
              Math.max(0.25, Math.round((value - 0.1) * 100) / 100),
            )
          }
        >
          −
        </button>
        <button
          type="button"
          aria-label="Restaurar zoom a 100%"
          onClick={() => setZoom(1)}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          aria-label="Aumentar zoom"
          disabled={zoom >= 2}
          onClick={() =>
            setZoom((value) =>
              Math.min(2, Math.round((value + 0.1) * 100) / 100),
            )
          }
        >
          +
        </button>
        <button type="button" onClick={fit}>
          Ver quadro todo
        </button>
        {onCurrentPost && (
          <button type="button" onClick={onCurrentPost}>
            Post atual
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            viewport.current?.scrollBy({
              left: Math.max(200, viewport.current.clientWidth * 0.7),
              behavior: "smooth",
            })
          }
        >
          Explorar <span aria-hidden="true">→</span>
        </button>
      </div>
      <p className="studio-board-hint">
        Clique em uma versão para aproximar · role para explorar o quadro
      </p>
    </section>
  );
}

export function StudioEmptyBoard({ onStartIdea, onAddReference }: {onStartIdea?: () => void;onAddReference?: () => void}) {
  return (
    <div className="studio-empty-board">
      <h3>
        Uma boa ideia
        <br />
        começa com uma conversa.
      </h3>
      <p>
        Conte o que você quer divulgar. Enquanto a gente conversa, o seu quadro
        ganha referências, textos e possibilidades.
      </p>
      <div className="studio-empty-actions">
        {onStartIdea && (
          <button
            className="studio-button"
            type="button"
            onClick={onStartIdea}
          >
            Divulgar meu curso
          </button>
        )}
        {onAddReference && (
          <button
            className="studio-button studio-button-secondary"
            type="button"
            onClick={onAddReference}
          >
            Tenho uma referência
          </button>
        )}
      </div>
      <small>Você continua no comando de cada escolha.</small>
    </div>
  );
}

export function StudioChatPanel({
  children,
  composer,
  statusText = "Vamos compor juntos.",
}: {children?: ReactNode;composer?: ReactNode;statusText?: string}) {
  return (
    <>
      <header className="studio-chat-header">
        <img
          src={`${assets}compor-avatar.svg`}
          alt=""
          width="26"
          height="26.4044"
        />
        <div>
          <h2>Compor</h2>
          <p>{statusText}</p>
        </div>
      </header>
      <div className="studio-chat-messages">{children}</div>
      {composer && <div className="studio-chat-composer">{composer}</div>}
    </>
  );
}
