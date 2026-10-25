import test from 'node:test';
import assert from 'node:assert/strict';
import {phase3Fixture} from './helpers/phase3-fixture.mjs';

test('email settings start disabled, encrypt credentials, mask reads and require versioned updates',async t=>{
 const f=phase3Fixture(t);assert.equal(f.settings.emailSettingsStatus().enabled,false);assert.equal(f.settings.emailSettingsStatus().ready,false);
 const saved=await f.configure();assert.equal(saved.ready,true);assert.equal(saved.version,1);assert.equal(saved.smtpPasswordHint,'••••word');
 const row=f.db.prepare('SELECT * FROM store_email_settings').get(),serialized=JSON.stringify(row),status=JSON.stringify(f.settings.emailSettingsStatus());
 for(const secret of ['fixture-smtp-password','fixture-resend-api-key','fixture-user']){assert.equal(serialized.includes(secret),false);assert.equal(status.includes(secret),false);}
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,0,'saving settings never sends email');assert.deepEqual(f.state.mail,[]);
 await assert.rejects(async()=>f.settings.saveEmailSettings({enabled:true,version:0,config:saved.config},'owner'),error=>error.status===409);
 await assert.rejects(async()=>f.settings.saveEmailSettings({enabled:true,version:1,config:{...saved.config,smtpHost:'other.example.test'}},'owner'),/new SMTP password/);
});

test('recorded events honor customer/admin preferences and deduplicate each recipient',async t=>{
 const f=phase3Fixture(t);f.addOrder();await f.configure();
 f.emails.safeQueueOrderNotification('payment_confirmed','actual-session','order');f.emails.safeQueueOrderNotification('payment_confirmed','actual-session','order');
 let rows=f.db.prepare('SELECT * FROM email_deliveries').all();assert.equal(rows.length,2);assert.deepEqual(rows.map(row=>row.template).sort(),['new_paid_order','payment_confirmation']);
 assert.doesNotMatch(JSON.stringify(rows),/fixture-smtp-password|fixture-resend-api-key/);assert.match(rows[0].message_json,/REF-order/);assert.match(rows[0].message_json,/track-order/);
 await f.emails.runEmailJobs();assert.equal(f.state.mail.length,2);await f.emails.runEmailJobs();assert.equal(f.state.mail.length,2);
 for(const row of f.db.prepare('SELECT state FROM email_deliveries').all())assert.equal(row.state,'sent');
 const cfg=f.settings.emailSettingsStatus();await f.settings.saveEmailSettings({enabled:true,version:cfg.version,config:{...cfg.config,customer:{...cfg.config.customer,payment_confirmation:false},admin:{...cfg.config.admin,new_paid_order:false}}},'owner');
 f.emails.safeQueueOrderNotification('payment_confirmed','another-actual-session','order');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,2);
});

test('notification enqueue and delivery failure cannot roll back a successful business transaction',async t=>{
 const f=phase3Fixture(t);await f.configure();f.db.exec("UPDATE store_email_settings SET secrets_encrypted='unreadable-fixture'");
 f.db.exec('BEGIN IMMEDIATE');f.addOrder();assert.doesNotThrow(()=>f.emails.safeQueueOrderNotification('order_created','order','order'));f.db.exec('COMMIT');assert.ok(f.db.prepare("SELECT id FROM demo_orders WHERE id='order'").get());
});

test('retryable API failures reuse the exact delivery key and frozen message without duplicate sends',async t=>{
 const f=phase3Fixture(t);f.addOrder();await f.configure('resend');
 const id=f.emails.queueTestEmail('test@example.test','test-request-key');assert.equal(f.emails.queueTestEmail('test@example.test','test-request-key'),id);
 f.state.mailHandler=async()=>{throw new f.provider.EmailDeliveryError('Email API connection unavailable.',true);};await f.emails.runEmailJobs();
 let row=f.db.prepare('SELECT * FROM email_deliveries').get();assert.equal(row.state,'retry');assert.equal(row.attempts,1);
 f.advance(60001);f.state.mailHandler=null;await f.emails.runEmailJobs();row=f.db.prepare('SELECT * FROM email_deliveries').get();assert.equal(row.state,'sent');assert.equal(row.attempts,2);
 assert.equal(f.state.mail[0].message.id,f.state.mail[1].message.id);assert.deepEqual(f.state.mail[0].message,f.state.mail[1].message);
 assert.throws(()=>f.emails.retryEmailDelivery(id),error=>error.status===409);
});

