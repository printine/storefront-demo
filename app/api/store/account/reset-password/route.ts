import { after, NextResponse, type NextRequest } from 'next/server';
import { boundedJson } from '@/lib/server/bounded-json';
import { validMutation } from '@/lib/server/http';
import { clearSessionCookie } from '@/lib/server/auth';
import { completePasswordReset, inspectPasswordReset, claimRecoveryVerification, PasswordRecoveryError } from '@/lib/server/password-recovery';
import { runNotificationBackgroundJobs } from '@/lib/server/store-background-jobs';
export const runtime='nodejs';
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
export async function POST(request:NextRequest){
 if(!validMutation(request))return NextResponse.json({error:'Invalid request.'},{status:403,headers});
 try{
  const body=await boundedJson(request,2048);
  claimRecoveryVerification(request.headers.get('cf-connecting-ip')??'local-or-unavailable');
  if(body.action==='check'&&Object.keys(body).every(key=>['action','token'].includes(key))){inspectPasswordReset(body.token);return NextResponse.json({valid:true},{headers});}
  if(Object.keys(body).some(key=>!['token','password','confirmation'].includes(key)))throw new PasswordRecoveryError('Invalid request.');
  await completePasswordReset(body.token,body.password,body.confirmation);
  after(()=>runNotificationBackgroundJobs());
  const response=NextResponse.json({ok:true},{headers});clearSessionCookie(response,'customer');return response;
 }catch(cause){const status=cause instanceof PasswordRecoveryError?cause.status:cause instanceof Error&&'status' in cause&&[400,413].includes(Number(cause.status))?Number(cause.status):503;return NextResponse.json({error:cause instanceof PasswordRecoveryError?cause.message:status===400?'Invalid JSON request.':status===413?'Request is too large.':'The password could not be updated. Please try again.'},{status,headers:{...headers,...(status===429?{'Retry-After':'60'}:{})}});}
}
