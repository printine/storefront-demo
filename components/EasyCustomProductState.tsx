"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback, type ReactNode } from "react";
import type { PrintineSemiRendererHandle } from "@printine/pod-editor";
import { absoluteEasyResources, approvedEasyBackground, easyDesignData, easyDesignFields, easyFieldTargets, easyFieldOptions, easyImagePatch, easySyncKey, patchEasyObject, mergeEasyInteraction, validateEasyDesignPatch, canSetEasyBackground, type EasyDesignField, type EasyPreviewContext, type EasyDesignData } from "@/lib/easy-preview";
import { easyCustomizationContextUrl } from "@/lib/easy-product-details";

export type EasyCustomState = {
  variantId: string; choose: (id: string) => void; context: EasyPreviewContext | null;
  modelVariantId: string | null; chooseModelVariant: (id: string) => void;
  designData: EasyDesignData; fields: EasyDesignField[];
  revision: number; hasDesignChanges: boolean; preparingText: boolean; loading: boolean; error: string; retry: () => void;
  patch: (field: EasyDesignField, changes: Record<string, unknown>) => Promise<void>;
  setBackground: (color: string) => void; moving: EasyDesignField | null; move: (field: EasyDesignField | null) => void;
  applyMovement: (view: Record<string, unknown>) => void;
  rendererRef: React.RefObject<PrintineSemiRendererHandle | null>;
  connectRenderer: (renderer: PrintineSemiRendererHandle | null) => void;
  preview: ({ viewId: string; blob: Blob; url?: never } | { viewId: string; url: string; blob?: never }) | null;
  capturePreview: (variantId: string, revision: number, viewId: string, blob: Blob) => void;
  captureOriginalPreview: (variantId: string, revision: number, viewId: string, url: string) => void;
  pendingChanges: number; cartPending: boolean; setCartPending: (pending: boolean) => void;
};
const Context = createContext<EasyCustomState | null>(null);
const EMPTY_DESIGN: EasyDesignData = {};
export const useEasyCustomProduct = () => useContext(Context);
export type EasyContextBootstrapResult = { data?: unknown; error?: string };

