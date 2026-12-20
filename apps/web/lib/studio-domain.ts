import {postNameText} from './post-catalog';
import * as z from './schema.ts';
import { pinOriginSchema } from './reference-exploration-contract.ts';
import { boardSlugSchema } from './phoenix/catalog.ts';
import { carouselMatchesFrames, carouselPlanSchema, carouselRenderSchema } from './studio-carousel-contract.ts';

const id = z.string();
const uuidText = z.string().check(z.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i));
const creativeFieldText = (limit:number) => z.string().check(z.maxLength(limit)).check(z.refine(value => !/[\u0000-\u001f\u007f]/.test(value) && !/sk-[^\s]+/i.test(value)));
const multilineSafeText = (limit:number) => z.string().check(z.maxLength(limit)).check(z.refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) && !/sk-[^\s]+/i.test(value)));
export const postFormatSchema = z.enum(['single','carousel','collection','story']);
export type PostFormat = z.infer<typeof postFormatSchema>;
export const brandVoiceSchema = z.strictObject({tone:multilineSafeText(1000),examples:multilineSafeText(1000),avoid:multilineSafeText(1000)});
export type BrandVoice = z.infer<typeof brandVoiceSchema>;
export const pieceFrameSchema = z.strictObject({
  id: uuidText,
  position: z.number().check(z.int()).check(z.minimum(1)).check(z.maximum(10)),
  role: creativeFieldText(80),
  headline: z.string().check(z.maxLength(500)).check(z.refine(value => !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(value) && !/sk-[^\s]+/i.test(value))),
  body: multilineSafeText(1000),
  visualCue: multilineSafeText(500),
  assetId: z.nullable(uuidText),
});
export type PieceFrame = z.infer<typeof pieceFrameSchema>;
export const creativeFieldSchema = z.strictObject({id:uuidText,label:creativeFieldText(80).check(z.refine(value=>value.trim().length>0)),value:creativeFieldText(500),origin:z.enum(['user','agent'])});
export type CreativeField = z.infer<typeof creativeFieldSchema>;
export const pieceContentSchema = z.strictObject({
  headline:z.string(),
  price:z.string(),
  date:z.string(),
  caption:z.string(),
  captionOrigin:z.enum(['user','agent']),
  fields:z.optional(z.array(creativeFieldSchema).check(z.maxLength(20)).check(z.refine(fields=>new Set(fields.map(field=>field.id.toLowerCase())).size===fields.length))),
  format:z.optional(postFormatSchema),
  visualInvariants:z.optional(multilineSafeText(1000)),
  frames:z.optional(z.array(pieceFrameSchema).check(z.minLength(2)).check(z.maxLength(10)).check(z.refine(frames=>new Set(frames.map(frame=>frame.id.toLowerCase())).size===frames.length && new Set(frames.map(frame=>frame.position)).size===frames.length && frames.every(frame=>frame.position<=frames.length)))),
  carouselPlan:z.optional(carouselPlanSchema),
  carouselRender:z.optional(carouselRenderSchema),
}).check(z.refine(carouselMatchesFrames));
export type PieceContent = z.infer<typeof pieceContentSchema>;
export const approvalSchema = z.union([z.strictObject({status:z.literal('unapproved')}),z.strictObject({status:z.literal('approved'),kind:z.enum(['explicit','inherited']),sourceVersion:z.number(),at:z.string()})]);
export type Approval = z.infer<typeof approvalSchema>;
export const draftContextSchema = z.strictObject({pieceId:id,baseVersion:z.number(),expectedLatestVersion:z.number()});
export type DraftContext = z.infer<typeof draftContextSchema>;
export type StudioDraft = z.infer<typeof draftSchema>;
export type Draft = StudioDraft;
export const referenceSourceSchema = z.union([
  z.strictObject({originUrl:pinOriginSchema,board:boardSlugSchema,title:z.optional(z.string().check(z.trim()).check(z.minLength(1)).check(z.maxLength(300)))}),
  z.strictObject({kind:z.literal('generated'),projectId:z.uuidSchema,imageId:z.uuidSchema,ordinal:z.optional(z.number().check(z.int()).check(z.positive()))}),
  z.strictObject({kind:z.literal('local-upload')}),
]);
export const referenceSchema = z.strictObject({id,name:z.string(),mime:z.enum(['image/png','image/jpeg']),size:z.number(),width:z.number(),height:z.number(),source:z.optional(referenceSourceSchema)});
export type StudioReference = z.infer<typeof referenceSchema>;
export type Reference = StudioReference;
const markBase={id,pieceId:id,baseVersion:z.number(),note:z.string(),frameId:z.optional(uuidText)};
export const markSchema=z.discriminatedUnion('kind',[z.strictObject({...markBase,kind:z.literal('area'),x:z.number(),y:z.number(),width:z.number(),height:z.number()}),z.strictObject({...markBase,kind:z.literal('element'),elementId:z.string()})]);
export type StudioMark=z.infer<typeof markSchema>;
export type Mark=StudioMark;
export const creativeExampleSchema=z.strictObject({description:z.string(),referenceId:z.nullable(id)});
export const criterionSchema=z.strictObject({id,viewpoint:z.enum(['creator','recipient']),dimension:z.enum(['visual','message']),statement:z.string(),example:creativeExampleSchema,counterexample:creativeExampleSchema,provenance:z.enum(['hypothesis','creator_report','buyer_report','public_source']),source:z.string(),tension:z.string()});
export type CreativeCriterion=z.infer<typeof criterionSchema>;
export const decisionSchema=z.strictObject({id,criterionId:id,choice:z.enum(['accept','reject','reopen']),reason:z.string(),at:z.string()});
export type CreativeDecision=z.infer<typeof decisionSchema>;
export const directionSchema=z.strictObject({criteria:z.array(criterionSchema),decisions:z.array(decisionSchema)});
export type CreativeDirection=z.infer<typeof directionSchema>;
export const personaSchema=z.strictObject({audience:z.string(),situation:z.string(),need:z.string(),culturalReferences:z.string(),claims:z.array(z.strictObject({id,text:z.string(),provenance:z.enum(['hypothesis','creator_report','buyer_report','public_source','unknown']),source:z.string()}))});
export type Persona=z.infer<typeof personaSchema>;
export const briefSchema=z.strictObject({offer:z.string(),audience:z.string(),action:z.string(),direction:z.string()});
export type Brief=z.infer<typeof briefSchema>;
const postText=z.string().check(z.maxLength(4000)).check(z.refine(value=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|sk-[^\s]+/i.test(value)));
export const postContextSchema=z.strictObject({objective:postText,message:postText,action:postText});
export type PostContext=z.infer<typeof postContextSchema>;
export const completedExplorationSchema=z.strictObject({imageId:z.uuidSchema,ordinal:z.number().check(z.int()).check(z.positive())});
const explorationScopeSchema=z.union([z.literal('references'),z.uuidSchema]);
export const creationContextSchema=z.strictObject({postContext:postContextSchema,references:z.array(referenceSchema).check(z.maxLength(20)),explorationSource:z.optional(z.extend(completedExplorationSchema,{projectId:z.uuidSchema,conversationId:explorationScopeSchema}))});
export const explorationCandidateSchema=z.extend(completedExplorationSchema,{creationContext:z.optional(creationContextSchema)});
export const visualChoiceSchema=z.strictObject({
  version:z.literal(3),
  intent:z.enum(['show','process','invite']),
  textMode:z.enum(['none','approved']),
  approvedText:z.optional(postText.check(z.minLength(1)).check(z.maxLength(500)).check(z.refine(value=>!/[\r\n\u2028\u2029]/.test(value)))),
  vary:z.enum(['explore','distance','light','angle','gesture']),
  repair:z.optional(z.literal('hands')),
  sources:z.array(z.strictObject({
    id:z.uuidSchema,
    aspect:z.enum(['subject','gesture','colors','composition','light','inspiration']),
  })).check(z.minLength(1)).check(z.maxLength(20)).check(z.refine(items=>new Set(items.map(item=>item.id.toLowerCase())).size===items.length)),
}).check(z.refine(choice=>choice.vary==='explore'&&!choice.repair||choice.sources.some(source=>source.aspect!=='inspiration')))
  .check(z.refine(choice=>choice.sources.every(source=>source.aspect!==choice.vary)))
  .check(z.refine(choice=>!Object.hasOwn(choice,'repair')||choice.repair==='hands'))
  .check(z.refine(choice=>choice.textMode==='approved'
  ? !!choice.approvedText && choice.approvedText===choice.approvedText.trim()
  : !Object.hasOwn(choice,'approvedText')));
