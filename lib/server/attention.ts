import { getDb } from './db';
import { connectionStatus } from './printine';
import { readPrintineFunding } from '../printine-funding';
import type { AttentionItem, AttentionKind, AttentionResult } from '../operations';
const parse = (raw: unknown) => { try { return typeof raw === 'string' ? JSON.parse(raw) : null; } catch { return null; } };
export function attentionOrderGroups() {
 const db=getDb();
 const groups: Record<AttentionKind, Set<string>>={fulfillment_failed:new Set(),payment_uncertain:new Set(),printine_payment:new Set(),paid_unfulfilled:new Set()};
 const rows=db.prepare(`SELECT r.id,r.order_id,r.state,r.remote_status,r.receipt_json,j.state job_state FROM printine_order_requests r LEFT JOIN checkout_fulfillment_jobs j ON j.request_id=r.id`).all() as {id:string;order_id:string;state:string;remote_status:string;receipt_json:string|null;job_state:string|null}[];
 for(const row of rows){
  const latest=db.prepare(`SELECT state FROM printine_payment_intents WHERE request_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 1`).get(row.id) as {state:string}|undefined;
  if(row.state==='failed'||row.job_state==='failed'||row.remote_status==='exception'||latest?.state==='failed')groups.fulfillment_failed.add(row.order_id);
  else if(latest?.state==='unknown'||latest?.state==='pending')groups.payment_uncertain.add(row.order_id);
  else {const funding=readPrintineFunding(parse(row.receipt_json));if(!['cancelled','delivered'].includes(row.remote_status)&&funding?.mode==='manual'&&['awaiting_payment','awaiting_funds'].includes(funding.status))groups.printine_payment.add(row.order_id);}
 }
 const paid=db.prepare(`SELECT DISTINCT o.id FROM demo_orders o JOIN demo_fulfillment_orders g ON g.order_id=o.id LEFT JOIN printine_order_requests r ON r.fulfillment_order_id=g.id WHERE o.payment_status='paid' AND COALESCE(r.remote_status,'created') NOT IN ('shipped','delivered','cancelled') AND g.fulfillment_status IN ('unfulfilled','in_progress','on_hold') AND g.delivered_at IS NULL`).all() as {id:string}[];
 for(const row of paid)groups.paid_unfulfilled.add(row.id);
 const seen=new Set<string>();
 for(const key of ['fulfillment_failed','payment_uncertain','printine_payment','paid_unfulfilled'] as const)for(const id of groups[key]){if(seen.has(id))groups[key].delete(id);else seen.add(id);}
 return groups;
}
export function attentionSummary(includeWallet=true): AttentionResult {
 const db=getDb(),groups=attentionOrderGroups(),connection=connectionStatus();
 const definitions: [AttentionKind,string,AttentionItem['severity'],string][]=[['fulfillment_failed','Fulfillment or payment failures','failure','Review the latest failure before retrying.'],['payment_uncertain','Payment outcomes need reconciliation','warning','An uncertain payment is not a confirmed failure. Retry its original request.'],['printine_payment','Awaiting Printine payment','action','Review the fulfillment quote and pay manually.'],['paid_unfulfilled','Paid orders awaiting fulfillment','action','Customer payment succeeded; fulfillment is still outstanding.']];
 const items:AttentionItem[]=definitions.map(([key,label,severity,detail])=>({key,label,severity,detail,count:groups[key].size,href:`/admin/orders?attention=${key}`,unit:'orders'}));
 const updates=connection.connected?(db.prepare(`SELECT COUNT(*) total FROM store_products p JOIN admin_model_update_checks c ON p.source_kind='model' AND c.model_id=p.source_id AND c.app_id=p.source_app_id AND c.environment=p.source_environment WHERE c.latest_version>p.source_version AND p.source_app_id=? AND p.source_environment=?`).get(connection.appId??'',connection.environment??'') as {total:number}).total:0;
 items.push({key:'templates',label:'Product template updates',count:updates,severity:'warning',href:'/admin/products?updates=available',unit:'products',detail:'Optional upgrades. Existing products and prices are retained until reviewed.'});
 const failures=(db.prepare(`SELECT COUNT(DISTINCT COALESCE(l.event_id,l.id)) total FROM printine_webhook_logs l WHERE signature='verified' AND is_test=0 AND http_status>=500 AND received_at>=? AND NOT EXISTS (SELECT 1 FROM printine_webhook_logs ok WHERE ok.event_id=l.event_id AND ok.http_status BETWEEN 200 AND 299 AND ok.rowid>l.rowid)`).get(Math.floor(Date.now()/1000)-7*86400) as {total:number}).total;
 items.push({key:'webhooks',label:'Webhook processing failures',count:failures,severity:'failure',href:'/admin/settings/webhooks/logs?result=processing_failed',unit:'events',detail:'Verified events with processing failures in the last 7 days; retries are deduplicated.'});
 if(includeWallet){const c=connection;if(c.connected){
  const snapshot=db.prepare(`SELECT * FROM printine_wallet_snapshots WHERE app_id=? AND workspace_id=? AND environment=?`).get(c.appId??'',c.workspaceId??'',c.environment??'') as {currency:string;available_minor:number|null;refreshed_at:number}|undefined;
  if(!snapshot||snapshot.available_minor===null||Date.now()-snapshot.refreshed_at>15*60000)items.push({key:'wallet_stale',label:'Wallet balance needs refresh',count:1,severity:'warning',href:'/admin/wallet',unit:'account',detail:'A recent verified balance is required before assessing fulfillment funds.'});
  else {
   const quotes=db.prepare(`SELECT i.amount_minor,i.currency,i.quote_version,r.remote_status,r.receipt_json FROM printine_payment_intents i JOIN printine_order_requests r ON r.id=i.request_id WHERE r.app_id=? AND r.environment=? AND i.currency=? AND i.state IN ('prepared','failed') AND i.rowid=(SELECT rowid FROM printine_payment_intents WHERE request_id=r.id ORDER BY updated_at DESC,rowid DESC LIMIT 1)`).all(c.appId??'',c.environment??'',snapshot.currency) as {amount_minor:number;currency:string;quote_version:number;remote_status:string;receipt_json:string|null}[];
   const required=quotes.reduce((sum,quote)=>{const funding=readPrintineFunding(parse(quote.receipt_json));return !['cancelled','shipped','delivered'].includes(quote.remote_status)&&funding?.mode==='manual'&&['awaiting_payment','awaiting_funds'].includes(funding.status)&&funding.version===quote.quote_version&&funding.currency===quote.currency&&funding.required_minor===quote.amount_minor?sum+quote.amount_minor:sum;},0);
   if(required>snapshot.available_minor)items.push({key:'wallet_low',label:'Insufficient fulfillment wallet balance',count:1,severity:'failure',href:'/admin/wallet',unit:'account',detail:'The verified available balance is below reviewed unpaid quotes in the same currency and environment.'});
  }
 }}
 return {items,printineConnected:connection.connected,distinctOrders:new Set(Object.values(groups).flatMap(set=>[...set])).size,generatedAt:Date.now()};
}
