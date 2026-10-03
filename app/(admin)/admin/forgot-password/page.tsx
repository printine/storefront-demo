import Link from "next/link";
import { AuthBrand } from "@/components/admin/AuthBrand";

export default function ForgotPasswordPage() {
  return <div className="login"><div className="loginbox">
    <AuthBrand /><div className="auth-kicker">ACCOUNT ACCESS</div><h2>Reset password</h2>
    <p className="muted">Ask a store owner to set a new password for your admin account. If you are the only owner, run <code>pnpm admin:init -- --reset-password</code> on the server. This prints a new temporary password once and signs out existing sessions.</p>
    <p className="muted">See <code>docs/local-data-and-auth.md</code> for the full recovery procedure.</p>
    <Link className="btn primary" href="/admin/login">Back to sign in</Link>
  </div></div>;
}
