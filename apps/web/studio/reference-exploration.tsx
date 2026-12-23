"use client";

import type {ReactNode} from 'react';
import PinterestLibrary from './pinterest-library';

type Props = {userId: string; projectId: string; intent?:string; sourceControl?: ReactNode; active?: boolean};

export default function ReferenceExploration({userId, projectId, intent, sourceControl, active = true}: Props) {
  if (!active) return null;
  return <section className="reference-exploration" aria-label="Buscar referências visuais">
    <div className="reference-search-heading">{sourceControl}<h2>Meus pins e pastas</h2></div>
    <PinterestLibrary key={userId + ':' + projectId} projectId={projectId} intent={intent}/>
  </section>;
}
