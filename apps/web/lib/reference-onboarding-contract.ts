import {z} from 'zod';

export const onboardingProvider = z.enum(['pinterest_oauth','browser_clipper']);
export const onboardingStep = z.enum(['connect_provider','approve_collections','start_soul','review_soul_draft','ready']);
export const onboardingStatus = z.strictObject({
  needsOnboarding:z.boolean(), nextStep:onboardingStep,
  activeConnections:z.array(z.strictObject({id:z.uuid(),provider:z.enum(['pinterest_oauth','browser_clipper','local_mcp'])})),
  approvedCollections:z.number().int().nonnegative(), analyzableItems:z.number().int().nonnegative(),
  soulDraft:z.strictObject({version:z.string(),markdown:z.string()}).nullable(),
  activeSoul:z.strictObject({version:z.string()}).nullable(), connectUrl:z.url(),
});
export const onboardingAction = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('connect_provider'),provider:onboardingProvider}),
  z.strictObject({action:z.literal('approve_collection'),connectionId:z.uuid(),externalId:z.string().min(1).max(200)}),
  z.strictObject({action:z.literal('start_soul_draft')}),
]);
export type OnboardingStatus = z.infer<typeof onboardingStatus>;
export type OnboardingProvider = z.infer<typeof onboardingProvider>;
