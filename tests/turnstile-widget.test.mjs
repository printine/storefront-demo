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
 globalThis.window={turnstile:{render:(element,options)=>{const id='widget-'+(++serial);calls.render.push({id,options});return id;},execute:id=>calls.execute.push(id),reset:id=>calls.reset.push(id),remove:id=>calls.remove.push(id)}};
 t.mock.method(globalThis,'fetch',async(url)=>{calls.fetch.push(url);if(failure)throw Error('network unavailable');return Response.json(config);});
 const hooks={...React,useState(initial){const index=cursor++;if(!(index in cells))cells[index]=initial;return [cells[index],value=>{cells[index]=typeof value==='function'?value(cells[index]):value;}];},useRef(initial){const index=cursor++;if(!(index in cells))cells[index]={current:initial};return cells[index];},useCallback(fn){cursor++;return fn;},useEffect(callback,deps){const index=cursor++,old=cells[index];if(!old||deps.some((value,i)=>value!==old.deps[i]))effects.push(()=>{old?.cleanup?.();cells[index]={deps,cleanup:callback()};});},useImperativeHandle(ref,create){cursor++;ref.current=create();}};
 const file=resolve('components/TurnstileChallenge.tsx'),mod=new Module(file),req=createRequire(file);mod.require=id=>id==='react'?hooks:id==='next/script'?{__esModule:true,default:'test-script'}:req(id);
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
 let widget=f.calls.render.at(-1);assert.equal(widget.options.action,'customer_login');assert.equal(widget.options.appearance,'interaction-only');assert.equal(widget.options.execution,'execute');assert.equal(widget.options.size,'compact');widget.options.callback('synthetic-one-use-token');assert.equal(await first,'synthetic-one-use-token');
 const second=f.ref.current.getToken();const rejection=assert.rejects(second,/expired/);await flush();f.render();widget=f.calls.render.at(-1);widget.options['expired-callback']();await rejection;assert.equal(f.calls.reset.at(-1),widget.id);
 const third=f.ref.current.getToken();await flush();f.render();widget=f.calls.render.at(-1);widget.options.callback('fresh-synthetic-token');assert.equal(await third,'fresh-synthetic-token');assert.ok(f.calls.remove.length>=2);
});

test('script load failures reject the request and unmounting cancels an outstanding challenge',async t=>{
 const f=fixture(t,{forced:true});f.render();const pending=f.ref.current.getToken(),rejected=assert.rejects(pending,/could not load/);await flush();const tree=f.render();nodes(tree,node=>node.type==='test-script')[0].props.onError();await rejected;
 const next=f.ref.current.getToken(),cancelled=assert.rejects(next,/cancelled/);await flush();f.render();f.unmount();await cancelled;
});
