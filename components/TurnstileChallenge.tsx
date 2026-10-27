'use client';

import Script from 'next/script';
import {forwardRef,useCallback,useEffect,useImperativeHandle,useRef,useState} from 'react';
import {turnstileClientError,type PublicTurnstileConfig,type TurnstileAction} from '@/lib/turnstile';

type WidgetApi={render:(element:HTMLElement,options:Record<string,unknown>)=>string;execute:(id:string)=>void;reset:(id:string)=>void;remove:(id:string)=>void};
declare global{interface Window{turnstile?:WidgetApi;}}
export type TurnstileChallengeHandle={getToken:()=>Promise<string|undefined>;reset:()=>void};
type Props={action:TurnstileAction;siteKey?:string};
/** Execute only for the submitted action; disabled protection never loads Cloudflare's script. */
export const TurnstileChallenge=forwardRef<TurnstileChallengeHandle,Props>(function TurnstileChallenge({action,siteKey},ref){
 const container=useRef<HTMLDivElement>(null),widget=useRef<string|null>(null),loading=useRef(false),configurationAbort=useRef<AbortController|null>(null);
 const pending=useRef<{resolve:(token:string)=>void;reject:(cause:Error)=>void;timer:ReturnType<typeof setTimeout>}|null>(null);
 const [config,setConfig]=useState<PublicTurnstileConfig|null>(null),[ready,setReady]=useState(false),[checking,setChecking]=useState(false);
 const settle=useCallback((error?:Error,token?:string)=>{const current=pending.current;if(!current)return;clearTimeout(current.timer);pending.current=null;setChecking(false);if(error)current.reject(error);else current.resolve(token!);},[]);
 const reset=useCallback(()=>{configurationAbort.current?.abort();settle(Error('Security verification cancelled.'));if(widget.current&&window.turnstile){try{window.turnstile.remove(widget.current);}catch{/* A removed widget has no reusable token. */}widget.current=null;}setChecking(false);},[settle]);
 useImperativeHandle(ref,()=>({reset,async getToken(){
  if(loading.current||pending.current)throw Error('Finish the current security verification first.');
  loading.current=true;const controller=new AbortController();configurationAbort.current=controller;
  try{
  let cfg:PublicTurnstileConfig;
  if(siteKey!==undefined){if(!siteKey)throw Error('Enter a Site Key before testing.');cfg={required:true,siteKey,action,environment:'development',mode:'managed'};}
  else{let response:Response;try{response=await fetch('/api/turnstile/config?action='+action,{cache:'no-store',credentials:'same-origin',signal:controller.signal});}catch{throw Error('Security verification is unavailable. Please try again.');}if(!response.ok)throw Error('Security verification is unavailable. Please try again.');cfg=await response.json() as PublicTurnstileConfig;if(cfg.action!==action||typeof cfg.required!=='boolean')throw Error('Security verification is unavailable. Please try again.');}
  if(controller.signal.aborted)throw Error('Security verification cancelled.');
  if(!cfg.required)return undefined;
  if(!cfg.siteKey)throw Error('Security verification is unavailable. Please try again.');
  return await new Promise<string>((resolve,reject)=>{pending.current={resolve,reject,timer:setTimeout(()=>settle(Error('Security verification timed out. Please try again.')),120000)};setChecking(true);setConfig({...cfg});});
  }finally{loading.current=false;if(configurationAbort.current===controller)configurationAbort.current=null;}
 }}),[action,siteKey,reset,settle]);
 useEffect(()=>{
  if(!config||!ready||!container.current||!window.turnstile)return;
  const api=window.turnstile;
  if(widget.current)api.remove(widget.current);
  try{const id=api.render(container.current,{sitekey:config.siteKey,action:config.action,theme:'light',size:container.current.getBoundingClientRect().width<300?'compact':'flexible',appearance:'interaction-only',execution:'execute','response-field':false,retry:'never','refresh-expired':'auto',callback:(token:string)=>settle(undefined,token),'expired-callback':()=>{settle(Error('Security verification expired. Please try again.'));if(widget.current)api.reset(widget.current);},'timeout-callback':()=>{settle(Error('Security verification timed out. Please try again.'));if(widget.current)api.reset(widget.current);},'error-callback':(code:unknown)=>{settle(Error(turnstileClientError(code,window.location?.hostname)));return true;},'unsupported-callback':()=>settle(Error('Cloudflare Turnstile does not support this browser. Open this page in an up-to-date browser and try again.'))});widget.current=id;api.execute(id);}catch{settle(Error('Security verification could not start. Reload the page and try again.'));}
  return()=>{if(widget.current){try{api.remove(widget.current);}catch{/* Widget might already have been removed. */}widget.current=null;}};
 },[config,ready,settle]);
 useEffect(()=>()=>{configurationAbort.current?.abort();if(pending.current){clearTimeout(pending.current.timer);pending.current.reject(Error('Security verification cancelled.'));pending.current=null;}},[]);
 if(!config?.required)return null;
 return <div style={{maxWidth:'100%',minWidth:0,margin:'16px 0'}}><Script id="printine-turnstile" src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={()=>setReady(true)} onError={()=>settle(Error('Security verification could not load. Reload this page and try again.'))}/><div ref={container}/>{checking?<p role="status" style={{fontSize:12,color:'#6d665b',margin:'8px 0'}}>Checking security verification…</p>:null}</div>;
});
