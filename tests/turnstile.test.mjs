import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {NextRequest} from 'next/server.js';
import {securityFixture,owner,password,session} from './helpers/payment-security.mjs';
const siteKey='0x4AAAAAAASyntheticPublicWidget',secretKey='0xSyntheticTurnstilePrivateKey123456789',recoveryKey='fixture-operator-recovery-key-'+ '7'.repeat(40);
function fixture(t){
 const f=securityFixture(t),bindings=f.load('lib/server/credential-bindings.ts');const before={};for(const key of ['STORE_PUBLIC_ORIGIN',...bindings.CREDENTIAL_BINDINGS]){before[key]=process.env[key];if(key!=='PRINTINE_CREDENTIAL_ENCRYPTION_KEY')delete process.env[key];}process.env.STORE_PUBLIC_ORIGIN='https://shop.test';process.env.PRINTINE_TURNSTILE_ENVIRONMENT='development';process.env.TURNSTILE_ADMIN_RECOVERY_KEY=recoveryKey;
 t.after(()=>{for(const [key,value] of Object.entries(before)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
 const turnstile=f.load('lib/server/turnstile.ts'),crypto=f.load('lib/server/credential-crypto.ts'),api=f.load('app/api/admin/settings/turnstile/route.ts'),reauth=f.load('lib/server/credential-reauth.ts'),state={calls:[],handler:null};
 t.mock.method(globalThis,'fetch',async(url,options)=>{state.calls.push({url,options});if(state.handler)return state.handler(url,options);return Response.json({success:true,hostname:'shop.test',action:'settings_test',challenge_ts:new Date(Date.now()).toISOString()});});
 const request=(path,body,method=body===undefined?'GET':'POST',token=session,headers={})=>new NextRequest('https://shop.test'+(path.startsWith('/')?path:'/api/admin/'+path),{method,headers:{cookie:'printine_admin_session='+token,origin:'https://shop.test','content-type':'application/json','x-printine-request':'1','cf-connecting-ip':'203.0.113.9',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const admin=(body,method='POST',headers={})=>request('/api/admin/settings/turnstile',body,method,session,headers);
 function settings(extra={}){return {version:turnstile.turnstileSettings().version,enabled:true,siteKey,secretKey,protections:{customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:true},...extra};}
 async function proof(input=settings(),actor=owner,token=session){return turnstile.testTurnstileConfiguration(request('/api/admin/settings/turnstile',{},'POST',token),{action:'test',version:input.version,siteKey:input.siteKey,...(input.secretKey?{secretKey:input.secretKey}:{}),turnstileToken:'test-token-'+randomUUID()},actor);}
 async function enable(extra={}){const input=settings(extra),verified=await proof(input);return turnstile.saveTurnstileSettings(admin({}),{...input,validation:verified.validation},owner);}
 const verify=(body,action='customer_login')=>turnstile.enforceTurnstile(request('/api/store/account/login',body),body,action);
 const succeed=(action='customer_login',extras={})=>{state.handler=async()=>Response.json({success:true,hostname:'shop.test',action,challenge_ts:new Date(Date.now()).toISOString(),...extras});};
 async function grant(){const auth=f.load('app/api/admin/settings/credentials/reauth/route.ts');const response=await auth.POST(f.request('settings/credentials/reauth',{scope:'turnstile',password}));assert.equal(response.status,200);return {'x-printine-credential-authorization':(await response.json()).authorization};}
 return {...f,module:turnstile,crypto,api,reauth,state,request,admin,settings,proof,enable,verify,succeed,grant};
}

test('disabled defaults preserve auth with no Siteverify call and public config contains no secret',async t=>{
 const f=fixture(t);assert.equal(f.module.turnstileSettings().enabled,false);await f.verify({});assert.deepEqual(f.state.calls,[]);
 assert.deepEqual(f.module.publicTurnstileConfig('customer_login'),{required:false,action:'customer_login',environment:'development',mode:'managed'});
});

test('activation needs a fresh matching test; tests are single-use and bind owner session, version and exact keys',async t=>{
 const f=fixture(t),input=f.settings();await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),input,owner),error=>error.status===409);assert.equal(f.module.turnstileSettings().enabled,false);
 const verified=await f.proof(input);assert.equal(f.module.turnstileSettings().enabled,false);await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),{...input,secretKey:secretKey+'different',validation:verified.validation},owner),error=>error.status===409);
 const saved=await f.module.saveTurnstileSettings(f.admin({}),{...input,validation:verified.validation},owner);assert.equal(saved.enabled,true);assert.ok(saved.validatedAt);
 await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),{...input,validation:verified.validation},owner),error=>error.status===409);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM turnstile_settings').all()).includes(secretKey),false);assert.equal(JSON.stringify(saved).includes(secretKey),false);assert.equal(f.module.publicTurnstileConfig('customer_login').siteKey,siteKey);
});

