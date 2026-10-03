"use client";

import { useState } from "react";

export function DesignerOverlay({
  open,
  title,
  initialText,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  initialText: string;
  onClose: () => void;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState(initialText);
  if (!open) return null;

  return (
    <div className="designer show" role="dialog" aria-label="Printine Designer">
      <div className="dt">
        <b>Customize your {title}</b>
        <div>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>{" "}
          <button className="btn dark" type="button" onClick={() => onSave(text)}>
            Save design
          </button>
        </div>
      </div>
      <div className="db">
        <aside className="tools">
          <h3>Add to your design</h3>
          <button className="tool" type="button">＋ Upload image</button>
          <button className="tool" type="button">T Add text</button>
          <button className="tool" type="button">◇ Clipart</button>
          <button className="tool" type="button">▣ Shapes</button>
          <p className="muted">Printine Designer placeholder (mock adapter). The real npm/iframe editor loads here when credentials are present.</p>
          <label htmlFor="design-text">Headline</label>
          <input id="design-text" className="input" value={text} onChange={(e) => setText(e.target.value)} />
        </aside>
        <div className="canvas">
          <div className="shirt">
            <span>{text.replaceAll(" ", "\n") || "YOUR\nIDEA"}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
