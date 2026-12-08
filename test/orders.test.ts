import { describe, expect, it } from "vitest";
import { createApp } from "../src/index";
import {
  calculateOrderTotalSen,
  derivePaymentStatus,
  suggestDoughBatches,
} from "../src/lib/orders";
import { createTestEnv } from "./helpers/d1";

const app = createApp();

async function jsonReq(
  env: ReturnType<typeof createTestEnv>,
  path: string,
  method: string,
  body?: unknown,
) {
  const res = await app.request(
    path,
    {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env,
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

async function seedProductAndCustomer(env: ReturnType<typeof createTestEnv>) {
  const p = await jsonReq(env, "/api/products", "POST", {
    name: "Chocolate",
    price_sen: 800,
    jars_per_batch: 15,
  });
  const c = await jsonReq(env, "/api/customers", "POST", {
    name: "Kak Aminah",
    phone: "012-3456789",
    note: "Event",
  });
  return {
    product: p.data.product as { id: number; price_sen: number },
    customer: c.data.customer as { id: number },
  };
}

describe("Phase 3: Order domain helpers", () => {
  it("rounds dough batch suggestions up (30/15=2, 31/15=3)", () => {
    expect(suggestDoughBatches(30, 15)).toBe(2);
    expect(suggestDoughBatches(31, 15)).toBe(3);
    expect(suggestDoughBatches(1, 15)).toBe(1);
  });

  it("calculates order total and derives payment status", () => {
    expect(calculateOrderTotalSen([{ qty: 31, unit_price_sen: 700 }], 1500)).toBe(23200);
    expect(derivePaymentStatus(0, 23200)).toBe("unpaid");
    expect(derivePaymentStatus(5000, 23200)).toBe("deposit");
    expect(derivePaymentStatus(23200, 23200)).toBe("paid");
    expect(derivePaymentStatus(25000, 23200)).toBe("paid");
  });
});

describe("Phase 3: Orders, Payments, and Delivery API", () => {
  it("runs the spec worked example: 31 jars @ RM7 override + RM15 delivery = RM232, 3 dough batches, deposit + balance", async () => {
    const env = createTestEnv();
    const { product, customer } = await seedProductAndCustomer(env);

    const created = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      order_date: "2026-12-05",
      fulfilment: "delivery",
      address: "12 Jalan Mawar, Shah Alam",
      delivery_date: "2026-12-07",
      delivery_time: "2:00 PM",
      delivery_charge_sen: 1500,
      delivery_cost_sen: 2000,
      items: [{ product_id: product.id, qty: 31, unit_price_sen: 700 }],
    });

    expect(created.status).toBe(201);
    const order = created.data.order as Record<string, unknown>;
    expect(order.total_sen).toBe(23200);
    expect(order.delivery_cost_sen).toBe(2000);
    expect(order.payment_status).toBe("unpaid");
    expect(order.balance_sen).toBe(23200);
    const items = order.items as Record<string, unknown>[];
    expect(items[0].dough_batches_suggested).toBe(3);
    expect(items[0].unit_price_sen).toBe(700);

    // Product catalog price stays RM8.00 and later catalog changes do not affect saved order
    await jsonReq(env, `/api/products/${product.id}`, "PATCH", { price_sen: 1000 });
    const refetched = await jsonReq(env, `/api/orders/${order.id}`, "GET");
    const refetchedOrder = refetched.data.order as Record<string, unknown>;
    expect(refetchedOrder.total_sen).toBe(23200);
    expect((refetchedOrder.items as Record<string, unknown>[])[0].unit_price_sen).toBe(700);

    // Record RM50 deposit
    const dep = await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 5000,
      paid_at: "2026-12-05",
      note: "Deposit",
    });
    expect(dep.status).toBe(201);
    expect((dep.data.order as Record<string, unknown>).payment_status).toBe("deposit");
    expect((dep.data.order as Record<string, unknown>).balance_sen).toBe(18200);

    // Overpayment and zero/negative payments are refused
    const over = await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 18201,
      paid_at: "2026-12-10",
    });
    expect(over.status).toBe(400);

    const zero = await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 0,
      paid_at: "2026-12-10",
    });
    expect(zero.status).toBe(400);

    // Record remaining RM182
    const full = await jsonReq(env, `/api/orders/${order.id}/payments`, "POST", {
      amount_sen: 18200,
      paid_at: "2026-12-10",
    });
    expect(full.status).toBe(201);
    expect((full.data.order as Record<string, unknown>).payment_status).toBe("paid");
    expect((full.data.order as Record<string, unknown>).balance_sen).toBe(0);
  });

  it("enforces pickup/delivery rules and refuses invalid quantities", async () => {
    const env = createTestEnv();
    const { product, customer } = await seedProductAndCustomer(env);

    // Pickup cannot have delivery charge
    const badPickup = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      fulfilment: "pickup",
      delivery_charge_sen: 500,
      items: [{ product_id: product.id, qty: 2 }],
    });
    expect(badPickup.status).toBe(400);

    // Delivery requires address and delivery_date
    const missingAddr = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      fulfilment: "delivery",
      delivery_date: "2026-12-07",
      items: [{ product_id: product.id, qty: 2 }],
    });
    expect(missingAddr.status).toBe(400);

    const missingDate = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      fulfilment: "delivery",
      address: "KL",
      items: [{ product_id: product.id, qty: 2 }],
    });
    expect(missingDate.status).toBe(400);

    // Quantity 0 refused
    const zeroQty = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      items: [{ product_id: product.id, qty: 0 }],
    });
    expect(zeroQty.status).toBe(400);
  });

  it("enforces Cancelled is final, keeps recorded payments, and guards customer deletion", async () => {
    const env = createTestEnv();
    const { product, customer } = await seedProductAndCustomer(env);

    const created = await jsonReq(env, "/api/orders", "POST", {
      customer_id: customer.id,
      order_date: "2026-12-06",
      items: [{ product_id: product.id, qty: 5 }],
      initial_payment_sen: 2000,
    });
    const orderId = (created.data.order as { id: number }).id;

    // Cannot delete customer who has orders
    const delCust = await jsonReq(env, `/api/customers/${customer.id}`, "DELETE");
    expect(delCust.status).toBe(400);

    // Completed -> Cancelled is allowed
    const comp = await jsonReq(env, `/api/orders/${orderId}`, "PATCH", { status: "completed" });
    expect(comp.status).toBe(200);
    const canc = await jsonReq(env, `/api/orders/${orderId}`, "PATCH", { status: "cancelled" });
    expect(canc.status).toBe(200);

    // Recorded payment stays counted unless deleted
    const cancOrder = canc.data.order as {
      total_paid_sen: number;
      payments: { id: number }[];
    };
    expect(cancOrder.total_paid_sen).toBe(2000);

    // Cancelled is final: cannot reopen or add new payments
    const reopen = await jsonReq(env, `/api/orders/${orderId}`, "PATCH", { status: "new" });
    expect(reopen.status).toBe(400);

    const newPay = await jsonReq(env, `/api/orders/${orderId}/payments`, "POST", {
      amount_sen: 500,
      paid_at: "2026-12-07",
    });
    expect(newPay.status).toBe(400);

    // Owner can still delete an existing payment if needed
    const delPay = await jsonReq(
      env,
      `/api/orders/${orderId}/payments/${cancOrder.payments[0].id}`,
      "DELETE",
    );
    expect(delPay.status).toBe(200);
    expect((delPay.data.order as { total_paid_sen: number }).total_paid_sen).toBe(0);
  });

  it("supports 1-step Walk-in sale (Completed + Paid in full)", async () => {
    const env = createTestEnv();
    const { product } = await seedProductAndCustomer(env);
    const custs = await jsonReq(env, "/api/customers", "GET");
    const walkIn = (custs.data.customers as { id: number; is_walk_in: number }[]).find(
      (c) => c.is_walk_in === 1,
    )!;

    const sale = await jsonReq(env, "/api/orders", "POST", {
      customer_id: walkIn.id,
      order_date: "2026-12-12",
      status: "completed",
      fulfilment: "pickup",
      items: [{ product_id: product.id, qty: 3 }],
      pay_in_full: true,
    });
    expect(sale.status).toBe(201);
    const order = sale.data.order as Record<string, unknown>;
    expect(order.total_sen).toBe(2400);
    expect(order.total_paid_sen).toBe(2400);
    expect(order.payment_status).toBe("paid");
    expect(order.status).toBe("completed");
  });

  it("creates a new customer inline when new_customer is passed in POST /api/orders", async () => {
    const env = createTestEnv();
    const { product } = await seedProductAndCustomer(env);

    const res = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Puan Salmah", phone: "019-8887766" },
      order_date: "2026-12-08",
      items: [{ product_id: product.id, qty: 4 }],
    });
    expect(res.status).toBe(201);
    const order = res.data.order as Record<string, unknown>;
    expect(order.customer_name).toBe("Puan Salmah");
    expect(order.customer_phone).toBe("019-8887766");
    expect(order.total_sen).toBe(3200);
  });

  it("handles Event / Bazaar pre-plan and settlement (50 packed -> 38 sold, 2 tester bottles, 10 returned to stock)", async () => {
    const env = createTestEnv();
    const { product } = await seedProductAndCustomer(env);

    // Give finished goods initial stock of 60 jars via adjustment so we can verify exact stock return
    await jsonReq(env, `/api/stock/${product.id}/adjustments`, "POST", {
      qty: 60,
      reason: "recount",
      moved_at: "2026-12-08",
    });

    // Pre-plan Event: Bazaar Shah Alam, 50 jars @ RM8 = RM400 est (revenue_sen = 0 until settled)
    const evRes = await jsonReq(env, "/api/orders", "POST", {
      channel: "event",
      title: "Bazaar Shah Alam",
      order_date: "2026-12-08",
      target_date: "2026-12-10",
      items: [{ product_id: product.id, qty: 50 }],
    });
    expect(evRes.status).toBe(201);
    const ev = evRes.data.order as {
      id: number;
      display_name: string;
      channel: string;
      revenue_sen: number;
      is_settled: number;
      items: { id: number }[];
    };
    expect(ev.channel).toBe("event");
    expect(ev.display_name).toBe("Bazaar Shah Alam");
    expect(ev.revenue_sen).toBe(0);
    expect(ev.is_settled).toBe(0);

    // Filter by channel=event and target_date=2026-12-10 finds it
    const filtered = await jsonReq(env, "/api/orders?channel=event&target_date=2026-12-10", "GET");
    expect((filtered.data.orders as unknown[]).length).toBe(1);

    // Settle Event: 38 sold, 2 tester bottles -> 10 returned to stock, final total = 38 * RM8 = RM304
    const settled = await jsonReq(env, `/api/orders/${ev.id}/settle`, "POST", {
      settled_at: "2026-12-10",
      record_payment: true,
      items: [{ order_item_id: ev.items[0].id, qty_sold: 38, qty_tester: 2 }],
    });
    expect(settled.status).toBe(200);
    const sOrder = settled.data.order as {
      total_sen: number;
      revenue_sen: number;
      is_settled: number;
      payment_status: string;
      items: { qty_sold: number; qty_tester: number; qty_returned: number }[];
    };
    expect(sOrder.total_sen).toBe(30400); // 38 * 800
    expect(sOrder.revenue_sen).toBe(30400);
    expect(sOrder.is_settled).toBe(1);
    expect(sOrder.payment_status).toBe("paid");
    expect(sOrder.items[0].qty_sold).toBe(38);
    expect(sOrder.items[0].qty_tester).toBe(2);
    expect(sOrder.items[0].qty_returned).toBe(10);

    // Stock: 60 - 50 packed + 10 returned = 20 jars remaining!
    const stock = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((stock.data.product as { stock_qty: number }).stock_qty).toBe(20);

    // Double settlement refused
    const again = await jsonReq(env, `/api/orders/${ev.id}/settle`, "POST", {
      items: [{ order_item_id: ev.items[0].id, qty_sold: 38, qty_tester: 2 }],
    });
    expect(again.status).toBe(400);
  });

  it("handles Ready-stock restock order, end-of-day output, Quick Sale, and Use Ready-stock vs Create New Batch", async () => {
    const env = createTestEnv();
    const { product } = await seedProductAndCustomer(env);

    // 1. Product photo upload validation
    const badPhoto = await jsonReq(env, `/api/products/${product.id}`, "PATCH", {
      image_data: "not-an-image",
    });
    expect(badPhoto.status).toBe(400);
    const okPhoto = await jsonReq(env, `/api/products/${product.id}`, "PATCH", {
      image_data: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    });
    expect(okPhoto.status).toBe(200);

    // 2. Create Ready-stock restock order (30 jars, RM0 sales)
    const rsRes = await jsonReq(env, "/api/orders", "POST", {
      channel: "ready_stock",
      order_date: "2026-12-09",
      target_date: "2026-12-09",
      items: [{ product_id: product.id, qty: 30 }],
    });
    expect(rsRes.status).toBe(201);
    const rs = rsRes.data.order as {
      id: number;
      display_name: string;
      revenue_sen: number;
      items: { id: number }[];
    };
    expect(rs.display_name).toBe("Ready-stock");
    expect(rs.revenue_sen).toBe(0);

    // Filter by channel=ready_stock & product_id finds it
    const byProd = await jsonReq(env, `/api/orders?channel=ready_stock&product_id=${product.id}`, "GET");
    expect((byProd.data.orders as unknown[]).length).toBe(1);

    // Record actual output: 30 bottles -> Ready-stock becomes +30
    const rsOut = await jsonReq(env, `/api/orders/${rs.id}/record-output`, "POST", {
      recorded_at: "2026-12-09",
      items: [{ order_item_id: rs.items[0].id, actual_bottles: 30 }],
    });
    expect(rsOut.status).toBe(200);
    expect(rsOut.data.added_to_ready_stock).toBe(30);
    let st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(30);

    // 3. Quick Sale of 2 jars from Ready-stock card -> Ready-stock 30 -> 28
    const qs = await jsonReq(env, `/api/stock/${product.id}/quick-sale`, "POST", {
      qty: 2,
      sale_date: "2026-12-09",
    });
    expect(qs.status).toBe(201);
    expect(qs.data.total_sen).toBe(1600);
    expect((qs.data.product as { stock_qty: number }).stock_qty).toBe(28);

    // 4. Customer orders 40 jars with Use Ready-stock -> takes 28 immediately, 12 to bake (1 batch)
    const partial = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Encik Ali" },
      order_date: "2026-12-10",
      items: [{ product_id: product.id, qty: 40, stock_source: "ready_stock" }],
    });
    expect(partial.status).toBe(201);
    const pOrder = partial.data.order as {
      id: number;
      items: { id: number; qty_from_ready_stock: number; qty_to_bake: number; batches_to_bake: number }[];
    };
    expect(pOrder.items[0].qty_from_ready_stock).toBe(28);
    expect(pOrder.items[0].qty_to_bake).toBe(12);
    expect(pOrder.items[0].batches_to_bake).toBe(1);

    // Ready-stock immediately dropped to 0 on save
    st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(0);

    // Cancel that order -> reserved 28 jars return to Ready-stock (0 -> 28)
    await jsonReq(env, `/api/orders/${pOrder.id}`, "PATCH", { status: "cancelled" });
    st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(28);

    // 5. Customer orders 31 jars with Create New Batch -> Ready-stock stays 28
    const fresh = await jsonReq(env, "/api/orders", "POST", {
      new_customer: { name: "Puan Nora" },
      order_date: "2026-12-11",
      items: [{ product_id: product.id, qty: 31, stock_source: "new_batch" }],
    });
    const fOrder = fresh.data.order as { id: number; items: { id: number }[] };
    st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(28);

    // End of day: 44 bottles produced -> excess 13 (44 - 31) goes into Ready-stock (28 -> 41)
    const fOut = await jsonReq(env, `/api/orders/${fOrder.id}/record-output`, "POST", {
      recorded_at: "2026-12-11",
      items: [{ order_item_id: fOrder.items[0].id, actual_bottles: 44 }],
    });
    expect(fOut.status).toBe(200);
    expect(fOut.data.added_to_ready_stock).toBe(13);
    st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(41);

    // Completing that order does NOT subtract 31 from Ready-stock (those came from the fresh batch)
    await jsonReq(env, `/api/orders/${fOrder.id}`, "PATCH", { status: "completed" });
    st = await jsonReq(env, `/api/stock/${product.id}`, "GET");
    expect((st.data.product as { stock_qty: number }).stock_qty).toBe(41);
  });
});
