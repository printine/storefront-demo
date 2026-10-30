import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire, Module} from 'node:module';
import {resolve} from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, mocks = {}) {
  const file = resolve(path), mod = new Module(file), req = createRequire(file);
  mod.require = id => id in mocks ? mocks[id] : req(id);
  mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText, file);
  return mod.exports;
}
const renderer = load('lib/server/app-turnstile-page.ts');
const state = 'a'.repeat(32);
const config = {required:true,action:'customer_registration',siteKey:'0x4AAAAAAASyntheticPublicWidget',mode:'managed',environment:'production'};
function fixture({enabled = true, unavailable = false} = {}) {
  const actions = [];
  class TurnstileError extends Error {constructor(message, status = 403) {super(message);this.status=status;}}
  const route = load('app/api/turnstile/app/route.ts', {
    '@/lib/server/app-turnstile-page':renderer,
    '@/lib/server/turnstile':{
      TurnstileError,
      publicTurnstileConfig(action) {actions.push(action);if(unavailable)throw new TurnstileError('unavailable',503);return {...config,required:enabled,action};},
      turnstileFailure(error) {return Response.json({error:error.message},{status:error.status});},
    },
  });
  return {actions, get: query => route.GET({nextUrl:new URL('https://demo.printine.dev/api/turnstile/app?'+query)})};
}
async function widget(t, {chinese = false} = {}) {
  const result = renderer.appTurnstilePage(config, state, chinese), html = await result.text();
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
  const sent = [], external = [], status = {textContent:''};let options, timer, cleared = 0;
  const window = {innerWidth:390,PrintineVerification:{postMessage:message=>sent.push(JSON.parse(message))},turnstile:{render(selector, value){assert.equal(selector,'#widget');options=value;return 'widget-1';},execute(id){assert.equal(id,'widget-1');}}};
  vm.runInNewContext(script, {window,document:{getElementById:()=>status,createElement:()=>({}),head:{appendChild:element=>external.push(element)}},setTimeout:callback=>{timer=callback;return 1;},clearTimeout:()=>cleared++});
  return {result,html,sent,external,status,window,get options(){return options;},timeout:()=>timer(),get cleared(){return cleared;}};
}

test('public host accepts only supported actions and opaque state; bad requests never access configuration', () => {
  const f=fixture();
  for(const query of ['',`action=admin_login&state=${state}`,`action=settings_test&state=${state}`,`action=customer_login&state=x`,`action=customer_login&state=${state}&state=${state}`,`action=customer_login&state=${state}&returnTo=https://evil.example`,`action=customer_login&state=${state}&lang=unknown`]) {
    assert.equal(f.get(query).status,400);
  }
  assert.equal(f.actions.length,0);
});

test('required action uses public configuration and correct locale; disabled/unavailable protection cannot issue a token', async () => {
  const f=fixture();
  const response=f.get(`action=customer_registration&state=${state}&lang=zh-CN`);
  assert.equal(response.status,200);assert.deepEqual(f.actions,['customer_registration']);
  assert.match(await response.text(),/正在进行安全验证/);
  assert.equal(fixture({enabled:false}).get(`action=customer_login&state=${state}`).status,409);
  assert.equal(fixture({unavailable:true}).get(`action=customer_login&state=${state}`).status,503);
});

test('host prevents caching/referrer leakage and uses nonced script without inline event handlers', async t => {
  const f=await widget(t), headers=f.result.headers;
  assert.equal(headers.get('cache-control'),'no-store');assert.equal(headers.get('referrer-policy'),'no-referrer');
  const nonce=f.html.match(/<script nonce="([^"]+)"/)[1];
  assert.ok(headers.get('content-security-policy').includes(`'nonce-${nonce}'`));
  assert.match(headers.get('content-security-policy'),/frame-src https:\/\/challenges.cloudflare.com/);
  assert.doesNotMatch(f.html, /onerror="|password|accessToken|secretKey|localStorage|sessionStorage/);
  assert.equal(f.external.length,1);assert.ok(f.external[0].src.startsWith('https://challenges.cloudflare.com/turnstile/v0/api.js?'));
});

test('widget executes exact action, returns a single token over the scoped bridge and ignores late callbacks', async t => {
  const f=await widget(t);f.window.printineVerificationReady();
  assert.equal(f.options.action,'customer_registration');assert.equal(f.options.sitekey,config.siteKey);
  assert.equal(f.options.execution,'execute');assert.equal(f.options['response-field'],false);
  f.options.callback('synthetic-token');f.options['expired-callback']();f.timeout();
  assert.deepEqual(f.sent,[{version:1,action:'customer_registration',state,status:'success',token:'synthetic-token'}]);
  assert.equal(f.cleared,1);
});

test('load, challenge, expiry and timeout failures report only fixed reasons and no tokens', async t => {
  for(const [event,reason] of [['load','unavailable'],['error-callback','failed'],['expired-callback','expired'],['timeout-callback','timeout'],['unsupported-callback','unavailable'],['timer','timeout']]) {
    const f=await widget(t);f.window.printineVerificationReady();
    if(event==='load')f.external[0].onerror();else if(event==='timer')f.timeout();else f.options[event]();
    assert.equal(f.sent.length,1);assert.equal(f.sent[0].status,'error');assert.equal(f.sent[0].reason,reason);assert.equal(f.sent[0].token,undefined);
  }
});
