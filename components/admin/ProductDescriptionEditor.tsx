"use client";

import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { AlignCenter, AlignLeft, AlignRight, Bold, CodeXml, ImageIcon, Italic, Link2, List, ListOrdered, Quote, Redo2, Strikethrough, Table2, Underline, Undo2 } from "lucide-react";
import { adminRequest } from "@/lib/admin/auth-client";
import { sanitizeProductDescriptionHtml } from "@/lib/server/product-description";

type SavedImage = { id: string; name: string; url: string; altText?: string };
type LibraryResponse = { images: SavedImage[]; total: number; pageSize: number };

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const plainDescriptionHtml = (value: string) => value.trim() ? value.split(/\n\s*\n/).map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`).join("") : "";

type Props = { initialHtml: string; onChange: (html: string, text: string) => void; label?: string; labelId?: string; maxCharacters?: number; disabled?: boolean; saveHint?: string };

export function ProductDescriptionEditor({ initialHtml, onChange, label = "Description", labelId = "product-description-label", maxCharacters = 10000, disabled = false, saveHint = "Save the product to publish changes." }: Props) {
  const onChangeRef = useRef(onChange);
  const imageInput = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [images, setImages] = useState<SavedImage[]>([]);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [textLength, setTextLength] = useState(0);
  const [sourceMode, setSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState("");
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), TextAlign.configure({ types: ["heading", "paragraph"], alignments: ["left", "center", "right"] }), Image.configure({ allowBase64: false }), TableKit],
    content: initialHtml,
    immediatelyRender: false,
    editable: !disabled,
    editorProps: { attributes: { class: "product-description-content", role: "textbox", "aria-labelledby": labelId, "aria-multiline": "true" } },
    onCreate: ({ editor: active }) => setTextLength(active.getText({ blockSeparator: "\n" }).length),
    onUpdate: ({ editor: active }) => {
      const text = active.getText({ blockSeparator: "\n" });
      setTextLength(text.length);
      onChangeRef.current(active.getHTML(), text);
    },
  });

  useEffect(() => {
    if (!libraryOpen) return;
    let active = true;
    const params = new URLSearchParams({ q: searchQuery, page: String(page), sort: "newest" });
    adminRequest<LibraryResponse>(`/catalog-images?${params}`)
      .then((result) => { if (active) { setImages(result.images); setTotal(result.total); setError(""); } })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load images."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [libraryOpen, searchQuery, page]);

  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);

  function addLink() {
    if (!editor) return;
    const href = linkValue.trim();
    if (href && !/^(https?:\/\/[^\s]+|mailto:[^\s]+|\/(?!\/)[^\s]*)$/i.test(href)) { setError("Use an https, http, email, or internal link."); return; }
    if (href) editor.chain().focus().extendMarkRange("link").setLink({ href, target: "_blank" }).run();
    else editor.chain().focus().unsetLink().run();
    setLinkOpen(false); setError("");
  }

  async function uploadImage(file: File) {
    if (!editor || uploading) return;
    if (!(["image/jpeg", "image/png", "image/webp"].includes(file.type)) || file.size > 3 * 1024 * 1024) { setError("Use a JPEG, PNG or WebP image up to 3 MB."); return; }
    setUploading(true); setError("");
    try {
      const form = new FormData(); form.append("image", file);
      const response = await fetch("/api/admin/catalog-images", { method: "POST", credentials: "same-origin", headers: { "x-printine-request": "1" }, body: form });
      const result = await response.json() as { imageUrl?: string; error?: string };
      if (!response.ok || !result.imageUrl) throw new Error(result.error || "Image upload failed.");
      editor.chain().focus().setImage({ src: result.imageUrl, alt: file.name }).run();
      setLibraryOpen(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Image upload failed."); }
    finally { setUploading(false); }
  }

  function openLibrary() {
    setPage(1); setSearchQuery(""); setLibraryQuery(""); setLoading(true); setError(""); setLibraryOpen(true);
  }

  function updateSource(value: string) {
    setSourceDraft(value);
    const cleanHtml = sanitizeProductDescriptionHtml(value);
    const document = new DOMParser().parseFromString(cleanHtml, "text/html");
    for (const element of document.body.querySelectorAll("br, p, h2, h3, li, blockquote, pre, tr")) element.after(document.createTextNode("\n"));
    const text = document.body.textContent?.replace(/[^\S\n]+/g, " ").replace(/\n\s*\n/g, "\n").trim() ?? "";
    setTextLength(text.length);
    onChangeRef.current(cleanHtml, text);
  }

  function toggleSource() {
    if (!editor) return;
    setError("");
    setLinkOpen(false);
    if (sourceMode) {
      editor.commands.setContent(sanitizeProductDescriptionHtml(sourceDraft));
      setSourceMode(false);
    } else {
      setSourceDraft(editor.getHTML());
      setSourceMode(true);
    }
  }

  return <div className="product-description-editor">
    <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void uploadImage(file); }} />
    <div className="product-description-toolbar" role="toolbar" aria-label={`${label} formatting`}>
      <select aria-label="Text style" disabled={sourceMode} value={editor?.isActive("heading", { level: 2 }) ? "h2" : editor?.isActive("heading", { level: 3 }) ? "h3" : "p"} onChange={(event) => { if (event.target.value === "p") editor?.chain().focus().setParagraph().run(); else editor?.chain().focus().toggleHeading({ level: event.target.value === "h2" ? 2 : 3 }).run(); }}><option value="p">Paragraph</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option></select>
      <span className="product-description-toolbar__divider" />
      <button type="button" title="Bold" aria-label="Bold" aria-pressed={editor?.isActive("bold") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleBold().run()}><Bold /></button>
      <button type="button" title="Italic" aria-label="Italic" aria-pressed={editor?.isActive("italic") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleItalic().run()}><Italic /></button>
      <button type="button" title="Underline" aria-label="Underline" aria-pressed={editor?.isActive("underline") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleUnderline().run()}><Underline /></button>
      <button type="button" title="Strike" aria-label="Strike" aria-pressed={editor?.isActive("strike") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleStrike().run()}><Strikethrough /></button>
      <span className="product-description-toolbar__divider" />
      <button type="button" title="Bullet list" aria-label="Bullet list" aria-pressed={editor?.isActive("bulletList") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleBulletList().run()}><List /></button>
      <button type="button" title="Numbered list" aria-label="Numbered list" aria-pressed={editor?.isActive("orderedList") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered /></button>
      <button type="button" title="Quote" aria-label="Quote" aria-pressed={editor?.isActive("blockquote") ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().toggleBlockquote().run()}><Quote /></button>
      <span className="product-description-toolbar__divider" />
      <button type="button" title="Align left" aria-label="Align left" aria-pressed={editor?.isActive({ textAlign: "left" }) ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().setTextAlign("left").run()}><AlignLeft /></button>
      <button type="button" title="Align center" aria-label="Align center" aria-pressed={editor?.isActive({ textAlign: "center" }) ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().setTextAlign("center").run()}><AlignCenter /></button>
      <button type="button" title="Align right" aria-label="Align right" aria-pressed={editor?.isActive({ textAlign: "right" }) ?? false} disabled={sourceMode} onClick={() => editor?.chain().focus().setTextAlign("right").run()}><AlignRight /></button>
      <span className="product-description-toolbar__divider" />
      <button type="button" title="Link" aria-label="Insert link" aria-pressed={linkOpen} disabled={sourceMode} onClick={() => { setLinkValue(editor?.getAttributes("link").href || ""); setLinkOpen((open) => !open); }}><Link2 /></button>
      <button type="button" title="Image" aria-label="Insert image" disabled={sourceMode} onClick={openLibrary}><ImageIcon /></button>
      <button type="button" title="Table" aria-label="Insert table" disabled={sourceMode} onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><Table2 /></button>
      <span className="product-description-toolbar__divider" />
      <button type="button" title="Undo" aria-label="Undo" disabled={sourceMode || !editor?.can().undo()} onClick={() => editor?.chain().focus().undo().run()}><Undo2 /></button>
      <button type="button" title="Redo" aria-label="Redo" disabled={sourceMode || !editor?.can().redo()} onClick={() => editor?.chain().focus().redo().run()}><Redo2 /></button>
      <span className="product-description-toolbar__divider" />
      <button className="product-description-toolbar__source" type="button" title={sourceMode ? "Return to visual editor" : "View HTML source"} aria-label={sourceMode ? "Return to visual editor" : "View HTML source"} aria-pressed={sourceMode} disabled={!editor} onClick={toggleSource}><CodeXml /><span>HTML</span></button>
    </div>
    {linkOpen ? <div className="product-description-link"><input className="input" aria-label="Link URL" autoFocus placeholder="https://example.com or /page" value={linkValue} onChange={(event) => setLinkValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addLink(); } }} /><button className="btn" type="button" onClick={addLink}>{linkValue ? "Apply link" : "Remove link"}</button><button type="button" aria-label="Cancel link" onClick={() => setLinkOpen(false)}>×</button></div> : null}
    <div hidden={sourceMode}><EditorContent editor={editor} /></div>
    {sourceMode ? <textarea className="product-description-source" aria-label={`${label} HTML source`} disabled={disabled} spellCheck={false} value={sourceDraft} onChange={(event) => updateSource(event.target.value)} /> : null}
    {!sourceMode && editor?.isActive("table") ? <div className="product-description-table-actions"><button type="button" onClick={() => editor.chain().focus().addColumnAfter().run()}>Add column</button><button type="button" onClick={() => editor.chain().focus().addRowAfter().run()}>Add row</button><button type="button" onClick={() => editor.chain().focus().deleteTable().run()}>Remove table</button></div> : null}
    <div className="product-description-foot"><span>{sourceMode ? "Edit supported HTML here. Switch back to see the result; your changes are included when you save." : `Format text, add links, images and tables. ${saveHint}`}</span><span className={textLength > maxCharacters ? "is-over" : ""}>{textLength.toLocaleString()} / {maxCharacters.toLocaleString()} characters</span></div>
    {error ? <p className="err" role="alert">{error}</p> : null}
    {libraryOpen ? <div className="product-description-library-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setLibraryOpen(false); }}><div className="product-description-library" role="dialog" aria-modal="true" aria-labelledby="description-library-title"><header><h2 id="description-library-title">Add an image to {label.toLowerCase()}</h2><button type="button" aria-label="Close image picker" onClick={() => setLibraryOpen(false)}>×</button></header><div className="product-description-library__tools"><form onSubmit={(event) => { event.preventDefault(); setSearchQuery(libraryQuery.trim()); setPage(1); setLoading(true); }}><input className="input" type="search" placeholder="Search saved images" aria-label="Search saved images" value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} /><button className="btn" type="submit">Search</button></form><button className="btn primary" type="button" disabled={uploading} onClick={() => imageInput.current?.click()}>{uploading ? "Uploading…" : "Upload new"}</button></div><div className="product-description-library__body">{loading ? <p className="muted">Loading images…</p> : images.length ? <div className="product-description-library__grid">{images.map((image) => <button type="button" key={image.id} onClick={() => { editor?.chain().focus().setImage({ src: image.url, alt: image.altText || image.name }).run(); setLibraryOpen(false); }}><img src={image.url} alt="" /><span title={image.name}>{image.name}</span></button>)}</div> : <p className="muted">No saved images. Upload a new image to insert it here.</p>}</div><footer><span>{total} saved images</span><div><button className="btn" type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); setLoading(true); }}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(total / 48))}</span><button className="btn" type="button" disabled={page * 48 >= total} onClick={() => { setPage(page + 1); setLoading(true); }}>Next</button></div></footer></div></div> : null}
  </div>;
}
