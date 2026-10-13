/** Only resize the composed display preview; the design and artwork files stay untouched. */
export async function easyOrderPreview(blob: Blob): Promise<Blob> {
  if (blob.size <= 550000 && ["image/png", "image/webp"].includes(blob.type)) return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    for (const maximum of [1200, 900, 640]) {
      const scale = Math.min(1, maximum / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare the order preview.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const preview = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", .88));
      if (preview?.type === "image/webp" && preview.size <= 550000) return preview;
    }
    throw new Error("The order preview is too large. Try adding the design again.");
  } finally { bitmap.close(); }
}
