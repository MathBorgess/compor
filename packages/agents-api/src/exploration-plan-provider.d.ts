import type {PlannerProvider} from './exploration-planner.js';
export function createManagedExplorationPlanProvider(options:{apiKey:string;spendLimitCents?:number;fetch?:typeof fetch}):Readonly<PlannerProvider>;