export function EasyCustomProductState({ productId, workId, workRevision, modelId, modelVersion, initialVariantId, initialModelVariantId = null, modelVariantIds = [], variantModelIds = {}, initialContext, available, children }: {
  productId: string; workId: string; workRevision: number; modelId?: string; modelVersion?: number;
  initialVariantId: string; available: boolean; children: ReactNode;
  initialModelVariantId?: string | null; modelVariantIds?: string[]; variantModelIds?: Record<string, string>;
  initialContext?: Promise<EasyContextBootstrapResult>;
}) {
  const [variantId, choose] = useState(initialVariantId);
  const [modelVariantId, setModelVariantId] = useState<string | null>(initialModelVariantId);
  const [loaded, setLoaded] = useState<{ variantId: string; modelVariantId: string | null; data: EasyPreviewContext } | null>(null);
  const [documents, setDocuments] = useState<Record<string, EasyDesignData>>({});
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const [edited, setEdited] = useState<Record<string, boolean>>({});
  const [preparingText, setPreparingText] = useState(false);
  const [failure, setFailure] = useState<{ variantId: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pendingChanges, setPendingChanges] = useState(0);
  const [failedChanges, setFailedChanges] = useState(0);
  const [editError, setEditError] = useState("");
  const [cartPending, setCartPending] = useState(false);
  const [captured, setCaptured] = useState<Record<string, NonNullable<EasyCustomState["preview"]> & { revision: number }>>({});
  const capturePreview = useCallback((id: string, revision: number, viewId: string, blob: Blob) => {
    setCaptured(previous => previous[id]?.revision === revision && previous[id]?.viewId === viewId && previous[id]?.blob === blob
      ? previous : { ...previous, [id]: { revision, viewId, blob } });
  }, []);
  const captureOriginalPreview = useCallback((id: string, revision: number, viewId: string, url: string) => {
    setCaptured(previous => previous[id]?.revision === revision && previous[id]?.viewId === viewId && previous[id]?.url === url
      ? previous : { ...previous, [id]: { revision, viewId, url } });
  }, []);
  const [movingKey, setMovingKey] = useState<{ variantId: string; placementId: string; id: string } | null>(null);
  const rendererRef = useRef<PrintineSemiRendererHandle | null>(null);
  const textReady = useRef<{ promise: Promise<PrintineSemiRendererHandle>; resolve: (renderer: PrintineSemiRendererHandle) => void; reject: (cause: Error) => void } | null>(null);
  const connectRenderer = useCallback((renderer: PrintineSemiRendererHandle | null) => {
    rendererRef.current = renderer;
    if (renderer) textReady.current?.resolve(renderer);
  }, []);
  useEffect(() => () => { textReady.current?.reject(new Error("The editor was closed.")); }, []);
  async function textRenderer() {
    if (rendererRef.current) return rendererRef.current;
    if (!textReady.current) {
      let resolve!: (renderer: PrintineSemiRendererHandle) => void;
      let reject!: (cause: Error) => void;
      const promise = new Promise<PrintineSemiRendererHandle>((done, fail) => { resolve = done; reject = fail; });
      textReady.current = { promise, resolve, reject };
      setPreparingText(true);
    }
    return textReady.current.promise;
  }
  const sequence = useRef(0);
  const pending = useRef(new Map<string, number>());
  const pendingEdits = useRef(new Map<string, Record<string, unknown>>());
  const failedEdits = useRef(new Map<string, { field: EasyDesignField; changes: Record<string, unknown>; message: string }>());
  const bootstrap = useRef(initialContext);
  const bootstrapIdentity = useRef(JSON.stringify([productId, workId, workRevision, modelId, modelVersion, initialVariantId, initialModelVariantId]));
  const context = loaded?.variantId === variantId && loaded?.modelVariantId === modelVariantId ? loaded.data : null;
  const designData = documents[variantId] ?? context?.designReference.design_data ?? EMPTY_DESIGN;
  const fields = useMemo(() => context ? easyDesignFields(context, designData) : [], [context, designData]);
  const moving = movingKey?.variantId === variantId ? fields.find(field => field.placementId === movingKey.placementId && field.id === movingKey.id) ?? null : null;
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    if (attempt || bootstrapIdentity.current !== JSON.stringify([productId, workId, workRevision, modelId, modelVersion, variantId, modelVariantId])) bootstrap.current = undefined;
    // Flight decodes this prop as a React thenable whose .then() returns void.
    const read = bootstrap.current ? Promise.resolve(bootstrap.current).then(result => {
      if (result.error) throw new Error(result.error);
      return result.data;
    }) : fetch(easyCustomizationContextUrl(productId, variantId, modelVariantId), { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load the approved design.");
        return data;
      });
    read.then(value => {
      const data = value as EasyPreviewContext;
      if (!data || typeof data !== "object") throw new Error("Could not load the approved design.");
      if (data.workId !== workId || data.revision !== workRevision || data.modelId !== modelId || data.modelVersion !== modelVersion ||
        data.store?.productId !== productId || data.store?.variantId !== variantId || (data.modelVariantId ?? null) !== modelVariantId || !data.basePlate?.renders || !data.designReference)
        throw new Error("This design changed. Reload the product.");
      const normalized = absoluteEasyResources(data, window.location.origin) as EasyPreviewContext;
      normalized.designReference.design_data = easyDesignData(normalized.designReference.design_data);
      if (!controller.signal.aborted) {
        setLoaded({ variantId, modelVariantId, data: normalized }); setFailure(null);
        setDocuments(previous => ({ ...previous, [variantId]: previous[variantId] ?? normalized.designReference.design_data }));
      }
    }).catch(cause => { if (!controller.signal.aborted) setFailure({ variantId, message: cause instanceof Error ? cause.message : "Could not load the approved design." }); });
    const invalidatePending = () => {
      sequence.current++; pendingEdits.current.clear(); failedEdits.current.clear();
      setFailedChanges(0); setEditError("");
    };
    return () => { invalidatePending(); controller.abort(); };
  }, [available, productId, variantId, modelVariantId, workId, workRevision, modelId, modelVersion, attempt]);

  async function patch(selected: EasyDesignField, changes: Record<string, unknown>) {
    if (cartPending) return;
    const field = fields.find(item => item.id === selected.id && item.placementId === selected.placementId);
    if (!field || !context) throw new Error("This element cannot be personalized.");
    validateEasyDesignPatch(field, changes);
    const id = easySyncKey(field) || `${field.placementId}:${field.id}`;
    const failed = failedEdits.current.get(id);
    const previous = pendingEdits.current.get(id) ?? failed?.changes;
    if (!failed && Object.entries(changes).every(([key, value]) => (previous && key in previous ? previous[key] : field.object[key]) === value)) return;
    // Keep text and style edits together while the fitting canvas or font loads.
    // A later field update supersedes geometry, without dropping earlier input.
    changes = { ...previous, ...changes };
    pendingEdits.current.set(id, changes);
    const epoch = sequence.current;
    const token = (pending.current.get(id) ?? 0) + 1; pending.current.set(id, token);
    const targets = easyFieldTargets(designData, field);
    const fitted = new Map<string, Record<string, unknown>>();
    setPendingChanges(count => count + 1);
    try {
      // First text edit prepares only the fitting canvas, not an original-design mockup.
      const fitsText = field.type === "text" && ["text", "fontFamily"].some(key => key in changes);
      const textEditor = fitsText ? await textRenderer() : null;
      let image: HTMLImageElement | null = null;
      if (field.type === "image" && typeof changes.src === "string" && !easyFieldOptions(field).length) {
        image = new Image(); image.src = changes.src; await image.decode();
      }
      for (const target of targets) {
        // Fitting must wait for each target's actual font, including text-only edits.
        const font = Object.fromEntries(["fontFamily", "fontPath", "fontWeight", "fontStyle"]
          .filter(key => target.object[key] !== undefined).map(key => [key, target.object[key]]));
        const geometry = textEditor ? await textEditor.updateText(target.object, { ...font, ...changes }) :
          image ? easyImagePatch(target.object, { imageUrl: changes.src as string }, image.naturalWidth, image.naturalHeight) : null;
        fitted.set(`${target.placementId}:${String(target.object.id)}`, { ...changes, ...geometry });
      }
      if (epoch !== sequence.current || token !== pending.current.get(id)) return;
      setDocuments(previous => {
        let next = previous[variantId] ?? designData;
        for (const target of targets) {
          // Each synchronized text may need different fitted geometry.
          const targetField = { ...field, id: String(target.object.id), placementId: target.placementId, linked: undefined };
          next = patchEasyObject(next, targetField, fitted.get(`${target.placementId}:${String(target.object.id)}`)!);
        }
        return { ...previous, [variantId]: next };
      });
      setRevisions(previous => ({ ...previous, [variantId]: (previous[variantId] ?? 0) + 1 }));
      setEdited(previous => ({ ...previous, [variantId]: true }));
      failedEdits.current.delete(id);
      updateFailedEdits();
    } catch (cause) {
      if (epoch !== sequence.current || token !== pending.current.get(id)) return;
      failedEdits.current.set(id, { field, changes, message: cause instanceof Error ? cause.message : "Could not update this element." });
      updateFailedEdits();
      throw cause;
    } finally {
      if (token === pending.current.get(id)) pendingEdits.current.delete(id);
      setPendingChanges(count => count - 1); setPreparingText(false); textReady.current = null;
    }
  }
  function updateFailedEdits() {
    setFailedChanges(failedEdits.current.size);
    setEditError(failedEdits.current.values().next().value?.message ?? "");
  }
  function retry() {
    bootstrap.current = undefined;
    if (failedEdits.current.size) {
      // Retain failed text/style together and avoid starting another retry while
      // the same field is already fitting. Rejections remain visible in state.
      for (const [id, failed] of failedEdits.current) {
        if (!pendingEdits.current.has(id)) void patch(failed.field, failed.changes).catch(() => { });
      }
    } else setAttempt(value => value + 1);
  }
  function setBackground(color: string) {
    if (cartPending) return;
    const config = approvedEasyBackground(context);
    if (!canSetEasyBackground(config, color)) return;
    if (Object.values(designData).every(view => (view.color || "") === color)) return;
    setDocuments(previous => ({ ...previous, [variantId]: Object.fromEntries(Object.entries(previous[variantId] ?? designData).map(([id, state]) => [id, { ...state, color }])) }));
    setRevisions(previous => ({ ...previous, [variantId]: (previous[variantId] ?? 0) + 1 }));
    setEdited(previous => ({ ...previous, [variantId]: true }));
  }
  function move(field: EasyDesignField | null) {
    if (cartPending || field && (pendingChanges || failedChanges)) return;
    setMovingKey(field?.config.moveable === true ? { variantId, placementId: field.placementId, id: field.id } : null);
  }
  function applyMovement(view: Record<string, unknown>) {
    if (cartPending || pendingChanges || failedChanges) return;
    if (!moving || moving.config.moveable !== true) return;
    const merged = mergeEasyInteraction(designData[moving.placementId], view, moving);
    if (JSON.stringify(merged) === JSON.stringify(designData[moving.placementId])) return;
    sequence.current++;
    pendingEdits.current.clear();
    failedEdits.current.clear(); updateFailedEdits();
    setDocuments(previous => {
      const document = previous[variantId] ?? designData;
      return { ...previous, [variantId]: { ...document, [moving.placementId]: mergeEasyInteraction(document[moving.placementId], view, moving) } };
    });
    setRevisions(previous => ({ ...previous, [variantId]: (previous[variantId] ?? 0) + 1 }));
    setEdited(previous => ({ ...previous, [variantId]: true }));
  }
  const error = (failure?.variantId === variantId ? failure.message : "") || editError;
  const revision = revisions[variantId] ?? 0;
  const preview = captured[variantId]?.revision === revision ? captured[variantId] : null;
  return <Context.Provider value={{
    variantId, modelVariantId, chooseModelVariant: id => {
      if (cartPending || pendingChanges || failedChanges || id === modelVariantId || !modelVariantIds.includes(id)) return;
      bootstrap.current = undefined;
      setModelVariantId(id); setFailure(null); setMovingKey(null);
      setRevisions(previous => ({ ...previous, [variantId]: (previous[variantId] ?? 0) + 1 }));
    }, choose: id => {
      if (cartPending || pendingChanges || failedChanges || id === variantId) return;
      bootstrap.current = undefined;
      choose(id); setModelVariantId(variantModelIds[id] ?? initialModelVariantId); setFailure(null); setMovingKey(null);
    }, context, designData, fields, revision, hasDesignChanges: edited[variantId] === true, preparingText,
    loading: available && !context && !error, error, retry, patch, rendererRef,
    preview, capturePreview, captureOriginalPreview, connectRenderer, pendingChanges: pendingChanges + failedChanges, cartPending, setCartPending,
    setBackground, moving, move, applyMovement
  }}>{children}</Context.Provider>;
}
