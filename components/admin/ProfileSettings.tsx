"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { adminRequest, clearSession, type SessionUser } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";

export function ProfileSettings({authenticationOnly=false}: {authenticationOnly?:boolean}) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    adminRequest<{ user: SessionUser }>("/profile").then(({ user }) => {
      setUser(user); setName(user.name); setEmail(user.email);
    }).catch((e) => setError(e instanceof Error ? e.message : "Unable to load profile."));
  }, []);

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError(""); setMessage("");
    try {
      const result = await adminRequest<{ user: SessionUser }>("/profile", { method: "PATCH", body: JSON.stringify({ name, email }) });
      setUser(result.user); setName(result.user.name); setEmail(result.user.email);
      setMessage("Profile saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save profile."); }
    finally { setPending(false); }
  }

  async function changePassword(event: React.FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    if (newPassword !== confirmPassword) { setError("New passwords do not match."); return; }
    setPending(true);
    try {
      await adminRequest("/profile/password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
      router.replace("/admin/login?passwordChanged=1");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to change password."); }
    finally { setPending(false); }
  }

  return <section>
    <div className="head"><div><h1>{authenticationOnly ? "Authentication" : "My profile"}</h1><div className="muted">{authenticationOnly ? "Manage your admin password and session security." : "Manage your details and password."}</div></div></div>
    {error ? <p role="alert" style={{ color: "#b42318" }}>{error}</p> : null}
    {message ? <p role="status" style={{ color: "#28765a" }}>{message}</p> : null}
    <div className="editor">
      <div className="stack">
        {!authenticationOnly ? <form className="box" onSubmit={saveProfile}>
          <h3>Profile</h3>
          <div className="field"><label htmlFor="profile-name">Name</label><input id="profile-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></div>
          <div className="field"><label htmlFor="profile-email">Email</label><input id="profile-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div className="settings-save-actions"><button className="btn primary" disabled={pending || !user}>Save profile</button></div>
        </form> : null}
        <form className="box" onSubmit={changePassword}>
          <h3>Change password</h3>
          <p className="muted">Use 12–128 characters. Changing your password signs out all sessions for this account.</p>
          <div className="field"><label htmlFor="current-password">Current password</label><input id="current-password" className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required /></div>
          <div className="field"><label htmlFor="new-password">New password</label><input id="new-password" className="input" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required /></div>
          <div className="field"><label htmlFor="confirm-password">Confirm new password</label><input id="confirm-password" className="input" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required /></div>
          <div className="settings-save-actions"><button className="btn primary" disabled={pending || !user}>{pending ? "Saving…" : "Change password"}</button></div>
        </form>
      </div>
      <aside className="stack"><div className="box"><h3>Account</h3><Tag tone="green">{user?.status ?? "Loading"}</Tag><p className="muted">Role</p><b style={{ textTransform: "capitalize" }}>{user?.role ?? "—"}</b><p><button className="btn" onClick={async () => { await clearSession(); router.replace("/admin/login"); }}>Sign out</button></p></div></aside>
    </div>
  </section>;
}
