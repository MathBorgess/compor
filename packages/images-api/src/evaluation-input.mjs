import {pngSignature, validGeneratedPng} from './generated-png.mjs';

const ratios = Object.freeze(['4:5','9:16']);
const openRouter = (model,operator) => Object.freeze({
  provider:'openrouter', model, operator, aspectRatios:ratios, maxReferences:10,
});
const profiles = Object.freeze({
  muse:openRouter('meta/muse-image-2','meta'),
  flux:openRouter('black-forest-labs/flux-3-1-image','black-forest-labs'),
  seedream:openRouter('bytedance-seed/seedream-5-5','seed'),
  gemini:Object.freeze({
    provider:'gemini', model:'gemini-nano-banana-3', operator:'google', aspectRatios:ratios, maxReferences:14,
  }),
});

export function imageEvaluationSpec(profile) {
  return typeof profile === 'string' && Object.hasOwn(profiles,profile) ? profiles[profile] : null;
}

const exact = (value,keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key=>Object.hasOwn(value,key));

// Inspect baseline and progressive JPEG frame dimensions, not EXIF metadata.
// Rotation does not affect the shortest side or pixel area.
function jpegFrame(bytes) {
  if (bytes.length < 16 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return null;
  let offset = 2, frame;
  for (let i=0; i<1024 && offset+4<bytes.length; i++) {
    if (bytes[offset++] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset++;
    if (offset+3 >= bytes.length) return null;
    const marker = bytes[offset++], length = bytes.readUInt16BE(offset);
    if (length < 2 || offset+length > bytes.length-2) return null;
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      if (frame || length < 11 || length !== 8+3*bytes[offset+7]) return null;
      frame = {height:bytes.readUInt16BE(offset+3), width:bytes.readUInt16BE(offset+5)};
    }
    if (marker === 0xda) return frame && length >= 8 && offset+length < bytes.length-2 ? frame : null;
    offset += length;
  }
  return null;
}

function frameOf(image,bytes) {
  if (image.mime === 'image/jpeg') return jpegFrame(bytes);
  if (image.mime === 'image/png' && bytes.length >= 45 && bytes.subarray(0,8).equals(pngSignature)
      && bytes.toString('latin1',12,16) === 'IHDR') {
    return {width:bytes.readUInt32BE(16), height:bytes.readUInt32BE(20)};
  }
  return null;
}

function referencesAllowed(profile,images) {
  let total = 0, characters = 0, objects = 0;
  for (const image of images) {
    if (!exact(image,['mime','data']) && !exact(image,['mime','data','kind'])) return false;
    if (image.kind === 'character') characters++;
    else if (image.kind === 'object') objects++;
    else if (Object.hasOwn(image,'kind')) return false;
    if (typeof image.data !== 'string' || image.data.length > 2_800_000) return false;
    const bytes = Buffer.from(image.data,'base64');
    total += bytes.length;
    if (total > 2*1024*1024 || bytes.toString('base64') !== image.data) return false;
    const frame = frameOf(image,bytes);
    const minEdge = profile === 'flux' ? 256 : 1;
    if (!frame || Math.min(frame.width,frame.height) < minEdge || Math.max(frame.width,frame.height) > 2048) return false;
  }
  // For unlabeled files the most restrictive Google limit is four.
  return profile !== 'gemini' || images.length <= 4 ||
    (objects+characters === images.length && characters <= 4 && objects <= 10);
}

export function validateImageEvaluationInput(input) {
  if (!exact(input,['profile','aspectRatio','prompt','images','authorizeGeneration']) || input.authorizeGeneration !== true) return false;
  const spec = imageEvaluationSpec(input.profile);
  return Boolean(spec && spec.aspectRatios.includes(input.aspectRatio)
    && typeof input.prompt === 'string' && input.prompt.length <= 8000 && input.prompt.trim() && input.prompt.isWellFormed()
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|(?:sk-|AIza|AQ\.)[\w.-]{12,}/i.test(input.prompt)
    && Array.isArray(input.images) && input.images.length <= spec.maxReferences && referencesAllowed(input.profile,input.images));
}

export async function validReferenceContents(images,apiKey) {
  for (const image of images) {
    const bytes = Buffer.from(image.data,'base64');
    if (bytes.includes(apiKey) || (image.mime === 'image/png' && !await validGeneratedPng(bytes))) return false;
  }
  return true;
}
