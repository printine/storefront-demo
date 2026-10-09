import type { DatabaseSync } from "node:sqlite";

/** Keep multi-statement writes atomic on both Node SQLite and Durable Objects. */
export function databaseTransaction<T>(db: DatabaseSync, work: () => T): T {
  const durable = db as DatabaseSync & { transactionSync?: (callback: () => T) => T };
  if (durable.transactionSync) return durable.transactionSync(work);
  const name = `printine_${crypto.randomUUID().replaceAll("-", "")}`;
  const nested = db.isTransaction;
  db.exec(nested ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
  try {
    const result = work();
    if (result instanceof Promise) throw new Error("Database transactions must be synchronous.");
    db.exec(nested ? `RELEASE ${name}` : "COMMIT");
    return result;
  } catch (cause) {
    db.exec(nested ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
    throw cause;
  }
}
