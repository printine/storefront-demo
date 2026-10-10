import { randomUUID } from "node:crypto";
import { imageMime } from "./catalog-image";
import { MAX_CUSTOMIZATION_IMAGE_BYTES } from "../customization-images";
import type { CustomizationOwner } from "./customization-drafts";
import { getDb } from "./db";
import { databaseTransaction } from "./database-transaction";

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Only the SDK's official raster clipart originals can be imported remotely. */
export function officialClipartUrl(source: unknown): string | null {
  if (typeof source !== "string") return null;
  try {
    const url = new URL(source);
    return url.origin === "https://assets.printine.dev" && !url.username && !url.password && !url.search && !url.hash &&
      /^\/files\/cliparts\/originals\/clipart-[0-9]+\.(png|jpe?g|webp)$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

async function ownedClipart(owner: CustomizationOwner, source: string) {
  const db = getDb();
  const existing = () => db.prepare(`SELECT i.id FROM customization_clipart_imports c JOIN customization_images i ON i.id=c.image_id
    WHERE c.source_url=? AND i.owner_kind=? AND i.owner_id=? LIMIT 1`).get(source, owner.kind, owner.id) as { id: string } | undefined;
  const saved = existing();
  if (saved) return `/api/store/customization-images/${saved.id}`;
  // Workers supports manual redirect handling, but rejects redirect: "error".
  // A redirect is not a successful source response and must never be followed.
  const response = await fetch(source, { redirect: "manual", signal: AbortSignal.timeout(12000) });
  if (!response.ok || !response.body) throw new Error("The original clipart could not be archived. Please try saving again.");
  if (Number(response.headers.get("content-length")) > MAX_CUSTOMIZATION_IMAGE_BYTES) throw new Error("The original clipart exceeds the 10 MB artwork limit.");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_CUSTOMIZATION_IMAGE_BYTES) { await reader.cancel(); throw new Error("The original clipart exceeds the 10 MB artwork limit."); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const mime = imageMime(bytes);
  if (!mime) throw new Error("The original clipart is not a valid PNG, JPEG or WebP image.");
  return databaseTransaction(db, () => {
    const concurrent = existing();
    if (concurrent) return `/api/store/customization-images/${concurrent.id}`;
    const quota = db.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(length(bytes)),0) AS total FROM customization_images
      WHERE owner_kind=? AND owner_id=?`).get(owner.kind, owner.id) as { count: number; total: number };
    if (quota.count >= 100 || quota.total + length > 50 * 1024 * 1024) throw new Error("Your private image library is full. Remove unused images before saving this clipart.");
    const id = randomUUID();
    db.prepare(`INSERT INTO customization_images(id,owner_kind,owner_id,mime_type,file_name,bytes,created_at) VALUES(?,?,?,?,?,?,?)`)
      .run(id, owner.kind, owner.id, mime, new URL(source).pathname.split("/").at(-1)!, bytes, Math.floor(Date.now() / 1000));
    db.prepare("INSERT INTO customization_clipart_imports(image_id,source_url) VALUES(?,?)").run(id, source);
    return `/api/store/customization-images/${id}`;
  });
}

/** Preserve every vector path and transform; rewrite raster URLs to owned exact originals. */
export async function archiveDesignCliparts(owner: CustomizationOwner, data: Record<string, unknown>) {
  const images: { image: Record<string, unknown>; source: string }[] = [];
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!record(value)) return;
    if (String(value.type).toLowerCase() === "image") {
      const source = officialClipartUrl(value.originSrc || value.src);
      if (source) images.push({ image: value, source });
    }
    // SVG path arrays contain numbers, never original image references.
    if (Array.isArray(value.objects)) visit(value.objects);
    if (value.backgroundImage) visit(value.backgroundImage);
  }
  Object.values(data).forEach(visit);
  const urls = new Map<string, string>();
  for (const source of new Set(images.map(item => item.source))) urls.set(source, await ownedClipart(owner, source));
  for (const { image, source } of images) {
    image.src = urls.get(source)!;
    image.originSrc = urls.get(source)!;
    image.printineOriginalSource = source;
  }
}
