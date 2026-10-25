import { getDb } from './db';
import { databaseTransaction } from './database-transaction';
import { sealCredential,openCredentialSync,emailCredentialContext } from './credential-crypto';
import { deploymentSecret,assertDynamicCredential,maskedCredential } from './credential-bindings';
import { ADMIN_EMAILS,CUSTOMER_EMAILS,defaultEmailConfig,type EmailConfig,type EmailSettings } from '../email-notifications';
export type EmailSecrets={smtpUsername?:string;smtpPassword?:string;resendKey?:string};
export class EmailSettingsError extends Error {constructor(message:string,public status=400){super(message);}}
const hint=maskedCredential;
export const validEmail=(value:unknown):value is string=>typeof value==='string'&&value.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(value)&&!/[\r\n]/.test(value);
function rawEmailSettings(){
 const row=getDb().prepare('SELECT * FROM store_email_settings WHERE id=1').get() as {enabled:number;config_json:string;secrets_encrypted:string|null;version:number;updated_at:number}|undefined;
 if(!row)return {enabled:false,config:defaultEmailConfig(),secrets:{} as EmailSecrets,version:0,updatedAt:null};
 const raw=JSON.parse(row.config_json) as Record<string,unknown>,config=defaultEmailConfig();
 for(const field of ['fromName','fromEmail','replyTo','smtpHost','lowWalletCurrency'] as const)if(typeof raw[field]==='string')config[field]=String(raw[field]);
 if(raw.provider==='smtp'||raw.provider==='resend')config.provider=raw.provider;
 if(raw.smtpPort===465||raw.smtpPort===587)config.smtpPort=raw.smtpPort;
 for(const field of ['enabledAt','lowWalletThresholdMinor'] as const)if(Number.isSafeInteger(raw[field]))config[field]=Number(raw[field]);
 if(Array.isArray(raw.adminRecipients))config.adminRecipients=raw.adminRecipients.filter(validEmail);
 for(const [group,keys] of [['customer',CUSTOMER_EMAILS],['admin',ADMIN_EMAILS]] as const)for(const key of keys){const values=raw[group] as Record<string,unknown>|undefined;(config[group] as Record<string,boolean>)[key]=typeof values?.[key]==='boolean'?Boolean(values[key]):true;}

 return {enabled:row.enabled===1,config,secrets:row.secrets_encrypted?JSON.parse(openCredentialSync(row.secrets_encrypted,emailCredentialContext(JSON.parse(row.config_json)))) as EmailSecrets:{},version:row.version,updatedAt:row.updated_at};
}
const emailFields={smtpUsername:'SMTP_USERNAME',smtpPassword:'SMTP_PASSWORD',resendKey:'RESEND_API_KEY'} as const;
export function storedEmailSettings(){
 const saved=rawEmailSettings(),sources:Record<string,'worker'|'database'|'none'>={};
 for(const [field,binding] of Object.entries(emailFields) as [keyof EmailSecrets,typeof emailFields[keyof EmailSecrets]][]){const managed=deploymentSecret(binding);sources[field]=managed?'worker':saved.secrets[field]?'database':'none';if(managed)saved.secrets[field]=managed;}
 if(deploymentSecret('SMTP_PASSWORD')||deploymentSecret('SMTP_USERNAME')){const host=deploymentSecret('SMTP_HOST'),port=Number(deploymentSecret('SMTP_PORT')??587);if(!host||![465,587].includes(port))throw new EmailSettingsError('Configure SMTP_HOST and SMTP_PORT alongside deployment-managed SMTP credentials.',503);saved.config={...saved.config,smtpHost:host,smtpPort:port as 465|587};}
 return {...saved,sources};
}
export function emailReady(value:ReturnType<typeof storedEmailSettings>){return validEmail(value.config.fromEmail)&&(value.config.provider==='resend'?Boolean(value.secrets.resendKey):Boolean(value.config.smtpHost&&value.secrets.smtpUsername&&value.secrets.smtpPassword));}
export function emailSettingsStatus():EmailSettings{const saved=storedEmailSettings();return {enabled:saved.enabled,ready:emailReady(saved),config:saved.config,version:saved.version,updatedAt:saved.updatedAt,credentialSources:saved.sources,smtpUsernameHint:saved.sources.smtpUsername==='worker'?null:hint(saved.secrets.smtpUsername),smtpPasswordHint:saved.sources.smtpPassword==='worker'?null:hint(saved.secrets.smtpPassword),apiKeyHint:saved.sources.resendKey==='worker'?null:hint(saved.secrets.resendKey)};}
export async function saveEmailSettings(body:Record<string,unknown>,actorId:string){
 const legacy=getDb().prepare('SELECT config_json FROM store_email_settings WHERE id=1').get() as {config_json:string}|undefined;if(legacy){const config=JSON.parse(legacy.config_json) as Record<string,unknown>;if(Object.keys(emailFields).some(key=>typeof config[key]==='string'&&config[key]))throw new EmailSettingsError('Legacy plaintext credentials require verified migration before saving settings.',409);}
 const current=storedEmailSettings();if(!Number.isSafeInteger(body.version)||body.version!==current.version)throw new EmailSettingsError('Email settings changed. Reload before saving.',409);
 if(typeof body.enabled!=='boolean'||!body.config||typeof body.config!=='object'||Array.isArray(body.config))throw new EmailSettingsError('Provide valid email settings.');
 const input=body.config as Record<string,unknown>,config=defaultEmailConfig();
 if(!['smtp','resend'].includes(String(input.provider)))throw new EmailSettingsError('Choose SMTP or Resend.');config.provider=input.provider as EmailConfig['provider'];
 for(const key of ['fromName','fromEmail','replyTo','smtpHost','lowWalletCurrency'] as const){if(typeof input[key]!=='string'||String(input[key]).length>254||/[\r\n]/.test(String(input[key])))throw new EmailSettingsError('Check sender and SMTP fields.');config[key]=String(input[key]).trim();}
 if(config.fromEmail&&!validEmail(config.fromEmail)||config.replyTo&&!validEmail(config.replyTo)||config.fromName.length>120)throw new EmailSettingsError('Enter valid sender and reply-to email addresses.');
 if(config.smtpHost&&(!/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,63}$/.test(config.smtpHost)||/(^|\.)(localhost|local|internal)$/i.test(config.smtpHost)))throw new EmailSettingsError('Enter a public SMTP hostname. IP literals and internal hosts are not supported.');
 if(![465,587].includes(Number(input.smtpPort)))throw new EmailSettingsError('Use TLS on port 465 or STARTTLS on port 587.');config.smtpPort=Number(input.smtpPort) as 465|587;
 if(!Array.isArray(input.adminRecipients)||input.adminRecipients.length>10||input.adminRecipients.some(value=>!validEmail(value)))throw new EmailSettingsError('Provide up to 10 valid administrator email addresses.');config.adminRecipients=[...new Set(input.adminRecipients as string[])];
 for(const [group,keys] of [['customer',CUSTOMER_EMAILS],['admin',ADMIN_EMAILS]] as const){const flags=input[group] as Record<string,unknown>;if(!flags||typeof flags!=='object'||keys.some(key=>typeof flags[key]!=='boolean'))throw new EmailSettingsError('Choose valid notification preferences.');for(const key of keys)(config[group] as Record<string,boolean>)[key]=Boolean(flags[key]);}
 if(!/^[A-Z]{3}$/.test(config.lowWalletCurrency)||!Number.isSafeInteger(input.lowWalletThresholdMinor)||Number(input.lowWalletThresholdMinor)<0||Number(input.lowWalletThresholdMinor)>100000000)throw new EmailSettingsError('Enter a valid wallet currency and non-negative threshold in minor units.');config.lowWalletThresholdMinor=Number(input.lowWalletThresholdMinor);
 const secrets={...rawEmailSettings().secrets};for(const key of ['smtpUsername','smtpPassword','resendKey'] as const){const value=body[key];if(value!==undefined){if(typeof value!=='string'||value.length>1000||/[\r\n]/.test(value))throw new EmailSettingsError('Invalid provider credentials.');assertDynamicCredential(emailFields[key],Boolean(value));if(value)secrets[key]=value;}}
 if(body.removeSecrets!==undefined&&(!Array.isArray(body.removeSecrets)||body.removeSecrets.some(key=>typeof key!=='string'||!Object.hasOwn(emailFields,key))))throw new EmailSettingsError('Choose valid provider credentials to remove.');
 for(const field of (body.removeSecrets??[]) as (keyof EmailSecrets)[]){assertDynamicCredential(emailFields[field],true);delete secrets[field];}
 if((deploymentSecret('SMTP_PASSWORD')||deploymentSecret('SMTP_USERNAME'))&&(config.smtpHost!==current.config.smtpHost||config.smtpPort!==current.config.smtpPort))throw new EmailSettingsError('SMTP destination is managed by deployment. Update SMTP_HOST and SMTP_PORT through deployment configuration.');
 if(config.provider==='smtp'&&(config.smtpHost!==current.config.smtpHost||config.smtpPort!==current.config.smtpPort||secrets.smtpUsername!==current.secrets.smtpUsername)&&!body.smtpPassword&&secrets.smtpPassword&&!deploymentSecret('SMTP_PASSWORD'))throw new EmailSettingsError('Enter a new SMTP password when changing the SMTP host, port or username.');
 config.enabledAt=body.enabled?(current.enabled?current.config.enabledAt:Date.now()):0;
 const effectiveSecrets={...secrets};for(const [field,binding] of Object.entries(emailFields) as [keyof EmailSecrets,typeof emailFields[keyof EmailSecrets]][]){const value=deploymentSecret(binding);if(value)effectiveSecrets[field]=value;}
 if(body.enabled&&!emailReady({enabled:true,config,secrets:effectiveSecrets,sources:current.sources,version:0,updatedAt:null}))throw new EmailSettingsError('Save a sender identity and provider credentials before enabling notifications.');
 const encrypted=Object.keys(secrets).length?await sealCredential(JSON.stringify(secrets),emailCredentialContext(config)):null;
 databaseTransaction(getDb(),()=>{const latest=storedEmailSettings();if(latest.version!==current.version)throw new EmailSettingsError('Email settings changed. Reload before saving.',409);
 getDb().prepare(`INSERT INTO store_email_settings VALUES(1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,config_json=excluded.config_json,secrets_encrypted=excluded.secrets_encrypted,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`).run(body.enabled?1:0,JSON.stringify(config),encrypted,current.version+1,Date.now(),actorId);
 getDb().prepare(`UPDATE email_deliveries SET state='suppressed',last_error='Settings changed before dispatch.' WHERE state IN ('pending','retry')`).run();
 });return emailSettingsStatus();
}
