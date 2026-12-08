export const ORDER_CHANNELS = ["customer", "event", "showroom"] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const ORDER_STATUSES = [
  "new",
  "in_progress",
  "ready",
  "completed",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const FULFILMENT_TYPES = ["pickup", "delivery"] as const;
export type FulfilmentType = (typeof FULFILMENT_TYPES)[number];

export type PaymentStatus = "unpaid" | "deposit" | "paid";

export function isOrderChannel(v: unknown): v is OrderChannel {
  return typeof v === "string" && (ORDER_CHANNELS as readonly string[]).includes(v);
}

export function isOrderStatus(v: unknown): v is OrderStatus {
  return typeof v === "string" && (ORDER_STATUSES as readonly string[]).includes(v);
}

export function isFulfilmentType(v: unknown): v is FulfilmentType {
  return typeof v === "string" && (FULFILMENT_TYPES as readonly string[]).includes(v);
}

/**
 * Dough batch suggestion: quantity divided by jars per dough batch, rounded up.
 * Example: 30 / 15 = 2, 31 / 15 = 3.
 */
export function suggestDoughBatches(qty: number, jarsPerBatch: number): number {
  if (!Number.isInteger(qty) || qty < 1) {
    throw new Error("Quantity must be at least 1");
  }
  if (!Number.isInteger(jarsPerBatch) || jarsPerBatch < 1) {
    throw new Error("Jars per dough batch must be at least 1");
  }
  return Math.ceil(qty / jarsPerBatch);
}

export function calculateOrderTotalSen(
  items: { qty: number; unit_price_sen: number }[],
  deliveryChargeSen: number,
): number {
  const itemsTotal = items.reduce((sum, item) => sum + item.qty * item.unit_price_sen, 0);
  return itemsTotal + deliveryChargeSen;
}

/**
 * Payment status is always derived from total paid vs order total.
 */
export function derivePaymentStatus(totalPaidSen: number, totalSen: number): PaymentStatus {
  if (totalPaidSen <= 0) return "unpaid";
  if (totalPaidSen < totalSen) return "deposit";
  return "paid";
}

export function remainingBalanceSen(totalPaidSen: number, totalSen: number): number {
  return Math.max(0, totalSen - totalPaidSen);
}
