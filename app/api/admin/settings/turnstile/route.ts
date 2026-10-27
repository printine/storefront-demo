import type {NextRequest} from 'next/server';
import {adminRoute} from '@/lib/server/admin-route';
import {adminFromRequest} from '@/lib/server/auth';
import {boundedJson} from '@/lib/server/bounded-json';
import {turnstileSettings,saveTurnstileSettings,testTurnstileConfiguration,testAndSaveTurnstileSettings,turnstileFailure,TurnstileError} from '@/lib/server/turnstile';
export const runtime='nodejs';
function actor(request:NextRequest){const value=adminFromRequest(request);if(!value||!['owner','admin'].includes(value.role))throw new TurnstileError('Owner or admin access required.',value?403:401);return value;}
async function handleGET(request:NextRequest){try{actor(request);return Response.json(turnstileSettings(),{headers:{'Cache-Control':'no-store'}});}catch(cause){return turnstileFailure(cause);}}
async function handlePUT(request:NextRequest){try{const user=actor(request);return Response.json(await saveTurnstileSettings(request,await boundedJson(request,6144),user),{headers:{'Cache-Control':'no-store'}});}catch(cause){return turnstileFailure(cause);}}
async function handlePOST(request:NextRequest){try{const user=actor(request),body=await boundedJson(request,6144);if(body.action!=='test'&&body.action!=='test_and_save')throw new TurnstileError('Choose a configuration test.',400);return Response.json(await (body.action==='test_and_save'?testAndSaveTurnstileSettings(request,body,user):testTurnstileConfiguration(request,body,user)),{headers:{'Cache-Control':'no-store'}});}catch(cause){return turnstileFailure(cause);}}
export const GET=adminRoute(handleGET),PUT=adminRoute(handlePUT),POST=adminRoute(handlePOST);
