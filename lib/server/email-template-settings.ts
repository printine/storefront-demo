import { getDb } from './db';
import { databaseTransaction } from './database-transaction';
import { emailReady, storedEmailSettings } from './email-settings';
import { defaultEmailBranding, defaultEmailTemplate, MANAGED_EMAIL_EVENTS, type EmailBrandingRecord, type EmailTemplateLibrary, type EmailTemplateRecord, type ManagedEmailEvent } from '../email-template-catalog';
import { EmailTemplateError, validateEmailBranding, validateEmailTemplate } from './email-template-renderer';

type SavedRow = { content_json: string | null; version: number; updated_at: number };
export function emailTemplateRecord(event: ManagedEmailEvent): EmailTemplateRecord {
  const row = getDb().prepare('SELECT content_json,version,updated_at FROM email_template_customizations WHERE event_type=?').get(event) as SavedRow | undefined;
  const record: EmailTemplateRecord = { event, content: defaultEmailTemplate(event), customized: false, version: row?.version ?? 0, updatedAt: row?.updated_at ?? null };
  if (row?.content_json) {
    try { record.content = validateEmailTemplate(JSON.parse(row.content_json), event); record.customized = true; }
    catch { record.warning = 'The saved customization is invalid. The default template is in use; restore it or save a valid replacement.'; }
  }
  return record;
}
export function emailBrandingRecord(): EmailBrandingRecord {
  const row = getDb().prepare('SELECT content_json,version,updated_at FROM email_branding WHERE id=1').get() as SavedRow | undefined;
  const record: EmailBrandingRecord = { branding: defaultEmailBranding(), version: row?.version ?? 0, updatedAt: row?.updated_at ?? null };
  if (row?.content_json) {
    try { record.branding = validateEmailBranding(JSON.parse(row.content_json)); }
    catch { record.warning = 'The saved branding is invalid. Default branding is in use; save a valid replacement.'; }
  }
  return record;
}
export function emailTemplateLibrary(): EmailTemplateLibrary {
  return { templates: MANAGED_EMAIL_EVENTS.map(emailTemplateRecord), branding: emailBrandingRecord(), sendingReady: emailReady(storedEmailSettings()) };
}
function checkVersion(version: unknown, current: number) {
  if (!Number.isSafeInteger(version) || version !== current || current >= Number.MAX_SAFE_INTEGER) throw new EmailTemplateError('These settings changed. Reload saved settings before trying again.', 409);
}
export function saveEmailTemplate(event: ManagedEmailEvent, content: unknown, version: unknown, actorId: string) {
  const normalized = validateEmailTemplate(content, event);
  databaseTransaction(getDb(), () => {
    const current = emailTemplateRecord(event); checkVersion(version, current.version);
    getDb().prepare(`INSERT INTO email_template_customizations(event_type,content_json,version,updated_at,updated_by) VALUES(?,?,?,?,?) ON CONFLICT(event_type) DO UPDATE SET content_json=excluded.content_json,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .run(event, JSON.stringify(normalized), current.version + 1, Date.now(), actorId);
  });
  return emailTemplateRecord(event);
}
export function restoreEmailTemplate(event: ManagedEmailEvent, version: unknown, actorId: string) {
  databaseTransaction(getDb(), () => {
    const current = emailTemplateRecord(event); checkVersion(version, current.version);
    // Keep the version after restoration so an older editor cannot revive stale content.
    getDb().prepare(`INSERT INTO email_template_customizations(event_type,content_json,version,updated_at,updated_by) VALUES(?,NULL,?,?,?) ON CONFLICT(event_type) DO UPDATE SET content_json=NULL,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .run(event, current.version + 1, Date.now(), actorId);
  });
  return emailTemplateRecord(event);
}
export function saveEmailBranding(value: unknown, version: unknown, actorId: string) {
  const normalized = validateEmailBranding(value);
  databaseTransaction(getDb(), () => {
    const current = emailBrandingRecord(); checkVersion(version, current.version);
    getDb().prepare(`INSERT INTO email_branding(id,content_json,version,updated_at,updated_by) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET content_json=excluded.content_json,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .run(JSON.stringify(normalized), current.version + 1, Date.now(), actorId);
  });
  return emailBrandingRecord();
}
