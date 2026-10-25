# Email templates

Settings → Notifications contains Email Notifications, Email Templates and Email Delivery Logs. Template management reuses the existing owner/admin permissions, credential storage, email providers, outbox, retries and delivery logs. It adds no dependencies or second sending service.

## Customize a notification

Select any of the six customer, five administrator or two account security events. The event code is fixed; its template name, subject, HTML and optional plain text are editable. Every event has an English default in code, so no initial template setup is required. Preview works without a configured provider. Shared branding includes an optional HTTPS logo, a six-digit brand color, plain-text footer and support email. The store name reuses the sender name from Email Notifications; blank support email uses reply-to or sender email when available.

Preview and test actions render the current draft and branding with server-owned sample data. They do not save template or branding changes. The preview is an isolated sandboxed iframe with a restrictive content security policy. Save template and Save branding are separate, versioned actions. Switching events retains unsaved drafts; Discard & reload discards them. Restore default removes the selected customization while retaining its version counter, preventing an older editor from overwriting a restored template.

Test emails require the existing saved provider configuration and an explicit recipient. They use the same persisted outbox, are labeled `[Template test]`, and appear under the corresponding event in delivery logs. Test sends are independent of enabled event preferences and use sample data only. The existing three-tests-per-minute limit applies. The original provider configuration test remains available in Email Notifications.

## Variables and safety

The catalog lists allowed variables for each event. Supported examples include `{{store_name}}`, `{{customer_name}}`, `{{order_number}}`, `{{order_total}}`, `{{order_url}}`, `{{support_email}}`, `{{event_detail}}` and `{{environment}}`. Refunds additionally expose the confirmed `{{refund_amount}}`; shipping exposes `{{tracking_number}}` and `{{tracking_url}}`. Account security templates support `{{reset_url}}` and `{{reset_minutes}}` for password recovery, or `{{account_url}}` for password-change confirmation. Real reset links are never used for previews or template test emails.

Customer names and totals come from the actual order. Original order total remains separate from the confirmed refund amount. Tracking numbers come only from the notification's fulfillment group and exclude voided tracking/shipments. `tracking_url` is the existing store tracking page when a number is recorded; the demo does not invent carrier-specific URLs. Customer order links use the existing tracking page; administrator order links use their private order page. No guest tokens, payment credentials or arbitrary database fields are exposed. Recovery tokens occur only in the actual encrypted security-email body, not template previews, subjects or delivery logs.

Keep required event variables in the subject or HTML body, with URLs in the HTML body. Store name and environment are provided by the shared layout. If an explicit plain-text body is supplied, it must also contain required event variables. Otherwise plain text is generated from the rendered HTML, including link destinations. Missing required event data prevents that email from rendering; missing optional values become empty strings. Unsupported variables and expressions are rejected. There are no loops, helpers, executable expressions, or recursive substitution.

HTML values are escaped before substitution. Editable HTML is sanitized before storage and again after rendering with the existing `sanitize-html` dependency. Scripts, forms, SVG, iframes, handlers, unsafe CSS and URL schemes are removed. URL placeholders are restricted to URL variables; customer-provided text cannot become a link destination. Image sources must be HTTPS; relative, data and protocol-relative URLs are removed. The body supports common email text, table formatting and a small CSS allowlist. Branding is escaped as well. Subjects reject literal header control characters and normalize substituted line breaks.

Limits are 100 characters for names, 200 for subjects, 20,000 for HTML and 10,000 for plain text, with a 64 KiB request limit and up to 100 placeholders per field. Stored invalid template or branding JSON falls back to defaults and shows a repair notice in settings.

## Delivery compatibility

At event time, `email-outbox.ts` resolves actual event data, loads the matching saved override or default, renders the shared layout and freezes the subject/HTML/text in the existing outbox record. Editing templates, changing branding or restoring defaults affects future notifications only. Previously queued messages retain their original content, keys and provider idempotency behavior during retries. Real account-security message bodies are encrypted at rest; reset messages are suppressed when their token expires or is replaced/used, and their ciphertext is removed after sending. These requested security emails are independent of order notification preferences. See [password recovery](PASSWORD_RECOVERY.md). SMTP ambiguity and the Resend retry window retain the existing safeguards. Notification and provider failures remain independent from successful orders, fulfillment or customer payments.

The additive `email_template_customizations` and `email_branding` tables store only current customization data, optimistic versions and update metadata. Defaults are not seeded into the database. The prior email settings, delivery rows and credentials are preserved.

## Files and extension points

| File | Purpose |
| --- | --- |
| `lib/email-template-catalog.ts` | Event catalog, default content, allowed variables and shared DTOs. |
| `lib/server/email-template-renderer.ts` | Validation, HTML sanitization, substitution, plain text and responsive layout. |
| `lib/server/email-template-settings.ts` | Database overrides, branding, optimistic updates and restoration. |
| `lib/server/email-templates.ts` | Actual-event and sample-data adapters. |
| `lib/server/email-outbox.ts` | Existing notification queue and test-message integration. |
| `lib/server/order-fulfillment.ts`, `lib/server/printine-fulfillment.ts` | Pass the actual fulfillment group to shipment notifications. |
| `app/api/admin/settings/email/templates/route.ts` | Private GET / versioned PUT / preview, test and restore POST actions. |
| `components/admin/EmailTemplates.tsx`, `EmailTemplates.module.css` | Lightweight editor, shared branding, variable guide, isolated preview and test controls. |
| `app/(admin)/admin/(protected)/settings/email/templates/page.tsx` | Settings page route. |
| `app/(admin)/admin/(protected)/settings/page.tsx`, `components/admin/EmailNotifications.tsx` | Settings navigation and template editor link. |
| `db/schema.sql`, `lib/server/db.ts` | Additive schema and initialization version. |
| `tests/email-templates.test.mjs`, `tests/admin-ui-v2.test.mjs` | Behavior, security, compatibility and navigation coverage. |

To extend an existing event, add only variables backed by server-side data to its catalog and adapter, then add a rendering test. New delivery providers still belong in the existing provider registry. Custom HTML requires no editor framework or build-time template engine.

## Verification

Run `node --test tests/email-templates.test.mjs` for targeted coverage and `node --test tests/*.test.mjs` for regressions. Also run TypeScript checking, changed-file ESLint and an isolated Cloudflare build / Worker dry-run. Automated delivery tests mock the existing provider adapter; they do not send real messages.

Verified on 2026-10-25: all 13 new template tests and all 657 repository tests passed. TypeScript checking, changed-file ESLint and diff checks passed. Browser QA verified Settings navigation, all event choices, draft variable substitution, shared branding, HTML/plain-text previews and the disabled test control before provider configuration. At a 390px viewport, document width remained 390px and the preview iframe was 360px wide. QA drafts were discarded; no real email was sent, no email configuration was saved and nothing was deployed.
