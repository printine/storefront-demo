import {adminRoute} from '@/lib/server/admin-route';
import type {NextRequest} from 'next/server';
import {validMutation} from '@/lib/server/http';
import {boundedJson} from '@/lib/server/bounded-json';
import {recoverTurnstileAdmin,turnstileFailure,TurnstileError} from '@/lib/server/turnstile';
export const runtime='nodejs';
async function handlePOST(request:NextRequest){try{if(!validMutation(request))throw new TurnstileError('Invalid request.');return Response.json(recoverTurnstileAdmin(request,await boundedJson(request,2048)),{headers:{'Cache-Control':'no-store'}});}catch(cause){return turnstileFailure(cause);}}

export const POST=adminRoute(handlePOST);
