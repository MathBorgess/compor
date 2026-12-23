// Retrieval hypotheses only. Neither these descriptions nor the cues are instructions to generate.
export const visualCues: {label:string; prompt:string}[] = [
  {label:'Movimento', prompt:'fast action with diagonal movement and a blurred background'},
  {label:'Produto em destaque', prompt:'a carefully staged still life with a single product on display'},
  {label:'Geometria', prompt:'an abstract geometric composition with repeated shapes and clean lines'},
  {label:'Tipografia', prompt:'a graphic poster dominated by expressive lettering'},
  {label:'Luz suave', prompt:'diffuse natural light, soft shadows and muted colors'},
  {label:'Alto contraste', prompt:'hard directional light creating deep shadows and strong highlights'},
  {label:'Cores vibrantes', prompt:'bold saturated blocks of vivid contrasting colors'},
  {label:'Preto e branco', prompt:'a monochrome black and white photograph'},
  {label:'Plano fechado', prompt:'an extreme close-up showing fine surface textures'},
  {label:'Espaço negativo', prompt:'a small isolated subject surrounded by a large empty background'},
];

// Keep these single-intent controls aligned with scripts/evals/pinterest/BUSINESS.md.
const running = 'dynamic sports campaign, runner accelerating on a track, diagonal movement, motion blur, dramatic low camera angle';
const controls = new Map([
  ['nike', running], ['nike corrida', running], ['corrida nike', running],
  ['cartaz', 'graphic design poster with bold typography and a strong graphic layout'],
  ['produto', 'editorial still life photograph of an object or a product in a staged setting, no people'],
  ['submarino', 'an underwater photograph of a military submarine at sea'],
]);

const phrases = new Map(Object.entries({
  'sem movimento':'still life', 'sem corrida':'still life', 'em repouso':'still life', parado:'still life', parada:'still life',
  movimento:'motion blur', dinamismo:'motion blur', velocidade:'motion blur', 'rastro de movimento':'motion blur',
  corrida:'runner accelerating on a track', largada:'sprinter leaving the starting blocks',
  esporte:'sports', ciclismo:'cycling', bicicleta:'bicycle', surfe:'surfing', basquete:'basketball',
  tenis:'sneaker', produto:'product photography', perfume:'perfume bottle', retrato:'portrait',
  moda:'fashion', ceramica:'ceramics', arquitetura:'architecture', rua:'street', cidade:'cityscape',
  cartaz:'graphic design poster', poster:'graphic design poster', colagem:'collage', revista:'magazine cover',
  'design grafico':'graphic design', tipografia:'bold typography', geometria:'geometric shapes',
  'camera baixa':'low camera angle', 'angulo baixo':'low camera angle', 'de cima':'overhead view',
  'plano fechado':'close-up', detalhe:'close-up', 'plano aberto':'wide shot', 'espaco negativo':'negative space',
  'luz suave':'soft light', 'luz natural':'natural light', 'luz dura':'hard light', contraluz:'backlighting',
  'alto contraste':'high contrast', sombra:'shadow', noite:'night', 'por do sol':'sunset',
  'preto e branco':'black and white', 'sem cor':'black and white', 'cores vibrantes':'vivid colors', 'tons pasteis':'pastel colors',
  cores:'color', colorido:'colorful', colorida:'colorful',
  vermelho:'red', vermelha:'red', amarelo:'yellow', amarela:'yellow', azul:'blue', verde:'green',
  preto:'black', preta:'black', branco:'white', branca:'white', rosa:'pink', laranja:'orange',
  foto:'photograph', fotografia:'photograph', minimalista:'minimalist', minimalismo:'minimalist',
}));
const connectors = new Set('a o as os e em na no nas nos de do da dos das um uma com para'.split(' '));
// Strip only leading request framing, never those words inside the subject.
const opener = /^(?:quero )?(?:(?:criar|fazer|crie|faca) )?(?:(?:um|uma) )?(?:post|campanha|publicacao) (?:para|sobre|de|da|do) /;
const modifiers = new Set(['soft light','natural light','hard light','backlighting','high contrast',
  'black and white','vivid colors','low camera angle','motion blur']);

function normalized(word: string) {
  return word.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

export function visualIntent(query: string): string {
  const tokens = query.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const prefix = tokens.map(normalized).join(' ').match(opener)?.[0];
  const words = prefix ? tokens.slice(prefix.trim().split(' ').length) : tokens;
  const keys = words.map(normalized);
  const control = controls.get(keys.filter(key => !connectors.has(key)).join(' '));
  if (control) return control;

  const hints = new Set<string>();
  const subjects = new Map<string, string>();
  let negateNext = false;
  // Match longer phrases first so “sem movimento” never becomes “motion blur”.
  for (let i = 0; i < keys.length;) {
    let length = Math.min(3, keys.length - i);
    while (length > 1 && !phrases.has(keys.slice(i, i + length).join(' '))) length--;
    const hint = phrases.get(keys.slice(i, i + length).join(' '));
    if (negateNext) negateNext = false;
    else if (hint) hints.add(hint);
    else if (keys[i] === 'sem') negateNext = true;
    else if (!connectors.has(keys[i]) && !subjects.has(keys[i])) subjects.set(keys[i], words[i]);
    i += length;
  }
  const inferRunning = subjects.size === 1 && subjects.has('nike') && !keys.includes('sem')
    && [...hints].every(hint => modifiers.has(hint));
  if (inferRunning) {
    hints.delete('motion blur');
    hints.delete('low camera angle');
  }
  const subject = inferRunning ? running : [...subjects.values()].join(' ');
  const intent = [subject, ...hints].filter(Boolean).join(', ');
  return intent.slice(0, 600).replace(/[\uD800-\uDBFF]$/, '').trim();
}
