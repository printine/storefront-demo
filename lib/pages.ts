export type StorePage = {
  id: string; title: string; slug: string; contentHtml: string; contentText: string;
  visibility: "visible" | "hidden"; publishAt: number | null;
  seoTitle: string; seoDescription: string; revision: number; createdAt: number; updatedAt: number;
};
export type PagesResult = { pages: StorePage[]; total: number; page: number; pageSize: number };
export function pageVisibility(page: Pick<StorePage, "visibility" | "publishAt">, now = Date.now() / 1000) {
  return page.visibility === "hidden" ? "Hidden" : page.publishAt !== null && page.publishAt > now ? "Scheduled" : "Visible";
}
export function pageSlug(title: string) {
  return title.trim().toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 100).replace(/-$/g, "");
}
export const pagePath = (slug: string) => `/pages/${encodeURIComponent(slug)}`;
