export type VariantTint = { fill: string; ink: string };

const tints: [RegExp, VariantTint][] = [
  [/\b(black|charcoal|jet)\b|黑/i, { fill: "#2f2d29", ink: "#f1e6d2" }],
  [/\b(navy|midnight)\b|藏青|海军/i, { fill: "#2c3a55", ink: "#f1e6d2" }],
  [/\b(blue|denim|royal)\b|蓝/i, { fill: "#6f8fb4", ink: "#fbf6ec" }],
  [/\b(green|forest|olive|sage)\b|绿/i, { fill: "#5e6e52", ink: "#f4e9cf" }],
  [/\b(red|maroon|burgundy)\b|红/i, { fill: "#a8483a", ink: "#fbeee0" }],
  [/\b(pink|rose|blush)\b|粉/i, { fill: "#e9b9b0", ink: "#7e4237" }],
  [/\b(yellow|mustard|butter)\b|黄/i, { fill: "#e7c869", ink: "#6d4a24" }],
  [/\b(orange|rust|terracotta)\b|橙/i, { fill: "#d0794f", ink: "#fff1e2" }],
  [/\b(purple|lavender|lilac)\b|紫/i, { fill: "#a493b8", ink: "#fbf4ff" }],
  [/\b(brown|chocolate|coffee|mocha)\b|棕|咖/i, { fill: "#7a5a43", ink: "#f4e4cc" }],
  [/\b(gr[ae]y|heather|ash|slate)\b|灰/i, { fill: "#a3a19b", ink: "#2f2d29" }],
  [/\b(natural|cream|ivory|beige|sand|oatmeal)\b|米|杏/i, { fill: "#f2e6cc", ink: "#84634d" }],
  [/\b(white|snow)\b|白/i, { fill: "#fbfaf6", ink: "#9d513b" }],
];

export function variantTint(title: string | undefined): VariantTint | null {
  if (!title) return null;
  return tints.find(([pattern]) => pattern.test(title))?.[1] ?? null;
}
