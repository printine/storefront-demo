import { ADMIN_EMAILS, CUSTOMER_EMAILS, SECURITY_EMAILS, EMAIL_LABELS, type EmailTemplate } from './email-notifications';

export const MANAGED_EMAIL_EVENTS = [...CUSTOMER_EMAILS, ...ADMIN_EMAILS, ...SECURITY_EMAILS] as const;
export type ManagedEmailEvent = typeof MANAGED_EMAIL_EVENTS[number];
export type EmailTemplateContent = { name: string; subject: string; html: string; text: string };
export type EmailBranding = { logoUrl: string; brandColor: string; footerText: string; supportEmail: string };
export type EmailTemplateRecord = { event: ManagedEmailEvent; content: EmailTemplateContent; customized: boolean; version: number; updatedAt: number | null; warning?: string };
export type EmailBrandingRecord = { branding: EmailBranding; version: number; updatedAt: number | null; warning?: string };
export type EmailTemplateLibrary = { templates: EmailTemplateRecord[]; branding: EmailBrandingRecord; sendingReady: boolean };
export type EmailPreview = { subject: string; html: string; text: string; missingOptional: string[] };
export type TemplateVariable = { key: string; description: string; required: boolean };

const common: TemplateVariable[] = [
  { key: 'store_name', description: 'Sender name from Email Notifications', required: true },
  { key: 'support_email', description: 'Support email, or the saved reply-to / sender email', required: false },
  { key: 'environment', description: 'Current demo environment', required: true },
  { key: 'event_detail', description: 'Recorded event summary, when available', required: false },
];
const order: TemplateVariable[] = [
  { key: 'customer_name', description: 'Customer name saved on the order', required: false },
  { key: 'order_number', description: 'Recorded order reference', required: true },
  { key: 'order_total', description: 'Original customer order total in USD', required: true },
  { key: 'order_url', description: 'Store tracking page for customers, private order page for admins', required: true },
];
export function templateVariables(event: EmailTemplate): TemplateVariable[] {
  if(event==='password_reset'||event==='password_changed')return [...common,{key:'customer_name',description:'Customer first name',required:false},...(event==='password_reset'?[{key:'reset_url',description:'Single-use password reset link (sample only in previews)',required:true},{key:'reset_minutes',description:'Reset link lifetime in minutes',required:true}]:[{key:'account_url',description:'Store sign-in page',required:true}])];
  const orderEvent = !['low_wallet_balance', 'webhook_failure', 'test'].includes(event);
  return [...common, ...(orderEvent ? order.map(variable => variable.key === 'order_total' ? { ...variable, required: ['order_confirmation', 'payment_confirmation', 'new_paid_order'].includes(event) } : variable) : [{ key: 'event_url', description: 'Relevant store admin page', required: true }]),
    ...(event === 'refund' ? [{ key: 'refund_amount', description: 'Confirmed customer refund amount', required: true }] : []),
    ...(event === 'shipping_confirmation' ? [
      { key: 'tracking_number', description: 'Tracking numbers recorded for this shipment group', required: false },
      { key: 'tracking_url', description: 'Store tracking page, when a tracking number is recorded', required: false },
    ] : []),
  ];
}
export function isManagedEmailEvent(value: unknown): value is ManagedEmailEvent {
  return typeof value === 'string' && (MANAGED_EMAIL_EVENTS as readonly string[]).includes(value);
}
export function defaultEmailBranding(): EmailBranding {
  return { logoUrl: '', brandColor: '#6545df', footerText: 'Thank you for choosing our store.', supportEmail: '' };
}
const copy: Record<EmailTemplate, string> = {
  order_confirmation: 'Your order has been received. We will send an update when its payment or fulfillment status changes.',
  payment_confirmation: 'Your customer payment has been confirmed. Thank you for your order.',
  fulfillment_update: 'The fulfillment status of your order has changed.',
  shipping_confirmation: 'Your order has been shipped or tracking information is now available.',
  cancellation: 'A cancellation has been confirmed for your order. A cancellation does not itself confirm a refund.',
  refund: 'A customer payment refund of {{refund_amount}} has been confirmed. Your payment provider determines when the funds arrive.',
  new_paid_order: 'A new customer payment has been confirmed. Review the order and its fulfillment status.',
  fulfillment_payment_required: 'A Printine fulfillment quote is ready for manual payment. Review it in the store admin.',
  fulfillment_failure: 'A fulfillment submission or payment needs attention. Open the order to review the latest state before retrying.',
  low_wallet_balance: 'The verified Printine Wallet balance is below your configured threshold. Check the account environment before adding funds.',
  webhook_failure: 'A verified webhook could not be processed. Review the event log and the affected order.',
  password_reset: 'Use the link below to choose a new password. If you did not request this, you can ignore this email. Your password has not changed.',
  password_changed: 'Your password was changed and all existing sessions were signed out. If this was not you, contact the store immediately.',
  test: 'Your Printine store email configuration accepted this test notification.',
};
export function defaultEmailTemplate(event: EmailTemplate): EmailTemplateContent {
  if(event==='password_reset'||event==='password_changed')return {
    name:EMAIL_LABELS[event],subject:EMAIL_LABELS[event]+' · {{store_name}}',
    html:'<h2>'+EMAIL_LABELS[event]+'</h2><p>Hello,</p><p>'+copy[event]+'</p>'+(event==='password_reset'?'<p>This link expires in {{reset_minutes}} minutes and can only be used once.</p><p><a href="{{reset_url}}">Reset your password</a></p>':'<p><a href="{{account_url}}">Sign in to your account</a></p>'),text:'',
  };
  const isOrder = !['low_wallet_balance', 'webhook_failure', 'test'].includes(event);
  const heading = EMAIL_LABELS[event];
  return {
    name: heading,
    subject: heading + (isOrder ? ' · Order {{order_number}}' : ' · {{store_name}}'),
    html: [`<h2>${heading}</h2>`, '<p>Hello,</p>', `<p>${copy[event]}</p>`,
      isOrder ? '<p>Order: {{order_number}}<br>Order total: {{order_total}}</p>' : '',
      '<p>{{event_detail}}</p>', `<p><a href="{{${isOrder ? 'order_url' : 'event_url'}}}">View details</a></p>`,
    ].filter(Boolean).join('\n'),
    text: '',
  };
}
