export type FileKind = "image" | "video" | "file";
export type FileUsage = { kind: "product" | "category" | "collection" | "menu" | "order" | "page"; title: string; href: string };
export type ContentFile = { id: string; name: string; kind: FileKind; mimeType: string; size: number; altText: string; revision: number; createdAt: number; updatedAt: number; url: string; usedIn: FileUsage[] };
export type FilesResult = { files: ContentFile[]; total: number; page: number; pageSize: number };
export const FILE_ACCEPT = ".jpg,.jpeg,.png,.webp,.mp4,.webm,.pdf,.csv,.txt,.zip";
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export function fileSize(bytes: number) { return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }
