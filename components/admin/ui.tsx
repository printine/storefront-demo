import type { ReactNode } from "react";

export function Tag({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "red" | "amber";
}) {
  return <span className={`tag ${tone === "neutral" ? "" : tone}`}>{children}</span>;
}

export function Modal({
  open,
  className = "",
  children,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return <div className={`modal show ${className}`}>{children}</div>;
}
