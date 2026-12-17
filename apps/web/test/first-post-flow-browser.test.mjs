import assert from 'node:assert/strict';
import test from 'node:test';
import {
  skip, projectId, imageActionId, imageAttemptId, requestText, reply, fixture, button, editor, field,
  input, format, createProject,
} from './first-post-composer-fixture.mjs';

const planFrames = [
  ['Abertura', 'Fotografe com luz de janela', 'native_serial'],
  ['Orientação', 'Observe a direção da sombra', 'typo_breather'],
  ['Fechamento', 'Salve para a próxima foto', 'cta_closing'],
].map(([role, headline, layout], index) => ({
  id: `00000000-0000-4000-8000-00000000005${index}`, position: index + 1, role, headline, body: '', visualCue: '',
  composition: { layout, alt: `${headline}.` },
}));

async function mockCarouselPlan({ page, chats, actions }, withProposal) {
  await page.route('**/api/studio/chat', route => {
    const body = route.request().postDataJSON();
    chats.push(body);
    if (chats.length > 1) return route.fulfill({ status: 202, json: { status: 'completed', text: reply } });
    const { pieceId, revision, baseVersion } = body.context;
    const args = { projectId, requestId: '00000000-0000-4000-8000-000000000041', revision, pieceId, baseVersion,
      visualInvariants: 'Tipografia azul.', compositionMode: 'native_serial', frames: planFrames };
    return route.fulfill({ status: 202, json: { status: 'action_required',
      action: { name: 'compor_definir_plano_laminas', args }, actionBinding: 'synthetic-plan' } });
  });
  await page.route('**/api/studio/action', route => {
    const body = route.request().postDataJSON();
    actions.push(body);
    if (body.actionBinding === 'synthetic-decline') return route.fulfill({ status: 202, json: { status: 'completed', text: 'Proposta dispensada.' } });
    if (!withProposal) return route.fulfill({ status: 202, json: { status: 'completed', text: 'Plano pronto para revisão.' } });
    const prompt = 'Arte integral para a capa da oficina';
    const proposal = { prompt, operation: 'create', baseImageId: null, format: 'carousel', frameId: planFrames[0].id, frameIndex: 1, referenceIds: [] };
    return route.fulfill({ status: 202, json: { status: 'consent_required', requestId: body.requestId, attemptId: imageAttemptId,
      imageActionId, proposal, prompt, actionBinding: 'synthetic-artwork', declineBinding: 'synthetic-decline' } });
  });
}

for (const [label, viewport] of [
  ['web', { width: 1040, height: 960 }],
  ['mobile', { width: 390, height: 844 }],
]) {
  for (const withProposal of [true, false]) test(`${label}: revisa o plano do carrossel ${withProposal ? 'com proposta pendente' : 'após concluir o turno'}`, { skip, timeout: 90000 }, async t => {
    const scenario = await fixture(t, viewport, { artwork: true });
    const { page, chats, actions, imageRequests, versionWrites } = scenario;
    await mockCarouselPlan(scenario, withProposal);
    await createProject(page, 'Estúdio Editorial');
    await format(page).selectOption('carousel');
    await field(page, 'Quantas lâminas no carrossel?').fill(String(planFrames.length));
    await input(page).fill('Crie um carrossel sobre luz natural.');
    await button(editor(page), 'Gerar post').click();
    const conversation = editor(page).locator('.first-post-composer__chat-details');
    const preview = editor(page).getByRole('region', { name: 'Prévia do post' });
    const review = button(editor(page), 'Revisar plano').and(page.locator('button:not(details *)'));
    if (withProposal) await conversation.getByText('Recusar proposta', { exact: true }).waitFor({ state: 'attached' });
    else await conversation.getByText('Plano pronto para revisão.', { exact: true }).waitFor({ state: 'attached' });
    assert.equal(await conversation.evaluate(node => node.open), false);
    await review.and(page.locator(':enabled')).waitFor();
    for (const frame of planFrames) await preview.getByText(frame.headline).waitFor();
    assert.equal(await preview.getByText('Seu post aparece aqui').count(), 0);
    await review.click();
    await button(page, 'Compor lâminas').and(page.locator(':enabled')).waitFor();
    for (const frame of planFrames) await page.getByText(frame.headline, { exact: true }).filter({ visible: true }).waitFor();
    assert.equal(chats.length, 1);
    assert.equal(chats[0].context.postFormat, 'carousel');
    assert.deepEqual(actions.map(action => [action.actionBinding, action.result.status]), [['synthetic-plan', 'completed']]);
    if (withProposal) {
      await button(page, 'Pedir ajuste no estúdio').click();
      await button(conversation, 'Revisar plano').and(page.locator(':enabled')).waitFor();
      const message = conversation.getByRole('textbox', { name: 'Sua mensagem' });
      const send = button(conversation, 'Enviar →');
      const adjustment = 'Quero uma capa mais clara.';
      await message.fill(adjustment);
      assert.equal(await send.isDisabled(), true);
      await button(conversation, 'Recusar proposta').click();
      await conversation.getByText('Proposta dispensada.', { exact: true }).waitFor();
      assert.equal(await message.inputValue(), adjustment);
      assert.equal(actions.length, 2);
      assert.equal(actions[1].actionBinding, 'synthetic-decline');
      assert.equal(actions[1].result.status, 'declined');
      assert.equal(actions[1].requestId, chats[0].requestId);
      await send.click();
      await conversation.getByText(reply, { exact: true }).waitFor();
      assert.equal(chats.length, 2);
      assert.equal(chats[1].message, adjustment);
      assert.equal(chats[1].conversationId, chats[0].conversationId);
    }
    assert.deepEqual(imageRequests, []);
    assert.deepEqual(versionWrites, []);
  });

  test(`${label}: acompanha o pedido em andamento com a conversa recolhida`, { skip, timeout: 90000 }, async t => {
    const { page, chats, imageRequests } = await fixture(t, viewport, { artwork: true });
    await createProject(page, 'Ateliê da Rua');
    await input(page).fill(requestText);
    await page.route('**/api/studio/chat', route => {
      chats.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { status: 'running' } });
    });
    const poll = page.waitForResponse(response => new URL(response.url()).pathname === '/api/studio/chat' && response.request().postDataJSON().op === 'poll');
    await button(editor(page), 'Gerar post').click();
    await poll;
    const progress = editor(page).getByRole('progressbar', { name: 'Acompanhamento da tentativa', exact: true });
    await progress.waitFor();
    assert.equal(await progress.evaluate(node => node.closest('details') === null), true);
    assert.equal(await editor(page).locator('.first-post-composer__chat-details').evaluate(node => node.open), false);
    assert.equal(await editor(page).getByText('Resultado a confirmar', { exact: true }).isVisible(), false);
    assert.ok(chats.slice(1).every(body => body.op === 'poll' && body.requestId === chats[0].requestId));
    assert.deepEqual(imageRequests, []);
  });
}
