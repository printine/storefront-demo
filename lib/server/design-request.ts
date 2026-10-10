import { MAX_COMPRESSED_DESIGN_BYTES, MAX_DESIGN_REQUEST_BYTES } from "../design-payload";

export class DesignRequestError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

function boundedStream(stream: ReadableStream<Uint8Array<ArrayBuffer>>, maxBytes: number) {
  let length = 0;
  return stream.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({ transform(chunk, controller) {
    length += chunk.byteLength;
    if (length > maxBytes) throw new DesignRequestError("This design exceeds the editable document upload limit.", 413);
    controller.enqueue(chunk);
  } }));
}

/** Bound both compressed input and expanded JSON before allocating a design document. */
export async function readDesignRequest(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json" || !request.body) {
    throw new DesignRequestError("Upload a JSON design document.", 415);
  }
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity" && encoding !== "gzip") throw new DesignRequestError("Unsupported design upload encoding.", 415);
  const limit = encoding === "gzip" ? MAX_COMPRESSED_DESIGN_BYTES : MAX_DESIGN_REQUEST_BYTES;
  if (Number(request.headers.get("content-length")) > limit) throw new DesignRequestError("This design exceeds the editable document upload limit.", 413);
  try {
    let body = boundedStream(request.body, limit);
    if (encoding === "gzip") body = body.pipeThrough(new DecompressionStream("gzip"));
    const raw = await new Response(boundedStream(body, MAX_DESIGN_REQUEST_BYTES)).text();
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new DesignRequestError("Invalid design document.");
    return value as Record<string, unknown>;
  } catch (cause) {
    if (cause instanceof DesignRequestError) throw cause;
    throw new DesignRequestError("The design upload is incomplete or invalid. Try Done again.");
  }
}
