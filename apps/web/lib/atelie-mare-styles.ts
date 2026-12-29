// Documento HTML independente do Next. Usa os mesmos tokens e arquivos de fonte de studio-shell.css.
export const atelieMareStyles = `
@font-face { font-family:'Compor DM Sans'; font-weight:400; font-display:swap; src:url('/studio/dm-sans-regular.ttf') format('truetype') }
@font-face { font-family:'Compor DM Sans'; font-weight:700; font-display:swap; src:url('/studio/dm-sans-bold.ttf') format('truetype') }
:root {
  color-scheme:light;
  --studio-cream:#f4f0e5;
  --studio-cobalt:#123eab;
  --studio-yellow:#f6d550;
  --studio-ink:#2c2d2f;
  --studio-muted:#626762;
  --studio-line:#dedfd9;
  --studio-blue-tint:#eaf0ff;
  --gutter:max(16px, (100% - 1080px) / 2);
}
*, *::before, *::after { box-sizing:border-box }
body {
  margin:0;
  height:100vh;
  height:100dvh;
  display:grid;
  grid-template-columns:minmax(0,1fr);
  grid-template-rows:minmax(0,1fr) auto;
  background:var(--studio-cream);
  color:var(--studio-ink);
  font:400 1rem/1.5 'Compor DM Sans', system-ui, sans-serif;
  overflow-wrap:anywhere;
}
main { overflow:auto; padding:20px var(--gutter) 40px; scroll-padding-block:16px }
:focus-visible { outline:3px solid var(--studio-cobalt); outline-offset:3px }
h1,h2,h3,p,figure { margin:0 }
h1,h2,h3 { line-height:1.2; text-wrap:balance }
h1 { font-size:clamp(2.25rem,5vw,3.5rem); letter-spacing:-.04em }
h2 { font-size:clamp(1.35rem,3vw,1.75rem); letter-spacing:-.025em }
h3 { font-size:1.125rem }
p { max-width:76ch }
small { display:block; color:var(--studio-muted); font-size:.875rem }
a { color:var(--studio-cobalt); text-underline-offset:.2em }
a:hover { text-decoration-thickness:2px }
.brand { display:inline-flex; align-items:center; gap:9px; min-height:44px; font-weight:700; color:inherit; text-decoration:none }
.brand::before {
  content:""; flex:none; width:36px; height:36px; border-radius:8px;
  background:var(--studio-cobalt) url('/studio/brand-symbol.svg') center / 22px auto no-repeat;
}
.brand:hover { color:var(--studio-cobalt) }
.eyebrow { color:var(--studio-cobalt); font-size:.75rem; font-weight:700; letter-spacing:.1em; text-transform:uppercase }
header .eyebrow { margin:20px 0 4px }
header h1 + p { color:var(--studio-muted); margin-top:6px }
nav { display:flex; flex-wrap:wrap; gap:4px; margin:20px 0 0; border-top:1px solid #d6d3ca; padding-top:12px }
nav a { display:flex; align-items:center; min-height:44px; padding:8px 12px; border-radius:8px; font-weight:700; text-decoration:none }
nav a:is(:hover,:focus-visible) { background:white }
section { margin-top:16px; padding:clamp(16px,3vw,30px); background:white; border:1px solid var(--studio-line); border-radius:16px }
section:target { border-color:var(--studio-cobalt) }
section > * + * { margin-top:14px }
section .eyebrow + h2 { margin-top:6px }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,245px),1fr)); gap:16px }
.grid > * { min-width:0 }
.card { padding:16px; border:1px solid var(--studio-line); border-radius:12px }
.grid p { margin-top:6px; font-size:.9375rem; color:var(--studio-muted) }
.ref, .hierarchy, [data-role="counterexample"]::before {
  display:block; height:104px; margin-bottom:14px; border-radius:8px;
}
.ref {
  background:radial-gradient(ellipse 70px 37px at 56% 48%,#ac5a3e,#783c2c 77%,#ffc298 80%,#c97453 91%,#82412b 97%,transparent 100%),
    radial-gradient(ellipse 80px 37px at 50% 58%,#82412b,transparent),linear-gradient(115deg,#e6caac,#faf0dc);
}
.hierarchy {
  background:linear-gradient(#a1442f,#a1442f) 14px 16px / 58% 10px,
    linear-gradient(#c1aa90,#c1aa90) 14px 34px / 36% 5px,
    linear-gradient(#a1442f,#a1442f) 14px 78px / 29% 10px,#f6ecd9;
  background-repeat:no-repeat;
}
[data-role="counterexample"]::before {
  content:"";
  background:linear-gradient(45deg,transparent 47%,#a1442f 48% 52%,transparent 53%) center / 38px 38px no-repeat,
    radial-gradient(circle,transparent 21px,#a1442f 22px 24px,transparent 25px),#fbefe9;
}
form, .samples { display:flex; flex-wrap:wrap; align-items:end; gap:10px }
label { display:grid; gap:6px; min-width:0; max-width:100%; font-weight:700 }
#soul label { width:100% }
button,input,select,textarea {
  max-width:100%; min-width:0; min-height:44px; padding:9px 12px;
  border:1px solid #898e89; border-radius:8px; color:inherit; background:white; font:inherit;
}
textarea { width:100%; resize:vertical }
button, summary { cursor:pointer; font-weight:700 }
button { border-color:var(--studio-cobalt); background:var(--studio-cobalt); color:white }
button:is([aria-pressed="false"],[value="undo"],[value="soul-disable"]), #rota-historico button {
  background:white; color:var(--studio-cobalt);
}
button:enabled:hover { box-shadow:inset 0 0 0 2px currentColor }
button:disabled { opacity:.65; cursor:not-allowed }
#route-choices .card { display:flex; flex-direction:column }
#route-choices p { margin-bottom:16px }
#route-choices form { margin-top:auto }
#route-choices button { width:100% }
#route-choices [data-selected], figure:has([aria-pressed="true"]) {
  background:var(--studio-blue-tint); border-color:var(--studio-cobalt); box-shadow:inset 0 0 0 1px var(--studio-cobalt);
}
.badge { display:inline-block; margin-left:4px; padding:2px 7px; background:var(--studio-yellow); color:var(--studio-ink); border-radius:8px; font-size:.8125rem }
summary { color:var(--studio-cobalt); padding-block:10px }
ol { padding-left:24px }
li { border-top:1px solid var(--studio-line); padding-block:10px }
#rota-historico form { display:inline; margin-left:8px }
.swatch { padding:8px 14px; color:white; border-radius:8px }
figure { padding:12px; border:1px solid var(--studio-line); border-radius:12px }
figure img { display:block; width:100%; height:auto; aspect-ratio:auto 4/5; object-fit:contain; border-radius:6px }
figure img[src*="asset=banner"] { aspect-ratio:auto 9/4 }
figcaption { margin-top:12px }
figcaption form, .variant-status { margin-block:10px }
.variant-status { display:block; color:var(--studio-muted); font-size:.875rem }
figure:has([aria-pressed="true"]) .variant-status { color:var(--studio-cobalt); font-weight:700 }
[data-mare-export] { display:inline-block; padding-block:10px; font-weight:700 }

/* A região continua disponível para leitores de tela mesmo quando não ocupa espaço. */
#mare-feedback {
  display:flex; flex-wrap:wrap; align-items:center; gap:8px 16px;
  padding-inline:var(--gutter); background:var(--studio-blue-tint); color:var(--studio-cobalt);
  max-height:45dvh; overflow:auto; font-weight:700;
}
#mare-feedback > span { flex:1 1 20rem }
#mare-feedback:has(> span:not(:empty), > button:not([hidden])) {
  padding-block:12px max(12px, env(safe-area-inset-bottom)); border-top:1px solid currentColor;
}
#mare-feedback[data-pending] { background:white }
#mare-feedback[data-error], #mare-feedback:has(#mare-recover:not([hidden])), :is([data-mare-notice], #mare-reopen-error) {
  color:#822d21; background:#fbefe9;
}
:is([data-mare-notice], #mare-reopen-error) { padding:12px; border-radius:8px }
@media (max-width:600px) {
  main { padding-top:12px }
  nav { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)) }
  nav a { font-size:.9375rem; padding:6px 4px }
  .grid { grid-template-columns:minmax(0,1fr) }
  button, label, input, select { width:100% }
  #rota-historico form { display:block; margin:8px 0 0 }
  #mare-feedback { font-size:.9375rem }
}
`;
