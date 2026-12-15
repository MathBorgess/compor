import * as z from './schema.ts';

export const onboardingProviders = ['pinterest_oauth','browser_clipper'] as const;
const onboardingStep = z.enum(['connect_provider','approve_collections','start_soul','review_soul_draft','ready']);
const connectUrl = z.string().check(z.superRefine((value, ctx) => {
  try { new URL(value.trim()); }
  catch { ctx.addIssue({code:'invalid_format',format:'url',input:value}); }
}), z.overwrite(value => value.trim().replace(/[\t\n\r]/g, '')));
export const onboardingStatus = z.strictObject({
  needsOnboarding:z.boolean(), nextStep:onboardingStep,
  activeConnections:z.array(z.strictObject({id:z.uuid(),provider:z.enum([...onboardingProviders,'local_mcp'])})),
  approvedCollections:z.int().check(z.nonnegative()), analyzableItems:z.int().check(z.nonnegative()),
  soulDraft:z.nullable(z.strictObject({version:z.string(),markdown:z.string()})),
  activeSoul:z.nullable(z.strictObject({version:z.string()})), connectUrl,
});
export type OnboardingStatus = z.infer<typeof onboardingStatus>;
export type OnboardingProvider = (typeof onboardingProviders)[number];
