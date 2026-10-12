import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import ts from 'typescript';
const file=new URL('../cloudflare/durable-database.ts',import.meta.url);
const mod=new Module(file.pathname);mod.require=createRequire(file);mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file.pathname);
const {DurableDatabase}=mod.exports;
function fixture(t) {
 const native=new DatabaseSync(':memory:'); t.after(()=>native.close());let transaction=0;
 const storage={sql:{exec(query,...values){
   const rows=native.prepare(query).all(...values.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v)).map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,v instanceof Uint8Array?v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength):v])));
   return {toArray:()=>rows, [Symbol.iterator]:function*(){yield* rows}};
 }},transactionSync(work){const name='tx'+(++transaction);native.exec('SAVEPOINT '+name);try{const result=work();native.exec('RELEASE '+name);return result;}catch(error){native.exec('ROLLBACK TO '+name+'; RELEASE '+name);throw error;}}};
 const db=new DurableDatabase(storage);db.exec('CREATE TABLE files(id TEXT PRIMARY KEY,bytes BLOB NOT NULL,description TEXT)');return {db,native};
}
test('large images and documents retain bytes, sizes and deduplicate across references',t=>{
 const {db,native}=fixture(t);const bytes=Buffer.alloc(3*1024*1024,79);
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('one',bytes,'test');db.prepare('INSERT INTO files VALUES(?,?,?)').run('two',bytes,'test');
 assert.deepEqual(db.prepare('SELECT bytes FROM files WHERE id=?').get('one').bytes,bytes);
 assert.equal(db.prepare('SELECT SUM(length(bytes)) AS size FROM files').get().size,bytes.length*2);
 assert.equal(native.prepare('SELECT COUNT(*) AS n FROM _printine_blob_chunks').get().n,24);
});
test('server-side preview copies retain shared chunks after the source reference is removed',t=>{
 const {db,native}=fixture(t);const bytes=Buffer.alloc(3*1024*1024,42);
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('size-35',bytes,'saved design');
 db.transactionSync(()=>db.prepare('INSERT INTO files(id,bytes,description) SELECT ?,bytes,description FROM files WHERE id=?').run('size-36','size-35'));
 assert.deepEqual(db.prepare('SELECT bytes FROM files WHERE id=?').get('size-36').bytes,bytes);
 db.prepare('DELETE FROM files WHERE id=?').run('size-35');db.collectGarbage();
 assert.deepEqual(db.prepare('SELECT bytes FROM files WHERE id=?').get('size-36').bytes,bytes);
 assert.equal(native.prepare('SELECT COUNT(*) AS n FROM _printine_blob_chunks').get().n,24);
});
test('transactions roll back metadata and file chunks together, including nested writes',t=>{
 const {db,native}=fixture(t);
 assert.throws(()=>db.transactionSync(()=>{db.prepare('INSERT INTO files VALUES(?,?,?)').run('one',Buffer.alloc(300000),'test');db.transactionSync(()=>{throw new Error('rollback')})}),/rollback/);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM files').get().n,0);
 assert.equal(native.prepare('SELECT COUNT(*) AS n FROM _printine_blob_chunks').get().n,0);
});
test('an uploaded reference-shaped file cannot reveal another private file',t=>{
 const {db,native}=fixture(t);db.prepare('INSERT INTO files VALUES(?,?,?)').run('private',Buffer.from('secret artwork'),'test');
 const pointer=native.prepare('SELECT bytes FROM files').get().bytes;
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('untrusted',pointer,'test');
 assert.deepEqual(db.prepare('SELECT bytes FROM files WHERE id=?').get('untrusted').bytes,Buffer.from(pointer));
});
test('large text and empty files survive reads; garbage collection retains shared files',t=>{
 const {db,native}=fixture(t);const text='長'.repeat(400000);
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('a',Buffer.alloc(0),text);
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('b',Buffer.from('keep'),'same');
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('c',Buffer.from('keep'),'same');
 assert.equal(db.prepare('SELECT description FROM files WHERE id=?').get('a').description,text);
 db.prepare('DELETE FROM files WHERE id=?').run('a');db.prepare('DELETE FROM files WHERE id=?').run('b');db.collectGarbage();
 assert.equal(native.prepare('SELECT COUNT(DISTINCT hash) AS n FROM _printine_blob_chunks').get().n,1);
 assert.equal(db.prepare('SELECT bytes FROM files WHERE id=?').get('c').bytes.toString(),'keep');
});
test('text iteration is bounded and verifies the full stored digest without hydrating the document',t=>{
 const {db,native}=fixture(t);const text='中文😀'.repeat(180000);
 db.prepare('INSERT INTO files VALUES(?,?,?)').run('doc',Buffer.alloc(0),text);
 const chunks=[...db.textChunks('SELECT description FROM files WHERE id=?','doc')];
 assert.ok(chunks.every(chunk=>chunk.length<=128*1024));assert.equal(Buffer.concat(chunks).toString(),text);
 native.prepare('UPDATE _printine_blob_chunks SET bytes=? WHERE part=2 AND length(bytes)>0').run(Buffer.from('tampered'));
 assert.throws(()=>[...db.textChunks('SELECT description FROM files WHERE id=?','doc')],/integrity/);
});
