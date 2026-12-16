import * as z from './schema.ts';
import { boardSlugSchema } from './phoenix/catalog.ts';
import {compactFeedbackText,currentExplorationFeedback} from './current-exploration-feedback.ts';

function pinUrl(maxLength:number,hostname:string,pathname:RegExp) {
  return z.string().check(z.maxLength(maxLength)).check(z.refine(value=>{
    try {const url=new URL(value);return url.protocol==='https:'&&url.hostname===hostname&&!url.port&&!url.username&&!url.password&&!url.search&&!url.hash&&pathname.test(url.pathname);}catch{return false;}
  }));
}
export const pinOriginSchema = pinUrl(300,'www.pinterest.com',/^\/pin\/[A-Za-z0-9_-]{1,160}\/$/);
export const pinPreviewSchema = pinUrl(1000,'i.pinimg.com',/^\/[a-zA-Z0-9_./%-]+\.(?:jpe?g|png)$/i);
export const exploredReferenceSchema = z.strictObject({ id: z.string().check(z.regex(/^[A-Za-z0-9_-]{1,160}$/)), title: z.string().check(z.trim()).check(z.minLength(1)).check(z.maxLength(300)), board: boardSlugSchema, originUrl: pinOriginSchema, previewUrl: pinPreviewSchema });
export type ExploredReference = z.infer<typeof exploredReferenceSchema>;
export const referenceSearchResponseSchema = z.strictObject({ status: z.enum(['ok','empty','unavailable']), references: z.array(exploredReferenceSchema).check(z.maxLength(12)) });
export const referenceHistoryEntrySchema = z.extend(exploredReferenceSchema,{approvedVersions:z.number().check(z.int()).check(z.minimum(0)).check(z.maximum(2147483647)),selectedAt:z.datetimeWithOffset});
export type ReferenceHistoryEntry = z.infer<typeof referenceHistoryEntrySchema>;
export const referenceHistoryResponseSchema = z.strictObject({references:z.array(referenceHistoryEntrySchema).check(z.maxLength(100))});
const signalShape = {id:z.uuid(),projectId:z.uuid(),pieceId:z.optional(z.uuid()),originUrl:pinOriginSchema,board:boardSlugSchema,action:z.enum(['selected','rejected','comment']),comment:z.string().check(z.trim()).check(z.maxLength(1000)),supersedes:z.nullable(z.uuid()),reference:z.optional(exploredReferenceSchema)};
function validSignal(value:z.infer<z.ZodMiniObject<typeof signalShape>>,ctx:z.core.$RefinementCtx<z.infer<z.ZodMiniObject<typeof signalShape>>>) {
  if(value.action==='comment' && !value.comment)ctx.addIssue({code:'custom',message:'Comentário vazio'});
  if(value.reference && (value.action!=='selected'||value.reference.originUrl!==value.originUrl||value.reference.board!==value.board||value.reference.originUrl!==`https://www.pinterest.com/pin/${value.reference.id}/`))ctx.addIssue({code:'custom',message:'Referência não corresponde à seleção'});
}
const createReferenceSignalInputSchema=()=>z.strictObject(signalShape).check(z.superRefine(validSignal));
export const referenceSignalInputSchema=/*#__PURE__*/createReferenceSignalInputSchema();
export const referenceSignalSchema=z.strictObject({...signalShape,createdAt:z.datetimeWithOffset}).check(z.superRefine(validSignal));
export type ReferenceSignal = z.infer<typeof referenceSignalSchema>;
export const referenceSignalsResponseSchema = z.strictObject({ signals: z.array(referenceSignalSchema).check(z.maxLength(500)) });
export function currentReferenceFeedback(signals:ReferenceSignal[]) {
  return currentExplorationFeedback(signals,item=>item.originUrl,item=>Boolean(item.comment))
    .map(item=>({action:item.action,comment:compactFeedbackText(item.comment,200),composition:`Referência Pinterest: ${item.board}`.slice(0,80),contrast:''}));
}