test('ambiguous SMTP outcomes and interrupted SMTP leases never automatically replay',async t=>{
 const f=phase3Fixture(t);await f.configure();const id=f.emails.queueTestEmail('test@example.test','smtp-unknown-key');
 f.state.mailHandler=async()=>{throw new f.provider.EmailDeliveryError('SMTP delivery outcome is uncertain.',false,true);};await f.emails.runEmailJobs();assert.equal(f.db.prepare('SELECT state FROM email_deliveries').get().state,'uncertain');
 f.advance(3600000);await f.emails.runEmailJobs();assert.equal(f.state.mail.length,1);assert.throws(()=>f.emails.retryEmailDelivery(id),error=>error.status===409);
 const interrupted=f.emails.queueTestEmail('test@example.test','smtp-interrupted-key');f.db.prepare("UPDATE email_deliveries SET state='running',lease_until=?,lease_token='interrupted' WHERE id=?").run(Date.now()-1,interrupted);
 await f.emails.runEmailJobs();assert.equal(f.db.prepare('SELECT state FROM email_deliveries WHERE id=?').get(interrupted).state,'uncertain');assert.equal(f.state.mail.length,1);
});

test('leases prevent concurrent dispatch of the same queued email and API idempotency expiry fails closed',async t=>{
 const f=phase3Fixture(t);await f.configure('resend');const id=f.emails.queueTestEmail('test@example.test','concurrent-key');let finish;
 f.state.mailHandler=()=>new Promise(resolve=>{finish=resolve;});const first=f.emails.runEmailJobs();await new Promise(resolve=>setImmediate(resolve));await f.emails.runEmailJobs();assert.equal(f.state.mail.length,1);finish('provider-receipt');await first;
 f.db.prepare("UPDATE email_deliveries SET state='retry',next_attempt_at=?,first_attempt_at=? WHERE id=?").run(Date.now()-1,Date.now()-24*3600000,id);await f.emails.runEmailJobs();assert.equal(f.db.prepare('SELECT state FROM email_deliveries').get().state,'uncertain');assert.equal(f.state.mail.length,1);
});

test('safe retries are bounded and private logs expose neither credentials nor message bodies',async t=>{
 const f=phase3Fixture(t);await f.configure('resend');f.emails.queueTestEmail('test@example.test','bounded-retry-key');
 f.state.mailHandler=async()=>{throw new f.provider.EmailDeliveryError('Email provider rate limited this delivery.',true);};
 for(let attempt=0;attempt<5;attempt++){await f.emails.runEmailJobs();f.advance(3600000);}
 const row=f.db.prepare('SELECT state,attempts FROM email_deliveries').get();assert.equal(row.state,'failed');assert.equal(row.attempts,5);
 const logs=f.emails.listEmailDeliveries(new URLSearchParams('state=failed'));assert.equal(logs.total,1);assert.doesNotMatch(JSON.stringify(logs),/fixture-resend-api-key|message_json|secrets_encrypted/);
 f.state.mailHandler=null;await f.emails.retryEmailDelivery(logs.items[0].id);await f.emails.runEmailJobs();assert.equal(f.db.prepare('SELECT state FROM email_deliveries').get().state,'sent');
});

test('low wallet emails require a matching verified environment and only fire on threshold crossings',async t=>{
 const f=phase3Fixture(t);await f.configure('smtp',{lowWalletCurrency:'CNY',lowWalletThresholdMinor:10000});const wallet=f.load('lib/server/wallet-snapshots.ts');
 const identity={appId:'app',workspaceId:'workspace',environment:'development'},balance={account_id:'account',currency:'CNY',available_minor:9000};
 wallet.recordWalletSnapshot(identity,balance);wallet.recordWalletSnapshot(identity,balance);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,1);
 wallet.recordWalletSnapshot(identity,{...balance,available_minor:11000});wallet.recordWalletSnapshot(identity,balance);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,2);
 wallet.recordWalletSnapshot({...identity,environment:'production'},balance);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,2);
});

test('SMTP transport enforces TLS and disables file/URL content access; raw provider errors are sanitized',async t=>{
 const f=phase3Fixture(t),saved=await f.configure(),secrets=f.settings.storedEmailSettings().secrets,message={id:'fixture-id',to:'test@example.test',subject:'English test',text:'Hello',html:'<p>Hello</p>'};
 await f.realSmtp(saved.config,secrets,message);assert.equal(f.state.smtpOptions.requireTLS,true);assert.equal(f.state.smtpOptions.tls.rejectUnauthorized,true);assert.equal(f.state.smtpOptions.disableFileAccess,true);assert.equal(f.state.smtpOptions.disableUrlAccess,true);
 f.state.smtpError=Object.assign(Error('secret fixture-smtp-password'),{code:'EAUTH'});await assert.rejects(()=>f.realSmtp(saved.config,secrets,message),error=>!error.message.includes('fixture-smtp-password')&&!error.uncertain);
 f.state.smtpError=Object.assign(Error('network detail fixture-smtp-password'),{code:'ESOCKET'});await assert.rejects(()=>f.realSmtp(saved.config,secrets,message),error=>error.uncertain&&!error.message.includes('fixture-smtp-password'));
});

