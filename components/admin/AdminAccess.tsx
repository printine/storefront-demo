"use client";

import { createContext, useContext } from "react";

export const AdminReadOnlyContext = createContext(false);
export const AdminWriteContext = createContext(false);
export const AdminOwnerContext = createContext(false);
export function useAdminReadOnly() { return useContext(AdminReadOnlyContext); }
export function useAdminCanWrite() { return useContext(AdminWriteContext); }
export function useAdminIsOwner() { return useContext(AdminOwnerContext); }

export function DemoPrivateNotice({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="box admin-demo-private"><span className="admin-eyebrow">READ-ONLY DEMO</span><h2>{title}</h2><div className="muted">{children || "This section contains private merchant data and is hidden in the public demo."}</div></div>;
}
