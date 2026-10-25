import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getDb } from './db';
import { databaseTransaction } from './database-transaction';
import { deploymentSecret, assertDynamicCredential, maskedCredential, CredentialStorageError } from './credential-bindings';
import { sealCredential, openCredentialSync } from './credential-crypto';
import { ADMIN_COOKIE, loginAdmin, createAdminSession, type AdminRecord } from './auth';
import { verifyCredentialChange } from './payment-security';
import { TURNSTILE_PROTECTIONS, defaultTurnstilePolicy, type TurnstileAction, type TurnstileEnvironment, type TurnstilePolicy, type TurnstileSettings, type PublicTurnstileConfig } from '../turnstile';

const now=()=>Date.now(),digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const unavailable='Security verification is unavailable. Please try again or contact the store operator.';
export class TurnstileError extends Error {constructor(message:string,public status=403,public code='TURNSTILE_VERIFICATION_FAILED'){super(message);}}
export function turnstileFailure(cause:unknown){
 const inputStatus=cause&&typeof cause==='object'&&'status' in cause?Number(cause.status):503;
 const error=cause instanceof TurnstileError?cause:cause instanceof CredentialStorageError?new TurnstileError(cause.message,cause.status,'TURNSTILE_CONFIGURATION_ERROR'):new TurnstileError(inputStatus===413?'Request is too large.':inputStatus===400?'Invalid request.':unavailable,[400,413].includes(inputStatus)?inputStatus:503,'TURNSTILE_UNAVAILABLE');
 return Response.json({error:error.message,code:error.code},{status:error.status,headers:{'Cache-Control':'no-store',...(error.status===429?{'Retry-After':'60'}:{})}});
}
export function turnstileEnvironment():TurnstileEnvironment {
 const value=deploymentSecret('PRINTINE_TURNSTILE_ENVIRONMENT')||(process.env.NODE_ENV==='production'?'production':'development');
 if(value!=='development'&&value!=='production')throw new TurnstileError(unavailable,503);
 return value;
}
export function turnstileHostname(){
 try{const environment=turnstileEnvironment(),url=new URL(process.env.STORE_PUBLIC_ORIGIN||(environment==='development'?'http://localhost:3020':''));if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||url.protocol!=='https:'&&!(environment==='development'&&url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error();return url.hostname.toLowerCase();}catch{throw new TurnstileError(unavailable,503);}
}
type Config={siteKey:string;hostname:string;protections:TurnstilePolicy};
type Row={environment:TurnstileEnvironment;enabled:number;config_json:string;secret_encrypted:string|null;version:number;validated_fingerprint:string|null;validated_at:number|null;updated_at:number};
function row(){return getDb().prepare('SELECT * FROM turnstile_settings WHERE environment=?').get(turnstileEnvironment()) as Row|undefined;}
function config(value?:Row):Config {if(!value)return {siteKey:'',hostname:turnstileHostname(),protections:defaultTurnstilePolicy()};try{const parsed=JSON.parse(value.config_json) as Config;if(typeof parsed.siteKey!=='string'||typeof parsed.hostname!=='string'||TURNSTILE_PROTECTIONS.some(key=>typeof parsed.protections?.[key]!=='boolean'))throw Error();return parsed;}catch{throw new TurnstileError(unavailable,503);}}
export const turnstileCredentialContext=(environment:string,siteKey:string,hostname:string)=>`turnstile/${environment}/${siteKey}/${hostname}`;
function savedSecret(value:Row|undefined,cfg:Config){return deploymentSecret('TURNSTILE_SECRET_KEY')??(value?.secret_encrypted?openCredentialSync(value.secret_encrypted,turnstileCredentialContext(value.environment,cfg.siteKey,cfg.hostname)):undefined);}
const fingerprint=(environment:string,siteKey:string,secret:string,hostname:string)=>digest(JSON.stringify(['turnstile-v1',environment,siteKey,secret,hostname]));
function recoveryKey(){const key=deploymentSecret('TURNSTILE_ADMIN_RECOVERY_KEY');return key&&key.length>=32&&key.length<=256?key:undefined;}
const recoveryHash=(key:string)=>digest('turnstile-recovery-v1:'+turnstileEnvironment()+':'+key);
export function turnstileRecoveryReady(){const key=recoveryKey();return Boolean(key&&!getDb().prepare('SELECT 1 FROM turnstile_recovery_consumptions WHERE environment=? AND key_hash=?').get(turnstileEnvironment(),recoveryHash(key)));}
export function turnstileSettings():TurnstileSettings {
 const value=row(),cfg=config(value),secret=savedSecret(value,cfg),managed=Boolean(deploymentSecret('TURNSTILE_SECRET_KEY')),hostname=turnstileHostname();
 const configured=Boolean(cfg.siteKey&&secret),validated=Boolean(configured&&cfg.hostname===hostname&&value?.validated_fingerprint===fingerprint(turnstileEnvironment(),cfg.siteKey,secret!,hostname));
 return {environment:turnstileEnvironment(),hostname,enabled:value?.enabled===1,siteKey:cfg.siteKey,protections:cfg.protections,version:value?.version??0,effective:Boolean(value?.enabled&&validated&&Object.values(cfg.protections).some(Boolean)),savedAt:value?.updated_at??null,secretSource:managed?'worker':secret?'database':'none',secretHint:managed?null:maskedCredential(secret),configured,validatedAt:validated?value?.validated_at??null:null,recoveryReady:turnstileRecoveryReady(),mode:'managed'};
}
function protectedAction(action:TurnstileAction,policy:TurnstilePolicy){return action==='customer_google'?policy.customerLogin||policy.customerRegistration:action==='customer_login'?policy.customerLogin:action==='customer_registration'?policy.customerRegistration:action==='forgot_password'?policy.forgotPassword:action==='admin_login'?policy.adminLogin:false;}
export function publicTurnstileConfig(action:TurnstileAction):PublicTurnstileConfig {
 const value=row(),environment=turnstileEnvironment();
 if(!value||!value.enabled)return {required:false,action,environment,mode:'managed'};
 const cfg=config(value);if(!protectedAction(action,cfg.protections))return {required:false,action,environment,mode:'managed'};
 const secret=savedSecret(value,cfg),hostname=turnstileHostname();
 if(!secret||!cfg.siteKey||cfg.hostname!==hostname||value.validated_fingerprint!==fingerprint(environment,cfg.siteKey,secret,hostname))throw new TurnstileError(unavailable,503,'TURNSTILE_UNAVAILABLE');
 return {required:true,action,environment,siteKey:cfg.siteKey,mode:'managed'};
}
function quota(key:string,maximum:number,duration=300000){const db=getDb(),at=now(),old=db.prepare('SELECT attempts,expires_at FROM turnstile_rate_limits WHERE key=?').get(key) as {attempts:number;expires_at:number}|undefined;if(old&&old.expires_at>at&&old.attempts>=maximum)throw new TurnstileError('Too many verification attempts. Please wait and try again.',429,'TURNSTILE_RATE_LIMITED');const fresh=!old||old.expires_at<=at;db.prepare('INSERT INTO turnstile_rate_limits VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET attempts=excluded.attempts,expires_at=excluded.expires_at').run(key,fresh?1:old.attempts+1,fresh?at+duration:old.expires_at);}
function requestQuota(request:NextRequest,recovery=false){databaseTransaction(getDb(),()=>{getDb().prepare('DELETE FROM turnstile_rate_limits WHERE expires_at<=?').run(now());quota((recovery?'recovery:':'verify:')+'global',recovery?20:500);quota((recovery?'recovery:':'verify:')+digest(request.headers.get('cf-connecting-ip')??'local-or-unavailable'),recovery?5:50);});}
async function siteverify(request:NextRequest,token:unknown,secret:string,action:TurnstileAction,hostname:string){
 requestQuota(request);
 if(typeof token!=='string'||!token||token.length>2048||/[\s\x00-\x1f]/.test(token))throw new TurnstileError('Complete the security verification and try again.');
 const db=getDb(),claimed=databaseTransaction(db,()=>{db.prepare('DELETE FROM turnstile_used_tokens WHERE expires_at<=?').run(now());return db.prepare('INSERT OR IGNORE INTO turnstile_used_tokens VALUES(?,?,?,?)').run(digest(token),turnstileEnvironment(),action,now()+600000);});
 if(Number(claimed.changes)!==1)throw new TurnstileError('Security verification expired or was already used. Please try again.');
 let response:Response;try{const ip=request.headers.get('cf-connecting-ip');response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,response:token,...(ip?{remoteip:ip}:{}),idempotency_key:randomUUID()}),signal:AbortSignal.timeout(10000),redirect:'error',cache:'no-store'});}catch{throw new TurnstileError(unavailable,503,'TURNSTILE_UNAVAILABLE');}
 if(!response.ok)throw new TurnstileError(unavailable,503,'TURNSTILE_UNAVAILABLE');
 let payload:{success?:unknown;hostname?:unknown;action?:unknown;challenge_ts?:unknown};try{payload=await response.json();}catch{throw new TurnstileError(unavailable,503,'TURNSTILE_UNAVAILABLE');}
 if(!payload||typeof payload!=='object'||typeof payload.success!=='boolean')throw new TurnstileError(unavailable,503,'TURNSTILE_UNAVAILABLE');
 if(payload.success!==true)throw new TurnstileError('Security verification failed or expired. Please try again.');
 const at=typeof payload.challenge_ts==='string'?Date.parse(payload.challenge_ts):NaN;
 if(payload.hostname!==hostname||payload.action!==action||!Number.isFinite(at)||now()-at>=300000||at-now()>30000)throw new TurnstileError('Security verification did not match this request. Please try again.');
}
export async function enforceTurnstile(request:NextRequest,body:Record<string,unknown>,action:TurnstileAction){const cfg=publicTurnstileConfig(action);if(!cfg.required)return;const value=row()!,stored=config(value);await siteverify(request,body.turnstileToken,savedSecret(value,stored)!,action,turnstileHostname());if(row()?.version!==value.version)throw new TurnstileError('Security settings changed. Please retry verification.',409);}
function candidate(input:Record<string,unknown>){
 const current=row(),old=config(current),siteKey=typeof input.siteKey==='string'?input.siteKey.trim():'';
 if(!/^[A-Za-z0-9_-]{16,100}$/.test(siteKey)&&siteKey!=='')throw new TurnstileError('Enter a valid Turnstile Site Key.',400);
 if(input.secretKey!==undefined&&(typeof input.secretKey!=='string'||! /^[A-Za-z0-9_-]{20,256}$/.test(input.secretKey)))throw new TurnstileError('Enter a valid Turnstile Secret Key.',400);
 if(input.removeSecret!==undefined&&typeof input.removeSecret!=='boolean')throw new TurnstileError('Choose a valid credential operation.',400);
 assertDynamicCredential('TURNSTILE_SECRET_KEY',Boolean(input.secretKey)||input.removeSecret===true);
 const secret=input.removeSecret?undefined:typeof input.secretKey==='string'?input.secretKey:savedSecret(current,old),hostname=turnstileHostname(),environment=turnstileEnvironment();
 if(environment==='production'&&[siteKey,secret??''].some(key=>/^[123]x0{10,}/.test(key)))throw new TurnstileError('Cloudflare test keys are not allowed in Production.',400);
 if(!Number.isSafeInteger(input.version)||input.version!==(current?.version??0))throw new TurnstileError('Turnstile settings changed. Reload before saving.',409);
 return {current,old,siteKey,secret,hostname,environment,fingerprint:fingerprint(environment,siteKey,secret??'',hostname)};
}
function sessionDigest(request:NextRequest){return digest(request.cookies.get(ADMIN_COOKIE)?.value??'');}
export async function testTurnstileConfiguration(request:NextRequest,input:Record<string,unknown>,actor:AdminRecord){
 if(Object.keys(input).some(key=>!['action','version','siteKey','secretKey','turnstileToken'].includes(key)))throw new TurnstileError('Invalid test configuration.',400);
 const next=candidate(input);if(!next.siteKey||!next.secret)throw new TurnstileError('Provide a Site Key and Secret Key before testing.',400);
 await siteverify(request,input.turnstileToken,next.secret,'settings_test',next.hostname);
 const validation=randomBytes(32).toString('base64url'),expiresAt=now()+600000;
 databaseTransaction(getDb(),()=>{if((row()?.version??0)!==input.version)throw new TurnstileError('Settings changed while testing. Reload and test again.',409);getDb().prepare('DELETE FROM turnstile_validations WHERE expires_at<=?').run(now());getDb().prepare('INSERT INTO turnstile_validations VALUES(?,?,?,?,?,?,?,NULL)').run(digest(validation),next.environment,next.fingerprint,actor.id,sessionDigest(request),input.version,expiresAt);});
 return {validation,validatedAt:now(),expiresAt};
}
export async function saveTurnstileSettings(request:NextRequest,input:Record<string,unknown>,actor:AdminRecord){
 if(Object.keys(input).some(key=>!['version','enabled','siteKey','secretKey','removeSecret','protections','validation'].includes(key))||typeof input.enabled!=='boolean'||!input.protections||typeof input.protections!=='object'||Array.isArray(input.protections))throw new TurnstileError('Provide valid Turnstile settings.',400);
 const protections=input.protections as TurnstilePolicy;if(Object.keys(protections).some(key=>!TURNSTILE_PROTECTIONS.includes(key as keyof TurnstilePolicy))||TURNSTILE_PROTECTIONS.some(key=>typeof protections[key]!=='boolean'))throw new TurnstileError('Choose valid protection settings.',400);
 const next=candidate(input),changed=next.current?.validated_fingerprint!==next.fingerprint;
 if(input.enabled&&(!next.siteKey||!next.secret||!Object.values(protections).some(Boolean)))throw new TurnstileError('Choose at least one protected action and configure both keys.',400);
 if(input.enabled&&protections.adminLogin&&!turnstileRecoveryReady())throw new TurnstileError('Configure a fresh deployment-managed TURNSTILE_ADMIN_RECOVERY_KEY before protecting administrator sign-in.',409);
 const expanding=TURNSTILE_PROTECTIONS.some(key=>protections[key]&&!next.old.protections[key]);
 const requiresProof=input.enabled&&(!next.current?.enabled||changed||expanding);
 let encrypted=next.current?.secret_encrypted??null;
 if(input.removeSecret)encrypted=null;
 else if(typeof input.secretKey==='string')encrypted=await sealCredential(input.secretKey,turnstileCredentialContext(next.environment,next.siteKey,next.hostname));
 else if(encrypted&&(next.old.siteKey!==next.siteKey||next.old.hostname!==next.hostname))encrypted=await sealCredential(openCredentialSync(encrypted,turnstileCredentialContext(next.environment,next.old.siteKey,next.old.hostname)),turnstileCredentialContext(next.environment,next.siteKey,next.hostname));
 databaseTransaction(getDb(),()=>{
  if((row()?.version??0)!==input.version)throw new TurnstileError('Turnstile settings changed. Reload before saving.',409);
  let verifiedAt=changed?null:next.current?.validated_at??null;
  if(requiresProof){if(typeof input.validation!=='string')throw new TurnstileError('Test this configuration successfully before enabling it.',409);const result=getDb().prepare('UPDATE turnstile_validations SET consumed_at=? WHERE token_hash=? AND environment=? AND fingerprint=? AND user_id=? AND session_hash=? AND settings_version=? AND expires_at>? AND consumed_at IS NULL').run(now(),digest(input.validation),next.environment,next.fingerprint,actor.id,sessionDigest(request),input.version,now());if(Number(result.changes)!==1)throw new TurnstileError('The configuration test expired or does not match. Test again before enabling.',409);verifiedAt=now();}
  getDb().prepare(`INSERT INTO turnstile_settings VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(environment) DO UPDATE SET enabled=excluded.enabled,config_json=excluded.config_json,secret_encrypted=excluded.secret_encrypted,version=excluded.version,validated_fingerprint=excluded.validated_fingerprint,validated_at=excluded.validated_at,updated_at=excluded.updated_at,updated_by=excluded.updated_by`).run(next.environment,input.enabled?1:0,JSON.stringify({siteKey:next.siteKey,hostname:next.hostname,protections}),encrypted,Number(input.version)+1,verifiedAt?next.fingerprint:null,verifiedAt,now(),actor.id);
  getDb().prepare('INSERT INTO admin_security_events VALUES(?,?,?,?)').run(randomUUID(),actor.id,'turnstile_settings_changed:'+next.environment,Math.floor(now()/1000));
 });return turnstileSettings();
}
/** A single step-up validates a candidate and saves it; the existing proof still binds the exact keys/session/version. */
export async function testAndSaveTurnstileSettings(request:NextRequest,input:Record<string,unknown>,actor:AdminRecord){
 if(Object.keys(input).some(key=>!['action','version','enabled','siteKey','secretKey','protections','turnstileToken'].includes(key))||input.action!=='test_and_save'||input.enabled!==true)throw new TurnstileError('Choose an enabled configuration to test and save.',400);
 const policy=input.protections;if(!policy||typeof policy!=='object'||Array.isArray(policy)||Object.keys(policy).some(key=>!TURNSTILE_PROTECTIONS.includes(key as keyof TurnstilePolicy))||TURNSTILE_PROTECTIONS.some(key=>typeof (policy as Record<string,unknown>)[key]!=='boolean'))throw new TurnstileError('Choose valid protection settings.',400);
 if(!Object.values(policy).some(Boolean))throw new TurnstileError('Choose at least one protected action.',400);
 if((policy as TurnstilePolicy).adminLogin&&!turnstileRecoveryReady())throw new TurnstileError('Configure a fresh deployment-managed TURNSTILE_ADMIN_RECOVERY_KEY before protecting administrator sign-in.',409);
 const verified=await testTurnstileConfiguration(request,{action:'test',version:input.version,siteKey:input.siteKey,...(input.secretKey!==undefined?{secretKey:input.secretKey}:{}),turnstileToken:input.turnstileToken},actor);
 return saveTurnstileSettings(request,{version:input.version,enabled:true,siteKey:input.siteKey,...(input.secretKey!==undefined?{secretKey:input.secretKey}:{}),protections:input.protections,validation:verified.validation},actor);
}
/** Explicit operator recovery only: it issues no browser session and changes no payment security. */
export function recoverTurnstileAdmin(request:NextRequest,input:Record<string,unknown>){
 requestQuota(request,true);const key=recoveryKey(),supplied=input.recoveryKey;
 if(!key||!turnstileRecoveryReady())throw new TurnstileError('Administrator recovery is unavailable. Contact the server operator.',503);
 if(typeof supplied!=='string'||supplied.length>256||!timingSafeEqual(Buffer.from(digest(key),'hex'),Buffer.from(digest(supplied),'hex')))throw new TurnstileError('Administrator recovery verification failed.');
 if(Object.keys(input).some(field=>!['email','password','code','recoveryKey'].includes(field))||typeof input.email!=='string'||typeof input.password!=='string'||input.password.length>128)throw new TurnstileError('Administrator recovery verification failed.');
 const user=loginAdmin(input.email.trim().toLowerCase(),input.password);if(!user||user.role!=='owner')throw new TurnstileError('Administrator recovery verification failed.');
 const temporary=createAdminSession(user.id,false),temporaryHash=digest(temporary.token);
 try{
  getDb().prepare('UPDATE admin_sessions SET expires_at=? WHERE token_hash=?').run(Math.floor(now()/1000)+60,temporaryHash);
  try{verifyCredentialChange(user,temporary.token,input.password,input.code);}catch(cause){const status=cause&&typeof cause==='object'&&'status' in cause?Number(cause.status):503;throw new TurnstileError(status===429?'Too many recovery attempts. Please wait and try again.':status===503?unavailable:'Administrator recovery verification failed.',status===429?429:status===503?503:403);}
  databaseTransaction(getDb(),()=>{const current=row();if(!current?.enabled)throw new TurnstileError('Administrator Turnstile protection is not enabled.',409);const cfg=config(current);if(!cfg.protections.adminLogin||!turnstileRecoveryReady())throw new TurnstileError('Recovery state changed. Contact the server operator.',409);cfg.protections.adminLogin=false;
   getDb().prepare('INSERT INTO turnstile_recovery_consumptions VALUES(?,?,?)').run(turnstileEnvironment(),recoveryHash(key),now());
   getDb().prepare('UPDATE turnstile_settings SET enabled=?,config_json=?,version=version+1,updated_at=?,updated_by=? WHERE environment=?').run(Object.values(cfg.protections).some(Boolean)?1:0,JSON.stringify(cfg),now(),user.id,turnstileEnvironment());
   getDb().prepare('DELETE FROM turnstile_validations WHERE environment=?').run(turnstileEnvironment());
   getDb().prepare('INSERT INTO admin_security_events VALUES(?,?,?,?)').run(randomUUID(),user.id,'turnstile_admin_recovery:'+turnstileEnvironment(),Math.floor(now()/1000));
  });return {recovered:true};
 }finally{getDb().prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(temporaryHash);}
}
