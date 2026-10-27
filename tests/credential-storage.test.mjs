import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,randomBytes} from 'node:crypto';
import {securityFixture,password,session,secondSession,owner} from './helpers/payment-security.mjs';

function fixture(t){
 const f=securityFixture(t),crypto=f.load('lib/server/credential-crypto.ts'),bindings=f.load('lib/server/credential-bindings.ts');
 const before={...process.env};for(const name of bindings.CREDENTIAL_BINDINGS)if(name!=='PRINTINE_CREDENTIAL_ENCRYPTION_KEY')delete process.env[name];
 t.after(()=>{for(const name of bindings.CREDENTIAL_BINDINGS){if(before[name]===undefined)delete process.env[name];else process.env[name]=before[name];}});
 return {...f,crypto,bindings,migration:f.load('lib/server/credential-migration.ts'),reauth:f.load('lib/server/credential-reauth.ts')};
}
function legacy(value,key='f'.repeat(64)){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv),data=Buffer.concat([cipher.update(value),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');}
const denied=fn=>assert.rejects(fn,error=>error.status===503&&!error.message.includes('fixture-secret'));

test('Web Crypto AES-256-GCM envelopes use fresh 96-bit IVs, versioned keys and authenticated credential context',async t=>{
 const f=fixture(t),secret='fixture-secret-value-for-encryption',a=await f.crypto.sealCredential(secret,'integration/stripe/'),b=await f.crypto.sealCredential(secret,'integration/stripe/');
 assert.equal(JSON.parse(a).v,2);assert.equal(JSON.parse(a).kid,'v1');assert.equal(Buffer.from(JSON.parse(a).iv,'base64url').length,12);assert.notEqual(JSON.parse(a).iv,JSON.parse(b).iv);assert.equal(a.includes(secret),false);
 assert.equal(await f.crypto.openCredential(a,'integration/stripe/'),secret);assert.equal(f.crypto.openCredentialSync(a,'integration/stripe/'),secret);
 await denied(()=>f.crypto.openCredential(a,'integration/google/'));
 const changed=JSON.parse(a);changed.context='integration/google/';await denied(()=>f.crypto.openCredential(JSON.stringify(changed),'integration/google/'));
 changed.context='integration/stripe/';changed.ciphertext=changed.ciphertext.slice(0,-3)+'AAA';await denied(()=>f.crypto.openCredential(JSON.stringify(changed),'integration/stripe/'));
});

test('retained key versions decrypt old records and verified rotation removes the old-key dependency',async t=>{
 const f=fixture(t),old=await f.crypto.sealCredential('fixture-secret-for-rotation','rotation');
 process.env.PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION='v2';process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY='c'.repeat(64);process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS=JSON.stringify({v1:'f'.repeat(64)});
 assert.equal(await f.crypto.openCredential(old,'rotation'),'fixture-secret-for-rotation');assert.equal(f.crypto.credentialNeedsRotation(old),true);
 const replacement=await f.crypto.sealCredential(await f.crypto.openCredential(old,'rotation'),'rotation');assert.equal(JSON.parse(replacement).kid,'v2');
 delete process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS;await denied(()=>f.crypto.openCredential(old,'rotation'));assert.equal(await f.crypto.openCredential(replacement,'rotation'),'fixture-secret-for-rotation');
});

test('legacy ciphertext migrates only after successful verified encryption, with no plaintext outputs',async t=>{
 const f=fixture(t),secret='fixture-secret-printine-key';f.db.prepare('UPDATE printine_connection SET encrypted_key=? WHERE id=1').run(legacy(secret));
 const before=f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key;
 const preview=await f.migration.migrateStoredCredentials({dryRun:true});assert.equal(preview.prepared,1);assert.equal(preview.migrated,0);assert.equal(f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key,before);assert.equal(JSON.stringify(preview).includes(secret),false);
 const result=await f.migration.migrateStoredCredentials();assert.equal(result.migrated,1);const envelope=f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key;
 assert.equal(JSON.parse(envelope).context,'printine/app/workspace/development');assert.equal(await f.crypto.openCredential(envelope,'printine/app/workspace/development'),secret);
 assert.equal((await f.migration.migrateStoredCredentials()).migrated,0);
});

test('plaintext legacy configuration moves into an envelope; normal reads and saves cannot expose or erase it',async t=>{
 const f=fixture(t);f.db.exec('DELETE FROM printine_connection');const value='fixture-secret-google-client';
 f.db.prepare("INSERT INTO integration_settings VALUES('google',0,?,NULL,1,'owner')").run(JSON.stringify({clientId:'123.apps.googleusercontent.com',clientSecret:value}));
 const google=f.load('lib/server/google-auth.ts');assert.equal(JSON.stringify(google.googleSettingsStatus('https://shop.test')).includes(value),false);
 await assert.rejects(()=>google.saveGoogleSettings({enabled:false,clientId:'123.apps.googleusercontent.com'},'owner','https://shop.test'),error=>error.status===409);
 assert.equal(JSON.parse(f.db.prepare("SELECT config_json FROM integration_settings WHERE provider='google'").get().config_json).clientSecret,value);
 const report=await f.migration.migrateStoredCredentials();assert.equal(report.plaintextFields,1);const row=f.db.prepare("SELECT * FROM integration_settings WHERE provider='google'").get();assert.equal(JSON.parse(row.config_json).clientSecret,undefined);assert.equal(row.secrets_encrypted.includes(value),false);
 assert.equal(JSON.parse(await f.crypto.openCredential(row.secrets_encrypted,'integration/google/123.apps.googleusercontent.com')).clientSecret,value);assert.equal(JSON.stringify(google.googleSettingsStatus('https://shop.test')).includes(value),false);
});

test('an unreadable record or concurrent change prevents partial migration and preserves old values',async t=>{
 const f=fixture(t);f.db.prepare('UPDATE printine_connection SET encrypted_key=?').run(legacy('fixture-secret-good-key'));
 f.db.prepare("INSERT INTO integration_settings VALUES('stripe',0,'{}','unreadable',1,'owner')").run();const original=f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key;
 await denied(()=>f.migration.migrateStoredCredentials());assert.equal(f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key,original);
 f.db.exec('DELETE FROM integration_settings');const seal=f.crypto.sealCredential;t.mock.method(f.crypto,'sealCredential',async(...args)=>{const encrypted=await seal(...args);f.db.prepare('UPDATE printine_connection SET encrypted_key=?').run(legacy('fixture-secret-concurrent-key'));return encrypted;});
 await assert.rejects(()=>f.migration.migrateStoredCredentials(),error=>error.status===409);assert.notEqual(f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key,original);
});

test('Worker Secrets and Secrets Store bindings are read-only, request-scoped and never show full or short values',async t=>{
 const f=fixture(t),secret='fixture-secret-managed-key';let reads=0;
 await f.bindings.withCredentialBindings({PRINTINE_APP_API_KEY:{get:async()=>{reads++;return secret;}}},async()=>{assert.equal(f.bindings.deploymentSecret('PRINTINE_APP_API_KEY'),secret);const status=f.printine.connectionStatus();assert.equal(status.credentialSource,'worker');assert.equal(status.configured,true);assert.equal(status.connected,false);assert.equal(JSON.stringify(status).includes(secret),false);await assert.rejects(()=>f.printine.validateAndSaveConnection('fixture-secret-other-key'),error=>error.status===409);});
 assert.equal(reads,1);assert.equal(f.bindings.deploymentSecret('PRINTINE_APP_API_KEY'),undefined);assert.equal(f.bindings.maskedCredential('abc').includes('abc'),false);
 await denied(()=>f.bindings.withCredentialBindings({STRIPE_SECRET_KEY:{get:async()=>{throw Error(secret);}}},async()=>{}));
});

test('deployment-managed Stripe credentials override database values and cannot be replaced or removed by an admin save',async t=>{
 const f=fixture(t),integrations=f.load('lib/server/integrations.ts');
 process.env.STRIPE_SECRET_KEY='sk_test_fixtureManagedKey123456';process.env.STRIPE_WEBHOOK_SECRET='whsec_fixtureManagedWebhook123456';
 const stripe=f.load('lib/server/stripe.ts'),status=stripe.stripeSettingsStatus('https://shop.test');assert.equal(status.configured.secretKey,true);assert.equal(status.secretKeyHint,null);assert.equal(status.credentialSources.secretKey,'worker');assert.equal(JSON.stringify(status).includes(process.env.STRIPE_SECRET_KEY),false);
 await assert.rejects(()=>integrations.saveIntegration('stripe',{enabled:false,config:{},secrets:{},removeSecrets:['secretKey']},'owner'),error=>error.status===409);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM integration_settings').get().n,0);
});

test('credential mutations require password step-up bound to role, session, scope and one use without consuming payment TOTP',async t=>{
 const f=fixture(t),route=f.load('app/api/admin/settings/credentials/reauth/route.ts');
 const request=()=>f.request('settings/stripe',{enabled:false},session);const challenge=await f.reauth.guardCredentialMutation(request(),'stripe');assert.equal(challenge.status,403);assert.equal((await challenge.json()).code,'CREDENTIAL_REAUTH_REQUIRED');
 assert.equal((await route.POST(f.request('settings/credentials/reauth',{scope:'stripe',password:'wrong'}))).status,403);
 const proof=await route.POST(f.request('settings/credentials/reauth',{scope:'stripe',password}));assert.equal(proof.status,200);const token=(await proof.json()).authorization;
 const header={'x-printine-credential-authorization':token};assert.equal((await f.reauth.guardCredentialMutation(f.request('settings/email',{enabled:false},session,header),'email')).status,403);
 assert.equal((await f.reauth.guardCredentialMutation(f.request('settings/stripe',{enabled:false},secondSession,header),'stripe')).status,403);
 assert.equal(await f.reauth.guardCredentialMutation(f.request('settings/stripe',{enabled:false},session,header),'stripe'),null);
 assert.equal((await f.reauth.guardCredentialMutation(f.request('settings/stripe',{enabled:false},session,header),'stripe')).status,403);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM admin_credential_authorizations').all()).includes(token),false);assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM admin_security_events').all()).includes(password),false);
 const enrolled=await f.enroll();f.advance();
 const before=f.db.prepare('SELECT last_step FROM admin_payment_security WHERE user_id=?').get(owner.id).last_step;
 const challengeAfterEnrollment=await f.reauth.guardCredentialMutation(request(),'stripe');assert.equal((await challengeAfterEnrollment.json()).requiresTotp,false);
 const verified=await route.POST(f.request('settings/credentials/reauth',{scope:'google',password}));assert.equal(verified.status,200);
 assert.equal(f.db.prepare('SELECT last_step FROM admin_payment_security WHERE user_id=?').get(owner.id).last_step,before);
 assert.throws(()=>f.security.setPaymentProtection(owner,session,password,undefined,true,0),error=>error.status===403);
 assert.equal(f.security.setPaymentProtection(owner,session,password,f.code(enrolled.secret),true,0).status.protectionRequired,true);
 f.advance(181);const expired=(await verified.json()).authorization;assert.equal((await f.reauth.guardCredentialMutation(f.request('settings/google',{enabled:false},session,{'x-printine-credential-authorization':expired}),'google')).status,403);
});