test('email HTTP routes enforce role, origin and bounded bodies before queuing a test',async t=>{
 const f=phase3Fixture(t),route=f.load('app/api/admin/settings/email/route.ts'),testRoute=f.load('app/api/admin/settings/email/test/route.ts'),logs=f.load('app/api/admin/settings/email/logs/route.ts');
 assert.equal((await route.GET(f.request('settings/email',undefined,''))).status,401);assert.equal((await route.GET(f.request('settings/email',undefined,'staff'))).status,403);
 assert.equal((await testRoute.POST(f.request('settings/email/test',{to:'test@example.test',requestKey:'fixture-key'},'staff'))).status,403);
 assert.equal((await route.PUT(f.request('settings/email',{enabled:true},'owner','PUT',{origin:'https://other.test'}))).status,403);
 assert.equal((await route.PUT(f.request('settings/email',{value:'x'.repeat(20000)},'owner','PUT'))).status,413);
 await f.configure();assert.equal((await testRoute.POST(f.request('settings/email/test',{to:'test@example.test',requestKey:'fixture-key'}))).status,202);assert.equal(f.state.mail.length,0,'the request only queues; sending is after-response work');
 for(const callback of f.state.after)await callback();assert.equal(f.state.mail.length,1);
 const response=await logs.GET(f.request('settings/email/logs'));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.doesNotMatch(await response.text(),/fixture-smtp-password|fixture-resend-api-key/);
});


test('resolved wallet and webhook alerts are suppressed before dispatch',async t=>{
 const f=phase3Fixture(t);await f.configure('smtp',{lowWalletCurrency:'CNY',lowWalletThresholdMinor:10000});
 const wallet=f.load('lib/server/wallet-snapshots.ts'),identity={appId:'app',workspaceId:'workspace',environment:'development'},balance={account_id:'account',currency:'CNY',available_minor:9000};
 wallet.recordWalletSnapshot(identity,balance);wallet.recordWalletSnapshot(identity,{...balance,available_minor:11000});
 f.emails.safeQueueAdminNotification('webhook_failure','resolved-event','A verified event could not be processed.','/admin/settings/webhooks/logs');
 f.db.prepare(`INSERT INTO printine_webhook_logs(id,received_at,duration_ms,http_status,outcome,signature,code,message,event_id,is_test) VALUES('ok',?,1,200,'accepted','verified','accepted','Processed','resolved-event',0)`).run(Math.floor(Date.now()/1000));
 await f.emails.runEmailJobs();assert.equal(f.state.mail.length,0);for(const row of f.db.prepare('SELECT state FROM email_deliveries').all())assert.equal(row.state,'suppressed');
});

test('Resend sends a stable provider idempotency key and only retries a concurrent 409',async t=>{
 const f=phase3Fixture(t),saved=await f.configure('resend'),secrets=f.settings.storedEmailSettings().secrets,message={id:'stable-delivery-id',to:'test@example.test',subject:'English test',text:'Hello',html:'<p>Hello</p>'};
 f.state.api=async()=>Response.json({id:'provider-id'});assert.equal(await f.realResend(saved.config,secrets,message),'provider-id');
 assert.equal(f.state.fetches[0].options.headers['idempotency-key'],message.id);
 f.state.api=async()=>Response.json({name:'concurrent_idempotent_requests',message:'secret provider detail'},{status:409});
 await assert.rejects(()=>f.realResend(saved.config,secrets,message),error=>error.retryable&&!error.message.includes('secret'));
 f.state.api=async()=>Response.json({name:'invalid_idempotent_request',message:'secret provider detail'},{status:409});
 await assert.rejects(()=>f.realResend(saved.config,secrets,message),error=>!error.retryable&&!error.message.includes('secret'));
});


test('bulk fulfillment changes enqueue customer updates in the same transaction',async t=>{
 const f=phase3Fixture(t);await f.configure();const orderId='ord_12345678-1234-1234-1234-123456789abc';f.addOrder(orderId);
 f.db.prepare(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,external_order_id,created_at) VALUES('store-group',?,'store','store','store-reference',1)`).run(orderId);
 const bulk=f.load('lib/server/order-bulk.ts');assert.deepEqual(bulk.bulkUpdateDemoOrders('Owner',{action:'mark',orderIds:[orderId],status:'in_progress'}),{updated:1,skipped:0});
 assert.equal(f.db.prepare('SELECT template FROM email_deliveries').get().template,'fulfillment_update');
 assert.deepEqual(bulk.bulkUpdateDemoOrders('Owner',{action:'mark',orderIds:[orderId],status:'in_progress'}),{updated:0,skipped:1});assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n,1);
});