test('valid requests check hostname, action and fresh timestamps; missing, expired, invalid and replayed tokens fail closed',async t=>{
 const f=fixture(t);await f.enable();f.succeed();await assert.rejects(()=>f.verify({}),error=>error.status===403);
 const token='valid-token-'+randomUUID();await f.verify({turnstileToken:token});await assert.rejects(()=>f.verify({turnstileToken:token}),error=>error.status===403);
 for(const extra of [{hostname:'evil.test'},{action:'admin_login'},{challenge_ts:new Date(Date.now()-300000).toISOString()},{challenge_ts:new Date(Date.now()+60000).toISOString()},{success:false}]){f.succeed('customer_login',extra);await assert.rejects(()=>f.verify({turnstileToken:randomUUID()}),error=>error.status===403);}
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM turnstile_used_tokens').all()).includes(token),false);
});

test('network, invalid JSON, unexpected response and HTTP failures are sanitized and never bypass protection',async t=>{
 const f=fixture(t);await f.enable();for(const handler of [async()=>{throw Error(secretKey);},async()=>new Response('bad'),async()=>Response.json(null),async()=>Response.json({success:true},{status:503})]){f.state.handler=handler;await assert.rejects(()=>f.verify({turnstileToken:randomUUID()}),error=>error.status===503&&!error.message.includes(secretKey));}
 const response=f.module.turnstileFailure(Error(secretKey));assert.equal(response.status,503);assert.equal((await response.text()).includes(secretKey),false);
});

test('concurrent token replay sends at most one Siteverify request and rejects settings changes during verification',async t=>{
 const f=fixture(t);await f.enable();let finish;f.state.calls=[];f.state.handler=()=>new Promise(resolve=>{finish=resolve;});const token=randomUUID(),first=f.verify({turnstileToken:token});await new Promise(resolve=>setImmediate(resolve));await assert.rejects(()=>f.verify({turnstileToken:token}));assert.equal(f.state.calls.length,1);
 finish(Response.json({success:true,hostname:'shop.test',action:'customer_login',challenge_ts:new Date(Date.now()).toISOString()}));await first;
 f.state.handler=async()=>{f.db.exec("UPDATE turnstile_settings SET version=version+1 WHERE environment='development'");return Response.json({success:true,hostname:'shop.test',action:'customer_login',challenge_ts:new Date(Date.now()).toISOString()});};await assert.rejects(()=>f.verify({turnstileToken:randomUUID()}),error=>error.status===409);
});

test('development and production rows are independent, production rejects dummy keys and deployment keys never reach responses',async t=>{
 const f=fixture(t);await f.enable();process.env.PRINTINE_TURNSTILE_ENVIRONMENT='production';assert.equal(f.module.turnstileSettings().enabled,false);await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),f.settings({siteKey:'1x00000000000000000000AA'}),owner),error=>error.status===400);
 process.env.TURNSTILE_SECRET_KEY=secretKey;const status=f.module.turnstileSettings();assert.equal(status.secretSource,'worker');assert.equal(status.secretHint,null);assert.equal(JSON.stringify(status).includes(secretKey),false);
 await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),f.settings(),owner),error=>error.status===409);
 delete process.env.TURNSTILE_SECRET_KEY;process.env.PRINTINE_TURNSTILE_ENVIRONMENT='development';assert.equal(f.module.turnstileSettings().enabled,true);
});

test('HTTP settings require owner/admin, same-origin and one-use password reauthentication for security changes',async t=>{
 const f=fixture(t),input=f.settings({enabled:false});assert.equal((await f.api.PUT(f.admin(input,'PUT'))).status,403);
 const headers=await f.grant();const response=await f.api.PUT(f.admin(input,'PUT',headers));assert.equal(response.status,200);assert.equal((await f.api.PUT(f.admin({...input,version:1},'PUT',headers))).status,403);
 assert.equal((await f.api.GET(f.request('/api/admin/settings/turnstile',undefined,'GET','fixture-staff-session-token'))).status,403);
 assert.equal((await f.api.PUT(f.admin({...input,version:1},'PUT',{origin:'https://evil.test'}))).status,403);
});

