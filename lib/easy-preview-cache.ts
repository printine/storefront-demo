export type EasyCachedPreview = { revision: number; blob: Blob; url: string };

/** One encoded result per view; design changes invalidate it without deleting the old thumbnail. */
export class EasyPreviewCache {
  private entries = new Map<string, EasyCachedPreview>();
  private bytes = 0;

  constructor(private maxBytes = 12 * 1024 * 1024, private maxViews = 16) {}

  get(slot: string) { return this.entries.get(slot); }
  latest(slot: string, revision: number) {
    const entry = this.get(slot);
    return entry?.revision === revision ? entry : undefined;
  }
  touch(slot: string) {
    const entry = this.entries.get(slot);
    if (entry) { this.entries.delete(slot); this.entries.set(slot, entry); }
  }
  private remove(slot: string) {
    const entry = this.entries.get(slot);
    if (!entry) return;
    this.entries.delete(slot);
    this.bytes -= entry.blob.size;
    URL.revokeObjectURL(entry.url);
  }
  set(slot: string, revision: number, blob: Blob) {
    const entry = { revision, blob, url: URL.createObjectURL(blob) };
    this.remove(slot);
    this.entries.set(slot, entry);
    this.bytes += blob.size;
    for (const key of this.entries.keys()) {
      if (this.bytes <= this.maxBytes && this.entries.size <= this.maxViews) break;
      // Always retain the selected result, even if this one image exceeds the budget.
      if (key !== slot) this.remove(key);
    }
    return entry;
  }
  clear() { for (const slot of this.entries.keys()) this.remove(slot); }
}

export function easyPreviewSlot(variantId: string, modelVariantId: string | null, viewId: string) {
  return JSON.stringify([variantId, modelVariantId, viewId]);
}
