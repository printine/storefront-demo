import { randomBytes, randomUUID } from 'node:crypto';
import { getDb } from './db';
import { databaseTransaction } from './database-transaction';
import { revokeAllCustomerSessions } from './auth';
import { hashPassword, validatePassword, verifyPassword } from './password';
import { emailReady, storedEmailSettings, validEmail } from './email-settings';
import { prepareSecurityEmail, enqueuePreparedSecurityEmail } from './email-outbox';
import { passwordResetRecord, usablePasswordReset, recoveryDigest, invalidatePasswordResets, prunePasswordResets } from './password-recovery-state';
import { PASSWORD_RESET_INVALID, PASSWORD_RESET_MINUTES, PASSWORD_RECOVERY_UNAVAILABLE } from '../password-recovery';

export class PasswordRecoveryError extends Error {
 constructor(message: string, public status=400) { super(message); }
}
function recoveryOrigin() {
 try {
  const configured=process.env.STORE_PUBLIC_ORIGIN || (process.env.NODE_ENV!=='production' ? 'http://localhost:3020' : '');
  const url=new URL(configured);
  if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error();
  return url.origin;
 } catch { throw new PasswordRecoveryError(PASSWORD_RECOVERY_UNAVAILABLE,503); }
}
export function passwordRecoveryAvailable() {
 try { recoveryOrigin(); return emailReady(storedEmailSettings()); } catch { return false; }
}
/** Quotas are based on submitted identities, regardless of whether an account exists. */
function claimLimit(key: string, maximum: number, duration: number, cooldown=0) {
 const db=getDb(),now=Date.now();
 const old=db.prepare('SELECT attempts,expires_at,last_at FROM customer_recovery_limits WHERE key=?').get(key) as {attempts:number;expires_at:number;last_at:number}|undefined;
 if(old&&old.expires_at>now&&(old.attempts>=maximum||cooldown&&old.last_at+cooldown>now))return false;
 const fresh=!old||old.expires_at<=now;
 db.prepare(`INSERT INTO customer_recovery_limits VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at,last_at=excluded.last_at`)
  .run(key,fresh?1:old.attempts+1,fresh?now+duration:old.expires_at,now);
 return true;
}
export function claimRecoveryRequest(email: string, clientIdentity: string) {
 return databaseTransaction(getDb(),()=>{
  prunePasswordResets();
  getDb().prepare('DELETE FROM customer_recovery_limits WHERE expires_at<=?').run(Date.now());
  if(!claimLimit('global:request',100,15*60000)||!claimLimit('ip:request:'+recoveryDigest(clientIdentity),10,15*60000))throw new PasswordRecoveryError('Too many requests. Please wait before trying again.',429);
  return claimLimit('email:'+recoveryDigest(email),3,3600000,60000);
 });
}
export function claimRecoveryVerification(clientIdentity: string) {
 databaseTransaction(getDb(),()=>{
  prunePasswordResets();
  getDb().prepare('DELETE FROM customer_recovery_limits WHERE expires_at<=?').run(Date.now());
  if(!claimLimit('ip:verify:'+recoveryDigest(clientIdentity),30,15*60000)||!claimLimit('global:verify',300,15*60000))throw new PasswordRecoveryError('Too many attempts. Please wait before trying again.',429);
 });
}
export async function requestPasswordReset(email: string) {
 if(!validEmail(email))throw new PasswordRecoveryError('Enter a valid email address.');
 if(!passwordRecoveryAvailable())throw new PasswordRecoveryError(PASSWORD_RECOVERY_UNAVAILABLE,503);
 const db=getDb(),token=randomBytes(32).toString('base64url'),id=randomUUID();
 const row=db.prepare('SELECT id,email,first_name,password_hash,status FROM customers WHERE email=?').get(email) as {id:string;email:string;first_name:string;password_hash:string|null;status:string}|undefined;
 // Perform the same rendering/encryption work for unknown, disabled and Google-only accounts.
 const prepared=await prepareSecurityEmail('password_reset',id,email,{customerName:row?.first_name??'',url:recoveryOrigin()+'/reset-password#token='+token});
 if(!prepared)throw new PasswordRecoveryError(PASSWORD_RECOVERY_UNAVAILABLE,503);
 if(!row||row.status!=='active'||!row.password_hash)return;
 databaseTransaction(db,()=>{
  const current=db.prepare('SELECT email,password_hash,status FROM customers WHERE id=?').get(row.id) as typeof row|undefined;
  if(!current||current.email!==email||current.status!=='active'||current.password_hash!==row.password_hash)return;
  invalidatePasswordResets(row.id);
  db.prepare(`INSERT INTO customer_password_resets(id,token_hash,customer_id,email_hash,password_fingerprint,created_at,expires_at) VALUES(?,?,?,?,?,?,?)`)
   .run(id,recoveryDigest(token),row.id,recoveryDigest(email),recoveryDigest(row.password_hash!),Date.now(),Date.now()+PASSWORD_RESET_MINUTES*60000);
  enqueuePreparedSecurityEmail(prepared);
 });
}
export function inspectPasswordReset(token: unknown) {
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw new PasswordRecoveryError(PASSWORD_RESET_INVALID);
 const row=passwordResetRecord(recoveryDigest(token));
 if(!usablePasswordReset(row))throw new PasswordRecoveryError(PASSWORD_RESET_INVALID);
 return row;
}
export async function completePasswordReset(token: unknown,password: unknown,confirmation: unknown) {
 if(!validatePassword(password))throw new PasswordRecoveryError('Use a password of 12–128 characters.');
 if(password!==confirmation)throw new PasswordRecoveryError('The passwords do not match.');
 const initial=inspectPasswordReset(token);
 if(verifyPassword(password,initial.password_hash!))throw new PasswordRecoveryError('Choose a different new password.');
 const nextHash=hashPassword(password);
 let notification:Awaited<ReturnType<typeof prepareSecurityEmail>>=null;
 try { notification=await prepareSecurityEmail('password_changed',initial.id,initial.email,{customerName:initial.first_name,url:recoveryOrigin()+'/account'}); } catch { /* Recovery never depends on the confirmation email succeeding. */ }
 databaseTransaction(getDb(),()=>{
  const current=inspectPasswordReset(token);
  if(current.password_hash!==initial.password_hash)throw new PasswordRecoveryError(PASSWORD_RESET_INVALID);
  const result=getDb().prepare('UPDATE customer_password_resets SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>?').run(Date.now(),current.id,Date.now());
  if(Number(result.changes)!==1)throw new PasswordRecoveryError(PASSWORD_RESET_INVALID);
  getDb().prepare('UPDATE customers SET password_hash=?,updated_at=? WHERE id=?').run(nextHash,Math.floor(Date.now()/1000),current.customer_id);
  revokeAllCustomerSessions(current.customer_id);
  invalidatePasswordResets(current.customer_id);
  getDb().prepare('DELETE FROM customer_login_attempts WHERE email=?').run(current.email);
  if(notification)try{enqueuePreparedSecurityEmail(notification);}catch{/* The confirmed password change remains successful. */}
 });
}
