"use client";

import { useMemo, useState } from "react";
import { MODELS } from "@/lib/admin/mock-data";
import type { PrintineModel } from "@/lib/admin/types";
import { Modal } from "./ui";

const CATEGORIES = ["All", "Apparel", "Phone Cases", "Mugs", "Bags", "Home"];
const TAGS = ["Bestseller", "DTG", "Sublimation", "Embroidery", "New"];

export function CreateProductModal({
  open,
  onClose,
  onManual,
  onBrowse,
}: {
  open: boolean;
  onClose: () => void;
  onManual: () => void;
  onBrowse: () => void;
}) {
  return (
    <Modal open={open}>
      <div className="modalbox">
        <div className="catalog-head">
          <div>
            <h2 style={{ margin: 0 }}>Create product</h2>
            <p className="muted">Choose how you want to create this product.</p>
          </div>
          <button className="btn" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="choicegrid">
          <button className="choice primary-choice" onClick={onBrowse}>
            <div style={{ fontSize: 25 }}>✦</div>
            <h3>Import from Printine</h3>
            <p className="muted">
              Choose a POD model and automatically import product details, options and variants.
            </p>
            <span className="btn primary">Browse Printine models</span>
          </button>
          <button className="choice" onClick={onManual}>
            <div style={{ fontSize: 25 }}>＋</div>
            <h3>Create manually</h3>
            <p className="muted">Create a standard storefront product from scratch without a Printine model.</p>
            <span className="btn">Create product</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ModelCatalogModal({
  open,
  onClose,
  onSelect,
  onDetails,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (model: PrintineModel) => void;
  onDetails: (model: PrintineModel) => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [tag, setTag] = useState<string | null>(null);
  const models = useMemo(
    () =>
      MODELS.filter((m) => {
        const hay = `${m.name} ${m.id} ${m.category} ${m.tags.join(" ")}`.toLowerCase();
        if (q && !hay.includes(q.toLowerCase())) return false;
        if (cat !== "All" && m.category !== cat) return false;
        if (tag && !m.tags.includes(tag)) return false;
        return true;
      }),
    [q, cat, tag],
  );

  return (
    <Modal open={open} className="catalog-modal">
      <div className="modalbox">
        <div className="catalog-head">
          <div>
            <h2 style={{ margin: 0 }}>Printine Model Catalog</h2>
            <p className="muted">Choose a production-ready POD model for your storefront.</p>
          </div>
          <button className="btn" onClick={onClose}>
            ×
          </button>
        </div>
        <input
          className="input"
          placeholder="Search models, categories or tags..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="catalog-tabs">
          {CATEGORIES.map((c) => (
            <button key={c} className={`btn ${cat === c ? "primary" : ""}`} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="chips" style={{ marginBottom: 14 }}>
          {TAGS.map((t) => (
            <button
              key={t}
              className="chip"
              style={tag === t ? { borderColor: "#c9c3ff", background: "#faf9ff" } : undefined}
              onClick={() => setTag(tag === t ? null : t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="modelgrid">
          {models.map((model) => (
            <div className="modelcard" key={model.id}>
              <div className="modelimg">{model.imageLabel}</div>
              <div className="modelmeta">
                <div>
                  <b>{model.name}</b>
                  <div className="muted">
                    {model.category} · {model.method}
                    <br />
                    {model.colors} colors · {model.sizes} sizes
                  </div>
                </div>
                <span className="cost">${model.fromPrice.toFixed(2)}+</span>
              </div>
              <div style={{ display: "flex", gap: 7, marginTop: 11 }}>
                <button className="btn" onClick={() => onDetails(model)}>
                  Details
                </button>
                <button className="btn primary" onClick={() => onSelect(model)}>
                  Select
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function ModelDetailModal({
  model,
  onBack,
  onSelect,
}: {
  model: PrintineModel | null;
  onBack: () => void;
  onSelect: (model: PrintineModel) => void;
}) {
  return (
    <Modal open={Boolean(model)}>
      {model ? (
        <div className="modalbox">
          <button className="btn" onClick={onBack}>
            ← Back to models
          </button>
          <h2>{model.name}</h2>
          <p className="muted">
            {model.id} · {model.category} · {model.method}
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1.1fr 1fr", gap: 20 }}>
            <div className="modelimg" style={{ height: 260 }}>
              Front / Back / Detail mockups
            </div>
            <div>
              <h3>Fulfillment</h3>
              <p>
                Product & printing <b style={{ float: "right" }}>${model.fromPrice.toFixed(2)}+</b>
              </p>
              <p>
                Handling time <b style={{ float: "right" }}>{model.handling}</b>
              </p>
              <hr style={{ border: 0, borderTop: "1px solid #eee" }} />
              <h3>Available options</h3>
              <p className="muted">Colors: {model.colorNames.join(", ")}</p>
              <p className="muted">Sizes: {model.sizeNames.join(", ")}</p>
              <button className="btn primary" onClick={() => onSelect(model)}>
                Use this model
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function ChangeModelModal({
  open,
  modelName,
  onCancel,
  onReferenceOnly,
  onReimport,
}: {
  open: boolean;
  modelName: string;
  onCancel: () => void;
  onReferenceOnly: () => void;
  onReimport: () => void;
}) {
  return (
    <Modal open={open}>
      <div className="modalbox">
        <h2>Change Printine model</h2>
        <p className="muted">
          Replacing the connected model with <b>{modelName}</b> can overwrite imported catalog data.
        </p>
        <div className="choicegrid">
          <button className="choice" onClick={onReferenceOnly}>
            <h3>Change model reference only</h3>
            <p className="muted">Keep current title, media, options and prices. Only update the Printine model ID.</p>
          </button>
          <button className="choice primary-choice" onClick={onReimport}>
            <h3>Re-import model data</h3>
            <p className="muted">Replace product details, options and variants with the selected model.</p>
          </button>
        </div>
        <div style={{ textAlign: "right", marginTop: 16 }}>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </Modal>
  );
}
