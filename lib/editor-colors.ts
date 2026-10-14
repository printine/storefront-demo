export type EditorColor = { name: string; hex: string };
export type EditorColorConfig = { version: number; colors: EditorColor[] };
export const MAX_EDITOR_COLORS = 64;

export function normalizeEditorColor(value: string): string | null {
  const hex = value.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(hex)) return hex;
  if (/^#[0-9A-F]{3}$/.test(hex)) return "#" + [...hex.slice(1)].map(char => char + char).join("");
  return null;
}

export function parseEditorColorConfig(value: unknown): EditorColorConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (!Number.isSafeInteger(input.version) || Number(input.version) < 0 || Number(input.version) >= Number.MAX_SAFE_INTEGER ||
    !Array.isArray(input.colors) || input.colors.length > MAX_EDITOR_COLORS) return null;
  const colors: EditorColor[] = [], seen = new Set<string>();
  for (const item of input.colors) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const color = item as Record<string, unknown>;
    if (typeof color.name !== "string" || color.name.trim().length > 40 || /[\x00-\x1F\x7F]/.test(color.name) || typeof color.hex !== "string") return null;
    const hex = normalizeEditorColor(color.hex);
    if (!hex || seen.has(hex)) return null;
    seen.add(hex); colors.push({ name: color.name.trim(), hex });
  }
  return { version: input.version as number, colors };
}
