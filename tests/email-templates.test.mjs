import test from 'node:test';
import assert from 'node:assert/strict';
import { phase3Fixture } from './helpers/phase3-fixture.mjs';

function setup(t) {
  const f = phase3Fixture(t);
  return { ...f, catalog: f.load('lib/email-template-catalog.ts'), templates: f.load('lib/server/email-template-settings.ts'), renderer: f.load('lib/server/email-template-renderer.ts'), render: f.load('lib/server/email-templates.ts') };
}

test('all notification and security events have usable English defaults and sample previews without configuring a provider', async t=> {
  const f = setup(t), library = f.templates.emailTemplateLibrary();
  assert.equal(library.templates.length, 13); assert.equal(library.sendingReady, false);
  for (const record of library.templates) {
    assert.equal(record.customized, false); assert.equal(record.version, 0);
    const preview = f.render.previewEmailTemplate(record.event, record.content, library.branding.branding, f.shared.defaultEmailConfig());
    assert.ok(preview.subject); assert.match(preview.html, /<table role="presentation"/); assert.match(preview.html, /width=device-width/); assert.match(preview.text, /Sandbox demo/); assert.doesNotMatch(preview.text, /undefined|null|{{/);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_template_customizations').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n, 0);
});

test('template creation, updates and branding persist with independent optimistic versions', async t=> {
  const f = setup(t), defaults = f.catalog.defaultEmailTemplate('order_confirmation');
  const created = f.templates.saveEmailTemplate('order_confirmation', { ...defaults, name: 'Order receipt', subject: 'Thank you · {{order_number}}' }, 0, 'owner');
  assert.equal(created.version, 1); assert.equal(created.customized, true); assert.equal(created.content.name, 'Order receipt');
  const updated = f.templates.saveEmailTemplate('order_confirmation', { ...created.content, subject: 'Received · {{order_number}}' }, 1, 'admin');
  assert.equal(updated.version, 2); assert.equal(f.templates.emailTemplateRecord('order_confirmation').content.subject, 'Received · {{order_number}}');
  assert.throws(() => f.templates.saveEmailTemplate('order_confirmation', defaults, 1, 'owner'), e => e.status === 409);
  assert.equal(f.templates.emailTemplateRecord('payment_confirmation').version, 0);
  const branding = { ...f.catalog.defaultEmailBranding(), brandColor: '#204080', footerText: 'Contact our store.', logoUrl: 'https://assets.example.test/logo.png', supportEmail: 'help@example.test' };
  const saved = f.templates.saveEmailBranding(branding, 0, 'owner'); assert.equal(saved.version, 1); assert.deepEqual(f.templates.emailBrandingRecord().branding, branding);
  assert.throws(() => f.templates.saveEmailBranding(branding, 0, 'owner'), e => e.status === 409);
  assert.equal(f.db.prepare('SELECT updated_by FROM email_template_customizations').get().updated_by, 'admin');
});

test('restoring defaults keeps a monotonic version and queued mail keeps its original custom content', async t => {
  const f = setup(t); await f.configure('resend'); f.addOrder();
  const content = { ...f.catalog.defaultEmailTemplate('order_confirmation'), subject: 'Custom receipt {{order_number}}' };
  f.templates.saveEmailTemplate('order_confirmation', content, 0, 'owner');
  f.emails.safeQueueOrderNotification('order_created', 'order-event', 'order');
  const original = f.db.prepare('SELECT * FROM email_deliveries').get(); assert.match(original.subject, /Custom receipt/);
  const restored = f.templates.restoreEmailTemplate('order_confirmation', 1, 'owner');
  assert.equal(restored.version, 2); assert.equal(restored.customized, false); assert.deepEqual(restored.content, f.catalog.defaultEmailTemplate('order_confirmation'));
  assert.equal(f.db.prepare('SELECT content_json FROM email_template_customizations').get().content_json, null);
  assert.throws(() => f.templates.saveEmailTemplate('order_confirmation', content, 0, 'owner'), e => e.status === 409);
  f.templates.saveEmailBranding({ ...f.catalog.defaultEmailBranding(), footerText: 'New footer' }, 0, 'owner');
  f.state.mailHandler = async () => { throw new f.provider.EmailDeliveryError('Retryable API failure', true); }; await f.emails.runEmailJobs();
  f.advance(60001); f.state.mailHandler = null; await f.emails.runEmailJobs();
  assert.equal(f.state.mail.length, 2); assert.deepEqual(f.state.mail[0].message, f.state.mail[1].message); assert.equal(f.state.mail[1].message.html, JSON.parse(original.message_json).html);
  f.emails.safeQueueOrderNotification('order_created', 'next-order-event', 'order'); assert.match(f.db.prepare('SELECT subject FROM email_deliveries WHERE event_key<>?').get(original.event_key).subject, /^Order confirmation/);
});

test('only corresponding event variables are accepted, and required placeholders cannot be sanitized away', async t=> {
  const f = setup(t), base = f.catalog.defaultEmailTemplate('order_confirmation');
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, html: base.html + '{{tracking_number}}' }, 'order_confirmation'), /Unsupported variable/);
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, subject: '{{api_key}}' }, 'order_confirmation'), /Unsupported variable/);
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, subject: '{{__proto__}}' }, 'order_confirmation'), /valid/);
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, subject: '{{ order_number ' }, 'order_confirmation'), /valid/);
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, html: '<p>{{order_total}}</p><script>{{order_url}}</script>' }, 'order_confirmation'), /order_url/);
  assert.throws(() => f.renderer.validateEmailTemplate({ ...base, text: 'An incomplete fallback.' }, 'order_confirmation'), /plain-text fallback/);
  const variables = f.catalog.templateVariables('low_wallet_balance'); assert.equal(variables.some(v => v.key === 'customer_name'), false); assert.equal(variables.some(v => v.key === 'event_url'), true);
});