export type VisualChoice=z.infer<typeof visualChoiceSchema>;
export const visualHistoryLimit=9;
const visualHistorySchema=z.array(z.nullable(visualChoiceSchema)).check(z.minLength(1)).check(z.maxLength(visualHistoryLimit));
const explorationSelectionSchema=z.strictObject({
  preferred:z.optional(explorationCandidateSchema),
  previous:z.array(explorationCandidateSchema).check(z.maxLength(2)),
});
export const draftSchema=z.extend(draftContextSchema,{content:pieceContentSchema,dirty:z.boolean(),approval:approvalSchema,creationContext:z.optional(creationContextSchema)});
const composerDraftSchema=z.strictObject({
  pendingName:z.optional(postNameText),
  checkedMissing:z.optional(z.literal(true)),
  pendingReference:z.optional(referenceSchema),
});
export const postSettingsSchema=z.extend(postContextSchema,{name:z._default(postNameText,''),deleted:z._default(z.boolean(),false),prepared:z._default(z.boolean(),true),composer:z.optional(composerDraftSchema),format:z._default(postFormatSchema,'single'),targetFrameCount:z._default(z.number().check(z.int()).check(z.minimum(1)).check(z.maximum(10)),1),direction:z._default(directionSchema,{criteria:[],decisions:[]}),referenceIds:z.array(z.uuidSchema).check(z.maxLength(20)),excludedReferenceIds:z.array(z.uuidSchema).check(z.maxLength(20)),productPhotoId:z.optional(z.uuidSchema)});
export const offerFactSchema=z.strictObject({id:z.uuidSchema,label:creativeFieldText(80).check(z.refine(value=>value.trim().length>0)),value:z.string().check(z.maxLength(4000)).check(z.refine(value=>!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]|sk-[^\s]+/i.test(value))),status:z.enum(['confirmed','pending','omitted'])});
export type OfferFact=z.infer<typeof offerFactSchema>;
export const requestStatusSchema=z.enum(['pending','in_progress','consent_required','completed','failed','unknown']);
export type RequestStatus=z.infer<typeof requestStatusSchema>;
export const conversationIdSchema=z.union([z.literal('references'),z.uuidSchema]);
export const messageSchema=z.strictObject({id,role:z.enum(['user','assistant','system']),text:z.string(),createdAt:z.string(),context:z.nullable(draftContextSchema),status:requestStatusSchema,conversationId:z.optional(conversationIdSchema)});
export type StudioMessage=z.infer<typeof messageSchema>;
export const adjustmentContextSchema=z.extend(draftContextSchema,{projectId:id,instruction:z.string(),marks:z.array(markSchema),references:z.array(referenceSchema),approval:approvalSchema,direction:z.optional(directionSchema),conversationId:z.optional(conversationIdSchema),postContext:z.optional(postContextSchema)});
export type AdjustmentContext=z.infer<typeof adjustmentContextSchema>;
export const adjustmentResultSchema=z.strictObject({messageId:z.optional(id),text:z.optional(z.string()),assetId:z.optional(id)});
export type AdjustmentResult=z.infer<typeof adjustmentResultSchema>;
export const adjustmentSchema=z.strictObject({id,messageId:id,createdAt:z.string(),status:requestStatusSchema,context:adjustmentContextSchema,result:z.optional(adjustmentResultSchema)});
export type Adjustment=z.infer<typeof adjustmentSchema>;
export const eventSchema=z.strictObject({id,type:z.enum(['context_frozen','operation_in_progress','action_required','operation_completed','operation_failed','outcome_unknown','version_saved','approval_explicit']),requestId:z.nullable(id),sequence:z.number()});
export type StudioEvent=z.infer<typeof eventSchema>;
export const actionResultSchema=z.strictObject({status:z.enum(['completed','declined','unknown','pending_confirmation']),revision:z.optional(z.number()),projectId:z.optional(id),pieceId:z.optional(z.nullable(id)),baseVersion:z.optional(z.nullable(z.number())),expectedLatestVersion:z.optional(z.number()),version:z.optional(z.number()),unsaved:z.optional(z.boolean()),carouselCompositionAvailable:z.optional(z.boolean()),local:z.optional(z.boolean()),title:z.optional(z.string()),feedbackStatus:z.optional(z.enum(['recorded','ambiguous','quote_not_found','reference_unavailable']))});
export type ActionResult=z.infer<typeof actionResultSchema>;
export const actionReceiptSchema=z.strictObject({requestId:id,fingerprint:z.string(),result:actionResultSchema});
export type ActionReceipt=z.infer<typeof actionReceiptSchema>;
export const workflowSchema=z.strictObject({phase:z.enum(['context','ai','references','ready']),view:z.enum(['posts','prepare-post','compose','studio']),referencePieceId:z._default(z.nullable(z.uuidSchema),null),pendingPost:z._default(z.nullable(z.extend(postContextSchema,{pieceId:z.uuidSchema,name:postNameText,initial:z.optional(z.literal(true)),format:z._default(postFormatSchema,'single'),targetFrameCount:z._default(z.number().check(z.int()).check(z.minimum(1)).check(z.maximum(10)),1)})),null),aiPreference:z.enum(['default','byok','none']),contextStep:z._default(z.number().check(z.int()).check(z.minimum(0)).check(z.maximum(2)),0),contextStarted:z._default(z.boolean(),false),selections:z._default(z.record(z.uuidSchema,z.number().check(z.int()).check(z.nonnegative())),{}),latestExplorations:z.optional(z.record(explorationScopeSchema,explorationCandidateSchema)),
  explorationSelections:z.optional(z.record(explorationScopeSchema,explorationSelectionSchema)),
  visualChoices:z.optional(z.record(explorationScopeSchema,visualHistorySchema)),
  referenceHandoff:z.optional(z.nullable(explorationScopeSchema))});