test('admin protection requires an unused operator key; recovery requires owner password and consumes the key without creating a session',async t=>{
 const f=fixture(t);delete process.env.TURNSTILE_ADMIN_RECOVERY_KEY;const input=f.settings(),proof=await f.proof(input);await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),{...input,validation:proof.validation},owner),error=>error.status===409);
 process.env.TURNSTILE_ADMIN_RECOVERY_KEY=recoveryKey;await f.enable();const sessions=f.db.prepare('SELECT count(*) n FROM admin_sessions').get().n,route=f.load('app/api/admin/auth/turnstile-recovery/route.ts');
 for(const body of [{email:'owner@test.invalid',password,recoveryKey:'wrong'},{email:'owner@test.invalid',password:'wrong',recoveryKey},{email:'admin@test.invalid',password,recoveryKey}])assert.notEqual((await route.POST(f.request('/api/admin/auth/turnstile-recovery',body))).status,200);
 const response=await route.POST(f.request('/api/admin/auth/turnstile-recovery',{email:'owner@test.invalid',password,recoveryKey}));assert.equal(response.status,200);assert.equal(response.headers.get('set-cookie'),null);assert.equal(f.db.prepare('SELECT count(*) n FROM admin_sessions').get().n,sessions);
 assert.equal(f.module.publicTurnstileConfig('admin_login').required,false);assert.equal(f.module.publicTurnstileConfig('customer_login').required,true);assert.equal(f.module.turnstileSettings().recoveryReady,false);
 assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM turnstile_recovery_consumptions').all()).includes(recoveryKey),false);assert.equal((await route.POST(f.request('/api/admin/auth/turnstile-recovery',{email:'owner@test.invalid',password,recoveryKey}))).status,503);
 process.env.TURNSTILE_ADMIN_RECOVERY_KEY=recoveryKey+'rotated';const renewed=f.settings({secretKey:undefined});await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),renewed,owner),error=>error.status===409);const validation=await f.proof(renewed);await f.module.saveTurnstileSettings(f.admin({}),{...renewed,validation:validation.validation},owner);assert.equal(f.module.publicTurnstileConfig('admin_login').required,true);
});

test('operator recovery still requires an enrolled TOTP and leaves payment protection intact',async t=>{
 const f=fixture(t),factor=await f.protect();await f.enable();const recovery=f.load('app/api/admin/auth/turnstile-recovery/route.ts'),body={email:'owner@test.invalid',password,recoveryKey};
 assert.equal((await recovery.POST(f.request('/api/admin/auth/turnstile-recovery',body))).status,403);
 const response=await recovery.POST(f.request('/api/admin/auth/turnstile-recovery',{...body,code:f.code(factor.secret)}));assert.equal(response.status,200);assert.equal(f.security.paymentProtectionStatus(owner).required,true);assert.equal(f.security.paymentProtectionStatus(owner).enrolled,true);
});

test('independent toggles protect authentication endpoints, including native login and OAuth entry, without guarding ordinary authenticated APIs',async t=>{
 const f=fixture(t);await f.enable();
 const hash=f.load('lib/server/password.ts').hashPassword(password);f.db.prepare("INSERT INTO customers(id,first_name,last_name,email,password_hash,created_at,updated_at) VALUES('buyer','Buyer','Test','buyer@example.test',?,1,1)").run(hash);
 for(const path of ['app/api/store/account/login/route.ts','app/api/store/auth/token/route.ts']){const route=f.load(path),response=await route.POST(f.request('unused',{email:'buyer@example.test',password}));assert.equal(response.status,403);}
 const registration=f.load('app/api/store/account/register/route.ts');assert.equal((await registration.POST(f.request('unused',{email:'new@example.test',password,firstName:'New',lastName:'Buyer'}))).status,403);
 const admin=f.load('app/api/admin/auth/login/route.ts');assert.equal((await admin.POST(f.request('unused',{email:'owner@test.invalid',password}))).status,403);
 const google=f.load('app/api/store/account/google/start/route.ts');assert.equal((await google.GET(f.request('unused',undefined))).status,403);
 const forgotten=f.load('app/api/store/account/password-recovery/route.ts');assert.equal((await forgotten.POST(f.request('unused',{email:'buyer@example.test'}))).status,403);
 const check=f.load('app/api/admin/me/route.ts');assert.equal((await check.GET(f.request('me',undefined))).status,200);
});

