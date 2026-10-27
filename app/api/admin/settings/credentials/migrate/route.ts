import type {NextRequest} from 'next/server';
import {adminRoute} from '@/lib/server/admin-route';
import {json,error} from '@/lib/server/http';
import {boundedJson} from '@/lib/server/bounded-json';
import {migrateStoredCredentials} from '@/lib/server/credential-migration';
export const runtime='nodejs';
async function handlePOST(request:NextRequest){try{const body=await boundedJson(request,1024);if(typeof body.dryRun!=='boolean'||Object.keys(body).some(key=>key!=='dryRun'))return error('Choose a dry run or verified migration.');return json(await migrateStoredCredentials({dryRun:body.dryRun}));}catch{return error('Credential migration was not completed. Existing credentials were preserved; verify retained encryption keys and retry.',503);}}
export const POST=adminRoute(handlePOST);
