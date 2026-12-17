import assert from 'node:assert/strict';
import test from 'node:test';
import {composerDayDecision,firstPostDisplayText,firstPostInstruction,postRequestTextIsValid,suggestFirstPostContext} from '../lib/first-post-intent.ts';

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

test('a conversa mostra o pedido original, sem alterar o histórico nem abreviar mensagens digitadas', () => {
  const photo = '00000000-0000-4000-8000-000000000001';
  const conflict='Oficina de sábado. Na agenda está domingo.\n\nPedido: use azul.';
  for (const message of [conflict, conflict.padEnd(4000,'a')]) {
    const adjustments = [{messageId:'m', context:{postContext:{message}}}];
    const text = firstPostInstruction(message,photo,composerDayDecision('Sábado'));
    const item = {id:'m',text};
    assert.equal(firstPostDisplayText(item,adjustments),message);
    assert.equal(item.text,text);
    assert.equal(firstPostDisplayText(item,[]),text);
    for (const typed of ['Outro pedido\n\nPedido: use azul.', text+' com detalhes']) {
      assert.equal(firstPostDisplayText({...item,text:typed},adjustments),typed);
    }
  }
});
