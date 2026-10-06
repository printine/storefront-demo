# Printine webhook settings and receipt logs

Settings is a directory of separate pages:

| Page | Purpose |
| --- | --- |
| `/admin/settings/printine` | App connection, fulfillment balance and authorized transactions |
| `/admin/settings/shipping` | Destinations, shipping methods and checkout rates |
| `/admin/settings/webhooks` | Receiver URL, signing-secret configuration and latest connection test |
| `/admin/settings/webhooks/logs` | Received delivery history, filters, search and details |

## Confirming a connection

1. In Developer Center, select the same App and development environment connected to this store.
2. Configure an active endpoint with the exact URL shown under Webhooks. Subscribe to the relevant order events. Local Sandbox permits a loopback endpoint; a deployed sender cannot reach a receiver on your computer's localhost.
3. Save the endpoint's signing secret under Webhooks. The saved credential remains encrypted and is never returned by the log API.
4. Click **Send test** in Developer Center. Webhooks displays **Test passed · connection confirmed** after a successful, signed delivery. The log shows **HTTP 200**, **Verified**, the event ID and receipt time.
5. Live refresh checks local receipt metadata every 10 seconds while the page is visible. Manual refresh is also available.

Developer Center's test contract is `{ id, type, test: true, data: { order_id: "test_order_preview" } }`. It does not include real App/order/version fields. A test must pass the saved signature and active App configuration checks; it never changes an order. Supplied App/environment fields, if present, must still match.

Older tests received before logging was added are not backfilled or represented as newly received events. The latest test summary is scoped to the current connected App and signing-secret configuration time. A test confirms connectivity at its receipt time, not a guarantee of all future deliveries.

## Reading results

Every POST records one receiver delivery, including signature and validation failures. Repeated deliveries have separate log rows but share the existing fulfillment deduplication record.

- **Test passed:** a signed test was accepted; no order mutation.
- **Order updated:** the fulfillment event advanced the saved order receipt/version.
- **Queued:** the event arrived before the submission receipt established the remote order ID. It remains in `printine_received_events` and is applied when the receipt is saved.
- **Duplicate / Older version:** safely acknowledged without overwriting a newer status.
- **Rejected:** inspect the HTTP response and result code. Common causes are missing configuration (503), invalid/expired signature (401), disconnected or mismatched App (403), invalid event JSON (422), unknown submitted order (404), identity/event ID conflicts (409) and oversized body (413).
- **Processing failed:** HTTP 500; the sender can retry. The UI uses a fixed message rather than exposing an internal error or customer data.

Search matches event ID, event type, external fulfillment order ID and App ID. Filters include tests, accepted deliveries and rejected/failed requests. Details show verification, result code and links to known shop orders. Timestamps use the browser's local time. Endpoint/subscription management remains in Developer Center; the store log is an inbound receipt record.

## Storage and access

`GET /api/admin/printine/webhooks` lists receipt metadata independently of the remote balance API. Parameters: `q`, `result=test|accepted|failed`, `page` and `size=5|25`. Summary counts are for all received requests in the last 24 hours, independent of the list filter. `POST` accepts `signingSecret` to update the encrypted current App configuration. Both require owner/admin; POST also checks the existing same-origin mutation guard.

Schema version 33 adds `printine_webhook_logs` additively. Logs contain bounded identifiers, HTTP status, outcome, signature result, order version, timing and a fixed diagnostic message. They do not contain raw bodies, signature headers, API keys, signing secrets, addresses or customer contacts. An unverified request does not acquire an authenticated event ID from its body. Actual UTF-8 request bodies are bounded to 20 KB, including requests without Content-Length.

Receipt logs are retained for 30 days and capped at 5,000 records, newest first. Pruning runs on receipt/listing and only touches `printine_webhook_logs`. It never clears orders, fulfillment receipts or `printine_received_events` deduplication data. Existing order recovery through the manual Sync action is preserved.

Verification: `node --test tests/webhook-logs.test.mjs` covers the actual signed test contract, configuration/authentication, malformed and oversized payloads, replay/version handling, queued events, processing failures, protected APIs and retention isolation. Browser verification uses Developer Center's real Send test action against the saved local endpoint.
