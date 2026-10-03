import Link from "next/link";
export default function ForgotPasswordPage() {
  return <div className="w" style={{ maxWidth: 480, padding: "60px 24px" }}><div className="ey">Account</div><h1 className="title" style={{ fontSize: 40 }}>Password recovery</h1><p className="muted">If you are signed in, you can change your password under Account settings. Email based recovery for a forgotten password is not connected yet. Contact the store to request account help. Guest checkout is still available without an account.</p><p><Link href="/account">Back to account</Link></p></div>;
}
