import { DurableObject } from "cloudflare:workers";
import handler from "../.open-next/worker.js";
import schema from "../db/schema.sql";
import { DurableDatabase } from "./durable-database.ts";
import { databaseContext } from "../lib/server/database-context.ts";

export class StorefrontDatabase extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.database = new DurableDatabase(ctx.storage);
  }
  async fetch(request) {
    if (!await this.ctx.storage.getAlarm()) await this.ctx.storage.setAlarm(Date.now() + 86400000);
    return databaseContext.run({ db: this.database.asNodeDatabase(), schema }, () => handler.fetch(request, this.env, {
      waitUntil: this.ctx.waitUntil.bind(this.ctx), passThroughOnException() {},
    }));
  }
  async alarm() {
    this.database.collectGarbage();
    await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
}
export default {
  async fetch(request, env) {
    return env.STOREFRONT_DATABASE.getByName("demo-v1").fetch(request);
  },
};
