import {after,type NextRequest} from 'next/server';
import {adminRoute} from '@/lib/server/admin-route';
import {adminFromRequest} from '@/lib/server/auth';
import {error,json,validMutation} from '@/lib/server/http';
import {queueTestEmail,runEmailJobs} from '@/lib/server/email-outbox';
import {EmailSettingsError} from '@/lib/server/email-settings';
import {boundedJson} from '@/lib/server/bounded-json';
export const runtime='nodejs';
async function handlePOST(request:NextRequest){if(!validMutation(request))return error('Invalid request.',403);const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);try{const body=await boundedJson(request,2048);if(Object.keys(body).some(key=>!['to','requestKey'].includes(key)))return error('Invalid test email request.');const deliveryId=queueTestEmail(body.to,body.requestKey);after(async()=>{try{await runEmailJobs();}catch{/* Outcome remains in the outbox. */}});return json({queued:true,deliveryId},202);}catch(cause){return error(cause instanceof EmailSettingsError?cause.message:'Test email could not be queued.',cause instanceof EmailSettingsError?cause.status:503);}}
export const POST=adminRoute(handlePOST);
