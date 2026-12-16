import type { PostFormat, PostFormatSpec } from './index.js';

export declare const POST_FORMATS: readonly PostFormat[];
export declare const FORMAT_FRAME_LIMITS: Readonly<Record<PostFormat, Pick<
  PostFormatSpec, 'minFrames' | 'maxFrames' | 'defaultFrames' | 'multiFrame'
>>>;

export declare function isPostFormat(value: unknown): value is PostFormat;
export declare function normalizePostFormat(value: unknown): PostFormat;
