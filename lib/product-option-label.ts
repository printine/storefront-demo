/** Display labels are independent of source option keys used to match variants. */
export function productOptionLabel(name: string): string {
  return /^(尺寸|size)$/i.test(name.trim()) ? "Size" : name;
}
