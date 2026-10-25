import { after, type NextRequest } from 'next/server';
import { adminRoute } from '@/lib/server/admin-route';
import { adminFromRequest } from '@/lib/server/auth';
import { error, json, validMutation } from '@/lib/server/http';
import { boundedJson } from '@/lib/server/bounded-json';
import { isManagedEmailEvent } from '@/lib/email-template-catalog';
import { emailTemplateLibrary, emailBrandingRecord, restoreEmailTemplate, saveEmailBranding, saveEmailTemplate } from '@/lib/server/email-template-settings';
import { EmailTemplateError, validateEmailBranding, validateEmailTemplate } from '@/lib/server/email-template-renderer';
import { previewEmailTemplate } from '@/lib/server/email-templates';
import { EmailSettingsError, storedEmailSettings } from '@/lib/server/email-settings';
import { queueTestEmail, runEmailJobs } from '@/lib/server/email-outbox';

export const runtime = 'nodejs';
function authorize(request: NextRequest, mutation = false) {
  if (mutation && !validMutation(request)) return { response: error('Invalid request.', 403) };
  const actor = adminFromRequest(request);
  if (!actor) return { response: error('Sign in required.', 401) };
  if (!['owner', 'admin'].includes(actor.role)) return { response: error('Owner or admin access required.', 403) };
  return { actor };
}
function failure(cause: unknown) {
  return error(cause instanceof EmailTemplateError || cause instanceof EmailSettingsError ? cause.message : 'Email templates are unavailable. Try again later.', cause instanceof EmailTemplateError || cause instanceof EmailSettingsError ? cause.status : 503);
}
function fields(body: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new EmailTemplateError('Invalid template request fields.');
}
function eventOf(body: Record<string, unknown>) {
  if (!isManagedEmailEvent(body.event)) throw new EmailTemplateError('Choose an existing customer or administrator notification event.');
  return body.event;
}
function handleGET(request: NextRequest) {
  const auth = authorize(request); if (auth.response) return auth.response;
  try { return json(emailTemplateLibrary()); } catch (cause) { return failure(cause); }
}
async function handlePUT(request: NextRequest) {
  const auth = authorize(request, true); if (auth.response) return auth.response;
  try {
    const body = await boundedJson(request, 65536);
    if (body.action === 'save_branding') {
      fields(body, ['action', 'branding', 'version']);
      return json(saveEmailBranding(body.branding, body.version, auth.actor.id));
    }
    if (body.action === 'save_template') {
      fields(body, ['action', 'event', 'content', 'version']);
      return json(saveEmailTemplate(eventOf(body), body.content, body.version, auth.actor.id));
    }
    throw new EmailTemplateError('Choose a valid template settings action.');
  } catch (cause) { return failure(cause); }
}
async function handlePOST(request: NextRequest) {
  const auth = authorize(request, true); if (auth.response) return auth.response;
  try {
    const body = await boundedJson(request, 65536), event = eventOf(body);
    if (body.action === 'restore') {
      fields(body, ['action', 'event', 'version']);
      return json(restoreEmailTemplate(event, body.version, auth.actor.id));
    }
    if (body.action !== 'preview' && body.action !== 'test') throw new EmailTemplateError('Choose preview, test or restore.');
    fields(body, body.action === 'preview' ? ['action', 'event', 'content', 'branding'] : ['action', 'event', 'content', 'branding', 'to', 'requestKey']);
    const content = validateEmailTemplate(body.content, event), branding = body.branding === undefined ? emailBrandingRecord().branding : validateEmailBranding(body.branding);
    const preview = previewEmailTemplate(event, content, branding, storedEmailSettings().config);
    if (body.action === 'preview') return json(preview);
    const deliveryId = queueTestEmail(body.to, body.requestKey, { event, message: { subject: ('[Template test] ' + preview.subject).slice(0, 200), html: preview.html, text: 'Template test · Sample data only.\n\n' + preview.text } });
    after(async () => { try { await runEmailJobs(); } catch { /* The existing persisted outbox handles recovery. */ } });
    return json({ queued: true, deliveryId }, 202);
  } catch (cause) { return failure(cause); }
}
export const GET = adminRoute(handleGET);
export const PUT = adminRoute(handlePUT);
export const POST = adminRoute(handlePOST);