test('D1 adapter stores encrypted envelopes, binds tenant identity and supports replacement, removal and key rotation',async t=>{
 const f=fixture(t),d1Module=f.load('lib/server/d1-credential-store.ts');
 const adapter={prepare(sql){let args=[];return {bind(...values){args=values;return this;},async first(){return f.db.prepare(sql).get(...args)??null;},async all(){return {results:f.db.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(f.db.prepare(sql).run(...args).changes)}};}};}};
 const a=new d1Module.D1CredentialStore(adapter,'store_a'),b=new d1Module.D1CredentialStore(adapter,'storeXa');
 await a.replace('stripe.secret','fixture-secret-first',0,{provider:'stripe'});await b.replace('stripe.secret','fixture-secret-other-tenant',0);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM secure_credentials').all()).includes('fixture-secret-first'),false);assert.equal((await a.read('stripe.secret')).secret,'fixture-secret-first');
 await assert.rejects(()=>a.replace('stripe.secret','fixture-secret-wrong-version',0),error=>error.status===409);await a.replace('stripe.secret','fixture-secret-second',1);
 process.env.PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION='v2';process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY='d'.repeat(64);process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS=JSON.stringify({v1:'f'.repeat(64)});
 assert.equal((await a.rotate()).rotated,1);assert.equal(JSON.parse(f.db.prepare("SELECT envelope FROM secure_credentials WHERE id='storeXa:stripe.secret'").get().envelope).kid,'v1');
 await a.remove('stripe.secret',3);assert.equal((await a.read('stripe.secret')).secret,null);await assert.rejects(()=>a.replace('stripe.secret','fixture-secret-stale-recreate',0),error=>error.status===409);await a.replace('stripe.secret','fixture-secret-third',4);
 assert.equal((await a.read('stripe.secret')).secret,'fixture-secret-third');
});

