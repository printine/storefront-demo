import { AsyncLocalStorage } from "node:async_hooks";
import type { DatabaseSync } from "node:sqlite";

type DatabaseContext = { db: DatabaseSync; schema: string; internalFulfillmentAlarm?: boolean };
const key = Symbol.for("printine.database.context");
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<DatabaseContext> };
export const databaseContext = shared[key] ??= new AsyncLocalStorage<DatabaseContext>();
