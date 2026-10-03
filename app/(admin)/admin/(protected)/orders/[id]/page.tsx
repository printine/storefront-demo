"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ORDERS, money } from "@/lib/admin/mock-data";
import { Tag } from "@/components/admin/ui";

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const seed = ORDERS.find((o) => o.id === id) ?? ORDERS[0];
  const [order, setOrder] = useState(seed);
  const [note, setNote] = useState("");
  const [addressOpen, setAddressOpen] = useState(false);
  const [address, setAddress] = useState(seed.address);
  const submitted = order.printine === "submitted";

  function addNote() {
    if (!note.trim()) return;
    setOrder({
      ...order,
      timeline: [{ time: "Now", title: "Admin note", detail: note }, ...order.timeline],
    });
    setNote("");
  }

  function retry() {
    if (order.printine === "submitted") return;
    setOrder({
      ...order,
      printine: "submitted",
      fulfillment: "in_production",
      printineOrderId: order.printineOrderId ?? `PT-RETRY-${order.orderNo}`,
      error: undefined,
      timeline: [
        { time: "Now", title: "Retry submission", detail: "Idempotent retry succeeded. No duplicate fulfillment order." },
        ...order.timeline,
      ],
    });
  }

  function downloadArtwork() {
    const blob = new Blob([`Original artwork placeholder for ${order.item.artworkName}`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = order.item.artworkName;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="order-page">
      <div className="head order-head">
        <div>
          <button className="back-link" onClick={() => router.push("/admin/orders")}>← Back to orders</button>
          <div className="eyebrow">ORDER DETAILS <span>·</span> {order.date}</div>
          <h1>Order #{order.orderNo}</h1>
          <div className="order-statuses">
            <Tag>{order.payment}</Tag>{" "}
            <Tag tone="green">{order.fulfillment.replaceAll("_", " ")}</Tag>{" "}
            <Tag>{order.printine === "submitted" ? "Submitted to Printine" : order.printine}</Tag>
            {order.guest ? (
              <>
                {" "}
                <Tag>Guest</Tag>
              </>
            ) : null}
          </div>
        </div>
        <button className="btn" onClick={() => document.getElementById("order-note")?.focus()}>Add note <span aria-hidden="true">↗</span></button>
      </div>
      <div className="editor">
        <div className="stack">
          <div className="box">
            <h3>Order items</h3>
            <div className="order-item">
              <div className="order-thumbnail" aria-hidden="true">✳</div>
              <div>
                <b>{order.item.title}</b>
                <div className="muted">
                  {order.item.variant} · SKU {order.item.sku}
                </div>
                <p>
                  <b>{money(order.item.unitPrice)}</b> × {order.item.qty}
                </p>
              </div>
              <b>{money(order.item.unitPrice * order.item.qty)}</b>
            </div>
            {order.item.isPod ? (
              <>
                <div className="order-divider" />
                <div className="design">
                  <div className="preview">DESIGN<span>✦</span></div>
                  <div>
                    <b>Customer design</b>
                    <p className="muted">Original artwork for this order item. design.json is not exposed.</p>
                    <div className="file">
                      <span>
                        {order.item.artworkName}
                        <br />
                        <small className="muted">Original artwork</small>
                      </span>
                      <button className="btn" onClick={downloadArtwork}>
                        Download
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </div>
          <div className="box">
            <h3>Payment</h3>
            <div className="order-summary">
              <div><span>Subtotal</span><strong>{money(order.subtotal)}</strong></div>
              <div><span>Shipping</span><strong>{money(order.shipping)}</strong></div>
              <div className="order-total"><span>Total paid</span><strong>{money(order.total)}</strong></div>
            </div>
          </div>
          <div className="box">
            <h3>Timeline</h3>
            <input
              id="order-note"
              className="input"
              placeholder="Leave a comment..."
              style={{ marginBottom: 20 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addNote();
              }}
            />
            <div className="timeline">
              {order.timeline.map((event) => (
                <div className="event" key={`${event.time}-${event.title}`}>
                  <time>{event.time}</time>
                  <br />
                  <b>{event.title}</b>
                  {event.detail ? <div className="muted">{event.detail}</div> : null}
                </div>
              ))}
            </div>
          </div>
        </div>
        <aside className="stack">
          <div className="box fulfillment-box">
            <h3>Printine Fulfillment</h3>
            {order.printine === "failed" ? <Tag tone="red">Failed</Tag> : <Tag tone="green">Submitted successfully</Tag>}
            <div className="fulfillment-id"><span className="muted">Printine order ID</span><strong>{order.printineOrderId ?? "—"}</strong></div>
            {order.error ? <p className="muted">{order.error}</p> : null}
            {order.tracking ? (
              <p className="muted">
                Tracking <b>{order.tracking}</b>
              </p>
            ) : null}
            <div className="fulfillment-actions">
              {order.printine === "failed" ? (
                <button className="btn primary" onClick={retry}>
                  Retry submission
                </button>
              ) : null}
              <span className="muted">Demo fulfillment data</span>
            </div>
          </div>
          <div className="box">
            <h3>Customer</h3>
            <b>{order.customerName}</b>
            <p className="muted">
              {order.customerEmail}
              <br />
              {order.guest ? "Guest checkout" : `${order.customerOrders} orders`}
            </p>
          </div>
          <div className="box">
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <h3>Shipping address</h3>
              <button className="btn" onClick={() => setAddressOpen(true)}>
                Edit
              </button>
            </div>
            <b>
              {order.address.firstName} {order.address.lastName}
            </b>
            <p className="muted">
              {order.address.phone}
              <br />
              {order.address.address1}
              <br />
              {order.address.city}, {order.address.state} {order.address.postal}
              <br />
              {order.address.country}
            </p>
          </div>
          <div className="box">
            <h3>Notes</h3>
            <p className="muted">No notes from customer.</p>
          </div>
        </aside>
      </div>

      {addressOpen ? (
        <div className="modal show">
          <div className="modalbox">
            <h2>Edit shipping address</h2>
            {submitted ? (
              <p className="muted">
                This order is already submitted to Printine. Store address changes may not update the fulfillment order unless an explicit synchronization API is used.
              </p>
            ) : (
              <p className="muted">Recipient snapshot is stored on the order.</p>
            )}
            <div className="grid2">
              <div className="field">
                <label>First name</label>
                <input className="input" value={address.firstName} onChange={(e) => setAddress({ ...address, firstName: e.target.value })} />
              </div>
              <div className="field">
                <label>Last name</label>
                <input className="input" value={address.lastName} onChange={(e) => setAddress({ ...address, lastName: e.target.value })} />
              </div>
              <div className="field">
                <label>Phone</label>
                <input className="input" value={address.phone} onChange={(e) => setAddress({ ...address, phone: e.target.value })} />
              </div>
              <div className="field">
                <label>Country</label>
                <input className="input" value={address.country} onChange={(e) => setAddress({ ...address, country: e.target.value })} />
              </div>
              <div className="field" style={{ gridColumn: "1 / -1" }}>
                <label>Address</label>
                <input className="input" value={address.address1} onChange={(e) => setAddress({ ...address, address1: e.target.value })} />
              </div>
              <div className="field">
                <label>City</label>
                <input className="input" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} />
              </div>
              <div className="field">
                <label>State</label>
                <input className="input" value={address.state} onChange={(e) => setAddress({ ...address, state: e.target.value })} />
              </div>
              <div className="field">
                <label>Postal code</label>
                <input className="input" value={address.postal} onChange={(e) => setAddress({ ...address, postal: e.target.value })} />
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <button className="btn" onClick={() => setAddressOpen(false)}>
                Cancel
              </button>{" "}
              <button
                className="btn primary"
                onClick={() => {
                  setOrder({
                    ...order,
                    address,
                    timeline: [{ time: "Now", title: "Shipping address edited", detail: "Local order snapshot updated." }, ...order.timeline],
                  });
                  setAddressOpen(false);
                }}
              >
                Save address
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
