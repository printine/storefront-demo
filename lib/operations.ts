export type AttentionKind = 'fulfillment_failed' | 'payment_uncertain' | 'printine_payment' | 'paid_unfulfilled';
export type AttentionItem = { key: string; label: string; count: number; severity: 'failure' | 'action' | 'warning'; href: string; unit: string; detail: string };
export type AttentionResult = { items: AttentionItem[]; distinctOrders: number; printineConnected: boolean; generatedAt: number };
export type ProfitPeriod = 'today' | '7d' | '30d';
export type ProfitResult = {
 period: ProfitPeriod; from: number; to: number; currency: 'USD'; environment: 'Sandbox';
 orders: number; completeOrders: number; revenueMinor: number | null; refundsMinor: number | null;
 printineCostsMinor: number | null; stripeFeesMinor: number | null; otherCostsMinor: number | null;
 grossProfitMinor: number | null; grossMarginPercent: number | null; incomplete: { reason: string; orders: number }[];
 confirmedByCurrency: Record<string, { revenue: number; refunds: number; printine: number; fees: number; other: number }>;
};
