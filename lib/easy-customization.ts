/** Store-owned form model for the approved public DesignProduct.customization contract. */
export type EasyCustomizationField = {
  id: string;
  label: string;
  type: "text" | "image";
  maxLength?: number;
  permissions: {
    edit: boolean; replace: boolean; font: boolean; color: boolean;
    move: boolean; resize: boolean; rotate: boolean; delete: boolean;
  };
};
export type EasyCustomizationValue = { text?: string; color?: string; imageUrl?: string; imageName?: string };
export type EasyCustomizationValues = Record<string, EasyCustomizationValue>;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Fail closed: malformed or ambiguous schemas must never unlock an element. */
export function easyCustomizationFields(schema: unknown): EasyCustomizationField[] {
  if (!isRecord(schema) || !Array.isArray(schema.fields) || schema.fields.length > 100) return [];
  const result: EasyCustomizationField[] = [];
  const ids = new Set<string>();
  for (const field of schema.fields) {
    if (!isRecord(field) || typeof field.layer_id !== "string" || !field.layer_id.trim() || field.layer_id.length > 100 ||
      typeof field.label !== "string" || !field.label.trim() || field.label.length > 80 ||
      (field.type !== "text" && field.type !== "image") || !isRecord(field.permissions) || ids.has(field.layer_id)) return [];
    if (field.type === "text" && (!Number.isInteger(field.max_length) || Number(field.max_length) < 1 || Number(field.max_length) > 500)) return [];
    ids.add(field.layer_id);
    const permissions = field.permissions;
    const permission = (key: string) => permissions[key] === true;
    const text = field.type === "text";
    result.push({
      id: field.layer_id, label: field.label.trim(), type: text ? "text" : "image",
      ...(text ? { maxLength: Number(field.max_length) } : {}),
      permissions: {
        edit: text && permission("edit"), font: text && permission("font"), color: text && permission("color"),
        replace: !text && permission("replace"), move: permission("move"), resize: permission("resize"),
        rotate: !text && permission("rotate"), delete: !text && permission("delete"),
      },
    });
  }
  return result;
}

export function validateEasyCustomization(fields: EasyCustomizationField[], values: EasyCustomizationValues): string | null {
  const allowed = new Map(fields.map((field) => [field.id, field]));
  for (const [id, value] of Object.entries(values)) {
    const field = allowed.get(id);
    if (!field) return "This element is not available for personalization.";
    if (value.text !== undefined && (!field.permissions.edit || value.text.length > (field.maxLength ?? 0))) return `${field.label}: check the text length and editing permissions.`;
    if (value.color !== undefined && (!field.permissions.color || !/^#[a-f0-9]{6}$/i.test(value.color))) return `${field.label}: choose a valid text color.`;
    if (value.imageUrl !== undefined && !field.permissions.replace) return `${field.label}: image replacement is not allowed.`;
  }
  return null;
}
