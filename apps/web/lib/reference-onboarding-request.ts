import * as z from './schema.ts';
import {onboardingProviders} from './reference-onboarding-contract.ts';

export const onboardingAction = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('connect_provider'),provider:z.enum(onboardingProviders)}),
  z.strictObject({action:z.literal('approve_collection'),connectionId:z.uuid(),externalId:z.string().check(z.minLength(1),z.maxLength(200))}),
  z.strictObject({action:z.literal('start_soul_draft')}),
]);
