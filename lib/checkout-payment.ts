/** sessionStorage entry that lets the Stripe return pages reopen a guest order. */
export const STRIPE_PENDING_KEY = "printine_stripe_checkout";

export const orderPaymentLabels = { not_required: "Not charged", pending: "Awaiting payment", paid: "Paid · Stripe test", expired: "Payment not completed" } as const;
export const orderPaymentDetails = { not_required: "Demo checkout · Printine paid separately", pending: "Customer is on Stripe Checkout · nothing sent for production",
  paid: "Stripe test mode · no real money moved", expired: "Stripe session ended unpaid · nothing sent for production" } as const;
