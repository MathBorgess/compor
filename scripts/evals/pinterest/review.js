// This page is served once. No network submissions, persistent storage or remote JS.
// The inline payload has served its purpose. Do not leave it attached to the page.
document.currentScript?.remove();
const root = document.getElementById('review');
const labels = {literal:'Literal', expanded:'Termos visuais', semantic_raw:'CLIP · termo original', semantic:'CLIP · intenção visual', hybrid:'Híbrida'};
const votes = new Map();
const order = [...data.pins];
for (let end=order.length-1; end>0; end--) {
  const i=Math.floor(Math.random()*(end+1));
  [order[end],order[i]]=[order[i],order[end]];
}
function clearReview(){
  votes.clear();
  order.length=0;
  data.pins.length=0;
  data.positions={};
  root.innerHTML='<h1>Estudo encerrado</h1><p>As prévias foram descartadas. Você pode fechar esta aba.</p>';
}
function showScores(){
  const dcg = grades => grades.slice(0,5).reduce((s,x,i)=>s+(2**x-1)/Math.log2(i+2),0);
  const ideal = dcg([...votes.values()].sort((a,b)=>b-a));
  const positives = [...votes.values()].filter(x=>x>0).length;
  root.innerHTML='<h1>Resultados para Nike</h1><p>Relevância julgada por você nesta amostra. Maior é melhor.</p><table><thead><tr><th>Método</th><th>nDCG@5</th><th>Recall@10 / ausência</th></tr></thead><tbody></tbody></table><p id="notes"></p><button>Encerrar e limpar</button>';
  root.querySelector('#notes').textContent=positives+' de '+votes.size+' referências relevantes. '+(positives?'':'Sem positivos, as métricas são indefinidas.');
  root.querySelector('button').onclick=clearReview;
  for (const [name, ranking] of Object.entries(data.positions)) {
    const grades=ranking.map(i=>votes.get(i));
    const row=root.querySelector('tbody').insertRow();
    for (const s of [labels[name], ideal?(dcg(grades)/ideal).toFixed(3):'—', positives?(grades.slice(0,10).filter(x=>x>0).length/positives).toFixed(3):(grades.length?'Falso positivo':'Absteve-se')]) {
      row.insertCell().textContent=s;
    }
  }
}
root.innerHTML='<h1>Nike · corrida</h1><p>Você vê velocidade, impulso ou tensão de largada nestas referências? Avalie as imagens em ordem aleatória antes de comparar os métodos.</p><p id="scope"></p><div class="grid"></div><footer><strong></strong><button disabled>Comparar métodos</button><button class="light">Encerrar</button></footer>';
root.querySelector('#scope').textContent=data.pins.length+' pins compatíveis nesta amostra do Pinterest · '+(data.coverage.morePages?'há páginas não consultadas · ':'')+'avaliação só neste navegador · expira em 15 minutos';
const progress=root.querySelector('strong'), done=root.querySelector('button');
const update=()=>{progress.textContent=votes.size+' / '+order.length; done.disabled=votes.size!==order.length;};
done.onclick=showScores;
root.querySelector('.light').onclick=clearReview;
update();
for (const {i,preview,link} of order) {
  const card=document.createElement('article');
  const a=document.createElement('a');
  a.href=link;
  a.target='_blank';
  a.rel='noreferrer noopener';
  const img=document.createElement('img');
  img.alt='Ver original no Pinterest';
  img.src=preview;
  img.referrerPolicy='no-referrer';
  a.append(img,document.createTextNode('Pinterest ↗'));
  card.append(a);
  const controls=document.createElement('div');
  for (const [grade,name] of ['Não','Em parte','Sim'].entries()) {
    const btn=document.createElement('button');
    btn.textContent=name;
    btn.className='light';
    btn.setAttribute('aria-pressed','false');
    btn.onclick=()=>{
      votes.set(i,grade);
      for(const el of controls.children)el.setAttribute('aria-pressed',String(el===btn));
      update();
    };
    controls.append(btn);
  }
  card.append(controls);
  root.querySelector('.grid').append(card);
}
window.addEventListener('pagehide',clearReview,{once:true});
setTimeout(clearReview,900000);
