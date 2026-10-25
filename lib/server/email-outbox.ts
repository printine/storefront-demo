import {createHash,randomUUID} from 'node:crypto';
import {getDb} from './db';
import {databaseContext} from './database-context';
import {storedEmailSettings,emailReady,validEmail,EmailSettingsError} from './email-settings';
import {renderNotification} from './email-templates';
import {readPrintineShipments} from '../printine-shipments';
import type {EmailPreview,ManagedEmailEvent} from '../email-template-catalog';
import {CUSTOMER_EMAILS,SECURITY_EMAILS,type SecurityEmail,type EmailTemplate,type AdminEmail} from '../email-notifications';
import {sealCredential,openCredentialSync} from './credential-crypto';
import {recoveryDeliveryIsCurrent} from './password-recovery-state';
const securityEmail=(template:EmailTemplate)=>(SECURITY_EMAILS as readonly string[]).includes(template);
export type OrderNotification='order_created'|'payment_confirmed'|'fulfillment_update'|'shipping'|'cancellation'|'refund'|'payment_required'|'fulfillment_failure';
const origin=()=>process.env.STORE_PUBLIC_ORIGIN||'http://localhost:3020';
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
function allowed(template:EmailTemplate,cfg:ReturnType<typeof storedEmailSettings>){return template==='test'||securityEmail(template)||(CUSTOMER_EMAILS.includes(template as typeof CUSTOMER_EMAILS[number])?cfg.config.customer[template as typeof CUSTOMER_EMAILS[number]]:cfg.config.admin[template as AdminEmail]);}
function enqueue(template:EmailTemplate,key:string,to:string,context:Parameters<typeof renderNotification>[2],orderId:string|null=null,isTest=false,prepared?:Pick<EmailPreview,'subject'|'html'|'text'>){
 const saved=storedEmailSettings();if((!isTest&&!securityEmail(template)&&!saved.enabled)||!emailReady(saved)||(!isTest&&!allowed(template,saved))||!validEmail(to))return null;
 const id=`em_${randomUUID()}`,message=prepared??renderNotification(template,saved.config,context),eventKey=digest(`${template}:${key}:${to.toLowerCase()}`),now=Date.now();
 const payload={...message,sourceKey:key,fromEmail:saved.config.fromEmail,fromName:saved.config.fromName,replyTo:saved.config.replyTo};
 getDb().prepare(`INSERT OR IGNORE INTO email_deliveries(id,event_key,template,order_id,recipient,subject,message_json,provider,config_version,is_test,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,eventKey,template,orderId,to,message.subject,JSON.stringify(payload),saved.config.provider,saved.version,isTest?1:0,now,now);
 const row=getDb().prepare('SELECT id FROM email_deliveries WHERE event_key=?').get(eventKey) as {id:string};nudgeLocalNotifications();return row.id;
}
type PreparedSecurityDelivery={id:string;eventKey:string;template:SecurityEmail;recipient:string;subject:string;messageJson:string;provider:string;configVersion:number};
/** Real account security messages are encrypted before they enter the existing outbox. */
export async function prepareSecurityEmail(template:SecurityEmail,key:string,to:string,context:Parameters<typeof renderNotification>[2]):Promise<PreparedSecurityDelivery|null>{
 const saved=storedEmailSettings();if(!emailReady(saved)||!validEmail(to))return null;
 const id=`em_${randomUUID()}`,message=renderNotification(template,saved.config,context);
 const encrypted=await sealCredential(JSON.stringify({html:message.html,text:message.text}),'email-security/'+id+'/'+template);
 return {id,eventKey:digest(`${template}:${key}:${to.toLowerCase()}`),template,recipient:to,subject:message.subject,provider:saved.config.provider,configVersion:saved.version,
  messageJson:JSON.stringify({sensitive_encrypted:encrypted,sourceKey:key,fromEmail:saved.config.fromEmail,fromName:saved.config.fromName,replyTo:saved.config.replyTo})};
}
/** Called inside the recovery transaction; no provider I/O or secret decryption occurs here. */
export function enqueuePreparedSecurityEmail(value:PreparedSecurityDelivery){
 const now=Date.now();getDb().prepare(`INSERT OR IGNORE INTO email_deliveries(id,event_key,template,recipient,subject,message_json,provider,config_version,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
 .run(value.id,value.eventKey,value.template,value.recipient,value.subject,value.messageJson,value.provider,value.configVersion,now,now);
 nudgeLocalNotifications();
}
/** Transactional outbox writes are best-effort; notification errors never reverse business success. */
export function safeQueueOrderNotification(type:OrderNotification,key:string,orderId:string,extra:{amount?:number;currency?:string;detail?:string;fulfillmentOrderId?:string}={},occurredAt=Date.now()){
 try{
  const cfg=storedEmailSettings();if(!cfg.enabled||occurredAt<cfg.config.enabledAt)return;
  const order=getDb().prepare('SELECT order_no,email,total_cents,address_json FROM demo_orders WHERE id=?').get(orderId) as {order_no:string;email:string;total_cents:number;address_json:string}|undefined;if(!order)return;
  const customer:{[key in OrderNotification]?:EmailTemplate}={order_created:'order_confirmation',payment_confirmed:'payment_confirmation',fulfillment_update:'fulfillment_update',shipping:'shipping_confirmation',cancellation:'cancellation',refund:'refund'};
  const admin:{[key in OrderNotification]?:AdminEmail}={payment_confirmed:'new_paid_order',payment_required:'fulfillment_payment_required',fulfillment_failure:'fulfillment_failure'};
  let customerName='';try{const address=JSON.parse(order.address_json) as Record<string,unknown>;customerName=[address.firstName,address.lastName].filter(value=>typeof value==='string').join(' ').slice(0,200);}catch{/* Missing names are optional. */}
  let trackingNumber='';
  if(type==='shipping'&&extra.fulfillmentOrderId){
   const group=getDb().prepare('SELECT provider FROM demo_fulfillment_orders WHERE id=? AND order_id=?').get(extra.fulfillmentOrderId,orderId) as {provider:string}|undefined;
   if(group?.provider==='store')trackingNumber=(getDb().prepare('SELECT tracking_number FROM demo_order_tracking WHERE fulfillment_order_id=? AND voided_at IS NULL ORDER BY created_at,id LIMIT 10').all(extra.fulfillmentOrderId) as {tracking_number:string}[]).map(row=>row.tracking_number).join(', ');
   if(group?.provider==='printine'){const receipt=getDb().prepare('SELECT receipt_json FROM printine_order_requests WHERE fulfillment_order_id=? AND order_id=?').get(extra.fulfillmentOrderId,orderId) as {receipt_json:string|null}|undefined;try{trackingNumber=readPrintineShipments(JSON.parse(receipt?.receipt_json??'null')).filter(row=>row.status!=='voided').map(row=>row.tracking_number).filter(Boolean).join(', ');}catch{/* Missing tracking never invents a carrier link. */}}
  }
  const context={orderNo:order.order_no,customerName,orderTotalMinor:order.total_cents,...(trackingNumber?{trackingNumber,trackingUrl:origin()+'/track-order'}:{}),...(extra.detail?{detail:extra.detail}:{}),...(['order_created','payment_confirmed','refund'].includes(type)?{totalMinor:extra.amount??order.total_cents,currency:extra.currency??'USD'}:{}),url:origin()+'/track-order'};
  if(customer[type])enqueue(customer[type]!,key,order.email,context,orderId);
  if(admin[type])for(const recipient of cfg.config.adminRecipients)enqueue(admin[type]!,key,recipient,{...context,url:origin()+`/admin/orders/${encodeURIComponent(orderId)}`},orderId);
 }catch{/* Deliberately do not include secrets, customer data or provider errors in logs. */}
}
export function safeQueueAdminNotification(template:AdminEmail,key:string,detail:string,url:string,occurredAt=Date.now()){
 try{const cfg=storedEmailSettings();if(!cfg.enabled||occurredAt<cfg.config.enabledAt)return;for(const recipient of cfg.config.adminRecipients)enqueue(template,key,recipient,{detail,url:origin()+url});}catch{/* Business processing remains independent. */}
}
export function queueTestEmail(to:unknown,requestKey:unknown,templateTest?:{event:ManagedEmailEvent;message:Pick<EmailPreview,'subject'|'html'|'text'>}){
 if(!validEmail(to)||typeof requestKey!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(requestKey))throw new EmailSettingsError('Enter a test recipient and a valid request key.');
 const cfg=storedEmailSettings();if(!emailReady(cfg))throw new EmailSettingsError('Save a complete sender and provider configuration before testing.');
 const event=templateTest?.event??'test',key=templateTest?'template-test:'+requestKey:requestKey;
 const existing=getDb().prepare('SELECT id FROM email_deliveries WHERE event_key=?').get(digest(`${event}:${key}:${to.toLowerCase()}`)) as {id:string}|undefined;if(existing)return existing.id;
 const recent=getDb().prepare('SELECT COUNT(*) total FROM email_deliveries WHERE is_test=1 AND created_at>?').get(Date.now()-60000) as {total:number};if(recent.total>=3)throw new EmailSettingsError('Wait a minute before sending more test emails.',429);
 return enqueue(event,key,to,{url:origin()+'/admin/settings/email'},null,true,templateTest?.message);
}
export function listEmailDeliveries(params:URLSearchParams){
 const state=params.get('state')??'',where=['1=1'],args:(string|number)[]=[];
 if(state){if(!['pending','running','retry','sent','failed','uncertain','suppressed'].includes(state))throw new EmailSettingsError('Choose a valid delivery status.');where.push('state=?');args.push(state);}
 const db=getDb(),total=(db.prepare(`SELECT COUNT(*) total FROM email_deliveries WHERE ${where.join(' AND ')}`).get(...args) as {total:number}).total;
 const requested=Number(params.get('page')??1);if(!Number.isSafeInteger(requested)||requested<1)throw new EmailSettingsError('Choose a valid page.');const page=Math.min(requested,Math.max(1,Math.ceil(total/25)));
 const items=db.prepare(`SELECT id,template,order_id,recipient,subject,provider,state,attempts,last_error,created_at,sent_at,provider_message_id FROM email_deliveries WHERE ${where.join(' AND ')} ORDER BY created_at DESC,rowid DESC LIMIT 25 OFFSET ?`).all(...args,(page-1)*25);
 return {items,total,page,pageSize:25};
}
export function retryEmailDelivery(id:unknown){
 if(typeof id!=='string'||!/^em_[a-f0-9-]{36}$/.test(id))throw new EmailSettingsError('Choose a valid delivery.');
 const cfg=storedEmailSettings(),row=getDb().prepare('SELECT state,provider,message_json,is_test,template,first_attempt_at FROM email_deliveries WHERE id=?').get(id) as {state:string;provider:string;message_json:string;is_test:number;template:EmailTemplate;first_attempt_at:number|null}|undefined;
 if(!row||!['failed','suppressed'].includes(row.state))throw new EmailSettingsError('Only failed or suppressed deliveries can be retried. Sent and uncertain deliveries cannot be resent.',409);
 const message=JSON.parse(row.message_json) as {fromEmail:string;fromName:string;replyTo:string};
 if(!row.is_test&&row.template==='password_reset'&&!recoveryDeliveryIsCurrent((JSON.parse(row.message_json) as {sourceKey:string}).sourceKey))throw new EmailSettingsError('This reset link is no longer valid. The customer must request a new email.',409);
 if(!emailReady(cfg)||(!row.is_test&&!securityEmail(row.template)&&!cfg.enabled)||(!row.is_test&&!allowed(row.template,cfg))||cfg.config.provider!==row.provider||cfg.config.fromEmail!==message.fromEmail||cfg.config.fromName!==message.fromName||cfg.config.replyTo!==message.replyTo)throw new EmailSettingsError('The saved provider, sender and notification preference must match this delivery before retrying.',409);
 if(row.provider==='resend'&&row.first_attempt_at&&Date.now()-row.first_attempt_at>=23*3600000)throw new EmailSettingsError('The provider idempotency window expired. Check provider logs before creating another message.',409);
 getDb().prepare(`UPDATE email_deliveries SET state='retry',attempts=0,next_attempt_at=?,last_error=NULL,config_version=? WHERE id=? AND state IN ('failed','suppressed')`).run(Date.now(),cfg.version,id);nudgeLocalNotifications();return {queued:true};
}
export async function runEmailJobs(){
 const {emailProviders,EmailDeliveryError}=await import('./email-provider');const db=getDb();
 for(let count=0;count<2;count++){
  const now=Date.now();
  // A crashed SMTP dispatch might already have been accepted. Never retry it blindly.
  db.prepare(`UPDATE email_deliveries SET state='uncertain',lease_until=NULL,lease_token=NULL,last_error='Delivery worker interrupted. Check provider logs before resending.' WHERE state='running' AND provider='smtp' AND lease_until<=?`).run(now);
  const row=db.prepare(`SELECT * FROM email_deliveries WHERE ((state IN ('pending','retry') AND next_attempt_at<=?) OR (state='running' AND provider='resend' AND lease_until<=?)) ORDER BY next_attempt_at LIMIT 1`).get(now,now) as {id:string;provider:'smtp'|'resend';message_json:string;recipient:string;subject:string;state:string;attempts:number;config_version:number;is_test:number;template:EmailTemplate;first_attempt_at:number|null;order_id:string|null}|undefined;if(!row)return;
  const saved=storedEmailSettings(),message=JSON.parse(row.message_json) as {text:string;html:string;fromEmail:string;fromName:string;replyTo:string;sourceKey?:string;sensitive_encrypted?:string};
  if(!emailReady(saved)||(!row.is_test&&!securityEmail(row.template)&&!saved.enabled)||(!row.is_test&&!allowed(row.template,saved))||row.provider!==saved.config.provider||row.config_version!==saved.version){db.prepare(`UPDATE email_deliveries SET state='suppressed',last_error='Notification settings changed before dispatch.' WHERE id=?`).run(row.id);continue;}
  if(!row.is_test&&row.template==='password_reset'&&(!message.sourceKey||!recoveryDeliveryIsCurrent(message.sourceKey))){db.prepare(`UPDATE email_deliveries SET state='suppressed',last_error='Reset link expired or already used.',message_json=json_remove(message_json,'$.sensitive_encrypted') WHERE id=?`).run(row.id);continue;}
  let resolved=false;
  if(!row.is_test&&row.template==='low_wallet_balance'&&message.sourceKey){const split=message.sourceKey.lastIndexOf(':'),key=message.sourceKey.slice(0,split),generation=Number(message.sourceKey.slice(split+1));const alert=db.prepare('SELECT active,generation FROM notification_alert_states WHERE key=?').get(key) as {active:number;generation:number}|undefined;resolved=!alert?.active||alert.generation!==generation;}
  if(!row.is_test&&row.template==='webhook_failure'&&message.sourceKey)resolved=Boolean(db.prepare('SELECT 1 FROM printine_webhook_logs WHERE event_id=? AND http_status BETWEEN 200 AND 299').get(message.sourceKey));
  if(!row.is_test&&row.order_id&&['fulfillment_payment_required','fulfillment_failure'].includes(row.template)){const {attentionOrderGroups}=await import('./attention');const groups=attentionOrderGroups();resolved=row.template==='fulfillment_payment_required'?!groups.printine_payment.has(row.order_id):!groups.fulfillment_failed.has(row.order_id)&&!groups.payment_uncertain.has(row.order_id);}
  if(resolved){db.prepare("UPDATE email_deliveries SET state='suppressed',last_error='The alert was resolved before dispatch.' WHERE id=?").run(row.id);continue;}
  if(row.provider==='resend'&&row.first_attempt_at&&now-row.first_attempt_at>=23*3600000){db.prepare(`UPDATE email_deliveries SET state='uncertain',last_error='Provider idempotency window expired. Check provider logs before resending.' WHERE id=?`).run(row.id);continue;}
  const token=randomUUID();const claim=db.prepare(`UPDATE email_deliveries SET state='running',attempts=attempts+1,lease_until=?,lease_token=?,first_attempt_at=COALESCE(first_attempt_at,?) WHERE id=? AND ((state IN ('pending','retry') AND next_attempt_at<=?) OR (state='running' AND lease_until<=?))`).run(now+90000,token,now,row.id,now,now);if(!claim.changes)continue;
  try{if(securityEmail(row.template)&&!row.is_test&&!message.sensitive_encrypted)throw new EmailDeliveryError('The encrypted email could not be read.');
   if(message.sensitive_encrypted){try{const body=JSON.parse(openCredentialSync(message.sensitive_encrypted,'email-security/'+row.id+'/'+row.template)) as {html:string;text:string};if(typeof body.html!=='string'||typeof body.text!=='string')throw Error();message.html=body.html;message.text=body.text;}catch{throw new EmailDeliveryError('The encrypted email could not be read.');}}
   const receipt=await emailProviders[row.provider]({...saved.config,fromEmail:message.fromEmail,fromName:message.fromName,replyTo:message.replyTo},saved.secrets,{id:row.id,to:row.recipient,subject:row.subject,text:message.text,html:message.html});
   db.prepare(`UPDATE email_deliveries SET state='sent',provider_message_id=?,sent_at=?,lease_until=NULL,lease_token=NULL,last_error=NULL,message_json=CASE WHEN is_test=0 AND template IN ('password_reset','password_changed') THEN json_remove(message_json,'$.sensitive_encrypted') ELSE message_json END WHERE id=? AND lease_token=?`).run(receipt,Date.now(),row.id,token);
  }catch(cause){const error=cause instanceof EmailDeliveryError?cause:new EmailDeliveryError('Email delivery could not be confirmed.',false,true);const retry=error.retryable&&row.attempts<4;
   db.prepare(`UPDATE email_deliveries SET state=?,next_attempt_at=?,lease_until=NULL,lease_token=NULL,last_error=? WHERE id=? AND lease_token=?`).run(error.uncertain?'uncertain':retry?'retry':'failed',Date.now()+Math.min(3600000,60000*3**row.attempts),error.message,row.id,token);
  }
 }
}
let localTimer:ReturnType<typeof setTimeout>|null=null;
export function nudgeLocalNotifications(){
 if(databaseContext.getStore()||localTimer||process.env.NODE_ENV==='test')return;
 localTimer=setTimeout(async()=>{localTimer=null;try{const {runNotificationBackgroundJobs}=await import('./store-background-jobs');await runNotificationBackgroundJobs();}catch{/* Durable work remains pending for a later wake-up. */}finally{
  try{const next=getDb().prepare(`SELECT MIN(at) at FROM (SELECT CASE WHEN state='running' THEN lease_until ELSE next_attempt_at END at FROM email_deliveries WHERE state IN ('pending','retry','running') UNION ALL SELECT CASE WHEN state='running' THEN lease_until ELSE next_attempt_at END at FROM financial_sync_jobs WHERE state IN ('pending','running'))`).get() as {at:number|null};const cfg=storedEmailSettings();if(next.at===null&&cfg.enabled&&cfg.config.admin.low_wallet_balance&&cfg.config.lowWalletThresholdMinor>0)next.at=Date.now()+300000;if(next.at!==null){localTimer=setTimeout(()=>{localTimer=null;nudgeLocalNotifications();},Math.max(1000,Math.min(60000,next.at-Date.now())));localTimer.unref?.();}}catch{/* Database might be closing. */}
 }},100);localTimer.unref?.();
}
