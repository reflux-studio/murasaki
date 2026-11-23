import { useState } from "react";

// Simulated business-coupled component that ds-extract must strip into a pure-UI Visual Twin
export function OrderActionButton({ orderId }: { orderId: string }) {
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    setSubmitting(true);
    await fetch(`/api/orders/${orderId}/confirm`, { method: "POST" });
    setSubmitting(false);
  }

  return (
    <button
      type="button"
      disabled={submitting}
      onClick={handleConfirm}
      style={{
        background: "var(--brand-primary)",
        color: "#ffffff",
        borderRadius: "var(--brand-radius-md)",
        padding: "8px 16px",
      }}
    >
      {submitting ? "Processing..." : "Confirm Order"}
    </button>
  );
}
