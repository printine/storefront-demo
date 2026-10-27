import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import {createRequire,Module} from 'node:module';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import ts from 'typescript';
const flush=()=>new Promise(done=>setImmediate(done));
function nodes(node,predicate){if(!node||typeof node!=='object')return [];return [...(predicate(node)?[node]:[]),...React.Children.toArray(node.props?.children).flatMap(child=>nodes(child,predicate))];}
function fixture(t,{config={required:false,action:'customer_login'},failure=false,forced=false}={}){
 const previous=globalThis.window,cells=[],effects=[],calls={render:[],execute:[],reset:[],remove:[],fetch:[]};let cursor=0,serial=0;
 globalThis.window={location:{hostname:'demo.printine.dev'},turnstile:{render:(element,options)=>{const id='widget-'+(++serial);calls.render.push({id,options});return id;},execute:id=>calls.execute.push(id),reset:id=>calls.reset.push(id),remove:id=>calls.remove.push(id)}};
 t.mock.method(globalThis,'fetch',async(url)=>{calls.fetch.push(url);if(failure)throw Error('network unavailable');return Response.json(config);});
 const hooks={...React,useState(initial){const index=cursor++;if(!(index in cells))cells[index]=initial;return [cells[index],value=>{cells[index]=typeof value==='function'?value(cells[index]):value;}];},useRef(initial){const index=cursor++;if(!(index in cells))cells[index]={current:initial};return cells[index];},useCallback(fn){cursor++;return fn;},useEffect(callback,deps){const index=cursor++,old=cells[index];if(!old||deps.some((value,i)=>value!==old.deps[i]))effects.push(()=>{old?.cleanup?.();cells[index]={deps,cleanup:callback()};});},useImperativeHandle(ref,create){cursor++;ref.current=create();}};
 const sharedFile=resolve('lib/turnstile.ts'),shared=new Module(sharedFile);shared._compile(ts.transpileModule(readFileSync(sharedFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sharedFile);
 const file=resolve('components/TurnstileChallenge.tsx'),mod=new Module(file),req=createRequire(file);mod.require=id=>id==='@/lib/turnstile'?shared.exports:id==='react'?hooks:id==='next/script'?{__esModule:true,default:'test-script'}:req(id);
 mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
 const ref={current:null};function render(){cursor=0;const tree=mod.exports.TurnstileChallenge.render({action:'customer_login',...(forced?{siteKey:'0x4AAAAAAASyntheticPublicWidget'}:{})},ref);for(const node of nodes(tree,node=>node.type==='div'&&node.props.ref))node.props.ref.current={getBoundingClientRect:()=>({width:280})};effects.splice(0).forEach(effect=>effect());return tree;}
 function unmount(){cells.forEach(cell=>cell?.cleanup?.());}
 t.after(()=>{unmount();globalThis.window=previous;});return {render,ref,calls,unmount};
}

test('disabled challenges load no script and return no token, while config failures never bypass verification',async t=>{
 const f=fixture(t);assert.equal(f.render(),null);assert.equal(await f.ref.current.getToken(),undefined);assert.equal(f.render(),null);assert.equal(f.calls.render.length,0);
 const failing=fixture(t,{failure:true});failing.render();await assert.rejects(()=>failing.ref.current.getToken(),/unavailable/);assert.equal(failing.calls.render.length,0);
});

test('managed widgets execute for the submitted action, reset expired tokens and never reuse a previous token',async t=>{
 const f=fixture(t,{forced:true});f.render();const first=f.ref.current.getToken();await assert.rejects(()=>f.ref.current.getToken(),/Finish the current/);await flush();let tree=f.render();nodes(tree,node=>node.type==='test-script')[0].props.onReady();f.render();
 let widget=f.calls.render.at(-1);assert.equal(widget.options.action,'customer_login');assert.equal(widget.options.appearance,'interaction-only');assert.equal(widget.options.execution,'execute');assert.equal(widget.options.retry,'never');assert.equal(widget.options.size,'compact');widget.options.callback('synthetic-one-use-token');assert.equal(await first,'synthetic-one-use-token');
 const second=f.ref.current.getToken();const rejection=assert.rejects(second,/expired/);await flush();f.render();widget=f.calls.render.at(-1);widget.options['expired-callback']();await rejection;assert.equal(f.calls.reset.at(-1),widget.id);
 const third=f.ref.current.getToken();await flush();f.render();widget=f.calls.render.at(-1);widget.options.callback('fresh-synthetic-token');assert.equal(await third,'fresh-synthetic-token');assert.ok(f.calls.remove.length>=2);
});

test('script load failures reject the request and unmounting cancels an outstanding challenge',async t=>{
 const f=fixture(t,{forced:true});f.render();const pending=f.ref.current.getToken(),rejected=assert.rejects(pending,/could not load/);await flush();const tree=f.render();nodes(tree,node=>node.type==='test-script')[0].props.onError();await rejected;
 const next=f.ref.current.getToken(),cancelled=assert.rejects(next,/cancelled/);await flush();f.render();f.unmount();await cancelled;
});

 test('browser errors report sanitized Cloudflare codes and hostname guidance without blaming Secret Keys',async t=>{
 const f=fixture(t,{forced:true});f.render();const pending=f.ref.current.getToken(),rejected=assert.rejects(pending,error=>/110200/.test(error.message)&&/demo.printine.dev/.test(error.message)&&/allowed hostnames/.test(error.message)&&!error.message.includes('Secret Key'));
 await flush();let tree=f.render();nodes(tree,node=>node.type==='test-script')[0].props.onReady();f.render();const first=f.calls.render.at(-1);
 assert.equal(first.options['error-callback']('110200'),true);await rejected;f.ref.current.reset();assert.equal(f.calls.remove.at(-1),first.id);
 const next=f.ref.current.getToken(),unsupported=assert.rejects(next,/does not support this browser/);await flush();f.render();const second=f.calls.render.at(-1);assert.notEqual(second.id,first.id);second.options['unsupported-callback']();await unsupported;
});

 test('documented client failure categories are distinct and untrusted provider payloads never appear in errors',()=>{
 const path=resolve('lib/turnstile.ts'),mod=new Module(path);mod._compile(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path);
 const message=mod.exports.turnstileClientError;
 for(const [code,expected] of [['110100',/Site Key/],['110110',/Site Key/],['110200',/allowed hostnames/],['400020',/Site Key/],['400021',/region/],['400070',/disabled/],['110600',/timed out/],['110620',/timed out/],['200100',/clock or cache/],['200500',/frame could not load/],['300001',/verify this browser/],['600010',/verify this browser/]])assert.match(message(code,'demo.printine.dev'),expected);
 for(const payload of ['secret-provider-payload', {secret:'sensitive'}, '110200 secret-provider-payload', undefined])assert.doesNotMatch(message(payload),/secret-provider-payload|sensitive/);
 assert.match(message('110200','invalid<script>'),/this hostname/);
});
