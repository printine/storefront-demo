'use client';

import Link from 'next/link';
import {AlertCircle,ArrowLeft,CheckCircle2,RefreshCw,Save,ShieldCheck} from 'lucide-react';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {adminRequest} from '@/lib/admin/auth-client';
import {TURNSTILE_PROTECTIONS,type TurnstileSettings as Settings,type TurnstileProtection} from '@/lib/turnstile';
import {TurnstileChallenge,type TurnstileChallengeHandle} from '../TurnstileChallenge';
import {CredentialField} from './CredentialField';
import {DemoPrivateNotice,useAdminCanWrite,useAdminReadOnly} from './AdminAccess';
import styles from './TurnstileSettings.module.css';

const labels:Record<TurnstileProtection,string>={customerLogin:'Customer login',customerRegistration:'Customer registration',forgotPassword:'Forgot password',adminLogin:'Administrator login'};
const effective=(value:Settings)=>value.effective??Boolean(value.enabled&&value.configured&&value.validatedAt);
const date=(value:number)=>new Date(value).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'});

export function TurnstileSettings(){
 const canWrite=useAdminCanWrite(),readOnly=useAdminReadOnly();
 return !canWrite||readOnly?<section><Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15}/> Settings</Link><h1>Cloudflare Turnstile</h1><DemoPrivateNotice title="Security settings are private">Only owners and administrators can manage Turnstile.</DemoPrivateNotice></section>:<PrivateSettings/>;
}
function PrivateSettings(){
 const [saved,setSaved]=useState<Settings|null>(null),[enabled,setEnabled]=useState(false),[siteKey,setSiteKey]=useState(''),[secretKey,setSecretKey]=useState(''),[removeSecret,setRemoveSecret]=useState(false);
 const [protections,setProtections]=useState<Settings['protections']|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [validation,setValidation]=useState<{validation:string;expiresAt:number}|null>(null);
 const challenge=useRef<TurnstileChallengeHandle>(null),errorBox=useRef<HTMLDivElement>(null);
 function accept(value:Settings){setSaved(value);setEnabled(value.enabled);setSiteKey(value.siteKey);setProtections(value.protections);setSecretKey('');setRemoveSecret(false);setValidation(null);}
 useEffect(()=>{let active=true;adminRequest<Settings>('/settings/turnstile').then(value=>{if(active)accept(value);}).catch(()=>{if(active)setError('Turnstile settings could not be loaded.');});return()=>{active=false;};},[]);
 useEffect(()=>{if(error)errorBox.current?.focus();},[error]);
 useEffect(()=>{
  if(!validation)return;
  const timer=window.setTimeout(()=>{setValidation(null);setNotice('The configuration test expired. Test again, or use Test and save to activate your changes.');},Math.max(0,validation.expiresAt-Date.now()));
  return()=>window.clearTimeout(timer);
 },[validation]);
 const normalizedKey=siteKey.trim(),normalizedSecret=secretKey.trim();
 const credentialsChanged=Boolean(saved&&(normalizedKey!==saved.siteKey||normalizedSecret||removeSecret));
 const flagsChanged=Boolean(saved&&protections&&TURNSTILE_PROTECTIONS.some(key=>protections[key]!==saved.protections[key]));
 const dirty=Boolean(saved&&(credentialsChanged||flagsChanged||enabled!==saved.enabled));
 const hasSecret=Boolean(!removeSecret&&(normalizedSecret||saved?.secretSource&&saved.secretSource!=='none'));
 const canTest=Boolean(normalizedKey&&hasSecret);
 const expanding=Boolean(saved&&protections&&TURNSTILE_PROTECTIONS.some(key=>protections[key]&&!saved.protections[key]));
 const requiresTest=Boolean(saved&&enabled&&(!saved.enabled||!effective(saved)||credentialsChanged||expanding));
 const validProof=Boolean(validation);
 const testOnSave=requiresTest&&!validProof;
 const canSave=Boolean(saved&&protections&&dirty&&!busy&&(!enabled||(canTest&&Object.values(protections).some(Boolean)&&(!protections.adminLogin||saved.recoveryReady))));
 async function reload(){setBusy(true);setError('');setNotice('');try{accept(await adminRequest<Settings>('/settings/turnstile'));}catch{setError('Turnstile settings could not be loaded.');}finally{setBusy(false);}}
 async function save(event:FormEvent){
  event.preventDefault();if(!saved||!protections||!canSave)return;
  setBusy(true);setError('');setNotice('');
  try{
   const body={version:saved.version,enabled,siteKey:normalizedKey,protections,...(normalizedSecret?{secretKey:normalizedSecret}:{})};
   const proof=validation&&validation.expiresAt>Date.now()?validation:null;
   let applied:Settings;
   if(requiresTest&&!proof){
    if(!challenge.current)throw Error('Verification is not ready. Try again.');
    const turnstileToken=await challenge.current.getToken();
    applied=await adminRequest<Settings>('/settings/turnstile',{method:'POST',body:JSON.stringify({...body,action:'test_and_save',turnstileToken})});
   }else applied=await adminRequest<Settings>('/settings/turnstile',{method:'PUT',body:JSON.stringify({...body,...(removeSecret?{removeSecret:true}:{}),...(proof?{validation:proof.validation}:{})})});
   accept(applied);
   // Confirm a separate read sees the saved version before reporting activation.
   try{
    const confirmed=await adminRequest<Settings>('/settings/turnstile');
    if(confirmed.version<applied.version)throw Error('Stale saved status.');
    accept(confirmed);
    setNotice(effective(confirmed)?`Protection is active on ${confirmed.hostname}. Verification runs when a protected form is submitted.`:'Settings saved. Turnstile protection is off. Enable it and save to protect selected forms.');
   }catch{setError('Settings were saved, but their latest status could not be confirmed. Refresh status before trying again.');}
  }catch(cause){setError(cause instanceof Error?cause.message:'Settings could not be saved.');}
  finally{challenge.current?.reset();setBusy(false);}
 }
 async function test(){
  if(!saved||busy||!canTest)return;
  setBusy(true);setError('');setNotice('');setValidation(null);
  try{
   if(!challenge.current)throw Error('Verification is not ready. Try again.');
   const turnstileToken=await challenge.current.getToken();
   const result=await adminRequest<{validation:string;expiresAt:number}>('/settings/turnstile',{method:'POST',body:JSON.stringify({action:'test',version:saved.version,siteKey:normalizedKey,...(normalizedSecret?{secretKey:normalizedSecret}:{}),turnstileToken})});
   setValidation(result);setNotice('Test passed. Changes are not saved yet. Enable Turnstile if needed, then save settings to apply them.');
  }catch(cause){setError(cause instanceof Error?cause.message:'Configuration test failed.');}
  finally{challenge.current?.reset();setBusy(false);}
 }
 function changed(){setValidation(null);setNotice('');}
 const active=Boolean(saved&&effective(saved));
 const statusLabel=active?'Protection active':!saved?.configured?'Not configured':saved.enabled?'Validation required':'Configured · protection off';
 return <section className={styles.page}>
  <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true"/> Settings</Link>
  <form onSubmit={event=>void save(event)} aria-label="Turnstile settings">
   <div className={`head ${styles.header}`}><div><h1>Cloudflare Turnstile</h1><p className="muted">Managed verification for public sign-in and account forms.</p></div><button type="submit" className="btn primary" disabled={!canSave}><Save size={15}/>{busy?'Working…':testOnSave?'Test and save':'Save settings'}</button></div>
   {error?<div ref={errorBox} className={styles.error} role="alert" tabIndex={-1}><AlertCircle size={18} aria-hidden="true"/><span>{error}</span></div>:null}
   {notice?<p className={styles.notice} role="status">{notice}</p>:null}
   {!saved||!protections?<div className="box"><p>Loading security settings…</p>{error?<button type="button" className="btn" disabled={busy} onClick={()=>void reload()}>Retry</button>:null}</div>:<>
    <div className={`${styles.state} ${active?styles.stateActive:styles.stateInactive}`} role="status">
     <div className={styles.stateHeading}><strong>{active?<CheckCircle2 size={17} aria-hidden="true"/>:<ShieldCheck size={17} aria-hidden="true"/>}{statusLabel}</strong>{dirty?<span className={styles.unsaved}>Unsaved changes</span>:null}<button type="button" className="btn" disabled={busy||dirty} onClick={()=>void reload()}><RefreshCw size={13}/> Refresh status</button></div>
     <p>{active?'Saved settings are protecting the enabled actions below.':saved.enabled?'Protected requests are blocked until the current keys and hostname pass validation.':saved.configured?'Keys are saved, but no forms are protected. Turn on Enable Turnstile and save.':'No complete key pair is saved in this environment. Add your keys, enable protection, then use Test and save.'}</p>
     <small>{saved.savedAt?`Last saved ${date(saved.savedAt)} · Version ${saved.version}`:saved.version?`Saved version ${saved.version}`:'No settings saved yet'}</small>
    </div>
    <div className={`box ${styles.card}`}><div className={styles.summary}><h2><ShieldCheck size={17}/> Configuration</h2><span className={styles.badge}>{saved.environment==='production'?'Production':'Development'} · Managed</span></div>
     <p className={styles.environmentNote}><strong>{saved.environment==='production'?'Production settings':'Development settings'}</strong> · Expected hostname: <code>{saved.hostname}</code>. {saved.environment==='development'?'These settings apply only to this development server. Configure production separately in the deployed admin.':'These settings apply to this deployed store. Local development settings do not affect this environment.'}</p>
     <label className={styles.toggle}><input type="checkbox" checked={enabled} disabled={busy} onChange={event=>{setEnabled(event.target.checked);setNotice('');}}/> Enable Turnstile</label>
     <label className="field"><span>Site Key</span><input className="input" autoComplete="off" spellCheck={false} value={siteKey} maxLength={100} disabled={busy} onChange={event=>{setSiteKey(event.target.value);changed();}}/></label>
     <CredentialField id="turnstile-secret-key" label="Secret Key" value={secretKey} source={saved.secretSource} hint={saved.secretHint} disabled={busy} removed={removeSecret} onChange={value=>{setSecretKey(value);changed();}} onRemove={value=>{setRemoveSecret(value);changed();}}/>
     <p className="muted">Use the Site Key and Secret Key from the same Managed widget. Allow this hostname in the widget’s Cloudflare settings. Saved secrets remain blank and are never revealed. Test and save validates the configuration and confirms your account password before activation.</p>
     <div className={styles.actions}><button type="button" className="btn" disabled={busy||!canTest} onClick={()=>void test()}>Test configuration</button><span className="muted">{validProof?'Test passed · save within ten minutes':saved.validatedAt?'Last validated '+date(saved.validatedAt):'Not validated'}</span>{dirty?<button type="button" className={styles.discard} disabled={busy} onClick={()=>{accept(saved);setError('');setNotice('');}}>Discard changes</button>:null}</div>
     <p className={styles.testHint}>Test configuration checks the keys without saving. Use the save button above to apply changes.</p>
     <TurnstileChallenge ref={challenge} action="settings_test" siteKey={normalizedKey}/>
    </div>
    <div className={`box ${styles.card}`}><h2>Protected actions</h2><p className="muted">Verification starts when a protected form is submitted. Managed verification may finish without a visible puzzle. Existing signed-in sessions are not challenged.</p>
     {TURNSTILE_PROTECTIONS.map(key=><label className={`${styles.toggle} ${styles.actionRow}`} key={key}><input type="checkbox" checked={protections[key]} disabled={busy||(key==='adminLogin'&&!saved.recoveryReady&&!protections.adminLogin)} onChange={event=>{setProtections(current=>current?{...current,[key]:event.target.checked}:current);setNotice('');}}/><span>{labels[key]}</span><small className={active&&saved.protections[key]?styles.protected:styles.unprotected}>{active&&saved.protections[key]?'Protected':'Not active'}</small></label>)}
     {!saved.recoveryReady?<p className="muted">Administrator login protection requires a fresh deployment-managed recovery key first.</p>:null}
    </div>
    <div className={`box ${styles.card}`}><h2>Administrator recovery</h2><p className="muted">{saved.recoveryReady?'Recovery key configured and unused.':'Ask the server operator to configure or rotate TURNSTILE_ADMIN_RECOVERY_KEY as a Worker Secret.'} Recovery requires that key, the password of an active owner and their authenticator code when configured. It disables only administrator Turnstile protection and never creates a login session.</p><p className="muted">Use the recovery script from a trusted terminal. Each recovery key can be used once; rotate it before protecting administrator sign-in again. Cloudflare failures never bypass verification automatically.</p></div>
   </>}
  </form>
 </section>;
}