test('key replacement keeps old configuration until tested and saves fresh ciphertext; encrypted secrets participate in rotation',async t=>{
 const f=fixture(t);await f.enable();const original=f.db.prepare("SELECT * FROM turnstile_settings WHERE environment='development'").get(),input=f.settings({secretKey:secretKey+'replacement'});await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),input,owner));assert.equal(f.db.prepare("SELECT secret_encrypted FROM turnstile_settings WHERE environment='development'").get().secret_encrypted,original.secret_encrypted);
 const proof=await f.proof(input);await f.module.saveTurnstileSettings(f.admin({}),{...input,validation:proof.validation},owner);const changed=f.db.prepare("SELECT secret_encrypted FROM turnstile_settings WHERE environment='development'").get().secret_encrypted;assert.notEqual(changed,original.secret_encrypted);
 f.db.exec('DELETE FROM printine_connection');process.env.PRINTINE_CREDENTIAL_ACTIVE_KEY_VERSION='v2';process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS=JSON.stringify({v1:'f'.repeat(64)});process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY='e'.repeat(64);assert.equal((await f.load('lib/server/credential-migration.ts').migrateStoredCredentials()).migrated,1);delete process.env.PRINTINE_CREDENTIAL_PREVIOUS_KEYS;assert.equal(f.module.turnstileSettings().configured,true);
});

test('successful protected customer, native, registration and admin requests still use their original authentication and sessions',async t=>{
 const f=fixture(t);await f.enable();f.state.handler=async(_url,options)=>{const body=JSON.parse(options.body);return Response.json({success:true,hostname:'shop.test',action:body.response.split('.')[0],challenge_ts:new Date(Date.now()).toISOString()});};
 const hash=f.load('lib/server/password.ts').hashPassword(password);f.db.prepare("INSERT INTO customers(id,first_name,last_name,email,password_hash,created_at,updated_at) VALUES('buyer','Buyer','Test','buyer@example.test',?,1,1)").run(hash);
 for(const path of ['app/api/store/account/login/route.ts','app/api/store/auth/token/route.ts']){const route=f.load(path);const response=await route.POST(f.request('unused',{email:'buyer@example.test',password,turnstileToken:'customer_login.'+randomUUID()}));assert.equal(response.status,200);}
 const registration=f.load('app/api/store/account/register/route.ts');assert.equal((await registration.POST(f.request('unused',{email:'new@example.test',password,firstName:'New',lastName:'Buyer',turnstileToken:'customer_registration.'+randomUUID()}))).status,201);
 const admin=f.load('app/api/admin/auth/login/route.ts');assert.equal((await admin.POST(f.request('unused',{email:'owner@test.invalid',password,turnstileToken:'admin_login.'+randomUUID()}))).status,200);
 const googleSettings=f.load('lib/server/google-auth.ts');await googleSettings.saveGoogleSettings({enabled:true,clientId:'123.apps.googleusercontent.com',clientSecret:'synthetic-oauth-client-secret'},owner.id,'https://shop.test');const google=f.load('app/api/store/account/google/start/route.ts');const googleResponse=await google.POST(f.request('unused',{returnTo:'/account',turnstileToken:'customer_google.'+randomUUID()}));assert.equal(googleResponse.status,200);assert.equal(new URL((await googleResponse.json()).url).origin,'https://accounts.google.com');assert.match(googleResponse.headers.get('set-cookie'),/printine_google_oauth=/);
 const forgot=f.load('app/api/store/account/password-recovery/route.ts');const forgotResponse=await forgot.POST(f.request('unused',{email:'buyer@example.test',turnstileToken:'forgot_password.'+randomUUID()}));assert.equal(forgotResponse.status,503);assert.match((await forgotResponse.json()).error,/Password recovery is currently unavailable/);
 const login=f.load('app/api/store/account/login/route.ts');assert.equal((await login.POST(f.request('unused',{email:'buyer@example.test',password:'incorrect',turnstileToken:'customer_login.'+randomUUID()}))).status,401);
 assert.equal(f.db.prepare("SELECT failures FROM customer_login_attempts WHERE email='buyer@example.test'").get().failures,1);
});

