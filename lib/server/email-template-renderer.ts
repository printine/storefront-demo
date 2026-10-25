import sanitizeHtml from 'sanitize-html';
import { templateVariables, type EmailBranding, type EmailPreview, type EmailTemplateContent } from '../email-template-catalog';
import type { EmailTemplate } from '../email-notifications';
import { validEmail } from './email-settings';

export class EmailTemplateError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const token = /{{\s*([a-z][a-z0-9_]*)\s*}}/g;
export const escapeEmailHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const textOnly = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

/** Absolute links only; placeholders are allowed solely in explicit URL slots. */
function safeUrl(value: string, image = false, placeholders = false) {
  value = value.trim();
  if (placeholders && !image && /^(?:{{\s*(?:order_url|tracking_url|event_url|reset_url|account_url)\s*}}|mailto:{{\s*support_email\s*}})$/.test(value)) return value;
  if (/[{}\u0000-\u0020\u007f]/.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    if (image) return url.protocol === 'https:' ? value : '';
    if (url.protocol === 'https:' || url.protocol === 'http:') return value;
    if (url.protocol === 'mailto:' && validEmail(url.pathname)) return value;
  } catch { /* Invalid or relative URLs are removed. */ }
  return '';
}
export function sanitizeEmailBody(html: string, placeholders = false, linkColor?: string) {
  return sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'hr', 'a', 'span', 'div', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'img'],
    allowedAttributes: { '*': ['style'], a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'], table: ['role', 'width', 'cellpadding', 'cellspacing'], td: ['colspan', 'rowspan', 'align'], th: ['colspan', 'rowspan', 'align'] },
    allowedSchemes: ['https', 'http', 'mailto'], allowProtocolRelative: false,
    allowedStyles: { '*': {
      color: [/^(?:#[a-f0-9]{3,8}|[a-z]{3,20})$/i], 'background-color': [/^(?:#[a-f0-9]{3,8}|[a-z]{3,20})$/i],
      'text-align': [/^(?:left|center|right)$/], 'font-size': [/^\d{1,2}px$/], 'font-weight': [/^(?:normal|bold|[1-9]00)$/],
      'font-family': [/^[a-zA-Z ,'-]{1,80}$/], 'line-height': [/^(?:[12](?:\.\d{1,2})?|\d{1,2}px)$/],
      padding: [/^\d{1,2}px(?: \d{1,2}px){0,3}$/], margin: [/^\d{1,2}px(?: \d{1,2}px){0,3}$/],
      width: [/^\d{1,3}(?:px|%)$/], 'max-width': [/^\d{1,3}(?:px|%)$/],
      border: [/^\dpx solid #[a-f0-9]{3,8}$/i], 'border-radius': [/^\d{1,2}px$/],
    } },
    transformTags: {
      a: (tagName, attrs) => ({ tagName, attribs: { ...attrs, href: safeUrl(attrs.href ?? '', false, placeholders), ...(linkColor && !/(?:^|;)\s*color\s*:/i.test(attrs.style ?? '') ? { style: [attrs.style, 'color:' + linkColor].filter(Boolean).join(';') } : {}) } }),
      img: (tagName, attrs) => ({ tagName, attribs: { ...attrs, src: safeUrl(attrs.src ?? '', true) } }),
    },
    exclusiveFilter: frame => frame.tag === 'img' && !frame.attribs.src ? true : frame.tag === 'a' && !frame.attribs.href ? 'excludeTag' : false,
  }).trim();
}
function variablesIn(value: string, event: EmailTemplate) {
  const allowed = new Set(templateVariables(event).map(variable => variable.key));
  const found = [...value.matchAll(token)].map(match => match[1]);
  if (found.length > 100 || /[{}]{2}/.test(value.replace(token, ''))) throw new EmailTemplateError('Use valid {{variable_name}} placeholders, up to 100 per field.');
  const unknown = found.find(key => !allowed.has(key));
  if (unknown) throw new EmailTemplateError(`Unsupported variable for this event: {{${unknown}}}.`);
  return new Set(found);
}
export function validateEmailTemplate(value: unknown, event: EmailTemplate): EmailTemplateContent {
  if (!object(value) || Object.keys(value).some(key => !['name', 'subject', 'html', 'text'].includes(key))) throw new EmailTemplateError('Provide a template name, subject, HTML body and optional plain text.');
  const limits = { name: 100, subject: 200, html: 20000, text: 10000 };
  for (const [key, limit] of Object.entries(limits)) if (typeof value[key] !== 'string' || String(value[key]).length > limit) throw new EmailTemplateError(`Check the template ${key} length (maximum ${limit} characters).`);
  const content: EmailTemplateContent = { name: String(value.name).trim(), subject: String(value.subject).trim(), html: String(value.html).trim(), text: String(value.text).trim() };
  if (!content.name || !content.subject || !content.html || /[\r\n\u0000-\u001f\u007f]/.test(content.name + content.subject)) throw new EmailTemplateError('Provide a name, a single-line subject and an HTML body.');
  if(event==='password_reset'&&variablesIn(content.subject,event).has('reset_url'))throw new EmailTemplateError('Keep reset links in the email body, never the subject.');
  variablesIn(content.subject, event); variablesIn(content.html, event); variablesIn(content.text, event);
  content.html = sanitizeEmailBody(content.html, true);
  if (!sanitizeHtml(content.html, { allowedTags: [], allowedAttributes: {} }).trim()) throw new EmailTemplateError('The sanitized HTML body must contain readable text.');
  const inHtml = variablesIn(content.html, event), inSubject = variablesIn(content.subject, event);
  for (const variable of templateVariables(event)) {
    if (!variable.required || ['store_name', 'environment'].includes(variable.key)) continue; // Included by the shared layout.
    const present = variable.key.endsWith('_url') ? inHtml.has(variable.key) : inHtml.has(variable.key) || inSubject.has(variable.key);
    if (!present) throw new EmailTemplateError(`Keep the required {{${variable.key}}} variable${variable.key.endsWith('_url') ? ' in the HTML body' : ' in the subject or HTML body'}.`);
    if (content.text && !variablesIn(content.text, event).has(variable.key)) throw new EmailTemplateError(`Keep {{${variable.key}}} in the plain-text fallback, or leave it blank to generate one.`);
  }
  content.text = textOnly(content.text);
  return content;
}
export function validateEmailBranding(value: unknown): EmailBranding {
  if (!object(value) || Object.keys(value).some(key => !['logoUrl', 'brandColor', 'footerText', 'supportEmail'].includes(key))) throw new EmailTemplateError('Provide valid shared email branding.');
  const limits = { logoUrl: 2048, brandColor: 7, footerText: 500, supportEmail: 254 };
  for (const [key, limit] of Object.entries(limits)) if (typeof value[key] !== 'string' || String(value[key]).length > limit) throw new EmailTemplateError('Check logo, brand color, footer and support email fields.');
  const branding = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, String(entry).trim()])) as EmailBranding;
  if (!/^#[a-f0-9]{6}$/i.test(branding.brandColor) || branding.logoUrl && !safeUrl(branding.logoUrl, true) || branding.supportEmail && !validEmail(branding.supportEmail) || /[\u0000-\u001f\u007f]/.test(branding.footerText)) throw new EmailTemplateError('Use a six-digit hex color, HTTPS logo URL, plain-text footer and valid support email.');
  return branding;
}
/** Keep this small: no template expressions, helpers, loops or executable code. */
function substitute(value: string, values: Record<string, string>, html: boolean) {
  return value.replace(token, (_match, key: string) => html ? escapeEmailHtml(values[key] ?? '') : values[key] ?? '');
}
function htmlToPlainText(html: string) {
  const linked = html.replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)').replace(/<(?:br\b[^>]*|\/(?:p|div|h[123]|li|tr))>/gi, '\n');
  const stripped = sanitizeHtml(linked, { allowedTags: [], allowedAttributes: {} });
  return stripped.replace(/&(#x[a-f0-9]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code: string) => {
    const fixed: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (code[0] !== '#') return fixed[code.toLowerCase()] ?? match;
    const number = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : '';
  }).replace(/\n{3,}/g, '\n\n').trim();
}
export function renderEmailTemplate(event: EmailTemplate, input: EmailTemplateContent, branding: EmailBranding, supplied: Record<string, string>): EmailPreview {
  const content = validateEmailTemplate(input, event), brand = validateEmailBranding(branding), values: Record<string, string> = {};
  const used = new Set([...variablesIn(content.subject, event), ...variablesIn(content.html, event), ...variablesIn(content.text, event)]);
  const missingOptional: string[] = [];
  for (const variable of templateVariables(event)) {
    values[variable.key] = textOnly(String(supplied[variable.key] ?? '')).slice(0, variable.key.endsWith('_url') ? 2048 : 2000);
    if (variable.key.endsWith('_url') && values[variable.key]) values[variable.key] = safeUrl(values[variable.key]);
    if (variable.key === 'support_email' && !validEmail(values[variable.key])) values[variable.key] = '';
    if (variable.required && !values[variable.key].trim()) throw new EmailTemplateError(`Required event data is unavailable: {{${variable.key}}}.`);
    if (!variable.required && used.has(variable.key) && !values[variable.key]) missingOptional.push(variable.key);
  }
  const subject = substitute(content.subject, values, false).replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').slice(0, 200);
  const body = sanitizeEmailBody(substitute(content.html, values, true), false, brand.brandColor);
  const support = validEmail(values.support_email) ? values.support_email : '';
  const header = brand.logoUrl ? `<img src="${escapeEmailHtml(brand.logoUrl)}" alt="${escapeEmailHtml(values.store_name)}" style="display:block;max-width:180px;max-height:48px;margin-bottom:12px">` : '';
  const footer = `<p style="margin:0 0 8px">${escapeEmailHtml(brand.footerText)}</p>` + (support ? `<p style="margin:0"><a href="mailto:${escapeEmailHtml(support)}" style="color:${brand.brandColor}">${escapeEmailHtml(support)}</a></p>` : '');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body style="margin:0;padding:24px 12px;background:#f5f6f8;color:#303743;overflow-wrap:anywhere;font:14px/1.7 Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#fff;border-top:4px solid ${brand.brandColor}"><tr><td style="padding:24px 24px 12px">${header}<strong style="font-size:18px;color:${brand.brandColor}">${escapeEmailHtml(values.store_name)}</strong><p style="font-size:11px;color:#7e8795;margin:4px 0">${escapeEmailHtml(values.environment)}</p></td></tr><tr><td style="padding:0 24px 24px">${body}</td></tr><tr><td style="padding:20px 24px;background:#fafafa;color:#71808c;font-size:12px">${footer}</td></tr></table></td></tr></table></body></html>`;
  const text = [values.store_name, values.environment, content.text ? substitute(content.text, values, false) : htmlToPlainText(body), brand.footerText, support].filter(Boolean).join('\n\n');
  return { subject, html, text, missingOptional };
}
