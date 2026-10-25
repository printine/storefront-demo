import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server.js';
import { phase3Fixture } from './helpers/phase3-fixture.mjs';

const oldPassword='Original private password!',newPassword='A fresh private password for recovery!';
function fixture(t,durable=false){
 const f=phase3Fixture(t,{durable}),previous={};
 for(const key of ['STORE_PUBLIC_ORIGIN','PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION','PRINTINE_CREDENTIAL_PREVIOUS_KEYS']){previous[key]=process.env[key];delete process.env[key];}
 process.env.STORE_PUBLIC_ORIGIN='https://store.example.test';
 t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
 const passwords=f.load('lib/server/password.ts'),auth=f.load('lib/server/auth.ts'),apps=f.load('lib/server/app-tokens.ts');
 for(const [id,hash,status] of [['buyer',passwords.hashPassword(oldPassword),'active'],['google',null,'active'],['disabled',passwords.hashPassword(oldPassword),'disabled']])f.db.prepare('INSERT INTO customers(id,first_name,last_name,email,password_hash,status,created_at,updated_at) VALUES(?,?,?,?,?,?,1,1)').run(id,'Alex','Taylor',id+'@example.test',hash,status);
 const recovery=f.load('lib/server/password-recovery.ts'),requestRoute=f.load('app/api/store/account/password-recovery/route.ts'),resetRoute=f.load('app/api/store/account/reset-password/route.ts');
 const request=(path,body,headers={})=>new NextRequest('https://shop.test/api/store/account/'+path,{method:'POST',headers:{'content-type':'application/json','x-printine-request':'1',origin:'https://shop.test','cf-connecting-ip':'203.0.113.7',...headers},body:JSON.stringify(body)});
 const begin=(email='buyer@example.test',headers={})=>requestRoute.POST(request('password-recovery',{email},headers));
 const finish=(token,password=newPassword,confirmation=password)=>resetRoute.POST(request('reset-password',{token,password,confirmation}));
 const queued=()=>f.db.prepare("SELECT * FROM email_deliveries WHERE template='password_reset' ORDER BY rowid DESC LIMIT 1").get();
 function tokenFrom(row=queued()){
  const payload=JSON.parse(row.message_json),body=JSON.parse(f.load('lib/server/credential-crypto.ts').openCredentialSync(payload.sensitive_encrypted,'email-security/'+row.id+'/'+row.template));
  const match=/reset-password#token=([A-Za-z0-9_-]{43})/.exec(body.html);assert.ok(match,'encrypted email contains a usable reset link');return match[1];
 }
 return {...f,passwords,auth,apps,recovery,requestRoute,resetRoute,request,begin,finish,queued,tokenFrom};
}

test('recovery is explicitly unavailable without a provider and never pretends to send an email',async t=>{
 const f=fixture(t);assert.deepEqual(await f.requestRoute.GET().json(),{available:false});
 for(const email of ['buyer@example.test','unknown@example.test'])assert.equal((await f.begin(email)).status,503);
 assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,0);assert.equal(f.state.mail.length,0);
});

test('known, unknown, disabled and Google-only accounts get the same response with no token disclosure',async t=>{
 const f=fixture(t);await f.configure();const bodies=[];
 const catalog=f.load('lib/email-template-catalog.ts'),renderer=f.load('lib/server/email-template-renderer.ts');assert.throws(()=>renderer.validateEmailTemplate({...catalog.defaultEmailTemplate('password_reset'),subject:'{{reset_url}}'},'password_reset'),/never the subject/);
 for(const email of ['buyer@example.test','unknown@example.test','disabled@example.test','google@example.test']){const response=await f.begin(email);assert.equal(response.status,202);assert.equal(response.headers.get('cache-control'),'no-store');bodies.push(await response.json());}
 for(const body of bodies)assert.deepEqual(body,bodies[0]);assert.equal(f.state.mail.length,0,'request does not synchronously call a provider');
 assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,1);assert.equal(f.db.prepare('SELECT count(*) n FROM email_deliveries').get().n,1);
 const token=f.tokenFrom(),serialized=JSON.stringify(f.db.prepare('SELECT * FROM customer_password_resets').all())+JSON.stringify(f.db.prepare('SELECT * FROM email_deliveries').all());assert.equal(serialized.includes(token),false);assert.equal(JSON.stringify(bodies).includes(token),false);
 assert.equal(JSON.stringify(f.emails.listEmailDeliveries(new URLSearchParams())).includes(token),false);
});

