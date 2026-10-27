"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useAdminIsOwner } from "./AdminAccess";
import { useEffect, useState } from "react";
import { adminRequest, type SessionUser } from "@/lib/admin/auth-client";
import { Tag } from "@/components/admin/ui";

type Role = SessionUser["role"];
type User = SessionUser;
const formatDate = (value: number | null) => value ? new Date(value * 1000).toLocaleString() : "Never";

export function UsersSettings() {
  const isOwner = useAdminIsOwner();
  return <section>
    <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>
    {isOwner ? <OwnerUsersSettings /> : <><div className="head"><h1>Users</h1></div><div className="box">Only store owners can manage admin accounts and store access.</div></>}
  </section>;
}

function OwnerUsersSettings() {
  const [rows, setRows] = useState<User[]>([]);
  const [actor, setActor] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("staff");
  const [status, setStatus] = useState<User["status"]>("active");

  async function reload() {
    const [usersResult, meResult] = await Promise.all([
      adminRequest<{ users: User[] }>("/users"), adminRequest<{ user: User }>("/me"),
    ]);
    setRows(usersResult.users); setActor(meResult.user);
  }
  useEffect(() => {
    Promise.all([adminRequest<{ users: User[] }>("/users"), adminRequest<{ user: User }>("/me")])
      .then(([usersResult, meResult]) => { setRows(usersResult.users); setActor(meResult.user); })
      .catch((e) => setError(e instanceof Error ? e.message : "Unable to load users."))
      .finally(() => setLoading(false));
  }, []);

  function openCreate() {
    setCreating(true); setEditing(null); setName(""); setEmail(""); setPassword(""); setRole("staff"); setStatus("active"); setError("");
  }
  function openEdit(user: User) {
    setCreating(false); setEditing(user); setName(user.name); setEmail(user.email); setPassword(""); setRole(user.role); setStatus(user.status); setError("");
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (creating) {
        await adminRequest("/users", { method: "POST", body: JSON.stringify({ name, email, password, role }) });
        setMessage(`User ${email} created. Share the temporary password securely.`);
      } else if (editing) {
        await adminRequest(`/users/${editing.id}`, { method: "PATCH", body: JSON.stringify({ name, role, status, ...(password ? { password } : {}) }) });
        setMessage(password ? "User updated and their sessions revoked. Share the new password securely." : "User updated.");
      }
      setCreating(false); setEditing(null); setPassword(""); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save user."); }
    finally { setBusy(false); }
  }

  return <section>
    <div className="head"><div><h1>Users</h1><div className="muted">Manage admin accounts and store access. Only owners can make changes.</div></div><button className="btn primary" onClick={openCreate}>+ Add user</button></div>
    {error && !creating && !editing ? <p role="alert" style={{ color: "#b42318" }}>{error}</p> : null}
    {message ? <p role="status" style={{ color: "#28765a" }}>{message}</p> : null}
    <div className="panel"><table><thead><tr><th>User</th><th>Email</th><th>Role</th><th>Status</th><th>Last login</th><th>Action</th></tr></thead><tbody>
      {rows.map((user) => <tr key={user.id}><td><b>{user.name}</b>{user.id === actor?.id ? " (you)" : ""}</td><td>{user.email}</td><td style={{ textTransform: "capitalize" }}>{user.role}</td><td><Tag tone={user.status === "active" ? "green" : "neutral"}>{user.status}</Tag></td><td>{formatDate(user.lastLoginAt)}</td><td><button className="btn" onClick={() => openEdit(user)}>Edit</button></td></tr>)}
      {!loading && rows.length === 0 ? <tr><td colSpan={6} className="empty-table">No users found.</td></tr> : null}
      {loading ? <tr><td colSpan={6} className="empty-table">Loading users…</td></tr> : null}
    </tbody></table></div>
    {creating || editing ? <div className="modal show" role="dialog" aria-modal="true" aria-label={creating ? "Add user" : "Edit user"}><form className="modalbox" onSubmit={submit}>
      <h2>{creating ? "Add user" : "Edit user"}</h2>
      <div className="field"><label htmlFor="user-name">Name</label><input id="user-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></div>
      <div className="field"><label htmlFor="user-email">Email</label><input id="user-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!creating} /></div>
      <div className="field"><label htmlFor="user-role">Role</label><select id="user-role" value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={editing?.id === actor?.id}><option value="owner">Owner</option><option value="admin">Admin</option><option value="staff">Staff</option></select></div>
      {editing ? <div className="field"><label htmlFor="user-status">Status</label><select id="user-status" value={status} onChange={(e) => setStatus(e.target.value as User["status"])} disabled={editing.id === actor?.id}><option value="active">Active</option><option value="disabled">Disabled</option></select></div> : null}
      {editing?.id === actor?.id ? <p className="muted">Change your own password from Profile.</p> : <div className="field"><label htmlFor="user-password">{creating ? "Temporary password" : "New password (optional)"}</label><input id="user-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required={creating} minLength={12} maxLength={128} /><small className="muted">12–128 characters. A password reset signs out this user everywhere.</small></div>}
      {error ? <p role="alert" style={{ color: "#b42318" }}>{error}</p> : null}
      <div style={{ textAlign: "right" }}><button className="btn" type="button" onClick={() => { setCreating(false); setEditing(null); setError(""); }}>Cancel</button>{" "}<button className="btn primary" disabled={busy} type="submit">{busy ? "Saving…" : creating ? "Create user" : "Save changes"}</button></div>
    </form></div> : null}
  </section>;
}
