import {CredentialStorageError} from '@/lib/server/credential-bindings';
import {after,type NextRequest} from 'next/server';
import {nudgeLocalNotifications} from '@/lib/server/email-outbox';
import {adminRoute} from '@/lib/server/admin-route';
import {adminFromRequest} from '@/lib/server/auth';
import {error,json,validMutation} from '@/lib/server/http';
import {emailSettingsStatus,saveEmailSettings,EmailSettingsError} from '@/lib/server/email-settings';
import {boundedJson} from '@/lib/server/bounded-json';
export const runtime='nodejs';
function handleGET(request:NextRequest){const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);try{return json(emailSettingsStatus());}catch{return error('Email settings are unavailable.',503);}}
async function handlePUT(request:NextRequest){if(!validMutation(request))return error('Invalid request.',403);const actor=adminFromRequest(request);if(!actor)return error('Sign in required.',401);if(!['owner','admin'].includes(actor.role))return error('Owner or admin access required.',403);try{const body=await boundedJson(request);if(Object.keys(body).some(key=>!['enabled','config','version','smtpUsername','smtpPassword','resendKey','removeSecrets'].includes(key)))return error('Invalid email configuration fields.');const saved=await saveEmailSettings(body,actor.id);after(()=>nudgeLocalNotifications());return json(saved);}catch(cause){return error(cause instanceof EmailSettingsError||cause instanceof CredentialStorageError?cause.message:'Email settings could not be saved.',cause instanceof EmailSettingsError||cause instanceof CredentialStorageError?cause.status:503);}}
export const GET=adminRoute(handleGET);export const PUT=adminRoute(handlePUT);
