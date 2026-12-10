import { readPrintineShipments } from "../printine-shipments";
import { webhookCredentialContext } from './credential-crypto';
import { deploymentSecret,assertDynamicCredential } from './credential-bindings';
import { safeQueueOrderNotification } from "./email-outbox";
import { recordWalletSnapshot } from "./wallet-snapshots";
import { databaseTransaction } from "./database-transaction";
import { walletTransactionPage, type WalletTransactionPage } from "../printine-wallet";
import { OrderPreviewRequired } from "./order-previews";
import { archiveCheckoutDesign, releaseCheckoutDesigns, type CheckoutDesignReference } from "./checkout-design-assets";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { getDb } from "./db";
import { connectionStatus, printineRequest, verifySavedConnection, PrintineApiError, protectCredential, revealCredential } from "./printine";
import { normalizeCountryCode } from "@/lib/countries";
import { ensureFrozenOrderArtworks } from "./order-artworks";
import { syncOrderItemPrices } from "./order-prices";
import { MAX_WEBHOOK_BYTES, recordWebhookLog, webhookLogContext } from "./webhook-logs";
import { readPrintineFunding } from "../printine-funding";
import { changePayloadForPrintine, recipientWithNames } from "../printine-recipient";
import { prepareDesignDocuments } from "./order-design-documents";
import { frozenOrderDesignDocument, frozenOrderDesignInfo, frozenOrderItemsMetadata } from "./frozen-order-documents";
import { listPrintineChangeEvents, recordPrintineChange, recordPrintineChangeWebhook } from "./printine-change-events";
type Row = Record<string, unknown>;
type RequestRow = {
    id: string;
    order_id: string;
    external_order_id: string | null;
    app_id: string;
    environment: string;
    idempotency_key: string;
    payload_json: string;
    state: string;
    printine_order_id: string | null;
    remote_status: string | null;
    remote_version: number;
    receipt_json: string | null;
    last_error: string | null;
    updated_at: number;
    artwork_archived_at: number | null;
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
async function uploadOrderArtworks(row: RequestRow, remote: Row) {
    if (row.artwork_archived_at) return;
    const items = Array.isArray(remote.items) ? remote.items as Row[] : [];
    for (const item of items) {
        const index = Number(item.external_item_id);
        if (!Number.isSafeInteger(index) || index < 0) throw new PrintineApiError("Printine returned an invalid artwork line.", 502);
        const manifest = ensureFrozenOrderArtworks(row.order_id, index);
        const base = "/v1/orders/" + encodeURIComponent(String(remote.id)) + "/items/" + encodeURIComponent(String(item.id));
        await printineRequest(base + "/artwork-manifest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(manifest) });
        const originals = getDb().prepare("SELECT sha256,mime_type FROM demo_order_item_artworks WHERE order_id=? AND item_index=?").all(row.order_id, index) as { sha256: string; mime_type: string }[];
        for (const original of originals) {
            const file = getDb().prepare("SELECT bytes FROM demo_order_item_artworks WHERE order_id=? AND item_index=? AND sha256=?").get(row.order_id, index, original.sha256) as { bytes: Uint8Array };
            await printineRequest(base + "/artworks/" + original.sha256, { method: "PUT", headers: { "content-type": original.mime_type }, body: file.bytes as BodyInit });
        }
    }
    getDb().prepare("UPDATE printine_order_requests SET last_error=NULL,artwork_archived_at=COALESCE(artwork_archived_at,?),updated_at=? WHERE id=?").run(now(), now(), row.id);
}
export function fulfillmentReceipt(orderId: string, fulfillmentOrderId?: string) {
    const fields = "id,state,app_id,environment,printine_order_id,remote_status,remote_version,receipt_json,last_error,artwork_archived_at,updated_at";
    const row = fulfillmentOrderId ? getDb().prepare(`SELECT ${fields} FROM printine_order_requests WHERE order_id=? AND fulfillment_order_id=?`).get(orderId, fulfillmentOrderId) as RequestRow | undefined :
        getDb().prepare(`SELECT ${fields} FROM printine_order_requests WHERE order_id=? ORDER BY created_at DESC LIMIT 1`).get(orderId) as RequestRow | undefined;
    return row ? { id: row.id, state: row.state, appId: row.app_id, environment: row.environment, printineOrderId: row.printine_order_id, status: row.remote_status, version: row.remote_version, receipt: row.receipt_json ? JSON.parse(row.receipt_json) as Row : null, error: row.last_error, sourceAssetsArchived: Boolean(row.artwork_archived_at), updatedAt: row.updated_at } : null;
}
export async function fulfillmentAccount(page = 1, options: { balanceOnly?: boolean } = {}) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new PrintineApiError("Invalid transaction page.", 400);
    const connection = await verifySavedConnection();
    const connectionIdentity = JSON.stringify([connection.appId, connection.workspaceId, connection.environment, connection.keySuffix, [...(connection.scopes ?? [])].sort()]);
    if (connection.environment !== "development")
        throw new PrintineApiError("This milestone supports Sandbox fulfillment only.", 403);
    if (!connection.scopes?.includes("fulfillment:balance:read"))
        throw new PrintineApiError("This App key cannot read fulfillment balance. Bind a Sandbox fulfillment account in Developer Center, then refresh this page.", 403);
    const envelope = await (await printineRequest("/v1/fulfillment/balance")).json() as { data?: unknown };
    const balance = envelope.data;
    if (!balance || typeof balance !== "object") throw new PrintineApiError("Printine returned an invalid balance response.", 502);
    const row = balance as Record<string, unknown>;
    if (typeof row.account_id !== "string" || !row.account_id || typeof row.account_name !== "string" || !row.account_name ||
        row.environment !== "development" || !Number.isSafeInteger(row.balance_minor) || Number(row.balance_minor) < 0 ||
        typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency) ||
        !Number.isSafeInteger(row.version) || typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at))) {
        throw new PrintineApiError("Printine returned an invalid balance response.", 502);
    }
    const safeBalance = {
        account_id: row.account_id as string,
        account_name: row.account_name as string,
        environment: "development" as const,
        balance_minor: row.balance_minor as number,
        reserved_minor: row.reserved_minor == null ? null : row.reserved_minor as number,
        available_minor: row.available_minor == null ? null : row.available_minor as number,
        currency: row.currency as string,
        version: row.version as number,
        updated_at: row.updated_at as string
    };
    if ((row.reserved_minor != null || row.available_minor != null) && (!Number.isSafeInteger(row.reserved_minor) || !Number.isSafeInteger(row.available_minor) || Number(row.reserved_minor) < 0 || Number(row.available_minor) < 0 || Number(row.balance_minor) - Number(row.reserved_minor) !== Number(row.available_minor))) throw new PrintineApiError("Printine returned an invalid available balance.", 502);
    let transactions: WalletTransactionPage | null = null;
    let transactionsError: string | null = null;
    if (!options.balanceOnly && connection.scopes.includes("fulfillment:transactions:read")) {
        try {
            const result = await (await printineRequest(`/v1/fulfillment/transactions?page=${page}`)).json() as { data?: unknown };
            transactions = walletTransactionPage(result.data, page);
        } catch {
            transactionsError = "Transactions could not be loaded. Check fulfillment:transactions:read access and try refreshing the wallet.";
        }
    }
    const currentConnection = connectionStatus();
    if (!currentConnection.connected || JSON.stringify([currentConnection.appId, currentConnection.workspaceId, currentConnection.environment, currentConnection.keySuffix, [...(currentConnection.scopes ?? [])].sort()]) !== connectionIdentity) throw new PrintineApiError("The Printine connection changed while reading the wallet. Refresh to load the current account.", 409);
    try { recordWalletSnapshot(connection, safeBalance); } catch { /* A read projection cannot break wallet access. */ }
    return { balance: safeBalance, identity: { appId: connection.appId, workspaceId: connection.workspaceId, environment: connection.environment }, refreshedAt: new Date().toISOString(), transactions, transactionsError, webhook: webhookStatus() };
}
function payloadForOrder(orderId: string, fulfillmentOrderId: string, appId: string, environment: string) {
    const db = getDb();
    const row = db.prepare("SELECT order_no,email,address_json FROM demo_orders WHERE id=?").get(orderId) as {
        order_no: string;
        email: string;
        address_json: string;
    } | undefined;
    if (!row)
        throw new PrintineApiError("Order not found.", 404);
    const address = JSON.parse(row.address_json) as Record<string, string>;
    const country = normalizeCountryCode(address.country);
    if (!country)
        throw new PrintineApiError("The saved order country is invalid.", 422);
    const fulfillmentOrder = db.prepare("SELECT external_order_id FROM demo_fulfillment_orders WHERE id=? AND order_id=? AND provider='printine'").get(fulfillmentOrderId, orderId) as { external_order_id: string } | undefined;
    if (!fulfillmentOrder?.external_order_id) throw new PrintineApiError("Printine fulfillment order not found.", 404);
    const allocations = db.prepare("SELECT item_index,quantity FROM demo_fulfillment_order_lines WHERE fulfillment_order_id=? ORDER BY item_index").all(fulfillmentOrderId) as { item_index: number; quantity: number }[];
    if (allocations.length > 10)
        throw new PrintineApiError("Printine accepts at most 10 customized lines per Sandbox order.", 422);
    const metadata = frozenOrderItemsMetadata(orderId);
    const designDigests = new Map<string, string>();
    const items: (Row & { external_item_id: string })[] = allocations.map(({ item_index: index, quantity }) => {
        const item = metadata[index] as {
            title: string; quantity: number; personalizationMode?: string;
            designSnapshot?: { appId: string; environment: string; modelId: string; modelVersion: number;
                sourceVariantId: string; sku: string; revision: number; preparationId?: string; designPending?: boolean; designAsset?: { asset_id: string; design_sha256: string; artwork_archive_required: true } };
        };
        if (!item || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > item.quantity)
            throw new PrintineApiError("The fulfillment quantity exceeds its purchased line.", 422);
        const design = item.designSnapshot;
        if (!design)
            throw new PrintineApiError("A store item cannot be sent to Printine.", 422);
        if (design.appId !== appId || design.environment !== environment)
            throw new PrintineApiError("The POD line belongs to a different App or environment.", 409);
        if (!design.sourceVariantId)
            throw new PrintineApiError("This POD line has no Printine variant mapping.", 422);
        if (!Number.isSafeInteger(design.modelVersion) || design.modelVersion < 1 ||
            !Number.isSafeInteger(design.revision) || design.revision < 1)
            throw new PrintineApiError("This customized design snapshot is not ready for Printine. Reopen the product and save it again.", 422);
        const line = { external_item_id: String(index), model_id: design.modelId, model_version: design.modelVersion,
            variant_id: design.sourceVariantId, sku: design.sku, title: item.title, quantity, design_revision: design.revision };
        if (design.preparationId && item.personalizationMode !== "easy_customize") return { ...line, prepared_design_id: design.preparationId };
        const asset = design.designAsset;
        if (asset && (!/^fda_[a-f0-9-]{36}$/.test(asset.asset_id) || !/^[a-f0-9]{64}$/.test(asset.design_sha256) || asset.artwork_archive_required !== true))
            throw new PrintineApiError("The Printine design archive reference is invalid.", 422);
        const document = asset || design.designPending || design.preparationId ? null : frozenOrderDesignInfo(orderId, index);
        if (document) designDigests.set(String(index), document.designSha256);
        const preview = db.prepare("SELECT mime_type,bytes FROM demo_order_item_previews WHERE order_id=? AND item_index=?").get(orderId, index) as {
            mime_type: string;
            bytes: Uint8Array;
        } | undefined;
        if (!preview)
            throw new PrintineApiError("This order has no frozen design preview.", 422);
        if (preview.bytes.byteLength > 550000) throw new OrderPreviewRequired();
        if (!["image/png", "image/jpeg", "image/webp"].includes(preview.mime_type))
            throw new PrintineApiError("This order preview format is not supported.", 422);
        return { ...line,
            ...(design.preparationId ? { prepared_design_id: design.preparationId } : asset ? { design_snapshot_reference: asset } : design.designPending ? { _checkout_design_pending: { item_index: index } } : document!.inlineDesign ? { design_snapshot: document!.inlineDesign } : { _design_snapshot_pending: { design_sha256: document!.designSha256 } }),
            preview: { mime_type: preview.mime_type, base64: Buffer.from(preview.bytes).toString("base64") } };
    });
    if (!items.length)
        throw new PrintineApiError("This order has no Printine POD lines. Manual products stay in the shop.", 422);
    const result = { funding_mode: "manual", external_order_id: fulfillmentOrder.external_order_id, recipient: { name: address.firstName + " " + address.lastName, country_code: country, address1: address.address1, address2: address.address2 || "", city: address.city, province: address.state || "", postal_code: address.postal || "", phone: address.phone || "", email: row.email }, items };
    if (JSON.stringify(result).length > 3000000) {
        for (const item of items) if (item.design_snapshot) {
            delete item.design_snapshot;
            item._design_snapshot_pending = { design_sha256: designDigests.get(item.external_item_id)! };
        }
    }
    if (JSON.stringify(result).length > 3000000) throw new OrderPreviewRequired();
    return result;
}
function saveArchivedDesignReference(orderId: string, index: number, reference: CheckoutDesignReference) {
    const db = getDb();
    databaseTransaction(db, () => {
        const items = frozenOrderItemsMetadata(orderId);
        const snapshot = items[index]?.designSnapshot as Row | undefined;
        if (!snapshot?.designPending) return;
        const { designPending, ...identity } = snapshot;
        void designPending;
        items[index] = { ...items[index], designSnapshot: { ...identity, designAsset: reference } };
        // New orders contain metadata only; this never opens a historical design document.
        const encoded = JSON.stringify(items);
        db.prepare("UPDATE demo_order_items_metadata SET metadata_json=? WHERE order_id=?").run(encoded, orderId);
        db.prepare("UPDATE demo_orders SET items_json=? WHERE id=?").run(encoded, orderId);
    });
}
export function stageFulfillment(orderId: string, fulfillmentOrderId: string) {
    const db = getDb();
    const group = db.prepare("SELECT app_id,environment,external_order_id FROM demo_fulfillment_orders WHERE id=? AND order_id=? AND provider='printine'").get(fulfillmentOrderId, orderId) as { app_id: string; environment: string; external_order_id: string } | undefined;
    if (!group) throw new PrintineApiError("Printine fulfillment order not found.", 404);
    const { app_id: appId, environment, external_order_id: externalId } = group;
    if (!appId || environment !== "development")
        throw new PrintineApiError("Customized checkout requires a Sandbox Printine App.", 422);
    let row = db.prepare("SELECT * FROM printine_order_requests WHERE fulfillment_order_id=?").get(fulfillmentOrderId) as RequestRow | undefined;
    if (!row) {
        const payload = JSON.stringify(payloadForOrder(orderId, fulfillmentOrderId, appId, environment));
        if (payload.length > 3000000)
            throw new PrintineApiError("This customized order exceeds Printine's Sandbox request limit.", 422);
        const archived = (JSON.parse(payload).items as Row[]).every(item => item.prepared_design_id || (item.design_snapshot_reference as Row | undefined)?.artwork_archive_required === true);
        db.prepare("INSERT INTO printine_order_requests(id,order_id,fulfillment_order_id,external_order_id,app_id,environment,idempotency_key,payload_json,artwork_archived_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
            .run(randomUUID(), orderId, fulfillmentOrderId, externalId, appId, environment, "fulfill_" + randomUUID(), payload, archived ? now() : null, now(), now());
        row = db.prepare("SELECT * FROM printine_order_requests WHERE fulfillment_order_id=?").get(fulfillmentOrderId) as RequestRow;
    }
    return row;
}
export async function submitFulfillment(orderId: string, fulfillmentOrderId?: string) {
    const db = getDb();
    const group = fulfillmentOrderId ? db.prepare("SELECT id FROM demo_fulfillment_orders WHERE id=? AND order_id=? AND provider='printine'").get(fulfillmentOrderId, orderId) as { id: string } | undefined :
        db.prepare("SELECT id FROM demo_fulfillment_orders WHERE order_id=? AND provider='printine' ORDER BY created_at,id LIMIT 1").get(orderId) as { id: string } | undefined;
    if (!group) throw new PrintineApiError("Printine fulfillment order not found.", 404);
    const payment = db.prepare("SELECT payment_status FROM demo_orders WHERE id=?").get(orderId) as { payment_status: string } | undefined;
    if (payment && !["not_required", "paid"].includes(payment.payment_status))
        throw new PrintineApiError("This order has not been paid. It can be sent to Printine after the customer completes payment.", 409);
    let row = db.prepare("SELECT * FROM printine_order_requests WHERE fulfillment_order_id=?").get(group.id) as RequestRow | undefined;
    if (!row) {
        row = stageFulfillment(orderId, group.id);
    }
    if (row.printine_order_id)
        return syncFulfillment(orderId, group.id);
    try {
        const connection = await verifySavedConnection();
        if (connection.environment !== row.environment || connection.appId !== row.app_id)
            throw new PrintineApiError(`This order belongs to Printine App ${row.app_id} (${row.environment}), but the connected App is ${connection.appId ?? "unknown"} (${connection.environment ?? "unknown"}). Reconnect the original App on this Gateway to retry this frozen order.`, 409);
        if (!connection.scopes?.includes("orders:write"))
            throw new PrintineApiError("The connected Printine App needs orders:write permission to submit this fulfillment order.", 403);
        const staged = JSON.parse(row.payload_json) as Row;
        for (const item of staged.items as Row[]) if (item._checkout_design_pending) {
            const index = Number((item._checkout_design_pending as Row).item_index);
            if (!Number.isSafeInteger(index) || index < 0 || String(index) !== item.external_item_id) throw new PrintineApiError("The frozen checkout line identity is invalid.", 409);
            const reference = await archiveCheckoutDesign(orderId, index);
            item.design_snapshot_reference = reference;
            delete item._checkout_design_pending;
            saveArchivedDesignReference(orderId, index, reference);
            row.payload_json = JSON.stringify(staged);
            db.prepare("UPDATE printine_order_requests SET payload_json=?,updated_at=? WHERE id=? AND printine_order_id IS NULL").run(row.payload_json, now(), row.id);
        }
        if ((staged.items as Row[]).every(item => item.prepared_design_id || (item.design_snapshot_reference as Row | undefined)?.artwork_archive_required === true)) {
            row.artwork_archived_at ??= now();
            db.prepare("UPDATE printine_order_requests SET artwork_archived_at=COALESCE(artwork_archived_at,?),updated_at=? WHERE id=?").run(row.artwork_archived_at, now(), row.id);
        }
        if ((staged.items as Row[]).some(item => item._design_snapshot_pending)) {
            const prepared = await prepareDesignDocuments(staged,
                item => frozenOrderDesignDocument(row!.order_id, Number(item.external_item_id), row!.app_id, row!.environment),
                printineRequest, partial => {
                    row!.payload_json = JSON.stringify(partial);
                    db.prepare("UPDATE printine_order_requests SET payload_json=?,updated_at=? WHERE id=? AND printine_order_id IS NULL").run(row!.payload_json, now(), row!.id);
                });
            row.payload_json = JSON.stringify(prepared);
            db.prepare("UPDATE printine_order_requests SET payload_json=?,updated_at=? WHERE id=? AND printine_order_id IS NULL").run(row.payload_json, now(), row.id);
        }
        const response = await printineRequest("/v1/orders", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": row.idempotency_key }, body: row.payload_json });
        const { data } = await response.json() as {
            data: Row;
        };
        saveReceipt(row, data);
        if (row.artwork_archived_at) releaseCheckoutDesigns(orderId, group.id);
        await uploadOrderArtworks(row, data);
        await syncOrderItemPrices(row.order_id, data);
        return fulfillmentReceipt(orderId, group.id);
    }
    catch (cause) {
        db.prepare("UPDATE printine_order_requests SET state=CASE WHEN printine_order_id IS NULL THEN 'failed' ELSE state END,last_error=?,updated_at=? WHERE id=?").run(cause instanceof Error ? cause.message : "Submission failed.", now(), row.id);
        safeQueueOrderNotification("fulfillment_failure", `submission:${row.id}:${row.state}`, row.order_id);
        throw cause;
    }
}
function saveReceipt(row: Pick<RequestRow, "id" | "app_id" | "environment" | "external_order_id"> & { payload_json?: string }, data: Row) {
    const externalId = row.external_order_id ?? (row.payload_json ? (JSON.parse(row.payload_json) as Row).external_order_id : null);
    if (typeof data.id !== "string" || data.app_id !== row.app_id || data.environment !== row.environment || !externalId || data.external_order_id !== externalId || !Number.isSafeInteger(data.order_version) || Number(data.order_version) < 1)
        throw new PrintineApiError("Printine returned an invalid order receipt.", 502);
    const db = getDb();
    const previous = db.prepare("SELECT remote_status,remote_version,receipt_json FROM printine_order_requests WHERE id=?").get(row.id) as {remote_status:string|null;remote_version:number;receipt_json:string|null}|undefined;
    db.prepare("UPDATE printine_order_requests SET state='accepted',printine_order_id=?,remote_status=?,remote_version=?,receipt_json=?,last_error=NULL,updated_at=? WHERE id=? AND remote_version<=?").run(data.id, String(data.status), Number(data.order_version), JSON.stringify(data), now(), row.id, Number(data.order_version));
    if (!previous || Number(data.order_version) > previous.remote_version) notifyReceipt(row.id, previous?.remote_status ?? null, previous?.receipt_json ?? null);
    applyPendingEvents(row.id);
}
/** Payment reconciliation reads only identity fields, never the frozen order design. */
export function reconcileFulfillmentPayment(orderId: string, fulfillmentOrderId: string, data: Row) {
    const row = getDb().prepare("SELECT id,app_id,environment,external_order_id FROM printine_order_requests WHERE order_id=? AND fulfillment_order_id=?").get(orderId, fulfillmentOrderId) as Pick<RequestRow, "id" | "app_id" | "environment" | "external_order_id"> | undefined;
    if (!row) throw new PrintineApiError("Printine fulfillment order not found.", 404);
    saveReceipt(row, data);
}
async function changeOrder(orderId: string, fulfillmentOrderId: string) {
    const row = getDb().prepare("SELECT id,order_id,external_order_id,app_id,environment,state,printine_order_id,remote_status,remote_version,receipt_json,last_error,updated_at,artwork_archived_at FROM printine_order_requests WHERE order_id=? AND fulfillment_order_id=?").get(orderId, fulfillmentOrderId) as RequestRow | undefined;
    if (!row?.printine_order_id) throw new PrintineApiError("Submit this fulfillment order first.", 409);
    const connection = await verifySavedConnection();
    if (connection.appId !== row.app_id || connection.environment !== row.environment || connection.environment !== "development") throw new PrintineApiError("Reconnect the Sandbox App that owns this order.", 403);
    return row;
}
export async function queryOrderChanges(orderId: string, fulfillmentOrderId: string) {
    const row = await changeOrder(orderId, fulfillmentOrderId), base = "/v1/orders/" + encodeURIComponent(row.printine_order_id!);
    let capabilities: Row = {}, changes: { items: Row[] } = { items: [] }, receipt: Row = {};
    for (let attempt = 0; attempt < 3; attempt++) {
        ({ data: capabilities } = await (await printineRequest(base + "/change-capabilities")).json());
        ({ data: changes } = await (await printineRequest(base + "/change-requests")).json());
        ({ data: receipt } = await (await printineRequest(base)).json());
        if (capabilities.order_version === receipt.order_version && changes.items.every(i => i.order_version === receipt.order_version)) break;
        if (attempt === 2) throw new PrintineApiError("Order is changing. Reconcile again before making a new request.", 409);
    }
    saveReceipt(row, receipt);
    for (const change of changes.items) recordPrintineChange(row.id, change);
    const appliedChanges = new Set(changes.items.filter(change => change.type === "change_recipient" && change.status === "applied").map(change => change.id));
    const nameCandidates = (getDb().prepare("SELECT payload_json,response_json FROM printine_change_intents WHERE request_id=? AND response_json IS NOT NULL ORDER BY created_at DESC,rowid DESC").all(row.id) as { payload_json: string; response_json: string }[])
        .flatMap(intent => {
            const response = JSON.parse(intent.response_json) as Row, payload = JSON.parse(intent.payload_json) as Row;
            return appliedChanges.has(response.id) && payload.type === "change_recipient" && payload.recipient && typeof payload.recipient === "object" && !Array.isArray(payload.recipient) ? [payload.recipient as Row] : [];
        });
    const order = getDb().prepare("SELECT address_json FROM demo_orders WHERE id=?").get(orderId) as { address_json: string };
    const originalAddress = JSON.parse(order.address_json) as Row;
    nameCandidates.push({ first_name: originalAddress.firstName, last_name: originalAddress.lastName });
    capabilities = { ...capabilities, effective_recipient: recipientWithNames(capabilities.effective_recipient as Record<string, string>, nameCandidates) };
    const pending_intents = getDb().prepare("SELECT request_key,endpoint,payload_json FROM printine_change_intents WHERE request_id=? AND response_json IS NULL ORDER BY created_at").all(row.id) as { request_key: string; endpoint: string; payload_json: string }[];
    return { capabilities, items: changes.items, timeline_events: listPrintineChangeEvents(orderId), fulfillment: fulfillmentReceipt(orderId, fulfillmentOrderId), pending_intents: pending_intents.map(i => ({ key: i.request_key, action: i.endpoint.endsWith("/confirm") ? "confirm" : i.endpoint.endsWith("/withdraw") ? "withdraw" : "submit", change_id: /\/change-requests\/([^/]+)\//.exec(i.endpoint)?.[1], payload: JSON.parse(i.payload_json) as Row })) };
}
export async function requestOrderChange(orderId: string, fulfillmentOrderId: string, action: "submit" | "confirm" | "withdraw", body: Row, changeId?: string, actorName?: string) {
    const row = await changeOrder(orderId, fulfillmentOrderId), key = body.request_key;
    if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(key) || !["submit", "confirm", "withdraw"].includes(action)) throw new PrintineApiError("Invalid change request.", 422);
    if (action !== "submit" && (typeof changeId !== "string" || !/^[a-f0-9-]{36}$/.test(changeId))) throw new PrintineApiError("Choose a valid change request.", 422);
    const endpoint = "/v1/orders/" + encodeURIComponent(row.printine_order_id!) + "/change-requests" + (action === "submit" ? "" : "/" + encodeURIComponent(changeId!) + "/" + action);
    try { changePayloadForPrintine(body); } catch (cause) { throw new PrintineApiError(cause instanceof Error ? cause.message : "Invalid recipient name.", 422); }
    const payload = JSON.stringify(body), fingerprint = hash(endpoint + ":" + payload), db = getDb();
    if (Buffer.byteLength(payload) > 24000) throw new PrintineApiError("Change request is too large.", 413);
    const prior = db.prepare("SELECT payload_hash FROM printine_change_intents WHERE request_id=? AND request_key=?").get(row.id, key) as { payload_hash: string } | undefined;
    if (prior && prior.payload_hash !== fingerprint) throw new PrintineApiError("This request key is frozen with different content. Reconcile the original request before making a new one.", 409);
    db.prepare("INSERT OR IGNORE INTO printine_change_intents(id,request_id,request_key,endpoint,payload_json,payload_hash,actor_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(), row.id, key, endpoint, payload, fingerprint, actorName || null, now(), now());
    const frozen = db.prepare("SELECT endpoint,payload_json,payload_hash FROM printine_change_intents WHERE request_id=? AND request_key=?").get(row.id, key) as { endpoint: string; payload_json: string; payload_hash: string };
    if (frozen.payload_hash !== fingerprint) throw new PrintineApiError("A concurrent request has frozen this key with different content.", 409);
    try {
        const gatewayPayload = JSON.stringify(changePayloadForPrintine(JSON.parse(frozen.payload_json) as Row));
        const { data } = await (await printineRequest(frozen.endpoint, { method: "POST", headers: { "content-type": "application/json", "Idempotency-Key": key }, body: gatewayPayload })).json() as { data: Row };
        // Keep the first accepted revision; a later idempotent replay may return a newer decision.
        db.prepare("UPDATE printine_change_intents SET response_json=CASE WHEN json_extract(response_json,'$.id') IS NOT NULL THEN response_json ELSE ? END,last_error=NULL,updated_at=? WHERE request_id=? AND request_key=?").run(JSON.stringify(data), now(), row.id, key);
        recordPrintineChange(row.id, data);
        // A successful mutation is not erased when a later status refresh is temporarily unavailable.
        try { const { data: receipt } = await (await printineRequest("/v1/orders/" + encodeURIComponent(row.printine_order_id!))).json() as { data: Row }; saveReceipt(row, receipt); } catch { /* Reconcile through queryOrderChanges or signed events. */ }
        return data;
    } catch (cause) {
        db.prepare("UPDATE printine_change_intents SET last_error=?,updated_at=? WHERE request_id=? AND request_key=?").run(cause instanceof Error ? cause.message : "Result unknown; reconcile before retrying.", now(), row.id, key);
        if (cause instanceof PrintineApiError && [400, 403, 404, 409, 413, 422].includes(cause.status)) db.prepare("UPDATE printine_change_intents SET response_json=?,updated_at=? WHERE request_id=? AND request_key=? AND response_json IS NULL").run(JSON.stringify({ rejected: true, status: cause.status }), now(), row.id, key);
        throw cause;
    }
}
export async function syncFulfillment(orderId: string, fulfillmentOrderId?: string) {
    const row = fulfillmentOrderId ? getDb().prepare("SELECT id,order_id,external_order_id,app_id,environment,state,printine_order_id,remote_status,remote_version,receipt_json,last_error,updated_at,artwork_archived_at FROM printine_order_requests WHERE order_id=? AND fulfillment_order_id=?").get(orderId, fulfillmentOrderId) as RequestRow | undefined :
        getDb().prepare("SELECT id,order_id,external_order_id,app_id,environment,state,printine_order_id,remote_status,remote_version,receipt_json,last_error,updated_at,artwork_archived_at FROM printine_order_requests WHERE order_id=? ORDER BY created_at DESC LIMIT 1").get(orderId) as RequestRow | undefined;
    if (!row?.printine_order_id)
        throw new PrintineApiError("Submit this order to Printine first.", 409);
    const connection = await verifySavedConnection();
    if (connection.appId !== row.app_id || connection.environment !== row.environment)
        throw new PrintineApiError("Reconnect the App that owns this fulfillment order.", 403);
    const { data } = await (await printineRequest("/v1/orders/" + encodeURIComponent(row.printine_order_id))).json() as {
        data: Row;
    };
    saveReceipt(row, data);
    if (row.artwork_archived_at && fulfillmentOrderId) releaseCheckoutDesigns(orderId, fulfillmentOrderId);
    try {
        if (connection.scopes?.includes("orders:write")) await syncOrderItemPrices(row.order_id, data);
        if (!row.artwork_archived_at) throw new PrintineApiError("Status synced. Complete this historical order’s source archive through Printine; Orders cannot retrieve design files.", 409);
    }
    catch (cause) {
        getDb().prepare("UPDATE printine_order_requests SET last_error=?,updated_at=? WHERE id=?").run(cause instanceof Error ? cause.message : "Artwork archival failed.", now(), row.id);
        throw cause;
    }
    return fulfillmentReceipt(orderId, fulfillmentOrderId);
}
export function webhookStatus() {
    const row = getDb().prepare("SELECT app_id,environment FROM printine_webhook_settings WHERE id=1").get() as {
        app_id: string;
        environment: string;
    } | undefined;
    const connection = connectionStatus();
    return { configured: Boolean(deploymentSecret('PRINTINE_WEBHOOK_SECRET') ? connection.connected : row && row.app_id === connection.appId && row.environment === connection.environment), credentialSource: deploymentSecret('PRINTINE_WEBHOOK_SECRET') ? 'worker' : row ? 'database' : 'none', path: "/api/printine/webhook" };
}
export async function saveWebhookSecret(secret: string) {
    assertDynamicCredential('PRINTINE_WEBHOOK_SECRET',true);
    const connection = connectionStatus();
    if (!connection.connected || connection.environment !== "development" || !connection.appId)
        throw new PrintineApiError("Connect a Sandbox App first.", 409);
    if (!/^whsec_[A-Za-z0-9_-]{20,160}$/.test(secret))
        throw new PrintineApiError("Paste the signing secret from Developer Center.", 422);
    const encrypted = await protectCredential(secret, webhookCredentialContext({app_id:connection.appId,environment:connection.environment}));
    getDb().prepare("INSERT INTO printine_webhook_settings(id,app_id,environment,secret_encrypted,updated_at) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET app_id=excluded.app_id,environment=excluded.environment,secret_encrypted=excluded.secret_encrypted,updated_at=excluded.updated_at").run(connection.appId, connection.environment, encrypted, now());
    return webhookStatus();
}
const designedProductEvents = new Set(["product.published", "product.updated", "product.unpublished", "product.retired",
    "product.restored", "product.access.granted", "product.access.revoked"]);

export function receiveWebhook(raw: string, header: string) {
    const startedAt = Date.now(), log = webhookLogContext();
    function reject(code: string, message: string, status: number): never {
        Object.assign(log, { outcome: "rejected", code, message, httpStatus: status });
        throw new PrintineApiError(message, status);
    }
    const identifier = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,100}$/.test(value) ? value : null;
    try {
        if (Buffer.byteLength(raw, "utf8") > MAX_WEBHOOK_BYTES)
            reject("payload_too_large", "Webhook payload exceeds 20 KB.", 413);
        let config = getDb().prepare("SELECT * FROM printine_webhook_settings WHERE id=1").get() as {
            app_id: string; environment: string; secret_encrypted: string;
        } | undefined;
        const managedSecret=deploymentSecret('PRINTINE_WEBHOOK_SECRET');
        if(managedSecret){const c=connectionStatus();if(c.connected&&c.appId&&c.environment)config={app_id:c.appId,environment:c.environment,secret_encrypted:''};}
        if (!config) reject("not_configured", "Webhook signing secret is not configured.", 503);
        const timestamp = /(?:^|[, ]+)t=([0-9]+)(?=,| |$)/.exec(header)?.[1];
        const provided = /(?:^|[, ]+)v1=([a-f0-9]{64})(?=,| |$)/.exec(header)?.[1];
        log.signature = "rejected";
        if (!timestamp || !provided || !Number.isSafeInteger(Number(timestamp)) || Math.abs(now() - Number(timestamp)) > 300)
            reject("signature_expired_or_missing", "Invalid or expired webhook signature.", 401);
        const expected = createHmac("sha256", managedSecret ?? revealCredential(config.secret_encrypted, webhookCredentialContext(config))).update(timestamp + "." + raw).digest();
        if (!timingSafeEqual(Buffer.from(provided, "hex"), expected))
            reject("signature_invalid", "Invalid webhook signature.", 401);
        log.signature = "verified";
        const connection = connectionStatus();
        if (!connection.connected || connection.appId !== config.app_id || connection.environment !== config.environment)
            reject("app_disconnected", "Webhook App is no longer connected.", 403);
        let parsed: unknown;
        try { parsed = JSON.parse(raw); }
        catch { reject("invalid_json", "Invalid event JSON.", 422); }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) reject("invalid_event", "Invalid event object.", 422);
        const event = parsed as Row;
        Object.assign(log, { eventId: identifier(event.event_id ?? event.id), eventType: identifier(event.type), isTest: event.test === true });
        // Developer Center signs test payloads without App/environment or real order fields.
        if (event.test === true) {
            if ((event.app_id !== undefined && event.app_id !== config.app_id) || (event.environment !== undefined && event.environment !== config.environment))
                reject("app_mismatch", "Event belongs to another App or environment.", 403);
            Object.assign(log, { httpStatus: 200, outcome: "test", code: "test_accepted", message: "Test received and signature verified. No order was changed." });
            return { received: true, test: true };
        }
        if (event.app_id !== config.app_id || event.environment !== config.environment)
            reject("app_mismatch", "Event belongs to another App or environment.", 403);
        if (designedProductEvents.has(String(event.type))) {
            if (event.schema_version !== 1 || !identifier(event.event_id) || typeof event.product_id !== "string" ||
                !/^prd_[a-zA-Z0-9_-]{1,150}$/.test(event.product_id)) reject("invalid_product_event", "Invalid designed product event.", 422);
            Object.assign(log, { httpStatus: 200, outcome: "queued", code: "product_sync_requested",
                message: "Verified product change notification. The store checks the current catalog state." });
            return { received: true, eventId: String(event.event_id), product: { productId: event.product_id,
                appId: config.app_id, environment: config.environment } };
        }
        const data = event.data as Row;
        if (data && data.funding !== undefined && !readPrintineFunding(data)) reject("invalid_funding", "Invalid fulfillment funding projection.", 422);
        if (typeof event.event_id !== "string" || !event.event_id || event.event_id.length > 100 || typeof event.order_id !== "string" || !event.order_id || typeof event.external_order_id !== "string" || !event.external_order_id || !Number.isSafeInteger(event.order_version) || Number(event.order_version) < 1 || !data || typeof data !== "object" || Array.isArray(data) || !["created", "production", "fulfillment", "shipped", "delivered", "exception", "cancelled"].includes(String(data.status)))
            reject("invalid_fulfillment_event", "Invalid fulfillment event.", 422);
        Object.assign(log, { externalOrderId: identifier(event.external_order_id), printineOrderId: identifier(event.order_id), orderVersion: Number(event.order_version) });
        const db = getDb(), row = db.prepare("SELECT * FROM printine_order_requests WHERE external_order_id=? AND app_id=? AND environment=?").get(event.external_order_id, config.app_id, config.environment) as RequestRow | undefined;
        if (!row) reject("order_not_found", "No matching submitted shop order.", 404);
        log.orderId = row.order_id;
        if (row.printine_order_id && row.printine_order_id !== event.order_id)
            reject("order_identity_mismatch", "Printine order identity mismatch.", 409);
        const existing = db.prepare("SELECT payload_hash FROM printine_received_events WHERE event_id=?").get(event.event_id) as { payload_hash: string } | undefined;
        if (existing && existing.payload_hash !== hash(raw)) reject("event_id_conflict", "Event ID conflict.", 409);
        db.prepare("INSERT OR IGNORE INTO printine_received_events(event_id,request_id,order_version,payload_hash,payload_json,created_at) VALUES(?,?,?,?,?,?)").run(event.event_id, row.id, Number(event.order_version), hash(raw), raw, now());
        applyPendingEvents(row.id);
        const pending = !row.printine_order_id;
        const stale = Number(event.order_version) <= row.remote_version;
        Object.assign(log, { httpStatus: 200,
            outcome: existing ? "duplicate" : pending ? "queued" : stale ? "stale" : "applied",
            code: existing ? "duplicate_event" : pending ? "awaiting_order_receipt" : stale ? "older_order_version" : "order_updated",
            message: existing ? "This event was already received. No duplicate update was made." : pending ? "Event saved; waiting for the Printine submission receipt before applying it." : stale ? "A newer or equal order version is already saved. No status was overwritten." : "Fulfillment status and order receipt updated successfully." });
        return { received: true, eventId: event.event_id };
    } finally {
        recordWebhookLog(log, startedAt);
    }
}
function applyPendingEvents(requestId: string) {
    const db = getDb();
    databaseTransaction(db, () => {
        const row = db.prepare("SELECT * FROM printine_order_requests WHERE id=?").get(requestId) as RequestRow;
        if (row.printine_order_id) {
            const events = db.prepare("SELECT event_id,order_version,payload_json FROM printine_received_events WHERE request_id=? AND applied=0 ORDER BY order_version").all(requestId) as {
                event_id: string;
                order_version: number;
                payload_json: string;
            }[];
            for (const item of events) {
                const event = JSON.parse(item.payload_json) as Row;
                if (event.order_id !== row.printine_order_id)
                    continue;
                recordPrintineChangeWebhook(row.id, event);
                if (item.order_version > row.remote_version) {
                    const receipt = JSON.parse(row.receipt_json || "{}") as Row;
                    const priorReceipt=row.receipt_json ?? null, priorStatus=String(receipt.status ?? "");
                    Object.assign(receipt, event.data, { order_version: item.order_version });
                    if (Array.isArray((event.data as Row).cancelled_items) && Array.isArray(receipt.items)) {
                        const cancelled = (event.data as Row).cancelled_items as { item_id: string; quantity: number }[];
                        receipt.items = (receipt.items as Row[]).map(i => ({ ...i, cancelled_quantity: cancelled.find(line => line.item_id === i.id)?.quantity ?? i.cancelled_quantity ?? 0 }));
                    }
                    db.prepare("UPDATE printine_order_requests SET remote_status=?,remote_version=?,receipt_json=?,updated_at=? WHERE id=? AND remote_version<?").run(String((event.data as Row).status), item.order_version, JSON.stringify(receipt), now(), row.id, item.order_version);
                    notifyReceipt(row.id, priorStatus, priorReceipt);
                    row.remote_version = item.order_version;
                    row.receipt_json = JSON.stringify(receipt);
                }
                db.prepare("UPDATE printine_received_events SET applied=1 WHERE event_id=?").run(item.event_id);
            }
        }
    });
}

function notifyReceipt(requestId: string, previousStatus: string | null, previousJson: string | null) {
  try {
    const row = getDb().prepare('SELECT order_id,fulfillment_order_id,remote_status,remote_version,receipt_json FROM printine_order_requests WHERE id=?').get(requestId) as {order_id:string;fulfillment_order_id:string;remote_status:string;remote_version:number;receipt_json:string}|undefined;
    if (!row) return;
    const receipt=JSON.parse(row.receipt_json) as Row, funding=readPrintineFunding(receipt);
    if (funding?.mode==='manual' && ['awaiting_payment','awaiting_funds'].includes(funding.status)) safeQueueOrderNotification('payment_required',`${requestId}:${funding.version}`,row.order_id);
    const previous=JSON.parse(previousJson ?? "{}") as Row;
    const cancelled=(value:Row)=>Array.isArray(value.items)?value.items.reduce((sum:number,item:unknown)=>sum+(item&&typeof item==="object"&&Number.isSafeInteger((item as Row).cancelled_quantity)?Number((item as Row).cancelled_quantity):0),0):0;
    const cancellation=(row.remote_status==='cancelled'&&previousStatus!=='cancelled')||cancelled(receipt)>cancelled(previous);
    const shipmentChanged=JSON.stringify(readPrintineShipments(receipt))!==JSON.stringify(readPrintineShipments(previous));
    const labels:Record<string,string>={created:'Fulfillment accepted.',production:'Production is in progress.',fulfillment:'The order is being prepared for shipment.',shipped:'The order has shipped.',delivered:'Delivery has been recorded.',exception:'The fulfillment provider reported an issue.',cancelled:'Cancellation has been confirmed.'};
    if(cancellation)safeQueueOrderNotification('cancellation',`${requestId}:${row.remote_version}`,row.order_id);
    else if(row.remote_status!==previousStatus||shipmentChanged)safeQueueOrderNotification(row.remote_status==='shipped'?'shipping':'fulfillment_update',`${requestId}:${row.remote_version}`,row.order_id,{detail:labels[row.remote_status]??'The fulfillment status changed.',fulfillmentOrderId:row.fulfillment_order_id});
    if(row.remote_status==='exception')safeQueueOrderNotification('fulfillment_failure',`${requestId}:exception:${row.remote_version}`,row.order_id);
  } catch { /* Optional mail never changes receipt reconciliation. */ }
}

export function removeWebhookSecret() { assertDynamicCredential('PRINTINE_WEBHOOK_SECRET',true); getDb().prepare('DELETE FROM printine_webhook_settings WHERE id=1').run(); return webhookStatus(); }
