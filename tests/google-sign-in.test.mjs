import test from 'node:test';
import {credentialGrantHeaders} from './helpers/credential-grants.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {dirname,resolve} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {NextRequest} from 'next/server.js';
import ts from 'typescript';

process.env.PRINTINE_CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const CLIENT_ID='123-test.apps.googleusercontent.com',SECRET='GOCSPX-test-secret-value';
const hash=value=>createHash('sha256').update(value).digest('hex');

function fixture(t) {
 const db=new DatabaseSync(':memory:');db.exec(readFileSync('db/schema.sql','utf8'));t.after(()=>db.close());
 for(const role of ['owner','staff']) {
  db.prepare('INSERT INTO admin_users(id,name,email,password_hash,role,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(role,role,role+'@test.invalid','unused',role,'active',1,1);
  db.prepare('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)').run(hash(role),role,1,Math.floor(Date.now()/1000)+3600);
 }
 const modules=new Map();
 function load(file) {
  if(modules.has(file))return modules.get(file).exports;
  const mod=new Module(file);modules.set(file,mod);const require=createRequire(file);
  mod.require=id=>{
   if(!id.startsWith('@/')&&!id.startsWith('.'))return require(id);
   const path=id.startsWith('@/')?resolve(id.slice(2)+'.ts'):resolve(dirname(file),id+'.ts');
   if(path===resolve('lib/server/db.ts'))return {getDb:()=>db,databasePath:()=>':memory:'};
   return load(path);
  };
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file);
  return mod.exports;
 }
 const settings=load(resolve('app/api/admin/settings/google/route.ts'));
 const start=load(resolve('app/api/store/account/google/start/route.ts'));
 const callback=load(resolve('app/api/store/account/google/callback/route.ts'));
 const providers=load(resolve('app/api/store/account/providers/route.ts'));
 const password=load(resolve('app/api/store/account/password/route.ts'));
 const admin=(role,body)=>new NextRequest('https://shop.test/api/admin/settings/google',{method:body?'PUT':'GET',
  headers:{...(body?credentialGrantHeaders(db,role,'google'):{}),...(role?{cookie:'printine_admin_session='+role}:{}),'content-type':'application/json','x-printine-request':'1',origin:'https://shop.test'},...(body?{body:JSON.stringify(body)}:{})});
 return {db,settings,start,callback,providers,password,admin};
}

async function configure(f) {
 const response=await f.settings.PUT(f.admin('owner',{enabled:true,clientId:CLIENT_ID,clientSecret:SECRET}));
 assert.equal(response.status,200);
}

async function begin(f,returnTo='/checkout') {
 const response=await f.start.GET(new NextRequest(`https://shop.test/api/store/account/google/start?returnTo=${encodeURIComponent(returnTo)}`));
 assert.equal(response.status,302);
 const url=new URL(response.headers.get('location'));
 const cookie=response.cookies.get('printine_google_oauth').value;
 return {url,cookie,state:url.searchParams.get('state'),nonce:url.searchParams.get('nonce')};
}

function idToken(claims) {
 const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 return `${part({alg:'RS256'})}.${part(claims)}.signature`;
}

function mockGoogle(t,claims,check=()=>{}) {
 const original=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  assert.equal(String(url),'https://oauth2.googleapis.com/token');
  check(new URLSearchParams(init.body));
  return Response.json({id_token:idToken(claims)});
 };
 t.after(()=>{globalThis.fetch=original;});
}

async function finish(f,flow,{state=flow.state,cookie=flow.cookie}={}) {
 return f.callback.GET(new NextRequest(`https://shop.test/api/store/account/google/callback?code=abc&state=${state}`,{headers:{cookie:`printine_google_oauth=${cookie}`}}));
}

const claims=(flow,extra={})=>({iss:'https://accounts.google.com',aud:CLIENT_ID,exp:Math.floor(Date.now()/1000)+300,nonce:flow.nonce,sub:'google-sub-1',email:'Ada@Example.com',email_verified:true,given_name:'Ada',family_name:'Lovelace',...extra});

test('admin settings require owner/admin, encrypt the client secret, and gate the public provider flag',async t=>{
 const f=fixture(t);
 assert.deepEqual(await f.providers.GET().json(),{google:false});
 assert.equal((await f.settings.PUT(f.admin('staff',{enabled:true,clientId:CLIENT_ID,clientSecret:SECRET}))).status,403);
 assert.equal((await f.settings.PUT(f.admin('owner',{enabled:true,clientId:CLIENT_ID}))).status,400);
 assert.equal((await f.settings.PUT(f.admin('owner',{enabled:false,clientId:'not-a-client-id'}))).status,400);
 await configure(f);
 const status=await f.settings.GET(f.admin('staff')).json();
 assert.equal(status.clientSecretHint,'••••alue');
 assert.equal(status.redirectUri.endsWith('/api/store/account/google/callback'),true);
 const stored=f.db.prepare("SELECT secrets_encrypted FROM integration_settings WHERE provider='google'").get().secrets_encrypted;
 assert.equal(stored.includes(SECRET),false);
 assert.deepEqual(await f.providers.GET().json(),{google:true});
 assert.equal((await f.settings.PUT(f.admin('owner',{enabled:true,clientId:CLIENT_ID}))).status,200,'blank secret keeps the saved one');
});

