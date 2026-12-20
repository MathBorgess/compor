import {validGeneratedPng} from './generated-png.mjs';
import {limitedText} from './limited-text.mjs';
import {imageEvaluationSpec, validateImageEvaluationInput, validReferenceContents} from './evaluation-input.mjs';

export {imageEvaluationSpec, validateImageEvaluationInput} from './evaluation-input.mjs';

const failed = status => ({status,retryAutomatically:false});
const tokens = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const googleDimensions = {'4:5':[895,1120], '9:16':[756,1344]};

function credentialMatches(provider,credentialProvider,apiKey) {
  if (credentialProvider !== provider || typeof apiKey !== 'string' || apiKey.length < 20 || apiKey.length > 512) return false;
  return provider === 'openrouter'
    ? /^sk-or-[A-Za-z0-9_-]+$/.test(apiKey)
    : /^(?:AIza|AQ\.)[A-Za-z0-9._-]+$/.test(apiKey);
}

function openRouterRequest({prompt,images,aspectRatio,profile},spec,apiKey) {
  return {
    url:'https://openrouter.ai/api/v1/images',
    headers:{Authorization:`Bearer ${apiKey}`},
    body:JSON.stringify({
      model:spec.model, prompt, n:1, aspect_ratio:aspectRatio, resolution:'1K',
      output_format:'png', response_format:'b64_json',
      ...(profile === 'flux' ? {quality:'low'} : {}),
      provider:{only:[spec.operator],allow_fallbacks:false,data_collection:'deny'},
      ...(images.length ? {input_references:images.map(({mime,data})=>({
        type:'image_url',image_url:{url:`data:${mime};base64,${data}`},
      }))} : {}),
    }),
  };
}

function geminiRequest({prompt,images,aspectRatio},spec,apiKey) {
  return {
    url:'https://generativelanguage.googleapis.com/v1beta/interactions',
    headers:{'x-goog-api-key':apiKey,'Api-Revision':'2026-05-20'},
    body:JSON.stringify({
      model:spec.model, store:false,
      input:[{type:'text',text:prompt},...images.map(({mime,data})=>({type:'image',mime_type:mime,data}))],
      response_format:{type:'image',mime_type:'image/png',background:'opaque',aspect_ratio:aspectRatio,image_size:'1K'},
      generation_config:{thinking_level:'minimal'},
    }),
  };
}

function openRouterImage(result,headers,spec) {
  const operator = headers.get('x-provider-name')?.trim().toLowerCase().replaceAll(' ','-');
  if (operator !== spec.operator || !Array.isArray(result.data) || result.data.length !== 1) return null;
  const image = result.data[0];
  return image?.media_type === 'image/png' && !Object.hasOwn(image,'url') ? image.b64_json : null;
}

function geminiImage(result) {
  if (result.status !== 'completed' || !Array.isArray(result.steps)) return null;
  let found = null;
  for (const step of result.steps) {
    if (!step || step.error || ['refusal','failed','error'].includes(step.type)) return null;
    if (step.type !== 'model_output') continue;
    if (!Array.isArray(step.content)) return null;
    for (const block of step.content) {
      if (block?.type !== 'image' || block.mime_type !== 'image/png' || typeof block.data !== 'string'
          || Object.hasOwn(block,'uri') || found !== null) return null;
      found = block.data;
    }
  }
  return found;
}

function matchesSize(provider,aspectRatio,width,height) {
  if (provider === 'gemini') {
    const [expectedWidth,expectedHeight] = googleDimensions[aspectRatio];
    return width === expectedWidth && height === expectedHeight;
  }
  // OpenRouter maps 1K to different pixel grids by operator. Local acceptance
  // allows 2% rounding of the requested ratio, never a crop or resize.
  const ratio = aspectRatio === '4:5' ? 4/5 : 9/16;
  return width*height >= 500_000 && width*height <= 2_100_000 && Math.abs(width/height/ratio-1) <= 0.02;
}

function observedUsage(provider,usage) {
  const direct = provider === 'gemini';
  return {
    inputTokens:tokens(direct ? usage?.total_input_tokens : usage?.prompt_tokens),
    outputTokens:tokens(direct ? usage?.total_output_tokens : usage?.completion_tokens),
    totalTokens:tokens(usage?.total_tokens),
    costUsd:!direct && Number.isFinite(usage?.cost) && usage.cost >= 0 ? usage.cost : null,
  };
}

async function parseResponse(response,spec,input,apiKey) {
  if (response.status === 401 || response.status === 403) return failed('credentials_rejected');
  if (!response.ok || response.redirected) return failed('unknown');
  const result = JSON.parse(await limitedText(response.body,12*1024*1024));
  if (!result || result.error || (result.model !== undefined && result.model !== spec.model)) return failed('unknown');
  const imageBase64 = spec.provider === 'gemini' ? geminiImage(result) : openRouterImage(result,response.headers,spec);
  if (typeof imageBase64 !== 'string' || imageBase64.includes(apiKey)) return failed('unknown');
  const bytes = Buffer.from(imageBase64,'base64');
  if (bytes.includes(apiKey) || bytes.toString('base64') !== imageBase64 || !await validGeneratedPng(bytes)) return failed('unknown');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!matchesSize(spec.provider,input.aspectRatio,width,height)) return failed('unknown');
  return {
    status:'completed', retryAutomatically:false, profile:input.profile, provider:spec.provider, model:spec.model,
    imageBase64, mediaType:'image/png', width, height, usage:observedUsage(spec.provider,result.usage),
  };
}

/** Private, single-attempt evaluation. The caller owns consent, durable
 * reservation, spend limits and private persistence. No credential discovery. */
export async function evaluateImage(input,options) {
  let dispatched = false;
  try {
    if (!validateImageEvaluationInput(input)) return failed('invalid_request');
    // Snapshot before asynchronous PNG validation, including the selected
    // destination and the credential. Neither can change while awaiting I/O.
    const snapshot = structuredClone(input);
    const spec = imageEvaluationSpec(snapshot.profile);
    const {credential,fetch:fetchApi=globalThis.fetch,signal} = options;
    const {provider,apiKey} = credential;
    if (!credentialMatches(spec.provider,provider,apiKey) || typeof fetchApi !== 'function' || signal?.aborted) return failed('invalid_request');
    const build = spec.provider === 'gemini' ? geminiRequest : openRouterRequest;
    const {url,headers,body} = build(snapshot,spec,apiKey);
    if (Buffer.byteLength(body) > 3*1024*1024 || body.includes(apiKey)
        || !await validReferenceContents(snapshot.images,apiKey) || signal?.aborted) return failed('invalid_request');
    const timeout = AbortSignal.timeout(120_000);
    const requestSignal = signal ? AbortSignal.any([timeout,signal]) : timeout;
    dispatched = true;
    const response = await fetchApi(url,{
      method:'POST', headers:{'Content-Type':'application/json',...headers}, body, signal:requestSignal,
      cache:'no-store', credentials:'omit', redirect:'error',
    });
    const result = await parseResponse(response,spec,snapshot,apiKey);
    return requestSignal.aborted ? failed('unknown') : result;
  } catch {
    return failed(dispatched ? 'unknown' : 'invalid_request');
  }
}
