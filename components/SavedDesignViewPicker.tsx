"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { Check, ImagePlus, LoaderCircle, RotateCcw } from "lucide-react";
import type { CustomizationPreviewView } from "@/lib/customization-gallery";

type SavedDesignViewPickerProps = {
  views: CustomizationPreviewView[];
  selectedViewId: string | null;
  pendingViewId: string | null;
  failedViews: string[];
  savingViews: string[];
  unsavedViews: string[];
  canPrepare?: boolean;
  onSelect: (viewId: string) => void;
  onRetrySave: (viewId: string) => void;
};

function revealChoice(strip: HTMLDivElement, button: HTMLButtonElement) {
  const bounds = strip.getBoundingClientRect();
  const choice = button.getBoundingClientRect();
  const offset = choice.left < bounds.left ? choice.left - bounds.left - 4
    : choice.right > bounds.right ? choice.right - bounds.right + 4 : 0;
  if (offset) strip.scrollBy({ left: offset,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** Angle choices use saved previews only; selecting an empty slot requests its preview. */
export function SavedDesignViewPicker({ views, selectedViewId, pendingViewId, failedViews, savingViews, unsavedViews,
  canPrepare = true, onSelect, onRetrySave }: SavedDesignViewPickerProps) {
  const strip = useRef<HTMLDivElement>(null);
  const descriptionId = useId();
  const readyCount = views.filter(view => view.previewUrl).length;
  const pendingName = views.find(view => view.viewId === pendingViewId)?.name;

  useEffect(() => {
    const container = strip.current;
    const index = views.findIndex(view => view.viewId === selectedViewId);
    const button = container?.querySelector<HTMLButtonElement>(`[data-view-choice="${index}"]`);
    if (container && button) revealChoice(container, button);
  }, [selectedViewId, views]);

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-view-index]");
    if (!target || !views.length) return;
    event.preventDefault();
    event.stopPropagation();
    const index = Number(target.dataset.viewIndex);
    const next = event.key === "Home" ? 0 : event.key === "End" ? views.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + views.length) % views.length;
    const button = strip.current?.querySelector<HTMLButtonElement>(`[data-view-choice="${next}"]`);
    if (button && strip.current) {
      button.focus({ preventScroll: true });
      revealChoice(strip.current, button);
    }
  }

  if (!views.length) return null;

  return <section className="saved-design-picker" aria-label="Your design angles">
    <div className="saved-design-picker__header">
      <strong>Your design</strong>
      <span role="status" aria-live="polite" aria-atomic="true">{readyCount} of {views.length} angles ready</span>
    </div>
    <p className="saved-design-picker__hint" id={descriptionId}>{!canPrepare && readyCount < views.length
      ? "Reopen the editor to prepare the remaining angles." : "Choose an angle to preview your design."}</p>
    <div className="saved-design-picker__strip" ref={strip} role="group" aria-label="Design angles"
      aria-describedby={descriptionId} onKeyDown={moveFocus}>
      {views.map((view, index) => {
        const ready = Boolean(view.previewUrl);
        const pending = pendingViewId === view.viewId && !ready;
        const failed = failedViews.includes(view.viewId) && !ready && !pending;
        const selected = selectedViewId === view.viewId;
        const saving = savingViews.includes(view.viewId);
        const unsaved = unsavedViews.includes(view.viewId) && !saving;
        const unavailable = !ready && !canPrepare;
        const name = view.name || `Angle ${index + 1}`;
        const action = ready ? "Show preview" : unavailable ? "Preview unavailable" : pending ? "Preparing preview" : failed ? "Preview failed. Retry preview" : "Prepare preview";

        return <div className="saved-design-picker__item" key={view.viewId} data-view-index={index}>
          <button type="button" className={`saved-design-picker__choice${selected ? " is-selected" : ""}${pending ? " is-pending" : ""}${failed ? " is-failed" : ""}`}
            data-view-choice={index} aria-label={`${name}, angle ${index + 1} of ${views.length}. ${action}`}
            aria-pressed={selected} aria-busy={pending || undefined} aria-disabled={pending || unavailable || undefined}
            onFocus={event => { if (strip.current) revealChoice(strip.current, event.currentTarget); }}
            onClick={() => { if (!pending && !unavailable) onSelect(view.viewId); }}>
            <span className="saved-design-picker__visual" aria-hidden="true">
              {ready ? <img src={view.previewUrl!} alt="" loading="lazy" decoding="async" draggable={false} />
                : <span className="saved-design-picker__empty">
                  {pending ? <LoaderCircle size={22} className="saved-design-picker__spinner" /> : failed ? <RotateCcw size={21} /> : <ImagePlus size={21} />}
                  <span>{unavailable ? "Unavailable" : pending ? "Preparing…" : failed ? "Retry" : "Preview"}</span>
                </span>}
              <span className="saved-design-picker__number">{index + 1}</span>
              {selected ? <span className="saved-design-picker__selected"><Check size={12} strokeWidth={3} /></span> : null}
            </span>
            <span className="saved-design-picker__name" title={name}>{name}</span>
          </button>
          {saving ? <span className="saved-design-picker__save-status">Saving…</span>
            : unsaved ? <button className="saved-design-picker__retry-save" type="button"
              aria-label={`Retry saving ${name} preview`} onClick={() => {
                strip.current?.querySelector<HTMLButtonElement>(`[data-view-choice="${index}"]`)?.focus({ preventScroll: true });
                onRetrySave(view.viewId);
              }}>
              <RotateCcw size={12} aria-hidden="true" /> Retry save
            </button> : null}
        </div>;
      })}
    </div>
    <span className="saved-design-picker__announcement" role="status" aria-live="polite" aria-atomic="true">
      {pendingName ? `Preparing ${pendingName} preview. Your current preview stays visible.`
        : failedViews.length ? `${failedViews.length} angle ${failedViews.length === 1 ? "preview needs" : "previews need"} a retry.`
          : unsavedViews.length ? "Your preview is ready. It could not be saved for your next visit. Retry saving the preview." : ""}
    </span>
  </section>;
}
