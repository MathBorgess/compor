import * as methods from '../../handlers/api/reference-onboarding/route.ts';
import { pagesRoute } from '../../lib/pages-route-adapter.ts';

export const config = { api: { bodyParser: false, responseLimit: false } };
export default pagesRoute('/api/reference-onboarding', methods);
