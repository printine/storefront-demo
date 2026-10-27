import { createHash } from 'node:crypto';
import { getDb } from './db';

export const recoveryDigest = (value: string) => createHash('sha256').update(value).digest('hex');
export type PasswordResetRecord = {
 id: string; token_hash: string; customer_id: string; email_hash: string; password_fingerprint: string;
 expires_at: number; consumed_at: number | null; email: string; password_hash: string | null;
 status: string; first_name: string;
};
export function passwordResetRecord(value: string, byId = false) {
 return getDb().prepare(`SELECT r.*,c.email,c.password_hash,c.status,c.first_name FROM customer_password_resets r
 JOIN customers c ON c.id=r.customer_id WHERE r.${byId ? 'id' : 'token_hash'}=?`).get(value) as PasswordResetRecord | undefined;
}
export function usablePasswordReset(row: PasswordResetRecord | undefined): row is PasswordResetRecord {
 return Boolean(row && row.consumed_at === null && row.expires_at > Date.now() && row.status === 'active' && row.password_hash &&
  row.password_fingerprint === recoveryDigest(row.password_hash) && row.email_hash === recoveryDigest(row.email.toLowerCase()));
}
export function recoveryDeliveryIsCurrent(id: string) { return usablePasswordReset(passwordResetRecord(id, true)); }
/** Caller holds the business transaction. Remove obsolete email ciphertext as well as consuming tokens. */
export function invalidatePasswordResets(customerId: string) {
 const db=getDb();
 db.prepare(`UPDATE email_deliveries SET message_json=json_remove(message_json,'$.sensitive_encrypted'),
 state=CASE WHEN state IN ('pending','retry','failed') THEN 'suppressed' ELSE state END,
 last_error=CASE WHEN state IN ('pending','retry','failed') THEN 'Reset link expired or already used.' ELSE last_error END
 WHERE template='password_reset' AND is_test=0 AND json_valid(message_json) AND json_extract(message_json,'$.sourceKey') IN
 (SELECT id FROM customer_password_resets WHERE customer_id=?)`).run(customerId);
 db.prepare('UPDATE customer_password_resets SET consumed_at=COALESCE(consumed_at,?) WHERE customer_id=?').run(Date.now(),customerId);
}

/** Keep only a short audit window of unusable hashes; erase expired recovery email ciphertext. */
export function prunePasswordResets() {
 const db=getDb(),now=Date.now();
 db.prepare(`UPDATE email_deliveries SET message_json=json_remove(message_json,'$.sensitive_encrypted'),
 state=CASE WHEN state IN ('pending','retry','failed') THEN 'suppressed' ELSE state END,
 last_error=CASE WHEN state IN ('pending','retry','failed') THEN 'Reset link expired or already used.' ELSE last_error END
 WHERE template='password_reset' AND is_test=0 AND json_valid(message_json) AND json_extract(message_json,'$.sourceKey') IN
 (SELECT id FROM customer_password_resets WHERE expires_at<=? OR consumed_at IS NOT NULL)`).run(now);
 db.prepare('DELETE FROM customer_password_resets WHERE expires_at<?').run(now-7*86400000);
}
