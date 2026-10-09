"use client";

import { useEffect, useState } from "react";
import type { DemoOrderComment } from "@/lib/server/demo-orders";
import type { FulfillmentEvent } from "@/lib/server/order-fulfillment";
import { printineChangeEventTitle, type PrintineChangeEvent } from "@/lib/printine-changes";
import { ORDER_CHANGES_UPDATED } from "@/lib/admin/order-change-events";

type Props = { orderId: string; actorName: string; createdAt: number; addressUpdatedAt: number | null; initialComments: DemoOrderComment[]; fulfillmentEvents: FulfillmentEvent[]; printineChangeEvents: PrintineChangeEvent[] };

function timestamp(seconds: number) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }).format(new Date(seconds * 1000));
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "S";
}

export default function OrderTimeline({ orderId, actorName, createdAt, addressUpdatedAt, initialComments, fulfillmentEvents, printineChangeEvents }: Props) {
  const [comments, setComments] = useState(initialComments);
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const [updatedChanges, setUpdatedChanges] = useState<PrintineChangeEvent[]>([]);
  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<{ orderId: string; events: PrintineChangeEvent[] }>).detail;
      if (detail?.orderId === orderId) setUpdatedChanges(detail.events);
    };
    window.addEventListener(ORDER_CHANGES_UPDATED, update);
    return () => window.removeEventListener(ORDER_CHANGES_UPDATED, update);
  }, [orderId]);

  async function post(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (posting || !draft.trim()) return;
    setPosting(true); setError("");
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/comments`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-printine-request": "1" },
        body: JSON.stringify({ comment: draft }),
      });
      const result = await response.json() as { comment?: DemoOrderComment; error?: string };
      const savedComment = result.comment;
      if (!response.ok || !savedComment) throw new Error(result.error || "Comment could not be posted.");
      setComments((current) => [savedComment, ...current]); setDraft("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Comment could not be posted."); }
    finally { setPosting(false); }
  }

  const events = [
    ...comments.map((comment) => ({ key: comment.id, at: comment.createdAt, kind: "comment" as const, comment })),
    ...fulfillmentEvents.map((fulfillment) => ({ key: fulfillment.id, at: fulfillment.createdAt, kind: "fulfillment" as const, fulfillment })),
    ...Array.from(new Map([...printineChangeEvents, ...updatedChanges].map(change => [change.id, change])).values()).map(change => ({ key: change.id, at: change.createdAt, kind: "printine" as const, change })),
    ...(addressUpdatedAt ? [{ key: "address", at: addressUpdatedAt, kind: "address" as const }] : []),
    { key: "created", at: createdAt, kind: "created" as const },
  ].sort((a, b) => b.at - a.at || (a.kind === "fulfillment" ? -1 : b.kind === "fulfillment" ? 1 : a.kind === "comment" ? -1 : b.kind === "comment" ? 1 : 0));

  return <section id="order-timeline" className="order-timeline" aria-label="Order timeline">
    <h3>Timeline</h3>
    <form className="order-timeline__composer" onSubmit={post}>
      <div className="order-timeline__composer-main"><span className="order-timeline__avatar" aria-hidden="true">{initials(actorName)}</span><label htmlFor="order-comment" className="sr-only">Leave an internal comment</label><textarea id="order-comment" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} rows={2} placeholder="Leave a comment…" /></div>
      <div className="order-timeline__composer-foot"><span>Only store staff can see comments</span><button className="btn primary" type="submit" disabled={posting || !draft.trim()}>{posting ? "Posting…" : "Post comment"}</button></div>
      {error && <p className="err" role="alert">{error}</p>}
    </form>
    <ol className="order-timeline__events">{events.map((event) => <li className={`order-timeline__event order-timeline__event--${event.kind}`} key={event.key}>
      <span className="order-timeline__marker" aria-hidden="true">{event.kind === "comment" ? initials(event.comment.authorName) : ""}</span>
      <div className="order-timeline__event-body">{event.kind === "comment" ? <><strong>{event.comment.authorName}</strong><p>{event.comment.body}</p></> : event.kind === "fulfillment" ? <><strong>{event.fulfillment.title}</strong><p>By {event.fulfillment.actorName} · Store fulfillment</p><details className="order-timeline__details"><summary>View details</summary><p>{event.fulfillment.detail}</p></details></> : event.kind === "printine" ? <>
        <strong>{printineChangeEventTitle(event.change)}</strong>
        <p>{event.change.actorName ? `By ${event.change.actorName} · ` : ""}Printine fulfillment{event.change.externalOrderId ? ` · ${event.change.externalOrderId}` : ""}</p>
        {event.change.resultReason ? <p className={event.change.status === "rejected" ? "order-timeline__rejection" : undefined}>{event.change.status === "rejected" ? "Rejection reason" : event.change.action === "confirm" || event.change.action === "withdraw" ? "Action reason" : "Fulfillment response"}: {event.change.resultReason}</p> : event.change.status === "rejected" ? <p>Rejection reason has not been provided. Refresh requests to check again.</p> : null}
        <details className="order-timeline__details"><summary>View request details</summary>{event.change.requestReason ? <p>Request reason: {event.change.requestReason}</p> : null}{event.change.detail ? <p>{event.change.detail}</p> : null}<p>Request {event.change.changeId} · revision {event.change.requestVersion}</p></details>
      </> : event.kind === "address" ? <><strong>Shipping address updated</strong><p>The delivery address for this order was changed by store staff.</p></> : <><strong>Demo checkout saved</strong><p>The order was recorded. No payment was taken. Provider requests are tracked in their fulfillment cards.</p></>}</div>
      <time dateTime={new Date(event.at * 1000).toISOString()}>{timestamp(event.at)}</time>
    </li>)}</ol>
  </section>;
}
