import { DurableObject } from "cloudflare:workers";
import schema from "../db/schema.sql";
import { DurableDatabase } from "./durable-database.ts";
import { databaseContext } from "../lib/server/database-context.ts";
import { withCredentialBindings } from "../lib/server/credential-bindings.ts";
import { nextFulfillmentAlarm } from "./fulfillment-alarm.ts";

// Lazily load OpenNext's server on the Durable Object request or alarm. Loading
// the whole Next server at module initialization exceeds Wrangler startup on some builds.
const loadHandler = async () => (await import("../.open-next/worker.js")).default;

export class StorefrontDatabase extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.database = new DurableDatabase(ctx.storage);
  }
  async fetch(request) {
    if (!await this.ctx.storage.getAlarm()) await this.ctx.storage.setAlarm(Date.now() + 86400000);
    const handler = await loadHandler();
    const response = await withCredentialBindings(this.env, () => databaseContext.run({ db: this.database.asNodeDatabase(), schema }, () => handler.fetch(request, this.env, {
      waitUntil: this.ctx.waitUntil.bind(this.ctx), passThroughOnException() {},
    })));
    await this.scheduleFulfillmentAlarm();
    return response;
  }
  async scheduleFulfillmentAlarm(force = false) {
    const db = this.database.asNodeDatabase();
    // Initialization happens in the Next handler; a static asset alone may not initialize the schema.
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='checkout_fulfillment_jobs'").get()) return;
    const next = nextFulfillmentAlarm(db), current = await this.ctx.storage.getAlarm();
    if (force || current === null || next < current) await this.ctx.storage.setAlarm(next);
  }
  async alarm() {
    // Persist a recovery wake-up before starting I/O, including an interrupted background continuation.
    await this.ctx.storage.setAlarm(Date.now() + 60000);
    const handler = await loadHandler();
    const response = await withCredentialBindings(this.env, () => databaseContext.run({ db: this.database.asNodeDatabase(), schema, internalFulfillmentAlarm: true },
      () => handler.fetch(new Request("https://demo.printine.dev/api/internal/fulfillment-jobs", { method: "POST" }), this.env, {
        waitUntil: this.ctx.waitUntil.bind(this.ctx), passThroughOnException() {},
      })));
    if (!response.ok) throw new Error("Could not process persisted checkout fulfillment jobs.");
    const lastGC = await this.ctx.storage.get("printine-last-gc") ?? 0;
    if (Date.now() - lastGC >= 86400000) {
      this.database.collectGarbage();
      await this.ctx.storage.put("printine-last-gc", Date.now());
    }
    await this.scheduleFulfillmentAlarm(true);
  }
}
export default {
  async fetch(request, env) {
    return env.STOREFRONT_DATABASE.getByName("demo-v1").fetch(request);
  },
};