for(const durable of [false,true])test(`${durable?'Durable Object':'Node SQLite'}: a reset is single-use, changes the password and revokes browser and app sessions`,async t=>{
 const f=fixture(t,durable);await f.configure();const session=f.auth.createCustomerSession('buyer'),app=f.apps.createAppSession('buyer');
 assert.equal((await f.begin('  BUYER@example.test ')).status,202);const token=f.tokenFrom();
 const check=await f.resetRoute.POST(f.request('reset-password',{action:'check',token}));assert.equal(check.status,200);assert.equal(f.db.prepare('SELECT consumed_at FROM customer_password_resets').get().consumed_at,null);
 const response=await f.finish(token);assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true});assert.match(response.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal(f.auth.loginCustomer('buyer@example.test',oldPassword),null);assert.ok(f.auth.loginCustomer('buyer@example.test',newPassword));
 assert.equal(f.auth.customerFromRequest(new NextRequest('https://shop.test',{headers:{cookie:'printine_customer_session='+session.token}})),null);assert.equal(f.apps.customerFromAccessToken(app.accessToken),null);assert.equal(f.apps.refreshAppSession(app.refreshToken),null);
 assert.equal((await f.finish(token)).status,400);assert.equal(f.db.prepare("SELECT count(*) n FROM email_deliveries WHERE template='password_changed'").get().n,1);
 assert.equal(JSON.parse(f.queued().message_json).sensitive_encrypted,undefined);
 await f.emails.runEmailJobs();assert.equal(f.state.mail.length,1);assert.match(f.state.mail[0].message.subject,/Password changed/);assert.equal(f.state.mail[0].message.html.includes(newPassword),false);
});

test('concurrent redemptions commit exactly one password change and one confirmation',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();
 const results=await Promise.all([f.finish(token),f.finish(token,'Another private new password!')]);assert.deepEqual(results.map(row=>row.status).sort(),[200,400]);
 assert.equal(f.db.prepare("SELECT count(*) n FROM email_deliveries WHERE template='password_changed'").get().n,1);
});

test('expiry, invalid tokens and disabled or modified accounts fail without changing a password',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom(),hash=f.db.prepare("SELECT password_hash FROM customers WHERE id='buyer'").get().password_hash;
 assert.equal((await f.finish('invalid')).status,400);f.advance(15*60000);assert.equal((await f.finish(token)).status,400);assert.equal(f.db.prepare("SELECT password_hash FROM customers WHERE id='buyer'").get().password_hash,hash);
 f.advance(60001);await f.begin();const disabledToken=f.tokenFrom();f.db.exec("UPDATE customers SET status='disabled' WHERE id='buyer'");assert.equal((await f.finish(disabledToken)).status,400);f.db.exec("UPDATE customers SET status='active' WHERE id='buyer'");
 f.db.prepare("UPDATE customers SET password_hash=? WHERE id='buyer'").run(f.passwords.hashPassword('Changed through account settings!'));assert.equal((await f.finish(disabledToken)).status,400);
});

test('new requests invalidate earlier links and suppress their queued emails; repeated requests are throttled',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const first=f.tokenFrom();
 await f.begin();assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,1);
 f.advance(60001);await f.begin();const second=f.tokenFrom();assert.notEqual(first,second);assert.equal((await f.finish(first)).status,400);
 assert.equal(f.db.prepare("SELECT count(*) n FROM email_deliveries WHERE state='suppressed'").get().n,1);
 f.advance(60001);await f.begin();f.advance(60001);await f.begin();assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,3);
 for(let index=0;index<12;index++)await f.begin('unknown'+index+'@example.test');const limit=await f.begin('another@example.test');assert.equal(limit.status,429);assert.equal(limit.headers.get('retry-after'),'60');
});

test('reset emails use the existing asynchronous retry and idempotency pipeline and discard ciphertext after sending',async t=>{
 const f=fixture(t);await f.configure('resend');await f.begin();const token=f.tokenFrom(),id=f.queued().id;
 f.state.mailHandler=async()=>{throw new f.provider.EmailDeliveryError('Email API connection unavailable.',true);};await f.emails.runEmailJobs();assert.equal(f.queued().state,'retry');
 f.advance(60001);f.state.mailHandler=null;await f.emails.runEmailJobs();assert.equal(f.queued().state,'sent');assert.equal(f.state.mail.length,2);assert.equal(f.state.mail[0].message.id,id);assert.deepEqual(f.state.mail[0].message,f.state.mail[1].message);assert.equal(f.state.mail[1].message.html.includes(token),true);
 assert.equal(JSON.parse(f.queued().message_json).sensitive_encrypted,undefined);assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM email_deliveries').all()).includes(token),false);
});

test('expired queued links are suppressed and cannot be resent through delivery logs',async t=>{
 const f=fixture(t);await f.configure('resend');await f.begin();const id=f.queued().id;f.advance(15*60000);await f.emails.runEmailJobs();assert.equal(f.queued().state,'suppressed');assert.equal(f.state.mail.length,0);assert.equal(JSON.parse(f.queued().message_json).sensitive_encrypted,undefined);assert.throws(()=>f.emails.retryEmailDelivery(id),error=>error.status===409);
});