test('start uses PKCE and callback creates a passwordless customer with a session',async t=>{
 const f=fixture(t);await configure(f);
 const flow=await begin(f);
 assert.equal(flow.url.searchParams.get('client_id'),CLIENT_ID);
 assert.equal(flow.url.searchParams.get('code_challenge_method'),'S256');
 mockGoogle(t,claims(flow),body=>{assert.equal(body.get('client_secret'),SECRET);assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),flow.url.searchParams.get('code_challenge'));});
 const response=await finish(f,flow);
 assert.equal(response.status,303);
 assert.equal(new URL(response.headers.get('location')).pathname,'/checkout');
 assert.ok(response.cookies.get('printine_customer_session').value);
 const customer=f.db.prepare("SELECT * FROM customers WHERE email='ada@example.com'").get();
 assert.equal(customer.password_hash,null);assert.equal(customer.first_name,'Ada');
 assert.equal(f.db.prepare('SELECT customer_id FROM customer_identities WHERE subject=?').get('google-sub-1').customer_id,customer.id);
});

test('linking a verified Google email removes the unverified password and its sessions',async t=>{
 const f=fixture(t);await configure(f);
 f.db.prepare("INSERT INTO customers(id,first_name,last_name,email,password_hash,created_at,updated_at) VALUES('c1','A','B','ada@example.com','scrypt:x:y',1,1)").run();
 f.db.prepare("INSERT INTO customer_sessions(token_hash,customer_id,created_at,expires_at) VALUES('old','c1',1,?)").run(Math.floor(Date.now()/1000)+3600);
 const flow=await begin(f,'/account');mockGoogle(t,claims(flow));
 const response=await finish(f,flow);
 assert.equal(new URL(response.headers.get('location')).searchParams.get('google'),'password_removed');
 assert.equal(f.db.prepare("SELECT password_hash FROM customers WHERE id='c1'").get().password_hash,null);
 assert.equal(f.db.prepare("SELECT 1 FROM customer_sessions WHERE token_hash='old'").get(),undefined);
 assert.equal(f.db.prepare("SELECT customer_id FROM customer_identities WHERE subject='google-sub-1'").get().customer_id,'c1');
 const token=response.cookies.get('printine_customer_session').value;
 const set=await f.password.POST(new NextRequest('https://shop.test/api/store/account/password',{method:'POST',headers:{cookie:`printine_customer_session=${token}`,'content-type':'application/json','x-printine-request':'1'},body:JSON.stringify({newPassword:'a brand new password'})}));
 assert.equal(set.status,200,'Google-only account can set a password without a current one');
});

test('callback rejects tampered state, unverified email, wrong nonce and disabled accounts',async t=>{
 const f=fixture(t);await configure(f);
 const location=response=>new URL(response.headers.get('location')).searchParams.get('auth_error');
 let flow=await begin(f);
 assert.equal(location(await finish(f,flow,{state:'tampered'})),'state');
 assert.equal(location(await finish(f,flow,{cookie:'garbage'})),'state');
 mockGoogle(t,claims(flow,{email_verified:false}));
 assert.equal(location(await finish(f,flow)),'email');
 flow=await begin(f);mockGoogle(t,claims(flow,{nonce:'other'}));
 assert.equal(location(await finish(f,flow)),'exchange');
 f.db.prepare("INSERT INTO customers(id,first_name,last_name,email,status,created_at,updated_at) VALUES('c2','A','B','ada@example.com','disabled',1,1)").run();
 flow=await begin(f);mockGoogle(t,claims(flow));
 assert.equal(location(await finish(f,flow)),'disabled');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM customer_identities').get().n,0);
});

test('open redirects are reduced to the account page',async t=>{
 const f=fixture(t);await configure(f);
 for(const target of ['//evil.test','https://evil.test','/\\evil.test']) {
  const flow=await begin(f,target);mockGoogle(t,claims(flow));
  const location=new URL((await finish(f,flow)).headers.get('location'));
  assert.equal(location.origin,'https://shop.test');assert.equal(location.pathname,'/account');
 }
});