test('required runtime data fails closed while missing optional values are blank and safe', async t=> {
  const f = setup(t), branding = f.catalog.defaultEmailBranding(), defaults = f.catalog.defaultEmailTemplate('shipping_confirmation');
  const content = { ...defaults, html: defaults.html + '<p>Hello {{customer_name}}</p><p>{{tracking_number}}</p><a href="{{tracking_url}}">Shipment</a><p>{{support_email}}</p>' };
  const variables = { store_name: 'Store', environment: 'Sandbox', order_number: '1001', order_url: 'https://shop.example.test/track-order' };
  const preview = f.renderer.renderEmailTemplate('shipping_confirmation', content, branding, variables);
  assert.deepEqual(preview.missingOptional.sort(), ['customer_name', 'event_detail', 'order_total', 'support_email', 'tracking_number', 'tracking_url']);
  assert.doesNotMatch(preview.html, /undefined|href=""|{{/); assert.doesNotMatch(preview.text, /undefined|{{/);
  assert.throws(() => f.renderer.renderEmailTemplate('shipping_confirmation', content, branding, { ...variables, order_number: '' }), /Required event data/);
  assert.throws(() => f.renderer.renderEmailTemplate('shipping_confirmation', content, branding, { ...variables, order_url: 'javascript:alert(1)' }), /Required event data/);
  const invalidOptional = f.renderer.renderEmailTemplate('shipping_confirmation', content, branding, { ...variables, tracking_url: 'data:text/html,bad' }); assert.ok(invalidOptional.missingOptional.includes('tracking_url'));
});

test('editable HTML, CSS, URLs and substituted customer data cannot become executable markup', async t=> {
  const f = setup(t), defaults = f.catalog.defaultEmailTemplate('order_confirmation');
  const dirty = defaults.html + '<script>alert(1)</script><style>body{display:none}</style><iframe src="https://evil.test"></iframe><form><input></form><svg onload="bad()"></svg><p onclick="bad()" style="color:#123456;position:fixed;background-image:url(https://evil.test)">{{customer_name}}</p><a href="javascript:bad()">bad</a><a href="//evil.test">relative</a><img src="data:image/svg+xml,bad"><a href="{{customer_name}}">untrusted URL</a>';
  const content = f.renderer.validateEmailTemplate({ ...defaults, html: dirty }, 'order_confirmation');
  assert.doesNotMatch(content.html, /<script|<style|iframe|<form|<input|<svg|onclick|position:|url\(|javascript:|data:|\/\/evil/);
  const preview = f.renderer.renderEmailTemplate('order_confirmation', content, f.catalog.defaultEmailBranding(), { store_name: 'My <Store>', environment: 'Sandbox', order_number: '1001', order_total: '$59.00', order_url: 'https://shop.example.test/track-order', customer_name: '"><img src=x onerror=bad()> & Alex' });
  assert.match(preview.html, /&lt;img src=x onerror=bad\(\)&gt;/); assert.doesNotMatch(preview.html, /<img src=x|onerror="/); assert.match(preview.text, /<img src=x onerror=bad\(\)> & Alex/);
  assert.match(content.html, /color:#123456/);
});

test('subjects, explicit text and refund variables use actual amounts without double decoding', async t=> {
  const f = setup(t), config = f.shared.defaultEmailConfig(), brand = f.catalog.defaultEmailBranding();
  const content = { ...f.catalog.defaultEmailTemplate('refund'), subject: 'Refund {{order_number}}', text: 'Order {{order_number}}: refund {{refund_amount}}. {{order_url}}' };
  const values = f.render.notificationVariables('refund', config, brand, { orderNo: '1001\r\nInjected: yes', orderTotalMinor: 5900, totalMinor: 1200, currency: 'USD', url: 'https://shop.example.test/track-order' });
  const preview = f.renderer.renderEmailTemplate('refund', content, brand, values);
  assert.doesNotMatch(preview.subject, /[\r\n]/); assert.match(preview.text, /refund \$12.00/); assert.equal(values.order_total, '$59.00'); assert.equal(values.refund_amount, '$12.00');
  assert.throws(() => f.renderer.validateEmailTemplate({ ...content, subject: 'Subject\r\nBcc: victim@example.test' }, 'refund'), /single-line/);
});

test('shared branding is escaped and validates logo, support email and color fields', async t=> {
  const f = setup(t), defaults = f.catalog.defaultEmailBranding();
  for (const branding of [{ ...defaults, brandColor: 'red' }, { ...defaults, logoUrl: 'javascript:alert(1)' }, { ...defaults, logoUrl: 'http://example.test/logo.png' }, { ...defaults, logoUrl: 'https://user:pass@example.test/logo.png' }, { ...defaults, supportEmail: 'bad' }]) assert.throws(() => f.renderer.validateEmailBranding(branding));
  const branding = { ...defaults, brandColor: '#123456', logoUrl: 'https://assets.example.test/logo.png', footerText: '<script>footer</script>', supportEmail: 'help@example.test' };
  const preview = f.render.previewEmailTemplate('order_confirmation', f.catalog.defaultEmailTemplate('order_confirmation'), branding, f.shared.defaultEmailConfig());
  assert.match(preview.html, /border-top:4px solid #123456/); assert.match(preview.html, /src="https:\/\/assets.example.test\/logo.png"/); assert.match(preview.html, /&lt;script&gt;footer&lt;\/script&gt;/); assert.match(preview.html, /mailto:help@example.test/); assert.match(preview.html, /<a[^>]+href="[^"]*track-order"[^>]+style="color:#123456">View details/);
  const explicit = f.render.previewEmailTemplate('order_confirmation', { ...f.catalog.defaultEmailTemplate('order_confirmation'), html: f.catalog.defaultEmailTemplate('order_confirmation').html + '<a href="https://example.test/help" style="color:#ffffff">White</a>' }, branding, f.shared.defaultEmailConfig()); assert.match(explicit.html, /style="color:#ffffff">White/);
});

test('actual customer and tracking variables belong only to the notification shipment group', async t=> {
  const f = setup(t); await f.configure(); f.addOrder();
  f.db.prepare('UPDATE demo_orders SET address_json=? WHERE id=?').run(JSON.stringify({ firstName: 'Alex & Co.', lastName: '<Taylor>' }), 'order');
  const custom = { ...f.catalog.defaultEmailTemplate('shipping_confirmation'), html: '<p>{{customer_name}} · {{order_number}}</p><p>{{tracking_number}}</p><a href="{{tracking_url}}">Track shipment</a><a href="{{order_url}}">Order</a>' };
  f.templates.saveEmailTemplate('shipping_confirmation', custom, 0, 'owner');
  f.db.exec(`INSERT INTO demo_fulfillment_orders(id,order_id,routing_key,provider,external_order_id,created_at) VALUES('store-group','order','store','store','store-reference',1)`);
  const group = f.addPrintine();
  const receipt = { funding: group.funding, shipments: [{ id: 'shipment', sequence: 1, status: 'shipped', carrier: 'Carrier', tracking_number: 'PRINTINE-TRACK', items: [{ order_item_id: 'line', external_item_id: null, quantity: 1 }] }] };
  f.db.prepare('UPDATE printine_order_requests SET receipt_json=? WHERE id=?').run(JSON.stringify(receipt), group.request);
  f.load('lib/server/order-fulfillment.ts').changeOrderFulfillment('order', 'Owner', { action: 'fulfill', tracking: [{ number: 'STORE-TRACK', carrier: 'Carrier' }] });
  f.emails.safeQueueOrderNotification('shipping', 'printine-shipment-event', 'order', { fulfillmentOrderId: group.group });
  const rows = f.db.prepare('SELECT message_json FROM email_deliveries ORDER BY rowid').all().map(row => JSON.parse(row.message_json));
  assert.equal(rows.length, 2); assert.match(rows[0].html, /STORE-TRACK/); assert.doesNotMatch(rows[0].html, /PRINTINE-TRACK/); assert.match(rows[1].html, /PRINTINE-TRACK/); assert.doesNotMatch(rows[1].html, /STORE-TRACK/);
  assert.match(rows[0].html, /Alex &amp; Co. &lt;Taylor&gt;/); assert.match(rows[0].text, /Alex & Co. <Taylor>/);
});

test('existing notifications use defaults or saved overrides without changing event keys and preferences', async t=> {
  const f = setup(t); await f.configure(); f.addOrder();
  for (const type of ['order_created', 'payment_confirmed', 'fulfillment_update', 'shipping', 'cancellation', 'refund', 'payment_required', 'fulfillment_failure']) f.emails.safeQueueOrderNotification(type, type, 'order', { amount: 1200, currency: 'USD', detail: 'Recorded event.' });
  f.emails.safeQueueAdminNotification('low_wallet_balance', 'wallet-event', 'Sandbox wallet balance is low.', '/admin/wallet');
  f.emails.safeQueueAdminNotification('webhook_failure', 'webhook-event', 'A verified event failed.', '/admin/settings/webhooks/logs');
  const templates = f.db.prepare('SELECT DISTINCT template FROM email_deliveries').all().map(row => row.template).sort();
  assert.deepEqual(templates, f.catalog.MANAGED_EMAIL_EVENTS.filter(event=>!f.shared.SECURITY_EMAILS.includes(event)).sort());
  f.emails.safeQueueOrderNotification('order_created', 'order_created', 'order'); assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n, 11);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_template_customizations').get().n, 0);
});

test('corrupt custom data falls back to operational defaults and can be restored safely', async t=> {
  const f = setup(t); await f.configure(); f.addOrder();
  f.templates.saveEmailTemplate('order_confirmation', f.catalog.defaultEmailTemplate('order_confirmation'), 0, 'owner');
  f.db.exec(`UPDATE email_template_customizations SET content_json='broken'; INSERT INTO email_branding VALUES(1,'broken',1,1,'owner')`);
  assert.match(f.templates.emailTemplateRecord('order_confirmation').warning, /invalid/); assert.match(f.templates.emailBrandingRecord().warning, /invalid/);
  assert.doesNotThrow(() => f.emails.safeQueueOrderNotification('order_created', 'real-event', 'order')); assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n, 1);
  assert.equal(f.templates.restoreEmailTemplate('order_confirmation', 1, 'owner').warning, undefined);
});

test('template HTTP settings enforce authentication, role, origin, bounds and server-only sample variables', async t => {
  const f = setup(t), route = f.load('app/api/admin/settings/email/templates/route.ts');
  assert.equal((await route.GET(f.request('settings/email/templates', undefined, ''))).status, 401);
  assert.equal((await route.GET(f.request('settings/email/templates', undefined, 'staff'))).status, 403);
  const get = await route.GET(f.request('settings/email/templates')); assert.equal(get.status, 200); assert.equal(get.headers.get('cache-control'), 'no-store');
  const body = { action: 'save_template', event: 'order_confirmation', content: f.catalog.defaultEmailTemplate('order_confirmation'), version: 0 };
  assert.equal((await route.PUT(f.request('settings/email/templates', body, 'owner', 'PUT', { origin: 'https://other.test' }))).status, 403);
  assert.equal((await route.PUT(f.request('settings/email/templates', body, 'staff', 'PUT'))).status, 403);
  assert.equal((await route.PUT(f.request('settings/email/templates', { ...body, extra: true }, 'owner', 'PUT'))).status, 400);
  assert.equal((await route.PUT(f.request('settings/email/templates', { ...body, content: { ...body.content, html: 'x'.repeat(70000) } }, 'owner', 'PUT'))).status, 413);
  const saved = await route.PUT(f.request('settings/email/templates', body, 'owner', 'PUT')); assert.equal(saved.status, 200); assert.equal((await saved.json()).version, 1);
  const preview = { action: 'preview', event: body.event, content: body.content };
  const response = await route.POST(f.request('settings/email/templates', preview)); assert.equal(response.status, 200); assert.match((await response.json()).subject, /PRINTINE-1001/);
  assert.equal((await route.POST(f.request('settings/email/templates', { ...preview, variables: { api_key: 'forbidden' } }))).status, 400);
  assert.equal((await route.POST(f.request('settings/email/templates', { ...preview, event: 'nonexistent' }))).status, 400);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n, 0, 'previews never queue mail');
  assert.equal((await route.POST(f.request('settings/email/templates', { action: 'restore', event: body.event, version: 1 }))).status, 200);
});

test('template tests reuse the existing asynchronous outbox and delivery logs, even when that event preference is off', async t => {
  const f = setup(t), route = f.load('app/api/admin/settings/email/templates/route.ts'); await f.configure('resend');
  const settings = f.settings.emailSettingsStatus(); await f.settings.saveEmailSettings({ enabled: false, config: { ...settings.config, admin: { ...settings.config.admin, low_wallet_balance: false } }, version: settings.version }, 'owner');
  const body = { action: 'test', event: 'low_wallet_balance', content: f.catalog.defaultEmailTemplate('low_wallet_balance'), to: 'test@example.test', requestKey: 'template-test-key' };
  const first = await route.POST(f.request('settings/email/templates', body)); assert.equal(first.status, 202); const id = (await first.json()).deliveryId;
  assert.equal(f.state.mail.length, 0); assert.equal((await route.POST(f.request('settings/email/templates', body))).status, 202);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM email_deliveries').get().n, 1); const row = f.db.prepare('SELECT * FROM email_deliveries').get(); assert.equal(row.is_test, 1); assert.equal(row.template, 'low_wallet_balance'); assert.match(row.subject, /^\[Template test\]/);
  for (const callback of f.state.after) await callback(); assert.equal(f.state.mail.length, 1); assert.equal(f.state.mail[0].message.id, id);
  const logs = f.emails.listEmailDeliveries(new URLSearchParams()); assert.equal(logs.items[0].state, 'sent'); assert.equal(logs.items[0].template, body.event); assert.doesNotMatch(JSON.stringify(logs), /fixture-resend-api-key|message_json/);
  assert.equal(f.templates.emailTemplateRecord(body.event).customized, false);
});
