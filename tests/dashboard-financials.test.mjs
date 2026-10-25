import test from 'node:test';
import assert from 'node:assert/strict';
import {phase3Fixture} from './helpers/phase3-fixture.mjs';

test('attention uses disjoint order priorities and separates uncertainty from confirmed failures',async t=>{
 const f=phase3Fixture(t);for(const id of ['failed','uncertain','payment','paid']){f.addOrder(id);f.addPrintine(id,{state:id==='failed'?'failed':'accepted',funding:id==='payment'?{status:'awaiting_payment',captured_minor:0}:undefined});}
 f.db.prepare(`INSERT INTO printine_payment_intents(id,request_id,quote_id,quote_version,order_version,currency,amount_minor,request_key,payload_json,actor_id,actor_name,state,created_at,updated_at) VALUES('intent','request-uncertain','quote',1,1,'USD',4000,'payment-key','{}','owner','owner','unknown',1,1)`).run();
 const groups=f.attention.attentionOrderGroups();assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([key,value])=>[key,[...value]])),{fulfillment_failed:['failed'],payment_uncertain:['uncertain'],printine_payment:['payment'],paid_unfulfilled:['paid']});
 const result=f.attention.attentionSummary(false);assert.equal(result.printineConnected,true);assert.equal(result.distinctOrders,4);assert.equal(result.items.find(item=>item.key==='payment_uncertain').severity,'warning');
 for(const item of result.items.filter(item=>item.unit==='orders'))assert.match(item.href,/attention=/);
 f.db.exec("UPDATE printine_order_requests SET remote_status='cancelled' WHERE order_id='paid'");assert.equal(f.attention.attentionOrderGroups().paid_unfulfilled.size,0);
});

test('wallet insufficiency requires a recent same-environment verified snapshot and reviewed quotes',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine('order',{currency:'CNY',funding:{status:'awaiting_payment',required_minor:5000,captured_minor:0}});
 f.db.prepare(`INSERT INTO printine_payment_intents(id,request_id,quote_id,quote_version,order_version,currency,amount_minor,request_key,payload_json,actor_id,actor_name,created_at,updated_at) VALUES('intent','request-order','quote',1,1,'CNY',5000,'payment-key','{}','owner','owner',1,1)`).run();
 assert.equal(f.attention.attentionSummary().items.find(item=>item.key==='wallet_stale').count,1);
 f.db.prepare('INSERT INTO printine_wallet_snapshots VALUES(?,?,?,?,?,?,?)').run('app','workspace','development','account','CNY',4000,Date.now());
 assert.equal(f.attention.attentionSummary().items.find(item=>item.key==='wallet_low').count,1);
 f.db.exec("UPDATE printine_order_requests SET remote_status='cancelled'");assert.equal(f.attention.attentionSummary().items.some(item=>item.key==='wallet_low'),false);
 f.db.exec("UPDATE printine_order_requests SET remote_status='production'");
 f.state.connection.environment='production';assert.equal(f.attention.attentionSummary().items.some(item=>item.key==='wallet_low'),false);
});

test('profit uses actual captures, refunds, confirmed fulfillment and recorded fees and direct costs',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine();f.paidFinancial('order',{refund:2000});
 f.financials.recordDirectCost({orderId:'order',category:'other',currency:'USD',amountMinor:500,sourceReference:'invoice-actual'});
 const result=f.financials.grossProfit('today');assert.equal(result.orders,1);assert.equal(result.completeOrders,1);assert.equal(result.revenueMinor,10000);assert.equal(result.refundsMinor,2000);assert.equal(result.printineCostsMinor,4000);assert.equal(result.stripeFeesMinor,300);assert.equal(result.otherCostsMinor,500);assert.equal(result.grossProfitMinor,3200);assert.equal(result.grossMarginPercent,40);assert.deepEqual(result.incomplete,[]);
 assert.throws(()=>f.financials.recordDirectCost({orderId:'order',category:'other',currency:'USD',amountMinor:500,sourceReference:'invoice-actual'}),/UNIQUE/);assert.equal(f.financials.grossProfit('today').grossProfitMinor,3200);
});