test('password policy and confirmation are validated without consuming a usable reset',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();
 assert.equal((await f.finish(token,'short')).status,400);assert.equal((await f.finish(token,newPassword,'Different confirmation!')).status,400);assert.equal(f.db.prepare('SELECT consumed_at FROM customer_password_resets').get().consumed_at,null);assert.equal((await f.finish(token)).status,200);
});

test('origin checks, bounded JSON and trusted public origin prevent CSRF and host-header reset link poisoning',async t=>{
 const f=fixture(t);await f.configure();assert.equal((await f.begin('buyer@example.test',{origin:'https://evil.test'})).status,403);
 const large=new NextRequest('https://shop.test/api/store/account/password-recovery',{method:'POST',headers:{'content-type':'application/json','x-printine-request':'1'},body:JSON.stringify({email:'x'.repeat(8192)})});assert.equal((await f.requestRoute.POST(large)).status,413);
 assert.equal((await f.requestRoute.POST(new NextRequest('https://shop.test/api/store/account/password-recovery',{method:'POST',headers:{'content-type':'application/json','x-printine-request':'1'},body:'bad'}))).status,400);
 await f.begin('buyer@example.test',{host:'evil.test'});const payload=JSON.parse(f.queued().message_json);const body=JSON.parse(f.load('lib/server/credential-crypto.ts').openCredentialSync(payload.sensitive_encrypted,'email-security/'+f.queued().id+'/password_reset'));assert.match(body.html,/https:\/\/store.example.test\/reset-password#token=/);assert.doesNotMatch(body.html,/evil.test/);
});

test('queue failures preserve the current password and previous usable reset link',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();f.advance(60001);
 f.db.exec("CREATE TRIGGER fail_recovery_email BEFORE INSERT ON email_deliveries WHEN NEW.template='password_reset' BEGIN SELECT RAISE(ABORT,'simulated queue failure'); END;");assert.equal((await f.begin()).status,503);assert.equal(f.recovery.inspectPasswordReset(token).customer_id,'buyer');assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,1);
});

test('security emails remain independent of order notification opt-outs and confirmation delivery cannot undo a reset',async t=>{
 const f=fixture(t);const cfg=await f.configure();await f.settings.saveEmailSettings({version:cfg.version,enabled:false,config:cfg.config},'owner');assert.equal(f.recovery.passwordRecoveryAvailable(),true);await f.begin();const token=f.tokenFrom();assert.equal((await f.finish(token)).status,200);
 f.state.mailHandler=async()=>{throw new f.provider.EmailDeliveryError('SMTP server rejected this delivery.');};await f.emails.runEmailJobs();assert.ok(f.auth.loginCustomer('buyer@example.test',newPassword));assert.equal(f.db.prepare("SELECT state FROM email_deliveries WHERE template='password_changed'").get().state,'failed');
});

test('queued recovery ciphertext participates in verified master-key rotation without changing its token',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();process.env.PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION='v2';process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY='d'.repeat(64);process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS=JSON.stringify({v1:'e'.repeat(64)});
 const migrated=await f.load('lib/server/credential-migration.ts').migrateStoredCredentials();assert.equal(migrated.migrated,2);delete process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS;assert.equal(f.tokenFrom(),token);await f.emails.runEmailJobs();assert.equal(f.queued().state,'sent');
});

test('password recovery preserves the existing policy against reusing the current password',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();assert.equal((await f.finish(token,oldPassword)).status,400);assert.equal(f.db.prepare('SELECT consumed_at FROM customer_password_resets').get().consumed_at,null);assert.equal((await f.finish(token)).status,200);
});

test('missing or corrupted encrypted email content fails closed before calling the provider',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const id=f.queued().id;f.db.prepare("UPDATE email_deliveries SET message_json=json_remove(message_json,'$.sensitive_encrypted') WHERE id=?").run(id);await f.emails.runEmailJobs();assert.equal(f.state.mail.length,0);assert.equal(f.queued().state,'failed');assert.equal(f.queued().last_error,'The encrypted email could not be read.');
});

test('expired hashes and rate buckets are pruned while delivery logs retain no usable recovery secret',async t=>{
 const f=fixture(t);await f.configure();await f.begin();const token=f.tokenFrom();f.advance(8*86400000);await f.begin('unknown@example.test');assert.equal(f.db.prepare('SELECT count(*) n FROM customer_password_resets').get().n,0);assert.equal(f.queued().state,'suppressed');assert.equal(JSON.parse(f.queued().message_json).sensitive_encrypted,undefined);assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM email_deliveries').all()).includes(token),false);
});
