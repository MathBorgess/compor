import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const secret = '12'.repeat(32);
const proof = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex');

async function migrate(t) {
  const dir = await mkdtemp(join(tmpdir(), 'compor-attempt-recovery-'));
  let db = new PGlite(dir);
  t.after(async () => {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });
  await db.exec('create database compor_verify');
  await db.close();
  db = new PGlite(dir, { database: 'compor_verify', username: 'postgres' });
  const migrations = (await readdir(new URL('supabase/migrations/', root))).filter(name => name.endsWith('.sql')).sort();
  const schema = await Promise.all([
    read('scripts/verification/infra/baseline.sql'),
    ...migrations.map(name => read('supabase/migrations/' + name)),
  ]);
  await db.exec("begin; set local compor.verification_baseline='synthetic-offline-v1';\n" + schema.join('\n') + '\ncommit;');
  return db;
}

test('recuperação de tentativas com as migrações em ordem', async t => {
  const db = await migrate(t);
  const scalar = async (sql, params = []) => (await db.query('select ' + sql + ' as value', params)).rows[0].value;
  await t.test('prova SQL com duas identidades, fechamento idempotente e recusa de reservas tardias', async () => {
    await db.exec("set compor.attempt_recovery_proof = 'allow-empty-isolated'");
    await db.exec(await read('supabase/tests/studio_attempt_recovery_rollback.sql'));
    assert.equal((await db.query('select * from public.projects')).rows.length, 0);
  });

  const [alice, bob, origin, current, other, piece, request, batch, intent, plan] =
    Array.from({ length: 10 }, () => randomUUID());
  await db.query('insert into auth.users(id) values ($1),($2)', [alice, bob]);
  await db.query("insert into public.projects(id,owner_id,title) values ($1,$2,'Origem'),($3,$2,'Atual'),($4,$5,'Outro')",
    [origin, alice, current, other, bob]);
  await db.query("insert into public.piece_versions(project_id,piece_id,version,content) values ($1,$2,1,'{}')", [origin, piece]);
  const authenticate = async owner => {
    await db.exec('set local role authenticated');
    await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ role: 'authenticated', sub: owner })]);
  };
  const scenario = (name, verify) => t.test(name, async () => {
    await db.exec('begin');
    try {
      await authenticate(alice);
      await verify();
    } finally {
      await db.exec('rollback');
    }
  });
  const inspect = (entry = current, batchId = batch, intentId = intent) =>
    scalar('public.inspect_studio_attempts($1,$2,$3,$4)', [entry, request, batchId, intentId]);
  const close = () => scalar('public.close_unsubmitted_studio_attempt($1,$2)', [origin, request]);
  const denied = { status: 'unverified', requestId: request };
  const start = async () => {
    const created = await scalar('public.reserve_studio_turn($1,$2,$3)', [origin, request, proof]);
    assert.equal(created.status, 'reserved');
    await scalar("public.set_studio_turn_state($1,$2,'action_required','turn_one')", [origin, request]);
    return created.turn.attempt_id;
  };
  const reserve = async (attempt, call = 'exec_one') => {
    const row = await db.query("select * from public.reserve_image_tool_call($1,$2,1,$3,'sess_one','turn_one',$4)",
      [origin, piece, attempt, call]);
    return row.rows[0].reservation_id;
  };
  const claim = async id => {
    await db.query('select * from public.declare_image_generation_consent($1,true)', [id]);
    return (await db.query('select * from public.claim_post_image_execution_proven($1,$2)', [id, proof])).rows[0];
  };
  const storePostImage = assetId => db.query("insert into storage.objects(bucket_id,name) values ('compor-project-images',$1)",
    [[alice, origin, piece, 1, assetId].join('/') + '.png']);

  const nextTurn = (id = randomUUID()) => scalar('public.reserve_studio_turn($1,$2,$3)', [origin, id, proof]);
  const storedAction = async () => {
    const attempt = await start();
    const execution = await claim(await reserve(attempt));
    assert.equal((await nextTurn()).status, 'busy');
    await storePostImage(execution.asset_id);
    assert.equal((await nextTurn()).status, 'busy');
    await scalar('public.complete_image_tool_execution($1)', [execution.execution_id]);
    return {attempt, execution};
  };
  await scenario('outro pedido libera apenas a espera de conversa e conserva o PNG da versão original', async () => {
    const {attempt, execution} = await storedAction();
    assert.equal((await nextTurn(request)).turn.state, 'action_required');
    const next = randomUUID();
    assert.equal((await nextTurn(next)).status, 'reserved');
    assert.equal((await nextTurn(next)).status, 'existing');
    assert.equal((await nextTurn(request)).turn.state, 'failed');
    assert.equal((await inspect()).post.assetId, execution.asset_id);
    assert.equal((await nextTurn()).status, 'busy');
    await assert.rejects(reserve(attempt, 'exec_late'), /reservation unavailable/);
  });
  await scenario('entrega em andamento ou incerta ao agente não é descartada pela admissão', async () => {
    const {attempt, execution} = await storedAction();
    const sent = await db.query("select * from public.claim_image_tool_result_submission($1,$2,$3,1,$4,'sess_one','turn_one','exec_one')",
      [execution.execution_id, origin, piece, attempt]);
    assert.equal(sent.rows[0].state, 'sending');
    assert.equal((await inspect(origin)).post.deliveryPending, true);
    assert.equal((await nextTurn()).status, 'busy');
    await scalar("public.finish_image_tool_result_submission($1,'unknown')", [sent.rows[0].submission_id]);
    assert.equal((await nextTurn()).status, 'busy');
    assert.equal((await inspect()).post.status, 'stored');
    assert.equal((await inspect()).post.deliveryPending, true);
    assert.equal((await scalar('public.reserve_studio_turn($1,$2,$3)', [current, randomUUID(), proof])).status, 'reserved');
  });
  await scenario('imagem disponível e conversa em curso ou incerta continuam consultáveis até o fim do turno', async () => {
    const {execution} = await storedAction();
    assert.equal((await inspect(origin)).post.deliveryPending, undefined);
    for (const state of ['running', 'unknown', 'completed']) {
      assert.equal(await scalar("public.set_studio_turn_state($1,$2,$3,'turn_one')", [origin, request, state]), true);
      const {post} = await inspect(origin);
      assert.equal(post.status, 'stored');
      assert.equal(post.assetId, execution.asset_id);
      assert.equal(post.deliveryPending, state === 'completed' ? undefined : true);
      assert.equal((await nextTurn()).status, state === 'completed' ? 'reserved' : 'busy');
    }
  });
  await scenario('uma ação do chat em envio ou incerta também preserva o turno da imagem salva', async () => {
    await storedAction();
    const action = await scalar("public.claim_studio_action($1,$2,'turn_one','call_action',$3,$3)", [origin, request, proof]);
    assert.equal((await inspect()).post.deliveryPending, true);
    await scalar("public.finish_studio_action($1,$2,$3,'unknown')", [origin, request, action.id]);
    assert.equal((await inspect()).post.deliveryPending, true);
    assert.equal((await nextTurn()).status, 'busy');
  });

  await scenario('resultado de ação incerto não autoriza fechamento nem comprova despacho', async () => {
    await start();
    const action = await scalar("public.claim_studio_action($1,$2,'turn_one','call_action',$3,$3)", [origin, request, proof]);
    await scalar("public.finish_studio_action($1,$2,$3,'unknown')", [origin, request, action.id]);
    assert.equal((await inspect()).post.status, 'uncertain');
    assert.deepEqual(await close(), denied);
    await scalar("public.set_studio_turn_state($1,$2,'failed','turn_one')", [origin, request]);
    assert.notEqual((await inspect()).post.status, 'closed');
  });
  await scenario('reserva bloqueia encerramento e a imagem concluída é recuperável antes de responder ao agente', async () => {
    const attempt = await start();
    const reservation = await reserve(attempt);
    assert.deepEqual(await close(), denied);
    const execution = await claim(reservation);
    assert.equal((await inspect()).post.status, 'active');
    assert.deepEqual(await close(), denied);
    await storePostImage(execution.asset_id);
    assert.equal((await inspect()).post.status, 'active');
    await scalar('public.complete_image_tool_execution($1)', [execution.execution_id]);
    assert.deepEqual((await inspect()).post, {
      requestId: request, projectId: origin, status: 'stored', pieceId: piece, version: 1, assetId: execution.asset_id,
    });
    assert.deepEqual(await close(), denied);
    await authenticate(bob);
    assert.equal((await inspect(other)).post, null);
    await authenticate(alice);
    await reserve(attempt, 'exec_two');
    assert.equal((await inspect()).post.status, 'unverified');
    assert.deepEqual(await close(), denied);
  });
  await scenario('objeto ausente ou imagem canônica divergente impede associar a versão', async () => {
    const execution = await claim(await reserve(await start()));
    await storePostImage(execution.asset_id);
    await scalar('public.complete_image_tool_execution($1)', [execution.execution_id]);
    await db.exec('reset role; delete from storage.objects');
    await authenticate(alice);
    assert.equal((await inspect()).post.status, 'unverified');
    await storePostImage(execution.asset_id);
    const another = randomUUID();
    await storePostImage(another);
    await scalar('public.bind_piece_version_image($1,$2,1,$3)', [origin, piece, another]);
    assert.equal((await inspect()).post.status, 'unverified');
  });
  await scenario('consulta preserva execução expirada e não altera seu prazo', async () => {
    await claim(await reserve(await start()));
    await db.exec("reset role; update public.image_tool_executions set lease_expires_at=now()-interval '1 minute'");
    await authenticate(alice);
    assert.equal((await inspect()).post.status, 'uncertain');
    assert.deepEqual(await close(), denied);
    const execution = (await db.query('select state,unconfirmed_expires_at from public.image_tool_executions')).rows[0];
    assert.deepEqual(execution, { state: 'running', unconfirmed_expires_at: null });
  });

  const createIntent = async (epoch, key, post) => {
    const result = await scalar("public.reserve_exploration_intent($1,$2,$3,$4,$5,$6,$6,$6,'batch',null,null)",
      [origin, post, batch, key, epoch, proof]);
    assert.equal(result.status, 'reserved');
  };
  const prepare = async post => {
    await createIntent(0, intent, post);
    const result = await scalar('public.reserve_exploration_plan($1,$2,$3,$4,$5,$5,$6,$7)',
      [origin, post, batch, plan, proof, intent, secret]);
    assert.equal(result.status, 'reserved');
    await scalar("public.bind_exploration_plan($1,$2,'synthetic.binding',$3)", [origin, plan, secret]);
    await scalar("public.finish_exploration_plan($1,$2,'completed',$3)", [origin, plan, secret]);
  };
  await scenario('plano revogado sem lote só é arquivável com IDs exatos e sem intenção nova', async () => {
    await start();
    await prepare(null);
    assert.equal((await inspect()).references.status, 'active');
    assert.equal((await inspect(current, randomUUID())).references, null);
    assert.equal((await inspect(current, batch, null)).references, null);
    await scalar('public.revoke_exploration_intent($1,$2,1)', [origin, intent]);
    assert.deepEqual(await inspect(), {
      post: { projectId: origin, requestId: request, status: 'unsubmitted' },
      references: { projectId: origin, batchId: batch, intentId: intent, conversationId: 'references', status: 'archivable' },
    });
    await authenticate(bob);
    assert.deepEqual(await inspect(other), { post: null, references: null });
    await authenticate(alice);
    await createIntent(2, randomUUID(), null);
    assert.equal((await inspect()).references.status, 'active');
  });
  await scenario('lote exige três recibos e os três objetos. Revogação isolada não comprova ausência', async () => {
    await scalar("public.create_project_post($1,$2,'Post')", [origin, piece]);
    await prepare(piece);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const result = await db.query('select * from public.reserve_exploration_batch_proven($1,$2,$3,$4,$5,$6,$6,$7,$8)',
      [origin, batch, piece, proof, ids, [proof, proof, proof], intent, secret]);
    assert.equal(result.rows[0].is_new, true);
    await scalar('public.revoke_exploration_intent($1,$2,1)', [origin, intent]);
    for (const id of ids) {
      assert.equal((await inspect()).references.status, 'active');
      await db.query("insert into storage.objects(bucket_id,name) values ('compor-exploration-images',$1)",
        [[alice, origin, id].join('/') + '.png']);
      await scalar('public.complete_exploration_image_proven($1,$2,$3)', [origin, id, secret]);
    }
    assert.deepEqual((await inspect()).references, {
      projectId: origin, batchId: batch, intentId: intent, conversationId: piece, status: 'completed',
    });
    await db.exec('reset role; delete from storage.objects where id = (select id from storage.objects limit 1)');
    await authenticate(alice);
    assert.equal((await inspect()).references.status, 'unverified');
  });
});
