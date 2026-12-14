import {approvedLibrarySearchQuerySchema,approvedLibrarySearchResultSchema,type ApprovedLibrarySearchQuery} from './approved-reference-library.ts';
import type {Actor} from './agent-auth.ts';
import type {AuthConfig} from './supabase.ts';

export function createApprovedReferenceSearch(config:Pick<AuthConfig,'service'|'key'>,fetchApi:typeof fetch=fetch) {
  return async ({actor,query}:{actor:Actor;query:ApprovedLibrarySearchQuery}) => {
    const input = approvedLibrarySearchQuerySchema.parse(query);
    const url = new URL('/rest/v1/rpc/search_approved_references',config.service);
    const response = await fetchApi(url,{
      method:'POST', headers:{apikey:config.key,authorization:`Bearer ${actor.token}`,'content-type':'application/json'},
      body:JSON.stringify({p_query:input.query,p_limit:input.limit}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error('approved_reference_search_unavailable');
    return approvedLibrarySearchResultSchema.parse({items:await response.json(),retrievalOnly:true,authorizesGenerationInput:false});
  };
}
