import type { NextRequest } from 'next/server';
import { adminRoute } from '@/lib/server/admin-route';
import { validMutation, json, error } from '@/lib/server/http';
import { boundedJson } from '@/lib/server/bounded-json';
import { authorizeCredentialChange } from '@/lib/server/credential-reauth';
export const runtime='nodejs';
async function handlePOST(request:NextRequest){
 if(!validMutation(request))return error('Invalid request.',403);
 try{return json(authorizeCredentialChange(request,await boundedJson(request,2048)));}
 catch(cause){const status=cause instanceof Error&&'status' in cause&&typeof cause.status==='number'?cause.status:503;return error(status===429?'Too many verification attempts. Try again in five minutes.':status===503?'Credential verification is unavailable.':'Verification failed. Check your password and use a fresh authenticator code if configured.',status);}
}
export const POST=adminRoute(handlePOST);
