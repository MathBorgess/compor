import assert from 'node:assert/strict';
import test from 'node:test';
import {firstPostInstruction,postRequestTextIsValid,suggestFirstPostContext} from '../lib/first-post-intent.ts';

test('first post context suggestions preserve choices and only use literal parts of the request', () => {
  assert.deepEqual(suggestFirstPostContext('Divulgar meu curso para iniciantes.', {offer:'',audience:''}), {
    offer:'meu curso',audience:'iniciantes',
  });
  assert.deepEqual(suggestFirstPostContext('Divulgar meu curso para iniciantes.', {offer:'Já preenchida',audience:''}), {
    audience:'iniciantes',
  });
  assert.deepEqual(suggestFirstPostContext('Quero preparar um post.', {offer:'',audience:''}), {});
});

test('first post instructions use the selected photo and fit the existing chat contract', () => {
  const photo = '00000000-0000-4000-8000-000000000001';
  assert.match(firstPostInstruction('Divulgar meu curso',photo),new RegExp(photo));
  assert.match(firstPostInstruction('Divulgar meu curso'),/Divulgar meu curso/);
  assert.ok(firstPostInstruction('a'.repeat(4000),photo).length <= 4000);
  assert.equal(postRequestTextIsValid('a'.repeat(4001)),false);
});