test('individual protection flags and explicit disable preserve the other gates and do not require tokens on disabled actions',async t=>{
 const f=fixture(t);await f.enable({protections:{customerLogin:false,customerRegistration:true,forgotPassword:false,adminLogin:false}});await f.verify({});assert.equal(f.module.publicTurnstileConfig('customer_google').required,true);await assert.rejects(()=>f.verify({},'customer_registration'));
 await f.module.saveTurnstileSettings(f.admin({}),f.settings({enabled:false,secretKey:undefined}),owner);await f.verify({},'customer_registration');assert.equal(f.module.publicTurnstileConfig('customer_google').required,false);
});

test('test authorization expires and cannot activate protection from another admin session',async t=>{
 const f=fixture(t),input=f.settings(),proof=await f.proof(input);
 const other=f.request('/api/admin/settings/turnstile',{},'PUT','fixture-second-owner-session-token');await assert.rejects(()=>f.module.saveTurnstileSettings(other,{...input,validation:proof.validation},owner),error=>error.status===409);
 f.advance(601);await assert.rejects(()=>f.module.saveTurnstileSettings(f.admin({}),{...input,validation:proof.validation},owner),error=>error.status===409);assert.equal(f.module.turnstileSettings().enabled,false);
});

test('test-and-save uses one credential approval and a fresh Siteverify proof, then survives an independent status read',async t=>{
 const f=fixture(t),initial=f.module.turnstileSettings();assert.equal(initial.effective,false);assert.equal(initial.savedAt,null);
 const body={...f.settings({protections:{customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false}}),action:'test_and_save',turnstileToken:'one-step-'+randomUUID()};
 assert.equal((await f.api.POST(f.admin(body))).status,403);assert.equal(f.state.calls.length,0);
 const headers=await f.grant(),response=await f.api.POST(f.admin(body,'POST',headers));assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.effective,true);assert.ok(result.savedAt);assert.equal(result.version,1);assert.equal(JSON.stringify(result).includes(secretKey),false);assert.equal(f.state.calls.length,1);
 const read=await f.api.GET(f.admin(undefined,'GET'));assert.equal(read.status,200);const persisted=await read.json();assert.equal(persisted.effective,true);assert.equal(persisted.savedAt,result.savedAt);assert.equal(persisted.version,1);
 assert.equal(f.module.publicTurnstileConfig('customer_login').required,true);assert.equal(f.module.publicTurnstileConfig('admin_login').required,false);
 assert.equal((await f.api.POST(f.admin(body,'POST',headers))).status,403,'the step-up grant cannot be replayed');
});

test('failed one-step validation preserves the last stored configuration and never reports effective protection',async t=>{
 const f=fixture(t);await f.module.saveTurnstileSettings(f.admin({}),f.settings({enabled:false,protections:{customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false}}),owner);
 const before=f.db.prepare('SELECT * FROM turnstile_settings').get();assert.equal(f.module.turnstileSettings().effective,false);assert.ok(f.module.turnstileSettings().savedAt);
 f.state.handler=async()=>Response.json({success:false});
 const body={...f.settings({secretKey:secretKey+'replacement',protections:{customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false}}),action:'test_and_save',turnstileToken:randomUUID()};
 const response=await f.api.POST(f.admin(body,'POST',await f.grant()));assert.equal(response.status,403);assert.deepEqual(f.db.prepare('SELECT * FROM turnstile_settings').get(),before);
 assert.equal(f.module.turnstileSettings().effective,false);assert.equal(f.module.publicTurnstileConfig('customer_login').required,false);
});

test('effective status follows hostname and secret validity instead of only the enabled checkbox',async t=>{
 const f=fixture(t);await f.enable({protections:{customerLogin:true,customerRegistration:false,forgotPassword:false,adminLogin:false}});
 assert.equal(f.module.turnstileSettings().effective,true);
 process.env.STORE_PUBLIC_ORIGIN='https://different-shop.test';const status=f.module.turnstileSettings();assert.equal(status.enabled,true);assert.equal(status.effective,false);assert.equal(status.validatedAt,null);assert.throws(()=>f.module.publicTurnstileConfig('customer_login'),e=>e.status===503);
});
