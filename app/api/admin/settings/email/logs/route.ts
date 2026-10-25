import {after,type NextRequest} from 'next/server';
import {adminRoute} from '@/lib/server/admin-route';
import {adminFromRequest} from '@/lib/server/auth';
import {error,json,validMutation} from '@/lib/server/http';
import {listEmailDeliveries,retryEmailDelivery,runEmailJobs} from '@/lib/server/email-outbox';
import {EmailSettingsError} from '@/lib/server/email-settings';
import {boundedJson} from '@/lib/server/bounded-json';
export const runtime='nodejs';
const failure=(cause:unknown)=>error(cause instanceof EmailSettingsError?cause.message:'Email delivery logs are unavailable.',cause instanceof EmailSettingsError?cause.status:503);
function handleGET(request:NextRequest){const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);try{return json(listEmailDeliveries(request.nextUrl.searchParams));}catch(cause){return failure(cause);}}
async function handlePOST(request:NextRequest){if(!validMutation(request))return error('Invalid request.',403);const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);try{const body=await boundedJson(request,2048);if(body.action!=='retry'||Object.keys(body).some(key=>!['action','id'].includes(key)))return error('Choose a delivery to retry.');const result=retryEmailDelivery(body.id);after(async()=>{try{await runEmailJobs();}catch{/* Retry remains durable. */}});return json(result,202);}catch(cause){return failure(cause);}}
export const GET=adminRoute(handleGET);export const POST=adminRoute(handlePOST);
