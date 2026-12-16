import * as z from './schema.ts';
import {compactFeedbackText,currentExplorationFeedback} from './current-exploration-feedback.ts';
const safeText=z.string().check(z.trim()).check(z.maxLength(1000)).check(z.refine(value=>!/[\u0000-\u0008\u000b-\u001f\u007f]|sk-[^\s]+/i.test(value)));
export const explorationPlanSchema=z.strictObject({composition:safeText.check(z.minLength(1)).check(z.maxLength(300)),contrast:safeText.check(z.minLength(1)).check(z.maxLength(300))});
const signalShape={id:z.uuid(),projectId:z.uuid(),pieceId:z.optional(z.uuid()),imageId:z.uuid(),action:z.enum(['selected','rejected','comment']),comment:safeText,supersedes:z.nullable(z.uuid())};
const createGeneratedSignalInputSchema=()=>z.strictObject(signalShape).check(z.superRefine((value,ctx)=>{if(value.action==='comment'&&!value.comment)ctx.addIssue({code:'custom',message:'Comentário vazio'});}));
export const generatedSignalInputSchema=/*#__PURE__*/createGeneratedSignalInputSchema();
export const generatedSignalSchema=z.strictObject({...signalShape,createdAt:z.datetimeWithOffset,plan:z.nullable(explorationPlanSchema)});
export const generatedSignalsSchema=z.strictObject({signals:z.array(generatedSignalSchema).check(z.maxLength(500))});
export type GeneratedSignal=z.infer<typeof generatedSignalSchema>;
export type ExplorationPlan=z.infer<typeof explorationPlanSchema>;
export function currentGeneratedFeedback(signals:GeneratedSignal[]) {
  return currentExplorationFeedback(signals,item=>item.imageId)
    .map(item=>({action:item.action,comment:compactFeedbackText(item.comment,200),composition:compactFeedbackText(item.plan?.composition??'',80),contrast:compactFeedbackText(item.plan?.contrast??'',80)}));
}
