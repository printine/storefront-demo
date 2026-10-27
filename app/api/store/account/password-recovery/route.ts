import { enforceTurnstile, turnstileFailure, TurnstileError } from '@/lib/server/turnstile';
import { after, type NextRequest } from 'next/server';
import { boundedJson } from '@/lib/server/bounded-json';
import { validMutation, cleanEmail } from '@/lib/server/http';
import { passwordRecoveryAvailable, requestPasswordReset, claimRecoveryRequest, PasswordRecoveryError } from '@/lib/server/password-recovery';
import { runNotificationBackgroundJobs } from '@/lib/server/store-background-jobs';
import { PASSWORD_RESET_MESSAGE, PASSWORD_RECOVERY_UNAVAILABLE } from '@/lib/password-recovery';
export const runtime='nodejs';
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...(status===429?{'Retry-After':'60'}:{})}});
export function GET(){return reply({available:passwordRecoveryAvailable()});}
export async function POST(request:NextRequest){
 if(!validMutation(request))return reply({error:'Invalid request.'},403);
 try{
  const body=await boundedJson(request,4096),email=cleanEmail(body.email);
  if(!email||Object.keys(body).some(key=>!['email','turnstileToken'].includes(key)))return reply({error:'Enter a valid email address.'},400);
  const permitted=claimRecoveryRequest(email,request.headers.get('cf-connecting-ip')??'local-or-unavailable');
  await enforceTurnstile(request,body,'forgot_password');
  if(!passwordRecoveryAvailable())return reply({error:PASSWORD_RECOVERY_UNAVAILABLE},503);
  if(permitted)await requestPasswordReset(email);
  after(()=>runNotificationBackgroundJobs());
  return reply({message:PASSWORD_RESET_MESSAGE},202);
 }catch(cause){if(cause instanceof TurnstileError)return turnstileFailure(cause);const status=cause instanceof PasswordRecoveryError?cause.status:cause instanceof Error&&'status' in cause&&[400,413].includes(Number(cause.status))?Number(cause.status):503;return reply({error:cause instanceof PasswordRecoveryError?cause.message:status===400?'Invalid JSON request.':status===413?'Request is too large.':PASSWORD_RECOVERY_UNAVAILABLE},status);}
}
