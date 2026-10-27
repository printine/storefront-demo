import { PASSWORD_RESET_MINUTES } from '../password-recovery';
import { minorMoney, type EmailConfig, type EmailTemplate } from '../email-notifications';
import { defaultEmailTemplate, isManagedEmailEvent, templateVariables, type EmailBranding, type EmailTemplateContent, type ManagedEmailEvent } from '../email-template-catalog';
import { emailBrandingRecord, emailTemplateRecord } from './email-template-settings';
import { renderEmailTemplate } from './email-template-renderer';
import { validEmail } from './email-settings';

export type NotificationContext = {
  orderNo?: string; customerName?: string; orderTotalMinor?: number; totalMinor?: number; currency?: string;
  detail?: string; trackingNumber?: string; trackingUrl?: string; url: string;
};
export function notificationVariables(event: EmailTemplate, config: EmailConfig, branding: EmailBranding, context: NotificationContext) {
  const support = branding.supportEmail || config.replyTo || config.fromEmail;
  const values: Record<string, string> = {
    store_name: config.fromName || 'Printine Store', support_email: validEmail(support) ? support : '',
    environment: 'Environment: Sandbox demo.', event_detail: context.detail ?? '',
    customer_name: context.customerName ?? '', order_number: context.orderNo ?? '',
    order_total: context.orderTotalMinor !== undefined ? minorMoney(context.orderTotalMinor, 'USD') : context.totalMinor !== undefined ? minorMoney(context.totalMinor, context.currency ?? 'USD') : '',
    reset_url: event==='password_reset'?context.url:'', reset_minutes:String(PASSWORD_RESET_MINUTES), account_url:event==='password_changed'?context.url:'',
    order_url: context.orderNo ? context.url : '', event_url: context.url,
    refund_amount: event === 'refund' && context.totalMinor !== undefined ? minorMoney(context.totalMinor, context.currency ?? 'USD') : '',
    tracking_number: context.trackingNumber ?? '', tracking_url: context.trackingNumber ? context.trackingUrl ?? '' : '',
  };
  return Object.fromEntries(templateVariables(event).map(variable => [variable.key, values[variable.key] ?? '']));
}
export function renderNotification(event: EmailTemplate, config: EmailConfig, context: NotificationContext) {
  const content = isManagedEmailEvent(event) ? emailTemplateRecord(event).content : defaultEmailTemplate(event);
  const branding = emailBrandingRecord().branding;
  const { subject, html, text } = renderEmailTemplate(event, content, branding, notificationVariables(event, config, branding, context));
  return { subject, html, text };
}
/** Preview/test variables always come from this server-side sample, never from arbitrary request data. */
export function previewEmailTemplate(event: ManagedEmailEvent, content: EmailTemplateContent, branding: EmailBranding, config: EmailConfig) {
  const origin = process.env.STORE_PUBLIC_ORIGIN || 'http://localhost:3020';
  const security=event==='password_reset'||event==='password_changed';
  const isOrder = !security&&!['low_wallet_balance', 'webhook_failure'].includes(event);
  const customer = ['order_confirmation', 'payment_confirmation', 'fulfillment_update', 'shipping_confirmation', 'cancellation', 'refund'].includes(event);
  const url = security ? origin+(event==='password_reset'?'/reset-password#token=sample-preview-only':'/account') : isOrder ? customer ? origin + '/track-order' : origin + '/admin/orders/sample-order' : origin + (event === 'low_wallet_balance' ? '/admin/wallet' : '/admin/settings/webhooks/logs');
  const values = notificationVariables(event, config, branding, {
    ...(isOrder ? { orderNo: 'PRINTINE-1001', customerName: 'Alex Taylor', orderTotalMinor: 5900, totalMinor: event === 'refund' ? 1200 : 5900, currency: 'USD' } : {}),
    ...(security ? {customerName:'Alex Taylor'} : {}),
    detail: 'Sample event data for preview only.', url,
    ...(event === 'shipping_confirmation' ? { trackingNumber: 'DEMO123456789', trackingUrl: origin + '/track-order' } : {}),
  });
  return renderEmailTemplate(event, content, branding, values);
}
