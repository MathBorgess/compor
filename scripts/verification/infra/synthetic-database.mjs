import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {defaultRepoRoot, verifyMigrations} from './preflight.mjs';

export async function createSyntheticDatabase(t) {
  const directory = await mkdtemp(join(tmpdir(), 'compor-infra-sql-'));
  let db = new PGlite(directory);
  t.after(async () => { await db.close(); await rm(directory, { recursive: true, force: true }); });
  await db.exec('create database compor_verify');
  await db.close();
  db = new PGlite(directory, { database: 'compor_verify', username: 'postgres' });
  const baseline = await readFile(new URL('./baseline.sql', import.meta.url), 'utf8');
  await assert.rejects(db.exec(baseline), /refusing non-empty or unguarded/);
  const inventory = await verifyMigrations();
  const sources = [];
  for (const migration of inventory.migrations) sources.push(await readFile(join(defaultRepoRoot, 'supabase/migrations', migration.name), 'utf8'));
  await db.exec("begin; set local compor.verification_baseline='synthetic-offline-v1';\n" + baseline + '\n' + sources.join('\n') + '\ncommit;');
  return db;
}
