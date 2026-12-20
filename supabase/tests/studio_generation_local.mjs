// Only a task-owned local Supabase. Input is the CLI's status JSON through stdin.
// Never forward a production credential, listen on a port or contact a model.
import assert from 'node:assert/strict';
import { json } from 'node:stream/consumers';
import { generationFlow, postReferenceScenarios, service } from '../../scripts/quality/fixtures/generation-flow.mjs';

const { API_URL, ANON_KEY } = await json(process.stdin);
const root = new URL(API_URL);
if (root.origin !== API_URL || root.protocol !== 'http:' || root.hostname !== '127.0.0.1' ||
    !root.port || root.port !== process.env.COMPOR_RECOVERY_PORT || !ANON_KEY) throw Error('Expected explicit local Supabase port');
const fetchApi = async (url, options) => {
  const endpoint = new URL(url);
  assert.equal(endpoint.origin, service);
  const target = new URL(root);
  target.pathname = endpoint.pathname;
  target.search = endpoint.search;
  return fetch(target, {...options, redirect:'error'});
};
async function account() {
  const response = await fetchApi(new URL('/auth/v1/signup', service), {
    method:'POST', headers:{apikey:ANON_KEY, 'Content-Type':'application/json'}, body:'{}',
    signal:AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, 'Local anonymous sign-up');
  const {user, access_token} = await response.json();
  assert.ok(user?.id && access_token);
  return {userId:user.id, token:access_token};
}

const actor = await account(), other = await account();
const result = await generationFlow({actor, other, key:ANON_KEY, fetchApi});
assert.deepEqual(result, {plans:2, proposals:3, postCalls:3});
console.log('PASS Supabase local', result);
for (const scenario of postReferenceScenarios) {
  const next = await generationFlow({actor:await account(), other, key:ANON_KEY, fetchApi, scenario});
  assert.deepEqual(next, {plans:2, proposals:3, postCalls:0});
  console.log('PASS Supabase local', scenario, next);
}
