"use client";

import { useState } from "react";
import { ImageIcon } from "lucide-react";

export function ProductCover({ id, title, updatedAt }: { id: string; title: string; updatedAt: number }) {
  const [failed, setFailed] = useState(false);
  return <span className="admin-product-cover">
    {failed ? <span className="admin-product-cover__empty" role="img" aria-label={`No cover image for ${title}`}><ImageIcon size={24} aria-hidden="true" /><span>No image</span></span> :
      // Authenticated images include draft products; the server resolves the saved cover.
      <img src={`/api/admin/products/${encodeURIComponent(id)}/cover?v=${updatedAt}`} alt={`${title} cover`} loading="lazy" decoding="async" onError={() => setFailed(true)} />}
  </span>;
}
