import { easyOrderPreview, easyOrderPreviewFromLoadedImage } from "./easy-order-preview";
import { ORDER_PREVIEW_TARGET_BYTES } from "./order-preview-limits";
type Line = { personalizationMode?: string; designSessionId?: string; designReference?: string };
const inFlight = new Map<string, Promise<void>>();
async function responseData(response: Response): Promise<{ ready?: boolean; sourceSha256?: string; error?: string }> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not prepare your order preview. Please try again.");
  return data;
}
async function prepare(line: Line) {
  const mode = line.personalizationMode, id = line.designSessionId, revision = Number(line.designReference);
  if (!["full_custom", "easy_customize"].includes(mode ?? "")) return;
  if (!id || !Number.isSafeInteger(revision) || revision < (mode === "full_custom" ? 2 : 1)) throw new Error("Your saved design is unavailable. Review your bag and try again.");
  const endpoint = `/api/store/checkout/previews/${mode}/${encodeURIComponent(id)}?revision=${revision}`;
  const running = inFlight.get(endpoint); if (running) return running;
  const task = (async () => {
    const status = await responseData(await fetch(endpoint, { credentials: "same-origin", cache: "no-store" }));
    if (status.ready) return;
    if (!status.sourceSha256 || !/^[a-f0-9]{64}$/.test(status.sourceSha256)) throw new Error("Could not verify your saved preview. Please refresh your bag.");
    const source = mode === "full_custom" ? `/api/store/customizations/${encodeURIComponent(id)}/preview?revision=${revision}` : `/api/store/easy-customizations/${encodeURIComponent(id)}/preview`;
    let thumbnail = await easyOrderPreviewFromLoadedImage(source, ORDER_PREVIEW_TARGET_BYTES);
    if (!thumbnail) {
      const original = await fetch(source, { credentials: "same-origin", cache: "no-store" });
      if (!original.ok) throw new Error("Your saved preview is unavailable. Refresh your bag and try again.");
      thumbnail = await easyOrderPreview(await original.blob(), ORDER_PREVIEW_TARGET_BYTES);
    }
    await responseData(await fetch(endpoint, { method: "POST", credentials: "same-origin", headers: { "Content-Type": thumbnail.type, "x-printine-request": "1", "x-printine-preview-source": status.sourceSha256 }, body: thumbnail }));
  })();
  inFlight.set(endpoint, task);
  try { await task; } finally { if (inFlight.get(endpoint) === task) inFlight.delete(endpoint); }
}
/** Start while the bag/checkout is displayed; never contact Printine or render a design again. */
export async function prepareCartOrderPreviews(lines: Line[]) {
  const unique = [...new Map(lines.filter(line => line.personalizationMode === "full_custom" || line.personalizationMode === "easy_customize")
    .map(line => [`${line.personalizationMode}:${line.designSessionId}:${line.designReference}`, line])).values()];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(2, unique.length) }, async () => { while (cursor < unique.length) await prepare(unique[cursor++]); }));
}
