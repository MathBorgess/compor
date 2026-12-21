// The UI reports its own localized errors. Keep detailed Zod messages on the server.
import { config, uuid, ZodMiniISODateTime } from 'zod/mini';
import { _isoDateTime } from 'zod/v4/core';
import en from 'zod/v4/locales/en.js';

if(typeof window==='undefined')config(en());

export const datetimeWithOffset = /*#__PURE__*/ _isoDateTime(ZodMiniISODateTime, {offset: true});
export const uuidSchema = /*#__PURE__*/ uuid();

export {
  _default, array, boolean, catchall, discriminatedUnion, enum, extend,
  instanceof, int, literal, maxLength, maximum, minLength, minimum,
  nonnegative, null, nullable, number, object, optional, overwrite, positive,
  record, refine, regex, strictObject, string, superRefine, trim,
  union, unknown, uuid,
} from 'zod/mini';
export type * from 'zod/mini';
