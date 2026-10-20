import type { DesignerLibraryAdapters } from "@printine/pod-editor";

type Catalog<T> = { success: true; data: T[]; pagination?: { page: number; limit?: number; total: number; total_pages: number } };
type Image = { id: string; name?: string; asset_url: string; thumbnail_url?: string | null };
type Font = { name: string; variants: { weight: number; style: string; url: string }[] };
type Category = { id: string; name: string; cliparts: Image[] };

/** Report failures to the host as well as throwing: the SDK catches library errors internally. */
export function editorLibraryAdapters(onFailure: (message: string) => void): DesignerLibraryAdapters {
  async function catalog<T>(path: string): Promise<Catalog<T>> {
    try {
      const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      const data = await response.json() as Catalog<T> & { error?: { message?: string }; request_id?: string };
      if (!response.ok || data.success !== true) throw new Error((data.error?.message || `The public asset library could not be loaded (${response.status}).`) +
        (data.request_id ? ` Request ID: ${data.request_id}` : ""));
      if (!Array.isArray(data.data)) throw new Error("The public asset library returned an invalid catalog.");
      return data;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The public asset library is unavailable.";
      onFailure(message); throw new Error(message);
    }
  }
  const image = (row: Image) => ({ id: row.id, name: row.name || "", url: row.asset_url, ...(row.thumbnail_url ? { thumbnailUrl: row.thumbnail_url } : {}) });
  return {
    colors: {
      list: async () => {
        const colors = (await catalog<string>("/api/v1/editor/colors")).data;
        if (colors.some(color => typeof color !== "string" || !/^#[0-9A-F]{6}$/.test(color))) {
          const message = "The store returned an invalid color palette."; onFailure(message); throw new Error(message);
        }
        return colors;
      }
    },
    fonts: {
      list: async () => (await catalog<Font>("/api/v1/editor/fonts")).data.map(font => {
        const files = font.variants.map(file => {
          const style = file.style === "italic" ? "italic" as const : "normal" as const;
          const variant = `${file.weight}${style === "italic" ? "italic" : ""}`;
          return { weight: file.weight, style, variant, label: variant, url: file.url };
        });
        return { family: font.name, category: "", variants: [...new Set(files.map(file => file.variant))], files };
      })
    },
    shapes: {
      list: async ({ page, pageSize }) => {
        const data = await catalog<Image>(`/api/v1/editor/shapes?page=${page}&limit=${pageSize}`);
        if (!data.pagination) { const message = "The shape catalog is missing its pagination."; onFailure(message); throw new Error(message); }
        return { items: data.data.map(image), page: data.pagination.page, pageSize: data.pagination.limit ?? pageSize, total: data.pagination.total };
      }
    },
    clipart: {
      listCategories: async () => (await catalog<Category>("/api/v1/editor/clipart-categories")).data.map(category => ({
        id: category.id, name: category.name, cliparts: category.cliparts.map(image),
      }))
    },
  };
}
