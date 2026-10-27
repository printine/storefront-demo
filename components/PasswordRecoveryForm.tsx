'use client';

import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Check, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AccountAuthFrame } from '@/app/(store)/account/AccountAuthFrame';
import account from '@/app/(store)/account/AccountAuth.module.css';
import { PASSWORD_RESET_INVALID, PASSWORD_RESET_MESSAGE, PASSWORD_RESET_MINUTES, PASSWORD_RECOVERY_UNAVAILABLE } from '@/lib/password-recovery';
import {TurnstileChallenge,type TurnstileChallengeHandle} from './TurnstileChallenge';
import styles from './PasswordRecoveryForm.module.css';

type Mode='request'|'reset';
type State='checking'|'ready'|'invalid'|'complete';
const endpoint='/api/store/account/';
async function post(path:string,body:Record<string,unknown>){
 const response=await fetch(endpoint+path,{method:'POST',credentials:'same-origin',cache:'no-store',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json','x-printine-request':'1'},body:JSON.stringify(body)});
 const data=await response.json() as {error?:string;message?:string};
 if(!response.ok)throw Object.assign(Error(data.error||'Unable to continue. Please try again.'),{status:response.status});
 return data;
}
export function PasswordRecoveryForm({mode}:{mode:Mode}){
 const [state,setState]=useState<State>('checking'),[available,setAvailable]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false);
 const challenge=useRef<TurnstileChallengeHandle>(null);
 const token=useRef<string|null>(null);
 useEffect(()=>{
  let active=true;
  if(mode==='request'){
   fetch(endpoint+'password-recovery',{cache:'no-store'}).then(async response=>response.ok?response.json() as Promise<{available:boolean}>:{available:false}).then(value=>{if(active){setAvailable(value.available===true);setState('ready');}}).catch(()=>{if(active){setAvailable(false);setState('ready');}});
  }else{
   if(token.current===null){const value=new URLSearchParams(window.location.hash.slice(1)).get('token')??'';token.current=/^[A-Za-z0-9_-]{43}$/.test(value)?value:'';window.history.replaceState(window.history.state,'',window.location.pathname);}
   if(!token.current){setState('invalid');return;}
   post('reset-password',{action:'check',token:token.current}).then(()=>{if(active)setState('ready');}).catch(()=>{if(active)setState('invalid');});
  }
  return()=>{active=false;};
 },[mode]);
 async function submit(event:FormEvent){
  event.preventDefault();if(pending||state!=='ready')return;setError('');
  if(mode==='reset'&&password!==confirmation){setError('The passwords do not match.');return;}
  setPending(true);
  try{
   if(mode==='request'){if(!challenge.current)throw Error('Security verification is not ready. Try again.');const turnstileToken=await challenge.current.getToken();await post('password-recovery',{email,...(turnstileToken?{turnstileToken}:{})});setEmail('');}
   else{await post('reset-password',{token:token.current,password,confirmation});token.current='';setPassword('');setConfirmation('');}
   setState('complete');
  }catch(cause){setPassword('');setConfirmation('');const message=cause instanceof Error?cause.message:'Unable to continue. Please try again.';setError(message);if(mode==='reset'&&message===PASSWORD_RESET_INVALID)setState('invalid');}
  finally{challenge.current?.reset();setPending(false);}
 }
 const complete=state==='complete',invalid=state==='invalid';
 const title=complete?mode==='request'?'Check your inbox.':'A fresh start.':invalid?'Let’s try a new link.':mode==='request'?'Forgot your password?':'Choose a new password.';
 return <AccountAuthFrame><div className={account.card}>
  <Link className={styles.back} href="/account"><ArrowLeft size={14} aria-hidden="true"/> Back to sign in</Link>
  <div className={account.eyebrow}>CANVAS &amp; CO. ACCOUNT</div>
  <h1 id="account-auth-title">{title}</h1>
  <p className={account.intro}>{complete?mode==='request'?PASSWORD_RESET_MESSAGE:'Your password is updated. All existing sessions have been signed out.':invalid?PASSWORD_RESET_INVALID:mode==='request'?'It happens. Enter your email and we’ll send you a secure link to get back to your account.':'Make it something only you know. Use 12–128 characters and confirm it below.'}</p>
  {state==='checking'?<p className={styles.feedback} role="status">{mode==='request'?'Checking email availability…':'Checking your reset link…'}</p>:null}
  {error&&!invalid?<p className={styles.error} role="alert">{error}</p>:null}
  {mode==='request'&&state==='ready'&&!available?<p className={styles.feedback} role="status">{PASSWORD_RECOVERY_UNAVAILABLE} <Link href="/contact">Contact the store <ArrowUpRight size={12} aria-hidden="true"/></Link></p>:null}
  {complete?<>
   <div className={styles.success} role="status">{mode==='request'?<Mail size={22} aria-hidden="true"/>:<Check size={22} aria-hidden="true"/>}<span>{mode==='request'?`Each link is valid for ${PASSWORD_RESET_MINUTES} minutes and can be used once.`:'Sign in with your new password to continue.'}</span></div>
   {mode==='request'?<button className={`btn ${styles.secondary}`} type="button" onClick={()=>{setState('ready');setError('');}}>Use another email</button>:<a className={`btn dark account-submit ${account.submit}`} href="/account">Back to sign in <ArrowUpRight size={18} aria-hidden="true"/></a>}
  </>:invalid?<Link className={`btn dark account-submit ${account.submit}`} href="/forgot-password">Request a new link <ArrowUpRight size={18} aria-hidden="true"/></Link>:state==='ready'?<form onSubmit={submit} aria-busy={pending}>
   {mode==='request'?<div className="field"><label htmlFor="recovery-email">Email</label><input id="recovery-email" className="input" type="email" autoComplete="email" maxLength={254} required value={email} disabled={pending} onChange={event=>setEmail(event.target.value)}/></div>:<>
    <div className="field"><label htmlFor="reset-password">New password</label><input id="reset-password" className="input" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} disabled={pending} onChange={event=>setPassword(event.target.value)}/></div>
    <div className="field"><label htmlFor="reset-confirmation">Confirm new password</label><input id="reset-confirmation" className="input" type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={confirmation} disabled={pending} onChange={event=>setConfirmation(event.target.value)}/></div>
   </>}
   {mode==='request'?<TurnstileChallenge ref={challenge} action="forgot_password"/>:null}
   <button className={`btn dark account-submit ${account.submit}`} type="submit" disabled={pending||(mode==='request'&&!available)}>{pending?'Please wait…':mode==='request'?'Send reset link':'Save new password'}<ArrowUpRight size={18} aria-hidden="true"/></button>
  </form>:null}
  <div className={styles.note}><ShieldCheck size={17} aria-hidden="true"/><p>{mode==='request'?'Use the email you registered with. If you joined with Google, continue with Google on the sign-in page.':'Reset links are private. Requesting a new link replaces any previous link.'}</p></div>
 </div></AccountAuthFrame>;
}
