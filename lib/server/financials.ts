import { randomUUID } from 'node:crypto';
import { getDb } from './db';
import { nudgeLocalNotifications } from './email-outbox';
import { readIntegration } from './integrations';
import { readPrintineFunding } from '../printine-funding';
import type { ProfitPeriod, ProfitResult } from '../operations';
const object=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const amount=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0;
const parse=(value:string|null)=>{try{return JSON.parse(value??'null');}catch{return null;}};
/** A verified Checkout success is factual revenue; fees/refunds remain unknown until reconciled. */
export function recordCustomerPayment(orderId:string,intentId:string,currency:string,captured:number,reference:string){
 if(!/^pi_[A-Za-z0-9]+$/.test(intentId)||!/^[A-Z]{3}$/.test(currency)||!amount(captured))return;
 const db=getDb();db.prepare(`INSERT INTO order_payment_financials(order_id,payment_intent_id,currency,captured_minor,source_reference,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(order_id) DO NOTHING`).run(orderId,intentId,currency,captured,reference,Date.now());
 queueFinancialSync(orderId);
}
export function queueFinancialSync(orderId:string){getDb().prepare(`INSERT INTO financial_sync_jobs(order_id,next_attempt_at) VALUES(?,?) ON CONFLICT(order_id) DO UPDATE SET generation=generation+1,state=CASE WHEN state='running' THEN state ELSE 'pending' END,attempts=0,next_attempt_at=excluded.next_attempt_at`).run(orderId,Date.now());nudgeLocalNotifications();}
export function queueKnownFinancials(limit=50){
 const rows=getDb().prepare(`SELECT id FROM demo_orders WHERE payment_status='paid' AND stripe_payment_intent_id IS NOT NULL ORDER BY paid_at DESC LIMIT ?`).all(Math.min(100,limit)) as {id:string}[];
 for(const row of rows)queueFinancialSync(row.id);return rows.length;
}
async function stripeRead(path:string){
 const key=readIntegration<Record<string,never>,{secretKey:string}>('stripe').secrets.secretKey;
 if(!key)throw Error('Stripe credentials are unavailable.');
 const response=await fetch(`https://api.stripe.com${path}`,{headers:{Authorization:`Bearer ${key}`,'Stripe-Version':'2024-06-20'},cache:'no-store',signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('Stripe financial reconciliation is unavailable.');return await response.json() as Record<string,unknown>;
}
export async function reconcileStripeFinancials(orderId:string){
 const db=getDb(),order=db.prepare('SELECT stripe_payment_intent_id,total_cents FROM demo_orders WHERE id=? AND payment_status=\'paid\'').get(orderId) as {stripe_payment_intent_id:string|null;total_cents:number}|undefined;
 if(!order?.stripe_payment_intent_id||!/^pi_[A-Za-z0-9]+$/.test(order.stripe_payment_intent_id))return;
 const intent=await stripeRead(`/v1/payment_intents/${encodeURIComponent(order.stripe_payment_intent_id)}?expand[]=latest_charge.balance_transaction`);
 const charge=intent.latest_charge;
 if(intent.id!==order.stripe_payment_intent_id||intent.livemode!==false||intent.status!=='succeeded'||!object(charge)||charge.livemode!==false||charge.paid!==true||charge.captured!==true||charge.payment_intent!==intent.id||!amount(charge.amount_captured)||typeof charge.currency!=='string'||typeof charge.id!=='string')throw Error('Incomplete Stripe capture records.');
 const page=await stripeRead(`/v1/refunds?payment_intent=${encodeURIComponent(order.stripe_payment_intent_id)}&limit=100&expand[]=data.balance_transaction`);
 if(!Array.isArray(page.data)||page.has_more!==false)throw Error('Incomplete Stripe refund records.');
 const refunds: {id:string;amount:number;currency:string;created:number}[]=[];let refunded=0,pending=0;
 const transactions:Record<string,unknown>[]=[];
 if(object(charge.balance_transaction))transactions.push(charge.balance_transaction);
 for(const value of page.data){
  if(!object(value)||value.payment_intent!==intent.id||value.currency!==charge.currency||!amount(value.amount)||typeof value.id!=='string'||!amount(value.created))throw Error('Invalid Stripe refund identity.');
  if(value.status==='succeeded'){refunded+=value.amount;refunds.push({id:value.id,amount:value.amount,currency:String(value.currency).toUpperCase(),created:value.created});if(object(value.balance_transaction))transactions.push(value.balance_transaction);else pending++;}
  else if(!['failed','canceled'].includes(String(value.status)))pending++;
 }
 if(charge.amount_refunded!==refunded)pending++;
 if(!Number.isSafeInteger(refunded)||refunded>charge.amount_captured)throw Error('Invalid Stripe refund totals.');
 const feeCurrency=transactions.length?String(transactions[0].currency).toUpperCase():null;
 const feeComplete=transactions.length===refunds.length+1&&transactions.every(txn=>typeof txn.id==='string'&&Number.isSafeInteger(txn.fee)&&String(txn.currency).toUpperCase()===feeCurrency);
 const fee=feeComplete?transactions.reduce((sum,txn)=>sum+Number(txn.fee),0):null;
 if(fee!==null&&!Number.isSafeInteger(fee))throw Error('Invalid Stripe fee totals.');
 db.prepare(`INSERT INTO order_payment_financials(order_id,payment_intent_id,currency,captured_minor,refunded_minor,fee_minor,fee_currency,refunds_pending,disputed,refunds_json,source_reference,reconciled_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET currency=excluded.currency,captured_minor=excluded.captured_minor,refunded_minor=excluded.refunded_minor,fee_minor=excluded.fee_minor,fee_currency=excluded.fee_currency,refunds_pending=excluded.refunds_pending,disputed=excluded.disputed,refunds_json=excluded.refunds_json,source_reference=excluded.source_reference,reconciled_at=excluded.reconciled_at,updated_at=excluded.updated_at WHERE payment_intent_id=excluded.payment_intent_id`)
 .run(orderId,order.stripe_payment_intent_id,String(charge.currency).toUpperCase(),charge.amount_captured,refunded,fee,feeCurrency,pending,charge.disputed===true||charge.amount_captured!==order.total_cents?1:0,JSON.stringify(refunds),String(charge.id),Date.now(),Date.now());
 const {safeQueueOrderNotification}=await import('./email-outbox');
 for(const refund of refunds)safeQueueOrderNotification('refund',refund.id,orderId,{amount:refund.amount,currency:refund.currency},refund.created*1000);
}
export async function runFinancialJobs(){
 const db=getDb();for(let count=0;count<2;count++){
  const now=Date.now(),job=db.prepare(`SELECT * FROM financial_sync_jobs WHERE (state='pending' AND next_attempt_at<=?) OR (state='running' AND lease_until<=?) ORDER BY next_attempt_at LIMIT 1`).get(now,now) as {order_id:string;attempts:number;generation:number}|undefined;if(!job)return;
  const token=randomUUID();const claim=db.prepare(`UPDATE financial_sync_jobs SET state='running',attempts=attempts+1,lease_token=?,lease_until=? WHERE order_id=? AND ((state='pending' AND next_attempt_at<=?) OR (state='running' AND lease_until<=?))`).run(token,now+90000,job.order_id,now,now);if(!claim.changes)continue;
  try{await reconcileStripeFinancials(job.order_id);db.prepare(`UPDATE financial_sync_jobs SET state=CASE WHEN generation=? THEN 'done' ELSE 'pending' END,lease_token=NULL,lease_until=NULL,last_error=NULL WHERE order_id=? AND lease_token=?`).run(job.generation,job.order_id,token);}
  catch{db.prepare(`UPDATE financial_sync_jobs SET state=CASE WHEN generation=? THEN ? ELSE 'pending' END,next_attempt_at=CASE WHEN generation=? THEN ? ELSE next_attempt_at END,lease_token=NULL,lease_until=NULL,last_error='Financial records could not be reconciled. Retry after checking Stripe access.' WHERE order_id=? AND lease_token=?`).run(job.generation,job.attempts>=7?'failed':'pending',job.generation,Date.now()+Math.min(3600000,60000*2**job.attempts),job.order_id,token);}
 }
}
/** Only actual settlement/bookkeeping conversion evidence is accepted; retail pricing FX is never read. */
export function recordFinancialConversion(input:{sourceReference:string;fromCurrency:string;fromMinor:number;toMinor:number;conversionReference:string}){
 if(!input.sourceReference||!input.conversionReference||input.sourceReference.length>200||input.conversionReference.length>200||!/^[A-Z]{3}$/.test(input.fromCurrency)||!amount(input.fromMinor)||!amount(input.toMinor)||input.fromMinor===0)throw Error('Provide an actual conversion reference and valid amounts.');
 getDb().prepare(`INSERT INTO financial_conversions VALUES(?,?,'USD',?,?,?,?)`).run(input.sourceReference,input.fromCurrency,input.fromMinor,input.toMinor,input.conversionReference,Date.now());
}
export function recordDirectCost(input:{orderId:string;category:'store_goods'|'shipping'|'handling'|'other';currency:string;amountMinor:number;sourceReference:string;fulfillmentOrderId?:string;final?:boolean}){
 if(!['store_goods','shipping','handling','other'].includes(input.category)||!/^[A-Z]{3}$/.test(input.currency)||!amount(input.amountMinor)||!input.sourceReference||input.sourceReference.length>200)throw Error('Provide an actual direct cost and its source reference.');
 const db=getDb();if(input.fulfillmentOrderId&&!db.prepare('SELECT 1 FROM demo_fulfillment_orders WHERE id=? AND order_id=?').get(input.fulfillmentOrderId,input.orderId))throw Error('Fulfillment cost does not belong to this order.');
 db.prepare(`INSERT INTO order_direct_costs(id,order_id,category,currency,amount_minor,source_reference,recorded_at,fulfillment_order_id,is_final) VALUES(?,?,?,?,?,?,?,?,?)`).run(randomUUID(),input.orderId,input.category,input.currency,input.amountMinor,input.sourceReference,Date.now(),input.fulfillmentOrderId??null,input.final?1:0);
}
export function grossProfit(period:ProfitPeriod='7d',now=Math.floor(Date.now()/1000)):ProfitResult{
 const from=Math.floor(now/86400)*86400-(period==='today'?0:period==='7d'?6:29)*86400,db=getDb();
 const orders=db.prepare(`SELECT o.id,o.order_no,p.* FROM demo_orders o LEFT JOIN order_payment_financials p ON p.order_id=o.id WHERE o.payment_status='paid' AND o.paid_at>=? AND o.paid_at<=? ORDER BY o.paid_at`).all(from,now) as Record<string,unknown>[];
 const reasons=new Map<string,Set<string>>(),known:ProfitResult['confirmedByCurrency']={};
 const totals={revenue:0,refunds:0,printine:0,fees:0,other:0};const missing=new Set<keyof typeof totals>();let complete=0;
 const issue=(reason:string,id:string)=>{if(!reasons.has(reason))reasons.set(reason,new Set());reasons.get(reason)!.add(id);};
 function add(kind:keyof typeof totals,currency:string,value:number,source:string,id:string){
  known[currency]??={revenue:0,refunds:0,printine:0,fees:0,other:0};known[currency][kind]+=value;
  let usd:number|null=value===0||currency==='USD'?value:null;
  if(usd===null){const fx=db.prepare(`SELECT from_minor,to_minor FROM financial_conversions WHERE source_reference=? AND from_currency=? AND to_currency='USD'`).get(source,currency) as {from_minor:number;to_minor:number}|undefined;if(fx&&fx.from_minor===Math.abs(value))usd=Math.sign(value)*fx.to_minor;}
  if(usd===null){missing.add(kind);issue('Missing recorded currency conversion',id);}else totals[kind]+=usd;
 }
 for(const order of orders){const id=String(order.id),before=[...reasons.values()].reduce((n,set)=>n+Number(set.has(id)),0);
  if(!amount(order.captured_minor)||typeof order.currency!=='string'){missing.add('revenue');missing.add('refunds');missing.add('fees');issue('Customer payment records pending',id);}
  else {add('revenue',order.currency,order.captured_minor,String(order.source_reference),id);
   if(!amount(order.refunded_minor)||order.refunds_pending){missing.add('refunds');issue('Refund reconciliation pending',id);}else add('refunds',order.currency,order.refunded_minor,String(order.source_reference)+':refunds',id);
   if(!Number.isSafeInteger(order.fee_minor)||typeof order.fee_currency!=='string'){missing.add('fees');issue('Stripe processing fees pending',id);}else add('fees',order.fee_currency,Number(order.fee_minor),String(order.source_reference)+':fees',id);
   if(order.disputed)issue('Disputed or mismatched payment records',id);
  }
  const groups=db.prepare('SELECT id,provider FROM demo_fulfillment_orders WHERE order_id=?').all(id) as {id:string;provider:string}[];
  const cancelled=groups.length>0&&groups.every(group=>group.provider==='printine'&&Boolean(db.prepare("SELECT 1 FROM printine_order_requests WHERE fulfillment_order_id=? AND remote_status='cancelled'").get(group.id)));
  if(cancelled&&amount(order.captured_minor)&&amount(order.refunded_minor)&&order.refunded_minor<order.captured_minor)issue('Cancelled order customer refund needs review',id);
  if(!groups.length){missing.add('printine');issue('Fulfillment cost coverage unavailable',id);}
  for(const group of groups){if(group.provider==='printine'){
   const request=db.prepare('SELECT id,receipt_json,environment FROM printine_order_requests WHERE fulfillment_order_id=?').get(group.id) as {id:string;receipt_json:string|null;environment:string}|undefined;
   if(request&&request.environment!=='development'){missing.add('printine');issue('Fulfillment environment does not match Sandbox payments',id);continue;}
   const funding=readPrintineFunding(parse(request?.receipt_json??null));
   if(!request||!funding||!amount(funding.captured_minor)||!amount(funding.refunded_minor)||!funding.currency||funding.refunded_minor>funding.captured_minor||!['captured','voided'].includes(funding.status)){
    missing.add('printine');issue('Printine fulfillment costs pending',id);
    if(request&&funding?.currency&&amount(funding.captured_minor)&&amount(funding.refunded_minor))add('printine',funding.currency,funding.captured_minor-funding.refunded_minor,`printine:${request.id}`,id);
   }else add('printine',funding.currency,funding.captured_minor-funding.refunded_minor,`printine:${request.id}`,id);
  }else {const final=db.prepare(`SELECT 1 FROM order_direct_costs WHERE fulfillment_order_id=? AND category='store_goods' AND is_final=1`).get(group.id);if(!final){missing.add('other');issue('Store-fulfilled direct costs are not finalized',id);}}}
  const costs=db.prepare('SELECT currency,amount_minor,source_reference FROM order_direct_costs WHERE order_id=?').all(id) as {currency:string;amount_minor:number;source_reference:string}[];
  for(const cost of costs)add('other',cost.currency,cost.amount_minor,cost.source_reference,id);
  if([...reasons.values()].reduce((n,set)=>n+Number(set.has(id)),0)===before)complete++;
 }
 const valid=[...Object.values(totals),...Object.values(known).flatMap(value=>Object.values(value))].every(Number.isSafeInteger);if(!valid){for(const key of Object.keys(totals) as (keyof typeof totals)[])missing.add(key);}
 if(!valid)issue('Financial totals exceed supported precision','report');
 const completeData=reasons.size===0&&valid,revenue=totals.revenue-totals.refunds,profit=completeData?revenue-totals.printine-totals.fees-totals.other:null;
 return {period,from,to:now,currency:'USD',environment:'Sandbox',orders:orders.length,completeOrders:complete,revenueMinor:missing.has('revenue')?null:totals.revenue,refundsMinor:missing.has('refunds')?null:totals.refunds,printineCostsMinor:missing.has('printine')?null:totals.printine,stripeFeesMinor:missing.has('fees')?null:totals.fees,otherCostsMinor:missing.has('other')?null:totals.other,grossProfitMinor:orders.length?profit:null,grossMarginPercent:profit!==null&&revenue>0?profit/revenue*100:null,incomplete:[...reasons].map(([reason,ids])=>({reason,orders:ids.size})),confirmedByCurrency:valid?known:{}};
}