test('dynamic credentials replace and remove atomically without exposing saved values or partial updates',async t=>{
 const f=fixture(t),integrations=f.load('lib/server/integrations.ts');
 await integrations.saveIntegration('stripe',{enabled:false,config:{},secrets:{secretKey:'fixture-secret-first',webhookSecret:'fixture-secret-signing'}},'owner');
 const first=f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='stripe'").get().secrets_encrypted;
 await integrations.saveIntegration('stripe',{enabled:false,config:{},secrets:{secretKey:'fixture-secret-replacement'}},'owner');
 const second=f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='stripe'").get().secrets_encrypted;
 assert.notEqual(first,second);assert.equal(integrations.readIntegration('stripe').secrets.secretKey,'fixture-secret-replacement');assert.equal(integrations.readIntegration('stripe').secrets.webhookSecret,'fixture-secret-signing');
 const status=f.load('lib/server/stripe.ts').stripeSettingsStatus('https://shop.test');assert.equal(JSON.stringify(status).includes('fixture-secret'),false);
 await assert.rejects(()=>integrations.saveIntegration('stripe',{enabled:false,config:{},secrets:{secretKey:'fixture-secret-unused'},removeSecrets:['unsupported']},'owner'));
 assert.equal(f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='stripe'").get().secrets_encrypted,second);
 await integrations.saveIntegration('stripe',{enabled:false,config:{},secrets:{},removeSecrets:['secretKey','webhookSecret']},'owner');assert.equal(f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='stripe'").get().secrets_encrypted,null);
});

test('SMTP credentials authenticate their provider and delivery destination; short passwords remain masked',async t=>{
 const f=fixture(t),email=f.load('lib/server/email-settings.ts'),catalog=f.load('lib/email-notifications.ts'),config={...catalog.defaultEmailConfig(),smtpHost:'smtp.example.com'};
 const status=await email.saveEmailSettings({version:0,enabled:false,config,smtpUsername:'mailer@example.com',smtpPassword:'abc'},'owner');assert.equal(status.smtpPasswordHint,'••••••••');assert.equal(JSON.stringify(status).includes('"abc"'),false);
 const original=f.db.prepare('SELECT * FROM store_email_settings').get();
 await assert.rejects(()=>email.saveEmailSettings({version:1,enabled:false,config:{...config,smtpHost:'smtp.other.com'}},'owner'));
 assert.equal(f.db.prepare('SELECT secrets_encrypted FROM store_email_settings').get().secrets_encrypted,original.secrets_encrypted);
 f.db.prepare('UPDATE store_email_settings SET config_json=?').run(JSON.stringify({...config,smtpHost:'smtp.other.com'}));assert.throws(()=>email.storedEmailSettings(),error=>error.status===503&&!error.message.includes('abc'));
});

test('credential authorization rejects staff, untrusted origins, missing sessions and unauthorized storage migration',async t=>{
 const f=fixture(t),route=f.load('app/api/admin/settings/credentials/reauth/route.ts');
 for(const token of ['fixture-staff-session-token','invalid-session'])assert.notEqual((await route.POST(f.request('settings/credentials/reauth',{scope:'stripe',password},token))).status,200);
 assert.equal((await route.POST(f.request('settings/credentials/reauth',{scope:'storage',password},'fixture-admin-session-token'))).status,403);
 assert.equal((await route.POST(f.request('settings/credentials/reauth',{scope:'stripe',password},session,{origin:'https://evil.example'}))).status,403);
 assert.equal((await f.reauth.guardCredentialMutation(f.request('settings/stripe',{enabled:false},session,{origin:'https://evil.example'}),'stripe')).status,403);
 assert.equal(f.db.prepare('SELECT count(*) n FROM admin_credential_authorizations').get().n,0);
});

test('migration rejects ambiguous plaintext or invalid secret structures and preserves every original record',async t=>{
 const f=fixture(t);f.db.prepare('UPDATE printine_connection SET encrypted_key=?').run(legacy('fixture-secret-preserved'));
 for(const invalid of ['[]','null','{"unknown":"fixture-secret-bad"}']){
  f.db.prepare("INSERT INTO integration_settings VALUES('stripe',0,'{}',?,1,'owner') ON CONFLICT(provider) DO UPDATE SET secrets_encrypted=excluded.secrets_encrypted").run(invalid);
  const before=f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key;
  await denied(()=>f.migration.migrateStoredCredentials());assert.equal(f.db.prepare('SELECT encrypted_key FROM printine_connection').get().encrypted_key,before);
 }
});

test('the shared admin route guard normalizes trailing slashes and never bypasses credential step-up',async t=>{
 const f=fixture(t),admin=f.load('lib/server/admin-route.ts');let mutations=0;
 const handler=admin.adminRoute(()=>{mutations++;return Response.json({ok:true});});
 for(const suffix of ['','/']){
  const blocked=await handler(f.request('settings/stripe'+suffix,{enabled:false}));assert.equal(blocked.status,403);assert.equal((await blocked.json()).code,'CREDENTIAL_REAUTH_REQUIRED');
 }
 assert.equal(mutations,0);
});

 test('settings password approval does not authorize payments, weaken recovery or bypass throttling',async t=>{
 const f=fixture(t),route=f.load('app/api/admin/settings/credentials/reauth/route.ts'),enrolled=await f.protect();
 const approval=await route.POST(f.request('settings/credentials/reauth',{scope:'turnstile',password}));assert.equal(approval.status,200);
 assert.equal(f.db.prepare('SELECT COUNT(*) n FROM admin_payment_authorizations').get().n,0);
 assert.throws(()=>f.security.verifyCredentialChange(owner,session,password,undefined),error=>error.status===403);
 assert.throws(()=>f.security.setPaymentProtection(owner,session,password,undefined,false,1),error=>error.status===403);
 assert.equal(f.security.paymentSecurityStatus(owner).protectionRequired,true);
 const secondApproval=await route.POST(f.request('settings/credentials/reauth',{scope:'turnstile',password}));assert.equal(secondApproval.status,200);
 assert.equal(f.db.prepare('SELECT failures FROM admin_security_attempts WHERE user_id=?').get(owner.id).failures,2);
 for(let index=0;index<3;index++)assert.equal((await route.POST(f.request('settings/credentials/reauth',{scope:'turnstile',password:'wrong'}))).status,403);
 assert.equal((await route.POST(f.request('settings/credentials/reauth',{scope:'turnstile',password}))).status,429);
 assert.equal(f.security.paymentSecurityStatus(owner).authenticatorEnabled,true);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM admin_security_events').all()).includes(enrolled.secret),false);
});
