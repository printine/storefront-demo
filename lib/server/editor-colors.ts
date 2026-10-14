import { parseEditorColorConfig, type EditorColorConfig } from "@/lib/editor-colors";
import { getDb } from "@/lib/server/db";
import { databaseTransaction } from "@/lib/server/database-transaction";

const KEY = "editor_colors_v1";

export function readEditorColors(db = getDb()): EditorColorConfig {
  const row = db.prepare("SELECT value FROM catalog_meta WHERE key = ?").get(KEY) as { value: string } | undefined;
  if (!row) return { version: 0, colors: [] };
  const config = parseEditorColorConfig(JSON.parse(row.value));
  if (!config) throw new Error("Invalid stored editor color configuration.");
  return config;
}

/** One atomic versioned write on Node SQLite and Cloudflare Durable Object storage. */
export function saveEditorColors(value: unknown, db = getDb()): EditorColorConfig | null {
  const input = parseEditorColorConfig(value);
  if (!input) throw new Error("Invalid editor color configuration.");
  return databaseTransaction(db, () => {
    if (readEditorColors(db).version !== input.version) return null;
    const saved = { version: input.version + 1, colors: input.colors };
    db.prepare("INSERT INTO catalog_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(KEY, JSON.stringify(saved));
    return saved;
  });
}