export type StudioWorkflow=z.infer<typeof workflowSchema>;
export const studioStateSchema=z.strictObject({schemaVersion:z.literal(4),projectReferenceIds:z.array(z.uuidSchema).check(z.maxLength(20)),posts:z.record(z.uuidSchema,postSettingsSchema),workflow:workflowSchema,userId:id,projectId:id,revision:z.number(),projectTitleProvisional:z._default(z.boolean(),false),projectIdea:z._default(z.string().check(z.maxLength(4000)),''),brief:briefSchema,brandVoice:z.optional(brandVoiceSchema),persona:personaSchema,offerFacts:z.optional(z.array(offerFactSchema).check(z.maxLength(20)).check(z.refine(facts=>new Set(facts.map(fact=>fact.id.toLowerCase())).size===facts.length))),selection:z.nullable(z.strictObject({pieceId:id,baseVersion:z.number()})),drafts:z.array(draftSchema),messages:z.array(messageSchema),marks:z.array(markSchema),references:z.array(referenceSchema),adjustments:z.array(adjustmentSchema),events:z.array(eventSchema),actionReceipts:z._default(z.array(actionReceiptSchema),[]),direction:z._default(directionSchema,{criteria:[],decisions:[]})});
export type StudioState=z.infer<typeof studioStateSchema>;
export type StudioScope=Pick<StudioState,'userId'|'projectId'>;
export interface StoredImage {file:Blob;metadata?:unknown}
