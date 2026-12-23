import * as methods from '../../../../handlers/api/studio/pinterest/[operation]/route.ts';
import {pagesRoute} from '../../../../lib/pages-route-adapter.ts';

export const config = {api: {bodyParser: false, responseLimit: false}, maxDuration: 30};
export default pagesRoute('/api/studio/pinterest/[operation]', methods);
