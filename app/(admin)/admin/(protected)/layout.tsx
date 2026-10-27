"use client";

import { CredentialReauthDialog } from "@/components/admin/CredentialReauthDialog";
import { AdminShell } from "@/components/admin/AdminShell";
import { ReactNode } from "react";

export default function ShellLayout({ children }: { children: ReactNode }) {
  return <AdminShell>{children}<CredentialReauthDialog /></AdminShell>;
}
