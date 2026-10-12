import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

type Row = Record<string, string | number | ArrayBuffer | null>;
type Cursor = Iterable<Row> & { rowsWritten: number; toArray(): Row[] };
export type DurableStorage = {
  sql: { exec(query: string, ...bindings: (string | number | ArrayBuffer | null)[]): Cursor };
  transactionSync<T>(callback: () => T): T;
};
const PREFIX = "PRINTINE_BLOB_V1:";
const CHUNK_BYTES = 128 * 1024;

/** Synchronous SQLite adapter. Large files live in atomic, content-addressed chunks. */
export class DurableDatabase {
  constructor(private readonly storage: DurableStorage) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS _printine_blob_chunks (
      hash TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL,
      PRIMARY KEY(hash, part))`);
  }
  transactionSync<T>(work: () => T): T {
    return this.storage.transactionSync(() => {
      const result = work();
      if (result instanceof Promise) throw new Error("Database transactions must be synchronous.");
      return result;
    });
  }
  exec(sql: string) { this.storage.sql.exec(sql).toArray(); }
  /** Read a stored JSON document without materializing its chunks or object graph. */
  *textChunks(query: string, ...bindings: unknown[]): Generator<Uint8Array> {
    const row = this.storage.sql.exec(query, ...bindings.map(value => this.encode(value)))[Symbol.iterator]().next().value;
    if (!row) throw new Error("Stored document not found.");
    const value = Object.values(row)[0];
    if (typeof value !== "string") throw new Error("Stored document is not text.");
    const match = /^PRINTINE_BLOB_V1:([a-f0-9]{64}):(\d+)$/.exec(value);
    if (!match) {
      const bytes = Buffer.from(value);
      for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) yield bytes.subarray(offset, offset + CHUNK_BYTES);
      return;
    }
    const hash = createHash("sha256"); let length = 0;
    for (let part = 0; length < Number(match[2]) || part === 0; part++) {
      const chunk = this.storage.sql.exec("SELECT bytes FROM _printine_blob_chunks WHERE hash=? AND part=?", match[1], part)[Symbol.iterator]().next().value;
      if (!chunk || !(chunk.bytes instanceof ArrayBuffer)) throw new Error("Stored file integrity check failed.");
      const bytes = new Uint8Array(chunk.bytes); hash.update(bytes); length += bytes.length;
      if (length > Number(match[2]) || !bytes.length && Number(match[2]) > 0) throw new Error("Stored file integrity check failed.");
      yield bytes;
    }
    if (length !== Number(match[2]) || hash.digest("hex") !== match[1]) throw new Error("Stored file integrity check failed.");
  }
  prepare(query: string) {
    // File quotas and file-list sizes must count original bytes, not chunk references.
    const sql = query.replace(/length\(bytes\)/gi, `(CASE WHEN substr(CAST(bytes AS TEXT),1,${PREFIX.length})='${PREFIX}'
      THEN CAST(substr(CAST(bytes AS TEXT),${PREFIX.length + 66}) AS INTEGER) ELSE length(bytes) END)`);
    const execute = (bindings: unknown[]) => {
      const values = bindings.map(value => this.encode(value));
      return this.storage.sql.exec(sql, ...values);
    };
    return {
      all: (...bindings: unknown[]) => this.transactionSync(() => execute(bindings).toArray().map(row => this.decodeRow(row))),
      get: (...bindings: unknown[]) => this.transactionSync(() => {
        const row = execute(bindings).toArray()[0];
        return row ? this.decodeRow(row) : undefined;
      }),
      run: (...bindings: unknown[]) => this.transactionSync(() => {
        const cursor = execute(bindings); cursor.toArray();
        const row = this.storage.sql.exec("SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid").toArray()[0];
        return { changes: row.changes, lastInsertRowid: row.lastInsertRowid };
      }),
    };
  }
  private encode(value: unknown): string | number | ArrayBuffer | null {
    if (value === null || typeof value === "number") return value;
    if (typeof value === "bigint") {
      const number = Number(value);
      if (!Number.isSafeInteger(number)) throw new Error("SQLite integer exceeds safe precision.");
      return number;
    }
    const binary = value instanceof ArrayBuffer || ArrayBuffer.isView(value);
    if (typeof value === "string" && Buffer.byteLength(value) <= 512 * 1024 && !value.startsWith(PREFIX)) return value;
    if (!binary && typeof value !== "string") throw new Error("Invalid SQLite binding.");
    const bytes = typeof value === "string" ? Buffer.from(value) : value instanceof ArrayBuffer ? Buffer.from(value)
      : Buffer.from((value as ArrayBufferView).buffer, (value as ArrayBufferView).byteOffset, (value as ArrayBufferView).byteLength);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (!this.storage.sql.exec("SELECT 1 AS present FROM _printine_blob_chunks WHERE hash=? LIMIT 1", hash).toArray().length) {
      // Even an empty file has one chunk. Encoding every BLOB prevents user bytes
      // resembling a reference from ever being mistaken for another file.
      for (let offset = 0, part = 0; offset < bytes.length || part === 0; offset += CHUNK_BYTES, part++) {
        const chunk = bytes.subarray(offset, offset + CHUNK_BYTES);
        this.storage.sql.exec("INSERT INTO _printine_blob_chunks(hash,part,bytes) VALUES(?,?,?)", hash, part,
          chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer);
      }
    }
    const reference = `${PREFIX}${hash}:${bytes.length}`;
    return binary ? Uint8Array.from(Buffer.from(reference)).buffer : reference;
  }
  private decodeRow(row: Row): Record<string, unknown> {
    return Object.fromEntries(Object.entries(row).map(([key, value]) => {
      const binary = value instanceof ArrayBuffer;
      const reference = binary ? Buffer.from(value).toString() : value;
      if (typeof reference !== "string" || !reference.startsWith(PREFIX)) return [key, binary ? Buffer.from(value) : value];
      const match = /^PRINTINE_BLOB_V1:([a-f0-9]{64}):(\d+)$/.exec(reference);
      if (!match) return [key, value];
      const bytes = Buffer.alloc(Number(match[2])); let offset = 0, count = 0;
      const hash = createHash("sha256");
      for (const chunk of this.storage.sql.exec("SELECT bytes FROM _printine_blob_chunks WHERE hash=? ORDER BY part", match[1])) {
        const part = new Uint8Array(chunk.bytes as ArrayBuffer); hash.update(part); count++;
        if (offset + part.length > bytes.length) throw new Error("Stored file integrity check failed.");
        bytes.set(part, offset); offset += part.length;
      }
      if (!count || offset !== bytes.length || hash.digest("hex") !== match[1])
        throw new Error("Stored file integrity check failed.");
      return [key, binary ? bytes : bytes.toString()];
    }));
  }
  collectGarbage() {
    this.transactionSync(() => {
      const referenced = new Set<string>();
      const tables = this.storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_printine_%'").toArray();
      for (const table of tables) {
        const name = String(table.name).replaceAll('"', '""');
        const columns = this.storage.sql.exec(`PRAGMA table_info("${name}")`).toArray();
        for (const column of columns.filter(c => ["TEXT", "BLOB"].includes(String(c.type)))) {
          const field = String(column.name).replaceAll('"', '""');
          const rows = this.storage.sql.exec(`SELECT DISTINCT substr(CAST("${field}" AS TEXT),${PREFIX.length + 1},64) AS hash FROM "${name}"
            WHERE substr(CAST("${field}" AS TEXT),1,${PREFIX.length})=?`, PREFIX).toArray();
          for (const row of rows) referenced.add(String(row.hash));
        }
      }
      const hashes = this.storage.sql.exec("SELECT DISTINCT hash FROM _printine_blob_chunks").toArray();
      for (const row of hashes) if (!referenced.has(String(row.hash))) this.storage.sql.exec("DELETE FROM _printine_blob_chunks WHERE hash=?", String(row.hash));
    });
  }
  asNodeDatabase(): DatabaseSync { return this as unknown as DatabaseSync; }
}
