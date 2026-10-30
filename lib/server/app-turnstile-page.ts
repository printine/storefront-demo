import {randomBytes} from 'node:crypto';
import type {PublicTurnstileConfig} from '../turnstile';

/** Only public widget configuration and an opaque bridge nonce enter this page. */
export function appTurnstilePage(config: PublicTurnstileConfig, state: string, chinese: boolean) {
  const nonce = randomBytes(18).toString('base64');
  const initial = JSON.stringify({action: config.action, state, siteKey: config.siteKey, language: chinese ? 'zh-CN' : 'en'})
    .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const checking = chinese ? '正在进行安全验证…' : 'Checking security verification…';
  const failure = chinese ? '验证未完成，请返回 App 重试。' : 'Verification could not finish. Return to the app and try again.';
  const html = `<!doctype html><html lang="${chinese ? 'zh-CN' : 'en'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Printine · Security verification</title>
<style>html,body{margin:0;min-height:100%;background:#fbf9f5;color:#36332e;font-family:Arial,sans-serif}main{padding:24px 16px;text-align:center}#widget{display:flex;justify-content:center;margin:20px 0}p{font-size:14px;line-height:1.6}</style>
</head><body><main><p id="status" role="status">${checking}</p><div id="widget"></div></main>
<script nonce="${nonce}">
(()=>{'use strict';
const config=${initial};let done=false,timer;
const status=document.getElementById('status');
function send(payload){if(done)return;done=true;clearTimeout(timer);const bridge=window.PrintineVerification;
 if(bridge&&typeof bridge.postMessage==='function')bridge.postMessage(JSON.stringify({version:1,action:config.action,state:config.state,...payload}));
 else status.textContent=${JSON.stringify(failure)};
}
function fail(reason){status.textContent=${JSON.stringify(failure)};send({status:'error',reason});}
window.printineVerificationLoadError=()=>fail('unavailable');
window.printineVerificationReady=()=>{try{
 const id=window.turnstile.render('#widget',{sitekey:config.siteKey,action:config.action,language:config.language,theme:'light',size:window.innerWidth<340?'compact':'flexible',appearance:'interaction-only',execution:'execute','response-field':false,retry:'never',
 callback:token=>send({status:'success',token}),
 'expired-callback':()=>fail('expired'),'timeout-callback':()=>fail('timeout'),
 'error-callback':()=>{fail('failed');return true;},'unsupported-callback':()=>fail('unavailable')});
 window.turnstile.execute(id);
}catch{fail('unavailable');}};
timer=setTimeout(()=>fail('timeout'),110000);
const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=printineVerificationReady';script.async=true;script.onerror=window.printineVerificationLoadError;document.head.appendChild(script);
})();
</script>
</body></html>`;
  return new Response(html, {headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'unsafe-inline'; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  }});
}
