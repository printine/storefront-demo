/** Only resize the composed display preview; the design and artwork files stay untouched. */
async function encodePreview(image: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  for (const maximum of [1200, 900, 640]) {
    const scale = Math.min(1, maximum / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the order preview.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const preview = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", .88));
    if (preview?.type === "image/webp" && preview.size <= 550000) return preview;
  }
  throw new Error("The order preview is too large. Try adding the design again.");
}

/** Reuse decoded gallery pixels rather than downloading the same large approved image again. */
export async function easyOrderPreviewFromLoadedImage(url: string): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const absolute = new URL(url, document.baseURI).href;
  const image = Array.from(document.images).find(item => (item.currentSrc || item.src) === absolute && item.complete && item.naturalWidth > 0);
  if (!image) return null;
  try { return await encodePreview(image, image.naturalWidth, image.naturalHeight); }
  catch { return null; } // A cross-origin canvas or unsupported encoder falls back to the regular fetch.
}

export async function easyOrderPreview(blob: Blob): Promise<Blob> {
  if (blob.size <= 550000 && ["image/png", "image/webp"].includes(blob.type)) return blob;
  const bitmap = await createImageBitmap(blob);
  try { return await encodePreview(bitmap, bitmap.width, bitmap.height); }
  finally { bitmap.close(); }
}
