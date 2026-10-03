"use client";

import type { TemplateField } from "@/lib/types";

export function EasyCustomizeForm({
  fields,
  values,
  onChange,
}: {
  fields: TemplateField[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <div className="personalize-card">
      <span className="freepill">Easy Customize</span>
      {fields.map((field) => (
        <FieldControl key={field.id} field={field} value={values[field.key] ?? field.default ?? ""} onChange={onChange} />
      ))}
    </div>
  );
}

function FieldControl({
  field,
  value,
  onChange,
}: {
  field: TemplateField;
  value: string;
  onChange: (key: string, value: string) => void;
}) {
  if (field.type === "color") {
    return (
      <div className="field-card">
        <label htmlFor={field.id}>{field.label}</label>
        <div className="colorpick" role="radiogroup" aria-label={field.label}>
          {(field.values ?? []).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={value === opt.value ? "on" : ""}
              style={{ background: opt.hex ?? opt.value }}
              aria-label={opt.label}
              onClick={() => onChange(field.key, opt.value)}
            />
          ))}
        </div>
      </div>
    );
  }

  if (field.type === "image") {
    return (
      <div className="easyrow">
        <span>
          <span className="photo-mini">{value.slice(0, 2) || "IMG"}</span>
          <b>{field.label}</b>
        </span>
        <button
          type="button"
          className="replace"
          onClick={() => onChange(field.key, `P${Math.floor(Math.random() * 9) + 1}`)}
        >
          Replace
        </button>
      </div>
    );
  }

  if (field.type === "select" || field.type === "radio") {
    return (
      <div className="field-card">
        <label htmlFor={field.id}>{field.label}</label>
        <select id={field.id} value={value} onChange={(e) => onChange(field.key, e.target.value)}>
          {(field.values ?? []).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <div className="field-card">
        <label htmlFor={field.id}>{field.label}</label>
        <textarea id={field.id} value={value} maxLength={field.maxLength} onChange={(e) => onChange(field.key, e.target.value)} />
      </div>
    );
  }

  return (
    <div className="field-card">
      <label htmlFor={field.id}>{field.label}</label>
      <input
        id={field.id}
        type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
        value={value}
        required={field.required}
        maxLength={field.maxLength}
        onChange={(e) => onChange(field.key, e.target.value)}
      />
      {field.helpText ? <p className="muted">{field.helpText}</p> : null}
    </div>
  );
}

export function defaultsFromFields(fields: TemplateField[]) {
  return Object.fromEntries(fields.map((f) => [f.key, f.default ?? ""]));
}
