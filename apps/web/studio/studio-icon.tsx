type IconName = 'posts' | 'project' | 'post' | 'review' | 'save' | 'rename' | 'delete' |
  'menu' | 'check' | 'add' | 'close' | 'references' | 'settings' | 'eye' | 'version';

export default function StudioIcon({name,size,strokeWidth=1.7}: {name:IconName;size?:number;strokeWidth?:number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <use href={`/studio/controls.svg#${name}`}/>
  </svg>;
}
