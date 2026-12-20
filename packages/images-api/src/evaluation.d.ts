export type ImageEvaluationProfile = 'muse' | 'flux' | 'seedream' | 'gemini';
export type ImageEvaluationCredential = Readonly<{provider:'openrouter' | 'gemini'; apiKey:string}>;
export type ImageEvaluationInput = Readonly<{
  profile: ImageEvaluationProfile;
  aspectRatio: '4:5' | '9:16';
  prompt: string;
  images: readonly Readonly<{mime:'image/png' | 'image/jpeg'; data:string; kind?:'object' | 'character'}>[];
  authorizeGeneration: true;
}>;
export type ImageEvaluationSpec = Readonly<{
  provider: ImageEvaluationCredential['provider'];
  model: string;
  operator: 'meta' | 'black-forest-labs' | 'seed' | 'google';
  aspectRatios: readonly ImageEvaluationInput['aspectRatio'][];
  maxReferences: number;
}>;
export type ImageEvaluationUsage = Readonly<{
  inputTokens:number|null;
  outputTokens:number|null;
  totalTokens:number|null;
  costUsd:number|null;
}>;
export type ImageEvaluationResult =
  | {status:'invalid_request'|'credentials_rejected'|'unknown'; retryAutomatically:false}
  | {status:'completed'; retryAutomatically:false; profile:ImageEvaluationProfile;
     model:string; provider:ImageEvaluationCredential['provider']; mediaType:'image/png';
     imageBase64:string; width:number; height:number; usage:ImageEvaluationUsage};
export function imageEvaluationSpec(profile:ImageEvaluationProfile): ImageEvaluationSpec;
export function imageEvaluationSpec(profile:unknown): ImageEvaluationSpec | null;
export function validateImageEvaluationInput(value:unknown): value is ImageEvaluationInput;
export function evaluateImage(input:ImageEvaluationInput, options:{
  credential:ImageEvaluationCredential;
  fetch?:typeof fetch;
  signal?:AbortSignal;
}): Promise<ImageEvaluationResult>;