test('missing revenue, fees, refunds or partial fulfillment costs never produce a profit figure',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine();let result=f.financials.grossProfit('7d');assert.equal(result.grossProfitMinor,null);assert.equal(result.revenueMinor,null);
 f.paidFinancial();f.db.exec('UPDATE order_payment_financials SET fee_minor=NULL');result=f.financials.grossProfit('7d');assert.equal(result.stripeFeesMinor,null);assert.equal(result.grossProfitMinor,null);
 f.db.exec('UPDATE order_payment_financials SET fee_minor=300,refunds_pending=1');assert.equal(f.financials.grossProfit('7d').grossProfitMinor,null);
 f.db.exec('UPDATE order_payment_financials SET refunds_pending=0');
 f.db.prepare(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,created_at) VALUES('store-group','order','store','store',1)`).run();
 result=f.financials.grossProfit('7d');assert.equal(result.grossProfitMinor,null);assert.match(result.incomplete.map(item=>item.reason).join(),/not finalized/);
 f.financials.recordDirectCost({orderId:'order',fulfillmentOrderId:'store-group',category:'store_goods',currency:'USD',amountMinor:1500,sourceReference:'goods-invoice',final:true});assert.equal(f.financials.grossProfit('7d').grossProfitMinor,4200);
});

test('currency conversion requires actual matching evidence and never reads retail pricing rules',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine('order',{currency:'CNY',cost:30000});f.paidFinancial();
 f.db.prepare('INSERT INTO store_pricing_settings VALUES(1,?,1,1)').run(JSON.stringify({exchangeRateCnyPerUsd:1}));
 let result=f.financials.grossProfit('today');assert.equal(result.grossProfitMinor,null);assert.equal(result.printineCostsMinor,null);assert.equal(result.confirmedByCurrency.CNY.printine,30000);
 f.financials.recordFinancialConversion({sourceReference:'printine:request-order',fromCurrency:'CNY',fromMinor:30000,toMinor:4100,conversionReference:'settlement-fx-actual'});
 result=f.financials.grossProfit('today');assert.equal(result.printineCostsMinor,4100);assert.equal(result.grossProfitMinor,5600);
 f.db.exec(`UPDATE printine_order_requests SET receipt_json=json_set(receipt_json,'$.funding.refunded_minor',1000)`);assert.equal(f.financials.grossProfit('today').grossProfitMinor,null,'changed net costs need matching conversion evidence');
});

test('cancellations retain actual cash effects and full refunds do not manufacture zero costs',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine('order',{status:'cancelled'});f.paidFinancial('order',{refund:10000});
 let result=f.financials.grossProfit('today');assert.equal(result.grossProfitMinor,-4300);assert.equal(result.grossMarginPercent,null);
 f.db.exec(`UPDATE printine_order_requests SET receipt_json=json_set(receipt_json,'$.funding.status','voided','$.funding.refunded_minor',4000)`);result=f.financials.grossProfit('today');assert.equal(result.grossProfitMinor,-300);
});

test('UTC paid-order cohort filters include only successful customer payments in Today, 7d and 30d',async t=>{
 const f=phase3Fixture(t),now=Math.floor(Date.now()/1000),start=Math.floor(now/86400)*86400;
 for(const [id,paidAt] of [['today',start],['week',start-6*86400],['month',start-29*86400],['older',start-30*86400]])f.addOrder(id,{paidAt});
 f.addOrder('unpaid',{paid:false});assert.equal(f.financials.grossProfit('today').orders,1);assert.equal(f.financials.grossProfit('7d').orders,2);assert.equal(f.financials.grossProfit('30d').orders,3);
});

test('Stripe financial reconciliation reads actual fee/refund records idempotently and rejects mismatched identities',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine();
 f.db.prepare(`INSERT INTO integration_settings(provider,enabled,config_json,secrets_encrypted,updated_at,updated_by) VALUES('stripe',1,'{}',?,1,'owner')`).run(await f.printine.protectCredential(JSON.stringify({secretKey:'fixture-stripe-key'}),'integration/stripe/'));
 f.state.api=async url=>url.includes('/payment_intents/')?Response.json({id:'pi_order',livemode:false,status:'succeeded',latest_charge:{id:'ch_order',payment_intent:'pi_order',livemode:false,paid:true,captured:true,amount_captured:10000,amount_refunded:2000,currency:'usd',balance_transaction:{id:'txn-charge',currency:'usd',fee:300}}}):Response.json({has_more:false,data:[{id:'refund-actual',payment_intent:'pi_order',currency:'usd',amount:2000,created:Math.floor(Date.now()/1000),status:'succeeded',balance_transaction:{id:'txn-refund',currency:'usd',fee:0}}]});
 await f.financials.reconcileStripeFinancials('order');await f.financials.reconcileStripeFinancials('order');
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM order_payment_financials').get().n,1);assert.equal(f.financials.grossProfit('today').grossProfitMinor,3700);
 f.state.api=async()=>Response.json({id:'pi_other',livemode:false,status:'succeeded',latest_charge:null});await assert.rejects(()=>f.financials.reconcileStripeFinancials('order'),/Incomplete Stripe/);assert.equal(f.financials.grossProfit('today').grossProfitMinor,3700);
});

test('resolved webhook failures disappear and template counts are per product rather than variant',async t=>{
 const f=phase3Fixture(t),now=Math.floor(Date.now()/1000);
 const insert=(id,status,signature='verified',event='event')=>f.db.prepare(`INSERT INTO printine_webhook_logs(id,received_at,duration_ms,http_status,outcome,signature,code,message,event_id,is_test) VALUES(?,?,1,?,'failed',?,'processing_failed','English summary',?,0)`).run(id,now,status,signature,event);
 insert('failed-one',500);insert('failed-retry',500);insert('invalid-signature',500,'invalid','untrusted');
 assert.equal(f.attention.attentionSummary(false).items.find(item=>item.key==='webhooks').count,1);
 insert('successful-retry',200);assert.equal(f.attention.attentionSummary(false).items.find(item=>item.key==='webhooks').count,0);
 f.db.prepare(`INSERT INTO store_products(id,source_kind,customization_mode,source_id,source_version,source_app_id,source_environment,title,description,slug,status,currency,created_at,updated_at) VALUES('product','model','full_custom','model',1,'app','development','Model','','model','draft','USD',1,1)`).run();
 f.db.prepare(`INSERT INTO admin_model_update_checks(model_id,app_id,environment,latest_version,checked_at,attempted_at) VALUES('model','app','development',2,1,1)`).run();
 assert.equal(f.attention.attentionSummary(false).items.find(item=>item.key==='templates').count,1);f.state.connection.connected=false;assert.equal(f.attention.attentionSummary(false).printineConnected,false);assert.equal(f.attention.attentionSummary(false).items.find(item=>item.key==='templates').count,0);f.state.connection.connected=true;f.db.exec("UPDATE store_products SET source_version=2");assert.equal(f.attention.attentionSummary(false).items.find(item=>item.key==='templates').count,0);
});

test('operations API restricts financial records while preserving staff operational access',async t=>{
 const f=phase3Fixture(t),route=f.load('app/api/admin/dashboard/operations/route.ts');
 assert.equal((await route.GET(f.request('dashboard/operations',undefined,''))).status,401);
 assert.equal((await route.GET(f.request('dashboard/operations?period=invalid'))).status,400);
 const staff=await route.GET(f.request('dashboard/operations',undefined,'staff'));assert.equal(staff.status,200);assert.equal((await staff.json()).profit,null);
 assert.equal((await route.POST(f.request('dashboard/operations',{action:'reconcile_financials'},'staff'))).status,403);
 const owner=await route.GET(f.request('dashboard/operations'));assert.equal(owner.status,200);assert.equal((await owner.json()).profit.environment,'Sandbox');
});


test('Sandbox profit never includes a Production fulfillment receipt',async t=>{
 const f=phase3Fixture(t);f.addOrder();f.addPrintine();f.paidFinancial();
 f.db.exec("UPDATE printine_order_requests SET environment='production'");
 const result=f.financials.grossProfit('today');assert.equal(result.grossProfitMinor,null);assert.equal(result.printineCostsMinor,null);assert.equal(result.confirmedByCurrency.USD.printine,0);assert.match(JSON.stringify(result.incomplete),/environment/);
});
