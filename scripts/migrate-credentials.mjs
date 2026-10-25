// Local SQLite maintenance only. Never accepts or prints secret values as arguments.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';

const args = process.argv.slice(2);
if (args.some(arg => !['--apply', '--db'].includes(arg) && args[args.indexOf(arg) - 1] !== '--db') || args.filter(arg => arg === '--db').length > 1 || args.includes('--db') && (!args[args.indexOf('--db') + 1] || args[args.indexOf('--db') + 1].startsWith('--'))) {
  console.error('Usage: node scripts/migrate-credentials.mjs [--db /absolute/local.sqlite] [--apply]');
  process.exit(1);
}
const path = resolve(args.includes('--db') ? args[args.indexOf('--db') + 1] : process.env.PRINTINE_DB_PATH || 'data/printine.sqlite');
if (!existsSync(path)) { console.error('Local database not found. No changes made.'); process.exit(1); }
const apply = args.includes('--apply'), cache = new Map();
let db;
function load(file) {
  file = resolve(file);
  if (cache.has(file)) return cache.get(file).exports;
  const mod = new Module(file), req = createRequire(file); cache.set(file, mod);
  mod.require = id => {
    if (!id.startsWith('.') && !id.startsWith('@/')) return req(id);
    const target = id.startsWith('@/') ? resolve(id.slice(2) + '.ts') : resolve(dirname(file), id + '.ts');
    if (target === resolve('lib/server/db.ts')) return { getDb: () => db, databasePath: () => path };
    return load(target);
  };
  mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
  return mod.exports;
}
try {
  db = new DatabaseSync(path, { readOnly: !apply, timeout: 5000 });
  const result = await load('lib/server/credential-migration.ts').migrateStoredCredentials({ dryRun: !apply });
  console.log(JSON.stringify({ scope: 'local-sqlite', ...result }));
} catch {
  console.error('Credential migration failed. No partial migration was committed. Check the original/retained encryption keys and database schema; no secret details were logged.');
  process.exitCode = 1;
} finally { db?.close(); }
