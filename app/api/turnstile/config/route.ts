import type {NextRequest} from 'next/server';
import {TURNSTILE_ACTIONS,type TurnstileAction} from '@/lib/turnstile';
import {publicTurnstileConfig,turnstileFailure,TurnstileError} from '@/lib/server/turnstile';
export const runtime='nodejs';
export function GET(request:NextRequest){try{const action=request.nextUrl.searchParams.get('action');if(!TURNSTILE_ACTIONS.includes(action as TurnstileAction)||action==='settings_test')throw new TurnstileError('Choose a valid verification action.',400);return Response.json(publicTurnstileConfig(action as TurnstileAction),{headers:{'Cache-Control':'no-store'}});}catch(cause){return turnstileFailure(cause);}}
