/** Full editable vectors stay intact; preview images have separate size limits. */
export const MAX_DESIGN_DOCUMENT_BYTES = 32 * 1024 * 1024;
export const MAX_DESIGN_REQUEST_BYTES = MAX_DESIGN_DOCUMENT_BYTES + 64 * 1024;
export const MAX_COMPRESSED_DESIGN_BYTES = 8 * 1024 * 1024;

/** Compress large designs without removing geometry, precision or editor metadata. */
export async function designRequestBody(input: unknown): Promise<{ body: Blob; headers: Record<string, string> }> {
  const json = new Blob([JSON.stringify(input)], { type: "application/json" });
  if (json.size > MAX_DESIGN_REQUEST_BYTES) throw new Error("This design exceeds the 32 MB editable document limit.");
  if (json.size < 64 * 1024 || typeof CompressionStream === "undefined") return { body: json, headers: { "Content-Type": "application/json" } };
  const compressed = await new Response(json.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  if (compressed.size < json.size && compressed.size <= MAX_COMPRESSED_DESIGN_BYTES) {
    return { body: compressed, headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" } };
  }
  return { body: json, headers: { "Content-Type": "application/json" } };
}
