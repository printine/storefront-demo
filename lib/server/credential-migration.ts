import { getDb } from './db';
import { databaseTransaction } from './database-transaction';
import { sealCredential, openCredential, integrationCredentialContext, emailCredentialContext, printineCredentialContext, webhookCredentialContext, totpCredentialContext, credentialNeedsRotation } from './credential-crypto';
import { CredentialStorageError } from './credential-bindings';

type Plan = { table: string; key: string | number; keyColumn: string; column: string; context: string; original: string | null; config?: string; plainFields?: string[]; envelopeField?: string };
function plans(): Plan[] {
 const db=getDb(),result:Plan[]=[];
 for(const row of db.prepare('SELECT * FROM printine_connection').all() as {id:number;encrypted_key:string;app_id:string;workspace_id:string;environment:string}[])if(!row.encrypted_key.includes('"source":"worker"'))result.push({table:'printine_connection',key:row.id,keyColumn:'id',column:'encrypted_key',context:printineCredentialContext(row),original:row.encrypted_key});
 for(const row of db.prepare('SELECT * FROM integration_settings').all() as {provider:string;config_json:string;secrets_encrypted:string|null}[]){const config=JSON.parse(row.config_json) as {clientId?:string};result.push({table:'integration_settings',key:row.provider,keyColumn:'provider',column:'secrets_encrypted',context:integrationCredentialContext(row.provider,config.clientId),original:row.secrets_encrypted,config:row.config_json,plainFields:row.provider==='google'?['clientSecret']:['secretKey','webhookSecret']});}
 for(const row of db.prepare('SELECT * FROM store_email_settings').all() as {id:number;config_json:string;secrets_encrypted:string|null}[])result.push({table:'store_email_settings',key:row.id,keyColumn:'id',column:'secrets_encrypted',context:emailCredentialContext(JSON.parse(row.config_json)),original:row.secrets_encrypted,config:row.config_json,plainFields:['smtpUsername','smtpPassword','resendKey']});
 for(const row of db.prepare('SELECT * FROM printine_webhook_settings').all() as {id:number;app_id:string;environment:string;secret_encrypted:string}[])result.push({table:'printine_webhook_settings',key:row.id,keyColumn:'id',column:'secret_encrypted',context:webhookCredentialContext(row),original:row.secret_encrypted});
 for(const row of db.prepare('SELECT * FROM admin_payment_security').all() as {user_id:string;encrypted_secret:string|null;pending_encrypted_secret:string|null}[])for(const column of ['encrypted_secret','pending_encrypted_secret'] as const)if(row[column])result.push({table:'admin_payment_security',key:row.user_id,keyColumn:'user_id',column,context:totpCredentialContext(row.user_id),original:row[column]});
 for(const row of db.prepare('SELECT id,template,message_json FROM email_deliveries WHERE is_test=0').all() as {id:string;template:string;message_json:string}[]){const payload=JSON.parse(row.message_json) as Record<string,unknown>;if(typeof payload.sensitive_encrypted==='string')result.push({table:'email_deliveries',key:row.id,keyColumn:'id',column:'message_json',context:'email-security/'+row.id+'/'+row.template,original:row.message_json,envelopeField:'sensitive_encrypted'});}
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='turnstile_settings'").get())for(const row of db.prepare('SELECT environment,config_json,secret_encrypted FROM turnstile_settings WHERE secret_encrypted IS NOT NULL').all() as {environment:string;config_json:string;secret_encrypted:string}[]){const cfg=JSON.parse(row.config_json) as {siteKey:string;hostname:string};result.push({table:'turnstile_settings',key:row.environment,keyColumn:'environment',column:'secret_encrypted',context:`turnstile/${row.environment}/${cfg.siteKey}/${cfg.hostname}`,original:row.secret_encrypted});}
 return result;
}
export async function migrateStoredCredentials(options:{dryRun?:boolean}={}) {
 const prepared:{plan:Plan;encrypted:string;config?:string;plaintextFields:number}[]=[];let scanned=0,plaintextFields=0;
 // Finish every decryption/encryption/verification before changing any original value.
 for(const plan of plans()){
  scanned++;const config=plan.config?JSON.parse(plan.config) as Record<string,unknown>:undefined;
  const legacyFields=(plan.plainFields??[]).filter(field=>typeof config?.[field]==='string'&&config[field]);
  let plain:string|undefined,embeddedPlaintextFields=0;
  const originalEnvelope=plan.envelopeField?JSON.parse(plan.original!)[plan.envelopeField] as string:plan.original;
  if(originalEnvelope){try{plain=await openCredential(originalEnvelope,plan.context);}catch{
    // Only unambiguously structured legacy secret JSON is accepted as plaintext.
    try{const parsed=JSON.parse(originalEnvelope) as Record<string,unknown>;if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!plan.plainFields||Object.keys(parsed).some(key=>!plan.plainFields!.includes(key))||Object.values(parsed).some(value=>typeof value!=='string'))throw Error();plain=JSON.stringify(parsed);embeddedPlaintextFields=Object.values(parsed).filter(Boolean).length;}catch{throw new CredentialStorageError('A stored credential could not be decrypted. No records were migrated; restore the original key before retrying.');}
  }}
  if(legacyFields.length){const secrets:Record<string,string>=plain?JSON.parse(plain):{};if(!secrets||typeof secrets!=='object'||Array.isArray(secrets)||Object.values(secrets).some(value=>typeof value!=='string'))throw new CredentialStorageError('Invalid legacy credential data. No records were migrated.');for(const field of legacyFields){if(secrets[field]&&secrets[field]!==config![field])throw new CredentialStorageError('Conflicting legacy credentials require review. No records were migrated.');secrets[field]=String(config![field]);delete config![field];}plain=JSON.stringify(secrets);}
  if(!plain||!legacyFields.length&&plan.original&&!credentialNeedsRotation(originalEnvelope!))continue;
  const encrypted=await sealCredential(plain,plan.context);if(await openCredential(encrypted,plan.context)!==plain)throw new CredentialStorageError();
  plaintextFields+=legacyFields.length+embeddedPlaintextFields;prepared.push({plan,encrypted:plan.envelopeField?JSON.stringify({...JSON.parse(plan.original!),[plan.envelopeField]:encrypted}):encrypted,config:config?JSON.stringify(config):undefined,plaintextFields:legacyFields.length});
 }
 if(!options.dryRun)databaseTransaction(getDb(),()=>{
  for(const {plan} of prepared){const current=getDb().prepare(`SELECT ${plan.column}${plan.config!==undefined?',config_json':''} FROM ${plan.table} WHERE ${plan.keyColumn}=?`).get(plan.key) as Record<string,unknown>|undefined;if(!current||current[plan.column]!==plan.original||plan.config!==undefined&&current.config_json!==plan.config)throw new CredentialStorageError('Credentials changed during migration. No records were migrated; retry with a fresh snapshot.',409);}
  for(const {plan,encrypted,config} of prepared){if(config!==undefined)getDb().prepare(`UPDATE ${plan.table} SET ${plan.column}=?,config_json=? WHERE ${plan.keyColumn}=?`).run(encrypted,config,plan.key);else getDb().prepare(`UPDATE ${plan.table} SET ${plan.column}=? WHERE ${plan.keyColumn}=?`).run(encrypted,plan.key);}
 });
 return {dryRun:Boolean(options.dryRun),scanned,prepared:prepared.length,migrated:options.dryRun?0:prepared.length,plaintextFields};
}
