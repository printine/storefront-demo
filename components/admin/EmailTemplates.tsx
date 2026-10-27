"use client";

import Link from 'next/link';
import { ArrowLeft, Eye, RotateCcw, Save, Send } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { adminRequest } from '@/lib/admin/auth-client';
import { CUSTOMER_EMAILS, SECURITY_EMAILS } from '@/lib/email-notifications';
import { MANAGED_EMAIL_EVENTS, templateVariables, type EmailBranding, type EmailBrandingRecord, type EmailPreview, type EmailTemplateContent, type EmailTemplateLibrary, type EmailTemplateRecord, type ManagedEmailEvent } from '@/lib/email-template-catalog';
import { DemoPrivateNotice, useAdminCanWrite, useAdminReadOnly } from './AdminAccess';
import styles from './EmailTemplates.module.css';

const endpoint = '/settings/email/templates';
const fingerprint = (event: string, content: EmailTemplateContent, branding: EmailBranding) => JSON.stringify({ event, content, branding });
const failure = (cause: unknown) => cause instanceof Error ? cause.message : 'Email template settings are unavailable.';
function Back() { return <Link className="webhook-back" href="/admin/settings"><ArrowLeft size={15} aria-hidden="true" /> Settings</Link>; }
export function EmailTemplates() {
  const readOnly = useAdminReadOnly(), canWrite = useAdminCanWrite();
  return readOnly || !canWrite ? <section><Back /><div className="head"><h1>Email Templates</h1></div><DemoPrivateNotice title="Email templates are private">Only store owners and admins can manage notification templates and branding.</DemoPrivateNotice></section> : <TemplateEditor />;
}
function TemplateEditor() {
  const [library, setLibrary] = useState<EmailTemplateLibrary | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ManagedEmailEvent, EmailTemplateContent>>>({});
  const [branding, setBranding] = useState<EmailBranding | null>(null);
  const [event, setEvent] = useState<ManagedEmailEvent>(MANAGED_EMAIL_EVENTS[0]);
  const [preview, setPreview] = useState<(EmailPreview & { fingerprint: string }) | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [testTo, setTestTo] = useState(''), [plain, setPlain] = useState(false);
  const testKey = useRef<string | null>(null), previewAbort = useRef<AbortController | null>(null);
  const acceptLibrary = useCallback((value: EmailTemplateLibrary) => {
    setLibrary(value); setDrafts(Object.fromEntries(value.templates.map(record => [record.event, { ...record.content }]))); setBranding({ ...value.branding.branding }); testKey.current = null;
  }, []);
  const showPreview = useCallback(async (selected: ManagedEmailEvent, content: EmailTemplateContent, brand: EmailBranding) => {
    previewAbort.current?.abort(); const controller = new AbortController(); previewAbort.current = controller;
    setPreviewBusy(true); setPreviewError('');
    try {
      const value = await adminRequest<EmailPreview>(endpoint, { method: 'POST', signal: controller.signal, body: JSON.stringify({ action: 'preview', event: selected, content, branding: brand }) });
      if (!controller.signal.aborted) setPreview({ ...value, fingerprint: fingerprint(selected, content, brand) });
    } catch (cause) { if (!controller.signal.aborted) setPreviewError(failure(cause)); }
    finally { if (!controller.signal.aborted) setPreviewBusy(false); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    adminRequest<EmailTemplateLibrary>(endpoint, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      acceptLibrary(value); const first = value.templates[0]; if (first) void showPreview(first.event, first.content, value.branding.branding);
    }).catch(cause => { if (!controller.signal.aborted) setError(failure(cause)); });
    return () => { controller.abort(); previewAbort.current?.abort(); };
  }, [acceptLibrary, showPreview]);
  const content = drafts[event], record = library?.templates.find(item => item.event === event);
  const dirty = Boolean(content && record && JSON.stringify(content) !== JSON.stringify(record.content));
  const brandingDirty = Boolean(branding && library && JSON.stringify(branding) !== JSON.stringify(library.branding.branding));
  const stalePreview = Boolean(content && branding && preview?.fingerprint !== fingerprint(event, content, branding));
  const clearMessages = () => { setError(''); setNotice(''); testKey.current = null; };
  function edit(key: keyof EmailTemplateContent, value: string) { clearMessages(); setDrafts(current => ({ ...current, [event]: { ...current[event]!, [key]: value } })); }
  function editBrand(key: keyof EmailBranding, value: string) { clearMessages(); setBranding(current => current ? { ...current, [key]: value } : current); }
  function acceptTemplate(value: EmailTemplateRecord) {
    setLibrary(current => current ? { ...current, templates: current.templates.map(item => item.event === value.event ? value : item) } : current);
    setDrafts(current => ({ ...current, [value.event]: { ...value.content } })); testKey.current = null;
  }
  async function reload() {
    setBusy(true); setError(''); setNotice('');
    try { const value = await adminRequest<EmailTemplateLibrary>(endpoint); acceptLibrary(value); const current = value.templates.find(item => item.event === event)!; await showPreview(event, current.content, value.branding.branding); }
    catch (cause) { setError(failure(cause)); } finally { setBusy(false); }
  }
  async function saveTemplate(restore = false) {
    if (!record || !content || !branding || busy) return; setBusy(true); setError(''); setNotice('');
    try {
      const result = await adminRequest<EmailTemplateRecord>(endpoint, { method: restore ? 'POST' : 'PUT', body: JSON.stringify({ action: restore ? 'restore' : 'save_template', event, version: record.version, ...(!restore ? { content } : {}) }) });
      acceptTemplate(result); setNotice(restore ? 'Default template restored. Existing queued emails keep their original content.' : 'Template saved. New notifications will use this version.'); await showPreview(event, result.content, branding);
    } catch (cause) { setError(failure(cause)); } finally { setBusy(false); }
  }
  async function saveBranding() {
    if (!library || !branding || busy) return; setBusy(true); setError(''); setNotice('');
    try {
      const result = await adminRequest<EmailBrandingRecord>(endpoint, { method: 'PUT', body: JSON.stringify({ action: 'save_branding', branding, version: library.branding.version }) });
      setLibrary(current => current ? { ...current, branding: result } : current); setBranding({ ...result.branding }); testKey.current = null; setNotice('Shared email branding saved.'); if (content) await showPreview(event, content, result.branding);
    } catch (cause) { setError(failure(cause)); } finally { setBusy(false); }
  }
  async function sendTest() {
    if (!content || !branding || !testTo || !library?.sendingReady || busy) return; setBusy(true); setError(''); setNotice(''); testKey.current ??= crypto.randomUUID();
    try {
      await adminRequest(endpoint, { method: 'POST', body: JSON.stringify({ action: 'test', event, content, branding, to: testTo, requestKey: testKey.current }) });
      testKey.current = null; setNotice('Template test queued with sample data. Check Email Delivery Logs for the result.');
    } catch (cause) { setError(failure(cause)); } finally { setBusy(false); }
  }
  return <section className={styles.page}><Back />
    <div className={`head ${styles.header}`}><div><h1>Email Templates</h1><p className="muted">Customize customer and administrator notifications.</p></div><button className="btn primary" disabled={!content || !dirty || busy} onClick={() => void saveTemplate()}><Save size={15} />{busy ? 'Working…' : 'Save template'}</button></div>
    {error ? <p className="err" role="alert">{error}</p> : null}{notice ? <p className={styles.notice} role="status">{notice}</p> : null}
    {!library || !branding || !content || !record ? <div className="box"><p>{error ? 'Email templates could not be loaded.' : 'Loading email templates…'}</p>{error ? <button className="btn" disabled={busy} onClick={() => void reload()}>Retry</button> : null}</div> : <>
      <details className={`box ${styles.branding}`}><summary>Shared email branding <span>{brandingDirty ? 'Unsaved changes' : 'Applies to every template'}</span></summary>
        <p className="muted">The store name uses the sender name in <Link href="/admin/settings/email">Email Notifications</Link>. Saving branding does not change a template body.</p>
        {library.branding.warning ? <p className="err">{library.branding.warning}</p> : null}
        <div className={styles.brandFields}>
          <label className="field"><span>Store logo URL</span><input className="input" type="url" value={branding.logoUrl} maxLength={2048} placeholder="https://your-store.example/logo.png" disabled={busy} onChange={e => editBrand('logoUrl', e.target.value)} /><small>Optional public HTTPS image. Leave blank for a text logo.</small></label>
          <label className="field"><span>Brand color</span><div className={styles.color}><input type="color" aria-label="Brand color picker" value={/^#[a-f0-9]{6}$/i.test(branding.brandColor) ? branding.brandColor : '#6545df'} disabled={busy} onChange={e => editBrand('brandColor', e.target.value)} /><input className="input" aria-label="Brand color hex" value={branding.brandColor} maxLength={7} disabled={busy} onChange={e => editBrand('brandColor', e.target.value)} /></div></label>
          <label className="field"><span>Footer text</span><input className="input" value={branding.footerText} maxLength={500} disabled={busy} onChange={e => editBrand('footerText', e.target.value)} /><small>Plain text; HTML is displayed as text.</small></label>
          <label className="field"><span>Support email</span><input className="input" type="email" value={branding.supportEmail} maxLength={254} disabled={busy} onChange={e => editBrand('supportEmail', e.target.value)} /><small>Optional. Falls back to your saved reply-to or sender email.</small></label>
        </div><div className={styles.actions}><button className="btn" disabled={!brandingDirty || busy} onClick={() => void saveBranding()}><Save size={14} /> Save branding</button></div>
      </details>
      <div className={`box ${styles.toolbar}`}><label className="field"><span>Notification event</span><select className="input" value={event} disabled={busy} onChange={e => { const selected = e.target.value as ManagedEmailEvent; setEvent(selected); clearMessages(); if (drafts[selected]) void showPreview(selected, drafts[selected]!, branding); }}>
        <optgroup label="Customer notifications">{library.templates.filter(item => (CUSTOMER_EMAILS as readonly string[]).includes(item.event)).map(item => <option key={item.event} value={item.event}>{item.content.name}</option>)}</optgroup>
        <optgroup label="Administrator notifications">{library.templates.filter(item => !(CUSTOMER_EMAILS as readonly string[]).includes(item.event)&&!(SECURITY_EMAILS as readonly string[]).includes(item.event)).map(item => <option key={item.event} value={item.event}>{item.content.name}</option>)}</optgroup>
      <optgroup label="Account security">{library.templates.filter(item => (SECURITY_EMAILS as readonly string[]).includes(item.event)).map(item => <option key={item.event} value={item.event}>{item.content.name}</option>)}</optgroup></select></label><div className={styles.templateState}><code>{event}</code><span>{dirty ? 'Unsaved changes' : record.customized ? 'Customized template' : 'Built-in default'}</span></div><button className="btn" disabled={busy} onClick={() => void reload()}>Discard & reload</button></div>
      {record.warning ? <p className="err" role="alert">{record.warning}</p> : null}
      <div className={styles.layout}><div className={`box ${styles.editor}`}>
        <label className="field"><span>Template name</span><input className="input" value={content.name} maxLength={100} disabled={busy} onChange={e => edit('name', e.target.value)} /></label>
        <label className="field"><span>Email subject</span><input className="input" value={content.subject} maxLength={200} disabled={busy} onChange={e => edit('subject', e.target.value)} /></label>
        <label className="field"><span>HTML body</span><textarea className={`input ${styles.code}`} value={content.html} rows={13} maxLength={20000} spellCheck={false} disabled={busy} onChange={e => edit('html', e.target.value)} /><small>HTML is sanitized on the server. Scripts, forms, unsafe links and styles are removed.</small></label>
        <label className="field"><span>Plain-text fallback (optional)</span><textarea className={`input ${styles.code}`} value={content.text} rows={4} maxLength={10000} disabled={busy} onChange={e => edit('text', e.target.value)} /><small>Leave blank to generate plain text from the rendered HTML.</small></label>
        <div className={styles.editorActions}><button className="btn" disabled={busy || (!record.customized && !record.warning && !dirty)} onClick={() => void saveTemplate(true)}><RotateCcw size={14} /> Restore default</button><button className="btn" disabled={busy || previewBusy} onClick={() => void showPreview(event, content, branding)}><Eye size={14} />{previewBusy ? 'Rendering…' : 'Update preview'}</button></div>
        <details className={styles.variables}><summary>Supported template variables ({templateVariables(event).length})</summary><p>Required order/event variables must remain in the template. Store name and environment are included by the shared layout. Missing optional values become empty text.</p><dl>{templateVariables(event).map(variable => <div key={variable.key}><dt><code>{'{{' + variable.key + '}}'}</code><small>{variable.required ? 'Required' : 'Optional'}</small></dt><dd>{variable.description}</dd></div>)}</dl></details>
      </div><div className={styles.previewColumn}>
        <div className={`panel ${styles.preview}`}><div className={styles.previewHeading}><h2>Preview with sample data</h2><div className={styles.previewTabs}><button type="button" aria-pressed={!plain} onClick={() => setPlain(false)}>Email</button><button type="button" aria-pressed={plain} onClick={() => setPlain(true)}>Plain text</button></div></div>
          {previewError ? <p className="err" role="alert">{previewError}</p> : null}
          {stalePreview ? <p className={styles.previewNote}>Preview is out of date. Select Update preview to render your changes.</p> : null}
          {preview ? <><p className={styles.subject}><strong>Subject:</strong> {preview.subject}</p>{plain ? <pre className={styles.plain}>{preview.text}</pre> : <iframe title="Email template preview" sandbox="" referrerPolicy="no-referrer" srcDoc={preview.html} className={styles.frame} />}{preview.missingOptional.length ? <p className={styles.previewNote}>Optional values not supplied: {preview.missingOptional.map(key => '{{' + key + '}}').join(', ')}.</p> : null}</> : <p className={styles.previewNote}>{previewBusy ? 'Rendering sample email…' : 'Select Update preview to render this template.'}</p>}
        </div>
        <div className={`box ${styles.test}`}><h2>Send template test</h2><p>Uses this draft, shared branding and server-side sample data. It does not save changes or notify a customer.</p><label className="field"><span>Test recipient</span><input className="input" type="email" value={testTo} disabled={busy} onChange={e => { setTestTo(e.target.value); testKey.current = null; }} /></label><div className={styles.actions}><button className="btn" disabled={busy || !library.sendingReady || !testTo} onClick={() => void sendTest()}><Send size={14} /> Queue test email</button></div>{!library.sendingReady ? <p><Link href="/admin/settings/email">Configure an email provider</Link> before sending a test. Preview works without one.</p> : null}<Link href="/admin/settings/email/logs">Email Delivery Logs →</Link></div>
      </div></div>
    </>}
  </section>;
}
