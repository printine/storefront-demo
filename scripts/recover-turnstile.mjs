// Explicit operator recovery. Secrets are prompted privately, never accepted in arguments or logged.
import {createInterface,emitKeypressEvents} from 'node:readline';
if(process.argv.length!==2||!process.stdin.isTTY||!process.stdout.isTTY){console.error('Run node scripts/recover-turnstile.mjs interactively in a trusted terminal.');process.exit(1);}
async function question(label){const input=createInterface({input:process.stdin,output:process.stdout});try{return await new Promise(resolve=>input.question(label,resolve));}finally{input.close();}}
function hidden(label){return new Promise((resolve,reject)=>{let value='';process.stdout.write(label);emitKeypressEvents(process.stdin);process.stdin.setRawMode(true);process.stdin.resume();const done=(error)=>{process.stdin.removeListener('keypress',key);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');if(error)reject(error);else resolve(value);};function key(text,info={}){if(info.ctrl&&info.name==='c')return done(Error());if(info.name==='return'||info.name==='enter')return done();if(info.name==='backspace'){value=value.slice(0,-1);return;}if(!info.ctrl&&!info.meta&&text&&value.length<512)value+=text;}process.stdin.on('keypress',key);});}
try{
 const target=new URL((await question('Store origin (https://your-store.example): ')).trim());
 if(target.username||target.password||target.pathname!=='/'||target.search||target.hash||target.protocol!=='https:'&&!(target.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(target.hostname)))throw Error();
 const email=(await question('Active owner email: ')).trim(),recoveryKey=await hidden('Deployment recovery key (hidden): '),password=await hidden('Owner password (hidden): '),code=await hidden('Fresh authenticator code, if enrolled (hidden): ');
 const response=await fetch(new URL('/api/admin/auth/turnstile-recovery',target),{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-printine-request':'1',origin:target.origin},body:JSON.stringify({email,recoveryKey,password,...(code?{code}:{})}),signal:AbortSignal.timeout(15000)});
 const result=await response.json();
 if(!response.ok||result.recovered!==true){console.error('Recovery was not completed. Check the unused deployment recovery key, owner credentials, authenticator and rate limits.');process.exitCode=1;}
 else console.log('Administrator Turnstile protection was disabled. Sign in normally, repair and test the configuration, then rotate the consumed recovery key before enabling administrator protection again. No session was created.');
}catch{console.error('Recovery could not be confirmed. Check administrator sign-in and audit logs before retrying. No credentials were printed.');process.exitCode=1;}
