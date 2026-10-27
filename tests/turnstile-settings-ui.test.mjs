import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {resolve} from 'node:path';
import * as React from 'react';
import ts from 'typescript';
const flush=()=>new Promise(done=>setImmediate(done));
const initial=(extra={})=>({environment:'production',hostname:'shop.test',enabled:false,effective:false,savedAt:null,siteKey:'',protections:{customerLogin:true,customerRegistration:true,forgotPassword:true,adminLogin:false},version:0,secretSource:'none',secretHint:null,configured:false,validatedAt:null,recoveryReady:false,mode:'managed',...extra});
function nodes(node,predicate){if(!node||typeof node!=='object')return [];return [...(predicate(node)?[node]:[]),...React.Children.toArray(node.props?.children).flatMap(child=>nodes(child,predicate))];}
function text(node){if(node==null||typeof node==='boolean')return '';if(typeof node!=='object')return String(node);return React.Children.toArray(node.props?.children).map(text).join('');}
const button=(tree,name)=>nodes(tree,n=>n.type==='button'&&text(n).trim()===name)[0];
const field=(tree,name)=>nodes(tree,n=>n.type==='label'&&text(n).trim()===name).flatMap(n=>nodes(n,c=>c.type==='input'))[0];
const form=tree=>nodes(tree,n=>n.type==='form')[0];
const change=(element,value)=>element.props.onChange({target:{value}});
function fixture(t,{saved=initial(),respond,readFailure=false}={}){
 const previous=globalThis.window,cells=[],effects=[],requests=[],timers=new Map();let cursor=0,timer=0,current=saved,gets=0,tokens=0;
 globalThis.window={setTimeout(fn){timers.set(++timer,fn);return timer;},clearTimeout(id){timers.delete(id);}};
 const hooks={...React,useState(initial){const index=cursor++;if(!(index in cells))cells[index]=initial;return [cells[index],v=>{cells[index]=typeof v==='function'?v(cells[index]):v;}];},useRef(value){const index=cursor++;return cells[index]??={current:value};},useEffect(fn,deps){const index=cursor++,old=cells[index];if(!old||deps.some((v,i)=>v!==old.deps[i]))effects.push(()=>{old?.cleanup?.();cells[index]={deps,cleanup:fn()};});}};
 const file=resolve('components/admin/TurnstileSettings.tsx'),mod=new Module(file),req=createRequire(file),shared=new Module(resolve('lib/turnstile.ts'));
 shared._compile(ts.transpileModule(readFileSync('lib/turnstile.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,resolve('lib/turnstile.ts'));
 mod.require=id=>id==='react'?hooks:id==='next/link'?{__esModule:true,default:'a'}:id.endsWith('.module.css')?{__esModule:true,default:new Proxy({},{get:(_,key)=>key})}:id==='@/lib/turnstile'?shared.exports:id==='./AdminAccess'?{useAdminCanWrite:()=>true,useAdminReadOnly:()=>false}:id==='../TurnstileChallenge'?{TurnstileChallenge:'challenge'}:id==='./CredentialField'?{CredentialField:'credential-field'}:id==='@/lib/admin/auth-client'?{adminRequest:async(path,options)=>{const body=options?.body?JSON.parse(options.body):undefined;requests.push({path,method:options?.method??'GET',body});if(!body){gets++;if(readFailure&&gets>1)throw Error('offline');return current;}const result=respond?await respond(body,options.method):initial({...current,siteKey:body.siteKey,protections:body.protections,configured:true,secretSource:'database',secretHint:'••••test',enabled:body.enabled,effective:body.enabled,version:current.version+1,savedAt:Date.now(),validatedAt:body.enabled?Date.now():null});if(body.action!=='test')current=result;return result;}}:req(id);
 mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
 t.after(()=>{cells.forEach(c=>c?.cleanup?.());globalThis.window=previous;});
 return {requests,timers,get tokens(){return tokens;},render(){cursor=0;const outer=mod.exports.TurnstileSettings(),tree=outer.type(outer.props);nodes(tree,n=>n.type==='challenge').forEach(n=>{n.props.ref.current={getToken:async()=>{tokens++;return 'synthetic-fresh-token';},reset(){}};});effects.splice(0).forEach(fn=>fn());return tree;}};
}
async function edit(f){f.render();await flush();let tree=f.render();change(field(tree,'Site Key'),'0x4AAAAAAASyntheticPublicWidget');nodes(tree,n=>n.type==='credential-field')[0].props.onChange('0xSyntheticPrivateKeyNotReal123456789');field(tree,'Enable Turnstile').props.onChange({target:{checked:true}});return f.render();}
const submit=async tree=>{await form(tree).props.onSubmit({preventDefault(){}});await flush();};

test('activation tests and saves once, reads back persistence, then clears unsaved state and stored secret fields',async t=>{
 const f=fixture(t);let tree=await edit(f);assert.match(text(tree),/Not configured/);assert.match(text(tree),/Unsaved changes/);assert.equal(button(tree,'Test and save').props.disabled,false);
 await submit(tree);tree=f.render();assert.equal(f.tokens,1);assert.deepEqual(f.requests.map(r=>r.method),['GET','POST','GET']);assert.equal(f.requests[1].body.action,'test_and_save');assert.equal(f.requests[1].body.turnstileToken,'synthetic-fresh-token');
 assert.match(text(tree),/Protection active/);assert.match(text(tree),/Last saved/);assert.doesNotMatch(text(tree),/Unsaved changes/);assert.equal(nodes(tree,n=>n.type==='credential-field')[0].props.value,'');assert.equal(button(tree,'Save settings').props.disabled,true);
});

test('independent test is clearly unsaved and cannot report active protection; expiry drops its authorization',async t=>{
 const f=fixture(t,{respond:()=>({validation:'synthetic-proof',expiresAt:Date.now()+600000})});let tree=await edit(f);await button(tree,'Test configuration').props.onClick();await flush();tree=f.render();assert.match(text(tree),/Changes are not saved yet/);assert.match(text(tree),/Not configured/);assert.match(text(tree),/Unsaved changes/);assert.equal(f.requests.filter(r=>r.method==='PUT').length,0);
 [...f.timers.values()][0]();tree=f.render();assert.match(text(tree),/test expired/);assert.equal(button(tree,'Test and save').props.disabled,false);
});

test('failed activation keeps the saved state inactive, preserves the draft and shows an alert',async t=>{
 const f=fixture(t,{respond:()=>{throw Error('Security verification failed.');}});let tree=await edit(f);await submit(tree);tree=f.render();assert.match(text(nodes(tree,n=>n.props?.role==='alert')[0]),/Security verification failed/);assert.match(text(tree),/Not configured/);assert.match(text(tree),/Unsaved changes/);assert.equal(f.requests.filter(r=>r.method==='GET').length,1);
});

test('a failed readback reports an uncertain status without pretending the write failed',async t=>{
 const f=fixture(t,{readFailure:true});let tree=await edit(f);await submit(tree);tree=f.render();assert.match(text(tree),/Settings were saved, but their latest status could not be confirmed/);assert.equal(f.requests.filter(r=>r.method==='POST').length,1);assert.doesNotMatch(text(tree),/Unsaved changes/);
});

test('development scope is explicit, managed secrets can be tested before a site key is saved, and existing settings remain off until activation',async t=>{
 const f=fixture(t,{saved:initial({environment:'development',hostname:'localhost',secretSource:'worker'})});f.render();await flush();let tree=f.render();assert.match(text(tree),/Configure production separately in the deployed admin/);change(field(tree,'Site Key'),'0x4AAAAAAASyntheticPublicWidget');tree=f.render();assert.equal(button(tree,'Test configuration').props.disabled,false);
 const off=fixture(t,{saved:initial({configured:true,siteKey:'0x4AAAAAAASyntheticPublicWidget',secretSource:'database',version:1,savedAt:Date.now()})});off.render();await flush();tree=off.render();assert.match(text(tree),/Configured · protection off/);assert.equal(button(tree,'Save settings').props.disabled,true);
});
