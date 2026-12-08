import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";
import type { Customer } from "./CustomersPage";
import type { Product } from "./ProductsPage";

type OrderChannel = "customer" | "event" | "showroom";
type OrderStatus = "new" | "in_progress" | "ready" | "completed" | "cancelled";
type Fulfilment = "pickup" | "delivery";
type PaymentStatus = "unpaid" | "deposit" | "paid";
type PageView = "list" | "new" | "detail";
type CustomerMode = "new" | "existing";
type DateMode = "all" | "day" | "week";

type OrderItem = {
  id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  qty: number;
  unit_price_sen: number;
  dough_batches_suggested: number;
  qty_sold: number | null;
  qty_tester: number;
  qty_returned: number;
};

type Payment = {
  id: number;
  order_id: number;
  paid_at: string;
  amount_sen: number;
  note: string;
};

type Order = {
  id: number;
  customer_id: number;
  customer_name: string;
  customer_phone: string;
  customer_is_walk_in: number;
  channel: OrderChannel;
  title: string;
  display_name: string;
  order_date: string;
  target_date: string;
  status: OrderStatus;
  fulfilment: Fulfilment;
  address: string;
  delivery_date: string;
  delivery_time: string;
  delivery_charge_sen: number;
  delivery_cost_sen: number;
  total_sen: number;
  total_paid_sen: number;
  balance_sen: number;
  payment_status: PaymentStatus;
  is_settled: number;
  settled_at: string;
  revenue_sen: number;
  note: string;
  items: OrderItem[];
  payments?: Payment[];
};

type DraftLine = {
  key: number;
  product_id: string;
  qty: string;
  unit_price_rm: string;
};

const CHANNEL_LABELS: Record<OrderChannel, string> = {
  customer: "Customer",
  event: "Event / Bazaar",
  showroom: "Showroom",
};

const STATUS_LABELS: Record<OrderStatus, string> = {
  new: "New",
  in_progress: "In progress",
  ready: "Ready",
  completed: "Completed",
  cancelled: "Cancelled",
};

const PAYMENT_LABELS: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  deposit: "Deposit paid",
  paid: "Paid in full",
};

function offsetDateMY(daysOffset: number): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000 + daysOffset * 86400000);
  return shifted.toISOString().slice(0, 10);
}

function formatDayTabLabel(dateStr: string, index: number): string {
  if (index === 0) return "Today";
  if (index === 1) return "Tomorrow";
  const dt = new Date(`${dateStr}T00:00:00Z`);
  return dt.toLocaleDateString("en-MY", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function OrdersPage({
  initialChannel = "all",
}: {
  initialChannel?: "all" | OrderChannel;
}) {
  const [view, setView] = useState<PageView>("list");
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stockWarnings, setStockWarnings] = useState<string[]>([]);

  // Date strip & Filters
  const dayTabs = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const date = offsetDateMY(i);
      return { date, label: formatDayTabLabel(date, i) };
    });
  }, []);

  const [dateMode, setDateMode] = useState<DateMode>("all");
  const [selectedDay, setSelectedDay] = useState<string>(() => offsetDateMY(0));
  const [channelFilter, setChannelFilter] = useState<string>(initialChannel);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [paymentFilter, setPaymentFilter] = useState<string>("all");
  const [productFilter, setProductFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");

  // New Order form state
  const [newChannel, setNewChannel] = useState<OrderChannel>(
    initialChannel === "all" ? "customer" : initialChannel,
  );
  const [eventTitle, setEventTitle] = useState("");
  const [customerMode, setCustomerMode] = useState<CustomerMode>("new");
  const [customerId, setCustomerId] = useState("");
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [orderDate, setOrderDate] = useState(() => offsetDateMY(0));
  const [targetDate, setTargetDate] = useState(() => offsetDateMY(0));
  const [fulfilment, setFulfilment] = useState<Fulfilment>("pickup");
  const [address, setAddress] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(() => offsetDateMY(0));
  const [deliveryTime, setDeliveryTime] = useState("");
  const [deliveryChargeRM, setDeliveryChargeRM] = useState("0.00");
  const [deliveryCostRM, setDeliveryCostRM] = useState("0.00");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { key: 1, product_id: "", qty: "1", unit_price_rm: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Detail & Settlement state
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [payAmountRM, setPayAmountRM] = useState("");
  const [payDate, setPayDate] = useState(() => offsetDateMY(0));
  const [payNote, setPayNote] = useState("");
  const [payError, setPayError] = useState<string | null>(null);

  const [settleInputs, setSettleInputs] = useState<
    Record<number, { sold: string; tester: string }>
  >({});
  const [settleDate, setSettleDate] = useState(() => offsetDateMY(0));
  const [settleRecordPay, setSettleRecordPay] = useState(true);
  const [settleError, setSettleError] = useState<string | null>(null);

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  async function loadMasterData() {
    const [pRes, cRes] = await Promise.all([
      fetch("/api/products?active_only=1"),
      fetch("/api/customers"),
    ]);
    if (pRes.ok) {
      const pData = (await pRes.json()) as { products: Product[] };
      setProducts(pData.products);
    }
    if (cRes.ok) {
      const cData = (await cRes.json()) as { customers: Customer[] };
      setCustomers(cData.customers);
    }
  }

  async function loadOrders() {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (channelFilter !== "all") params.set("channel", channelFilter);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (paymentFilter !== "all") params.set("payment_status", paymentFilter);
      if (productFilter !== "all") params.set("product_id", productFilter);
      if (dateMode === "day") {
        params.set("target_date", selectedDay);
      } else if (dateMode === "week") {
        params.set("date_from", dayTabs[0].date);
        params.set("date_to", dayTabs[6].date);
      }
      if (search.trim()) params.set("q", search.trim());

      const qs = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`/api/orders${qs}`);
      if (!res.ok) throw new Error(`Failed to load orders (${res.status})`);
      const data = (await res.json()) as { orders: Order[] };
      setOrders(data.orders);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }

  async function openOrderDetail(id: number, incomingWarnings: string[] = []) {
    const res = await fetch(`/api/orders/${id}`);
    if (!res.ok) {
      setError("Failed to load order details.");
      return;
    }
    const data = (await res.json()) as { order: Order };
    const o = data.order;
    setDetailOrder(o);
    setStockWarnings(incomingWarnings);
    setPayAmountRM(o.balance_sen > 0 ? senToInput(o.balance_sen) : "");
    setPayDate(offsetDateMY(0));
    setPayNote("");
    setPayError(null);
    setSettleError(null);
    setSettleDate(offsetDateMY(0));
    setSettleRecordPay(true);

    const initSettle: Record<number, { sold: string; tester: string }> = {};
    for (const it of o.items) {
      initSettle[it.id] = { sold: String(it.qty), tester: "0" };
    }
    setSettleInputs(initSettle);
    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    void loadMasterData();
  }, []);

  useEffect(() => {
    if (view !== "list") return;
    const timer = setTimeout(() => {
      void loadOrders();
    }, 120);
    return () => clearTimeout(timer);
  }, [channelFilter, statusFilter, paymentFilter, productFilter, dateMode, selectedDay, search, view]);

  function openNewOrderPage(defaultCh?: OrderChannel) {
    const ch = defaultCh ?? (channelFilter !== "all" ? (channelFilter as OrderChannel) : "customer");
    setNewChannel(ch);
    setEventTitle(ch === "showroom" ? "Showroom" : "");

    const savedNormals = customers.filter((c) => c.is_walk_in === 0);
    const walkIn = customers.find((c) => c.is_walk_in === 1);
    setCustomerMode(savedNormals.length > 0 ? "existing" : "new");
    setCustomerId(savedNormals[0] ? String(savedNormals[0].id) : walkIn ? String(walkIn.id) : "");
    setNewCustomerName("");
    setNewCustomerPhone("");

    const today = offsetDateMY(0);
    setOrderDate(today);
    setTargetDate(today);
    setFulfilment("pickup");
    setAddress("");
    setDeliveryDate(today);
    setDeliveryTime("");
    setDeliveryChargeRM("0.00");
    setDeliveryCostRM("0.00");
    setNote("");

    const firstProd = products[0];
    setLines([
      {
        key: Date.now(),
        product_id: firstProd ? String(firstProd.id) : "",
        qty: "1",
        unit_price_rm: firstProd ? senToInput(firstProd.price_sen) : "",
      },
    ]);
    setFormError(null);
    setView("new");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateLine(key: number, patch: Partial<DraftLine>) {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        if (patch.product_id !== undefined) {
          const prod = productMap.get(Number(patch.product_id));
          if (prod) next.unit_price_rm = senToInput(prod.price_sen);
        }
        return next;
      }),
    );
  }

  function addLine() {
    const firstProd = products[0];
    setLines((prev) => [
      ...prev,
      {
        key: Date.now() + Math.random(),
        product_id: firstProd ? String(firstProd.id) : "",
        qty: "1",
        unit_price_rm: firstProd ? senToInput(firstProd.price_sen) : "",
      },
    ]);
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  }

  const draftTotalSen = useMemo(() => {
    let sum = 0;
    for (const l of lines) {
      const qty = Number(l.qty);
      const price = parseRMToSen(l.unit_price_rm);
      if (Number.isInteger(qty) && qty > 0 && price !== null) {
        sum += qty * price;
      }
    }
    if (newChannel === "customer" && fulfilment === "delivery") {
      const charge = parseRMToSen(deliveryChargeRM);
      if (charge !== null) sum += charge;
    }
    return sum;
  }, [lines, newChannel, fulfilment, deliveryChargeRM]);

  async function handleCreateOrder(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const payload: Record<string, unknown> = {
      channel: newChannel,
      order_date: orderDate,
      target_date: newChannel === "customer" && fulfilment === "delivery" ? deliveryDate : targetDate,
      fulfilment: newChannel === "customer" ? fulfilment : "pickup",
      note,
    };

    if (newChannel === "event") {
      if (!eventTitle.trim()) {
        setFormError("Please enter the Event / Bazaar name.");
        return;
      }
      payload.title = eventTitle.trim();
    } else if (newChannel === "showroom") {
      payload.title = eventTitle.trim() || "Showroom";
    } else {
      if (customerMode === "new") {
        if (!newCustomerName.trim()) {
          setFormError("Please enter the customer's name.");
          return;
        }
        payload.new_customer = {
          name: newCustomerName.trim(),
          phone: newCustomerPhone.trim(),
        };
      } else {
        const cid = Number(customerId);
        if (!Number.isInteger(cid) || cid < 1) {
          setFormError("Please select a customer.");
          return;
        }
        payload.customer_id = cid;
      }
    }

    const parsedItems: { product_id: number; qty: number; unit_price_sen: number }[] = [];
    for (const l of lines) {
      const pid = Number(l.product_id);
      const qty = Number(l.qty);
      const priceSen = parseRMToSen(l.unit_price_rm);
      if (!Number.isInteger(pid) || pid < 1) {
        setFormError("Select a product for every row.");
        return;
      }
      if (!Number.isInteger(qty) || qty < 1) {
        setFormError("Quantity must be at least 1.");
        return;
      }
      if (priceSen === null) {
        setFormError("Enter a valid unit price.");
        return;
      }
      parsedItems.push({ product_id: pid, qty, unit_price_sen: priceSen });
    }
    payload.items = parsedItems;

    if (newChannel === "customer" && fulfilment === "delivery") {
      const chargeSen = parseRMToSen(deliveryChargeRM);
      const costSen = parseRMToSen(deliveryCostRM);
      if (chargeSen === null || costSen === null) {
        setFormError("Enter valid delivery charge and cost in RM.");
        return;
      }
      payload.address = address;
      payload.delivery_date = deliveryDate;
      payload.delivery_time = deliveryTime;
      payload.delivery_charge_sen = chargeSen;
      payload.delivery_cost_sen = costSen;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { order?: Order; error?: string };
      if (!res.ok || !data.order) {
        setFormError(data.error ?? "Could not save order.");
        return;
      }
      await loadMasterData();
      setView("list");
    } catch {
      setFormError("Network error while saving order.");
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(orderId: number, status: OrderStatus) {
    if (
      status === "cancelled" &&
      !window.confirm("Cancel this order? Cancelled orders cannot be reopened.")
    ) {
      return;
    }
    const res = await fetch(`/api/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { error?: string; warnings?: string[] };
    if (!res.ok) {
      setError(data.error ?? "Failed to update status.");
      return;
    }
    await openOrderDetail(orderId, data.warnings ?? []);
  }

  async function handleRecordPayment(e: FormEvent, orderId: number) {
    e.preventDefault();
    setPayError(null);
    const amountSen = parseRMToSen(payAmountRM);
    if (amountSen === null || amountSen <= 0) {
      setPayError("Payment amount must be greater than RM0.00.");
      return;
    }
    const res = await fetch(`/api/orders/${orderId}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount_sen: amountSen, paid_at: payDate, note: payNote }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setPayError(data.error ?? "Could not record payment.");
      return;
    }
    await openOrderDetail(orderId);
  }

  async function handleDeletePayment(orderId: number, paymentId: number) {
    if (!window.confirm("Delete this payment record?")) return;
    const res = await fetch(`/api/orders/${orderId}/payments/${paymentId}`, { method: "DELETE" });
    if (!res.ok) {
      setPayError("Failed to delete payment.");
      return;
    }
    await openOrderDetail(orderId);
  }

  async function handleSettleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!detailOrder) return;
    setSettleError(null);

    const itemsPayload: { order_item_id: number; qty_sold: number; qty_tester: number }[] = [];
    for (const it of detailOrder.items) {
      const inp = settleInputs[it.id] ?? { sold: String(it.qty), tester: "0" };
      const sold = Number(inp.sold);
      const tester = Number(inp.tester);
      if (!Number.isInteger(sold) || sold < 0 || !Number.isInteger(tester) || tester < 0) {
        setSettleError(`Enter whole numbers (0 or more) for ${it.product_name}.`);
        return;
      }
      if (sold + tester > it.qty) {
        setSettleError(
          `${it.product_name}: Sold (${sold}) + Tester bottles (${tester}) cannot exceed ${it.qty} packed.`,
        );
        return;
      }
      itemsPayload.push({ order_item_id: it.id, qty_sold: sold, qty_tester: tester });
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/orders/${detailOrder.id}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settled_at: settleDate,
          items: itemsPayload,
          record_payment: settleRecordPay,
        }),
      });
      const data = (await res.json()) as { error?: string; warnings?: string[] };
      if (!res.ok) {
        setSettleError(data.error ?? "Could not settle order.");
        return;
      }
      await openOrderDetail(detailOrder.id, data.warnings ?? []);
    } finally {
      setSaving(false);
    }
  }

  // Dedicated New Order page
  if (view === "new") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Orders
          </button>
          <h2 className="page-title">New Order</h2>
        </div>

        <form className="stack" onSubmit={handleCreateOrder}>
          <section className="card stack">
            <h2 style={{ marginBottom: 0 }}>Order Type</h2>
            <div className="segmented" role="radiogroup" aria-label="Order channel">
              {(["customer", "event", "showroom"] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  className={`seg-btn ${newChannel === ch ? "seg-btn-active" : ""}`}
                  onClick={() => {
                    setNewChannel(ch);
                    if (ch === "showroom" && !eventTitle) setEventTitle("Showroom");
                    if (ch === "event" && eventTitle === "Showroom") setEventTitle("");
                  }}
                >
                  {CHANNEL_LABELS[ch]}
                </button>
              ))}
            </div>

            {newChannel === "customer" && (
              <>
                <div className="segmented" role="radiogroup" aria-label="Customer mode">
                  <button
                    type="button"
                    className={`seg-btn ${customerMode === "new" ? "seg-btn-active" : ""}`}
                    onClick={() => setCustomerMode("new")}
                  >
                    New customer
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${customerMode === "existing" ? "seg-btn-active" : ""}`}
                    onClick={() => setCustomerMode("existing")}
                  >
                    Existing customer
                  </button>
                </div>

                {customerMode === "new" ? (
                  <div className="row-2">
                    <label className="field">
                      <span>Customer name *</span>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Kak Aminah"
                        value={newCustomerName}
                        onChange={(e) => setNewCustomerName(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>WhatsApp phone (optional)</span>
                      <input
                        type="tel"
                        placeholder="e.g. 012-3456789"
                        value={newCustomerPhone}
                        onChange={(e) => setNewCustomerPhone(e.target.value)}
                      />
                    </label>
                  </div>
                ) : (
                  <label className="field">
                    <span>Select saved customer</span>
                    <select
                      value={customerId}
                      onChange={(e) => setCustomerId(e.target.value)}
                      required
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.phone ? ` (${c.phone})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            {newChannel === "event" && (
              <label className="field">
                <span>Event / Bazaar name *</span>
                <input
                  type="text"
                  required
                  placeholder="e.g. Bazaar Shah Alam"
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                />
              </label>
            )}

            {newChannel === "showroom" && (
              <label className="field">
                <span>Showroom label (optional)</span>
                <input
                  type="text"
                  placeholder="Showroom"
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                />
              </label>
            )}

            <div className="row-2">
              <label className="field">
                <span>Order date</span>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>
                  {newChannel === "event"
                    ? "Event date"
                    : newChannel === "showroom"
                      ? "Top-up date"
                      : "Target / Pickup date"}
                </span>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  required
                />
              </label>
            </div>
          </section>

          <section className="card stack">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <h2>Products</h2>
              <button type="button" className="btn btn-sm" onClick={addLine}>
                + Add product
              </button>
            </div>

            {lines.map((line) => {
              const prod = productMap.get(Number(line.product_id));
              const qtyNum = Number(line.qty);
              const suggested =
                prod && Number.isInteger(qtyNum) && qtyNum >= 1
                  ? Math.ceil(qtyNum / prod.jars_per_batch)
                  : null;
              return (
                <div key={line.key} className="line-box">
                  <div className="line-grid">
                    <label className="field">
                      <span>Product</span>
                      <select
                        value={line.product_id}
                        onChange={(e) => updateLine(line.key, { product_id: e.target.value })}
                        required
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({formatRM(p.price_sen)})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="field">
                      <span>Qty (jars)</span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={line.qty}
                        onChange={(e) => updateLine(line.key, { qty: e.target.value })}
                        required
                      />
                    </label>

                    <label className="field">
                      <span>Selling price (RM)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unit_price_rm}
                        onChange={(e) => updateLine(line.key, { unit_price_rm: e.target.value })}
                        required
                      />
                    </label>
                  </div>
                  <div className="line-foot">
                    <span className="muted" style={{ fontSize: "0.8rem" }}>
                      {suggested !== null
                        ? `Suggested: ${suggested} dough batch${suggested === 1 ? "" : "es"} (${
                            prod ? suggested * prod.jars_per_batch : 0
                          } jars)`
                        : "Select product & quantity"}
                    </span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => removeLine(line.key)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          {newChannel === "customer" && (
            <section className="card stack">
              <h2 style={{ marginBottom: 0 }}>Fulfilment</h2>
              <div className="segmented" role="radiogroup" aria-label="Fulfilment">
                <button
                  type="button"
                  className={`seg-btn ${fulfilment === "pickup" ? "seg-btn-active" : ""}`}
                  onClick={() => setFulfilment("pickup")}
                >
                  Pickup
                </button>
                <button
                  type="button"
                  className={`seg-btn ${fulfilment === "delivery" ? "seg-btn-active" : ""}`}
                  onClick={() => setFulfilment("delivery")}
                >
                  Delivery
                </button>
              </div>

              {fulfilment === "delivery" && (
                <div className="stack">
                  <label className="field">
                    <span>Delivery address *</span>
                    <input
                      type="text"
                      required
                      placeholder="Full delivery address"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                    />
                  </label>
                  <div className="row-2">
                    <label className="field">
                      <span>Delivery date *</span>
                      <input
                        type="date"
                        required
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Preferred time</span>
                      <input
                        type="text"
                        placeholder="e.g. 2:00 PM"
                        value={deliveryTime}
                        onChange={(e) => setDeliveryTime(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="row-2">
                    <label className="field">
                      <span>Charge to customer (RM)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={deliveryChargeRM}
                        onChange={(e) => setDeliveryChargeRM(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Real delivery cost (RM, private)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={deliveryCostRM}
                        onChange={(e) => setDeliveryCostRM(e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="card stack">
            <label className="field">
              <span>Note (optional)</span>
              <input
                type="text"
                placeholder="Any extra note..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>

            <div className="total-bar">
              <span>
                {newChannel === "customer"
                  ? "Order Total"
                  : newChannel === "event"
                    ? "Planned Event Value (settled after event)"
                    : "Shelf Value (settled when sold)"}
              </span>
              <strong>{formatRM(draftTotalSen)}</strong>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Order"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
                Cancel
              </button>
            </div>
          </section>
        </form>
      </div>
    );
  }

  // Dedicated Order Detail & Settlement page
  if (view === "detail" && detailOrder) {
    const canSettle =
      (detailOrder.channel === "event" || detailOrder.channel === "showroom") &&
      detailOrder.status !== "cancelled" &&
      detailOrder.is_settled === 0;

    const previewSettleTotalSen = detailOrder.items.reduce((sum, it) => {
      const sold = Number(settleInputs[it.id]?.sold ?? it.qty);
      return sum + (Number.isInteger(sold) && sold >= 0 ? sold * it.unit_price_sen : 0);
    }, 0);

    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Orders
          </button>
          <h2 className="page-title">
            #{detailOrder.id} · {detailOrder.display_name}
          </h2>
        </div>

        {stockWarnings.length > 0 && (
          <section className="card card-error">
            <strong>Stock notice:</strong> {stockWarnings.join(" ")}
          </section>
        )}

        <section className="card stack">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div className="item-title">
              <span className={`badge badge-ch-${detailOrder.channel}`}>
                {CHANNEL_LABELS[detailOrder.channel]}
              </span>
              <span className={`badge badge-status-${detailOrder.status}`}>
                {STATUS_LABELS[detailOrder.status]}
              </span>
              <span className={`badge badge-pay-${detailOrder.payment_status}`}>
                {PAYMENT_LABELS[detailOrder.payment_status]}
              </span>
              {(detailOrder.channel === "event" || detailOrder.channel === "showroom") && (
                <span className={`badge ${detailOrder.is_settled ? "badge-pay-paid" : "badge-pay-deposit"}`}>
                  {detailOrder.is_settled ? `Settled ${detailOrder.settled_at}` : "To settle"}
                </span>
              )}
            </div>
          </div>

          <div className="row-2" style={{ alignItems: "end" }}>
            <label className="field">
              <span>Order status</span>
              <select
                value={detailOrder.status}
                disabled={detailOrder.status === "cancelled"}
                onChange={(e) =>
                  void handleStatusChange(detailOrder.id, e.target.value as OrderStatus)
                }
              >
                {Object.entries(STATUS_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="muted" style={{ fontSize: "0.84rem" }}>
              <div>Target date: <strong>{detailOrder.target_date}</strong></div>
              {detailOrder.customer_phone && <div>Phone: {detailOrder.customer_phone}</div>}
              {detailOrder.note && <div>Note: {detailOrder.note}</div>}
            </div>
          </div>

          <div className="sub-box">
            <strong style={{ fontSize: "0.82rem" }}>Items & Dough Batches</strong>
            <ul className="mini-list">
              {detailOrder.items.map((it) => (
                <li key={it.id}>
                  <span>
                    <strong>{it.product_name}</strong> — {it.qty} jars @ {formatRM(it.unit_price_sen)}
                    {" · "}
                    <em>
                      {it.dough_batches_suggested} dough batch
                      {it.dough_batches_suggested === 1 ? "" : "es"}
                    </em>
                    {detailOrder.is_settled === 1 && (
                      <>
                        {" · "}
                        <strong>Sold {it.qty_sold ?? 0}</strong>
                        {it.qty_tester > 0 ? `, Tester ${it.qty_tester}` : ""}
                        {it.qty_returned > 0 ? `, Returned ${it.qty_returned}` : ""}
                      </>
                    )}
                  </span>
                  <strong>
                    {formatRM(
                      (detailOrder.is_settled === 1 ? (it.qty_sold ?? 0) : it.qty) *
                        it.unit_price_sen,
                    )}
                  </strong>
                </li>
              ))}
              {detailOrder.fulfilment === "delivery" && (
                <li>
                  <span>
                    Delivery ({detailOrder.delivery_date}
                    {detailOrder.delivery_time ? ` ${detailOrder.delivery_time}` : ""}) —{" "}
                    {detailOrder.address} · <em>Real cost: {formatRM(detailOrder.delivery_cost_sen)}</em>
                  </span>
                  <strong>{formatRM(detailOrder.delivery_charge_sen)}</strong>
                </li>
              )}
            </ul>
          </div>
        </section>

        {canSettle && (
          <section className="card stack">
            <div>
              <h2 style={{ marginBottom: 4 }}>
                Settle {detailOrder.channel === "event" ? "Event / Bazaar" : "Showroom Top-up"}
              </h2>
              <p className="muted">
                Enter how many jars were <strong>Sold</strong> and used as{" "}
                <strong>Tester bottles</strong>. Any leftover jars automatically return to
                finished-goods stock.
              </p>
            </div>

            <form className="form" onSubmit={handleSettleSubmit}>
              {detailOrder.items.map((it) => {
                const inp = settleInputs[it.id] ?? { sold: String(it.qty), tester: "0" };
                const soldNum = Number(inp.sold || 0);
                const testerNum = Number(inp.tester || 0);
                const returned = Math.max(0, it.qty - soldNum - testerNum);
                return (
                  <div key={it.id} className="line-box">
                    <div className="section-head" style={{ marginBottom: 8 }}>
                      <strong>
                        {it.product_name} ({it.qty} packed @ {formatRM(it.unit_price_sen)})
                      </strong>
                      <span className="badge badge-accent">Returned to stock: {returned}</span>
                    </div>
                    <div className="row-2">
                      <label className="field">
                        <span>Sold (jars)</span>
                        <input
                          type="number"
                          min="0"
                          max={it.qty}
                          step="1"
                          required
                          value={inp.sold}
                          onChange={(e) =>
                            setSettleInputs((prev) => ({
                              ...prev,
                              [it.id]: { ...inp, sold: e.target.value },
                            }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Tester bottles</span>
                        <input
                          type="number"
                          min="0"
                          max={it.qty}
                          step="1"
                          required
                          value={inp.tester}
                          onChange={(e) =>
                            setSettleInputs((prev) => ({
                              ...prev,
                              [it.id]: { ...inp, tester: e.target.value },
                            }))
                          }
                        />
                      </label>
                    </div>
                  </div>
                );
              })}

              <div className="row-2" style={{ alignItems: "center" }}>
                <label className="field">
                  <span>Settlement date</span>
                  <input
                    type="date"
                    required
                    value={settleDate}
                    onChange={(e) => setSettleDate(e.target.value)}
                  />
                </label>
                <label className="checkbox-inline" style={{ marginTop: 18 }}>
                  <input
                    type="checkbox"
                    checked={settleRecordPay}
                    onChange={(e) => setSettleRecordPay(e.target.checked)}
                  />
                  <span>Record full payment ({formatRM(previewSettleTotalSen)}) now</span>
                </label>
              </div>

              <div className="total-bar">
                <span>Final Sales Total</span>
                <strong>{formatRM(previewSettleTotalSen)}</strong>
              </div>

              {settleError && <p className="inline-error">{settleError}</p>}

              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? "Settling..." : "Complete Settlement"}
                </button>
              </div>
            </form>
          </section>
        )}

        <section className="card stack">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <h2>
              Payments ({formatRM(detailOrder.total_paid_sen)} / {formatRM(detailOrder.total_sen)})
            </h2>
            <span className="muted">Balance: {formatRM(detailOrder.balance_sen)}</span>
          </div>

          {detailOrder.payments && detailOrder.payments.length > 0 ? (
            <ul className="mini-list">
              {detailOrder.payments.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.paid_at} · <strong>{formatRM(p.amount_sen)}</strong>
                    {p.note ? ` (${p.note})` : ""}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => void handleDeletePayment(detailOrder.id, p.id)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No payments recorded yet.</p>
          )}

          {detailOrder.status !== "cancelled" && detailOrder.balance_sen > 0 && (
            <form
              className="pay-form"
              onSubmit={(e) => void handleRecordPayment(e, detailOrder.id)}
            >
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                placeholder="Amount (RM)"
                value={payAmountRM}
                onChange={(e) => setPayAmountRM(e.target.value)}
              />
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
              <input
                type="text"
                placeholder="Note (e.g. Deposit)"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Record Payment
              </button>
            </form>
          )}
          {payError && <p className="inline-error">{payError}</p>}
        </section>
      </div>
    );
  }

  // Main List View — Factory Portal Layout in Light Blue & Minimalist
  const totalJars = orders
    .filter((o) => o.status !== "cancelled")
    .reduce((sum, o) => sum + o.items.reduce((s, it) => s + it.qty, 0), 0);
  const totalSalesSen = orders.reduce((sum, o) => sum + o.revenue_sen, 0);
  const unpaidBalanceSen = orders
    .filter(
      (o) =>
        o.status !== "cancelled" &&
        (o.channel === "customer" || o.is_settled === 1),
    )
    .reduce((sum, o) => sum + o.balance_sen, 0);
  const toSettleCount = orders.filter(
    (o) =>
      (o.channel === "event" || o.channel === "showroom") &&
      o.status !== "cancelled" &&
      o.is_settled === 0,
  ).length;

  const pageTitle =
    channelFilter === "customer"
      ? "Customer Orders"
      : channelFilter === "event"
        ? "Events / Bazaar"
        : channelFilter === "showroom"
          ? "Showroom Top-up"
          : "Orders";

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Orders</p>
          <h2 className="portal-title">{pageTitle}</h2>
          <p className="portal-sub">
            Customer WhatsApp orders, pre-planned events, and showroom shelf top-ups.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => openNewOrderPage()}
          disabled={products.length === 0}
        >
          + New Order
        </button>
      </div>

      {products.length === 0 && (
        <section className="card">
          <p className="muted">
            Add at least one active product under <strong>Catalog → Products</strong> before
            recording orders.
          </p>
        </section>
      )}

      {/* Date Strip (All | Day | Week + Today | Tomorrow | next 5 days) */}
      <div className="date-strip-wrap">
        <div className="mode-pills" role="tablist" aria-label="Date range">
          {(
            [
              { id: "all", label: "All" },
              { id: "day", label: "Day" },
              { id: "week", label: "7 Days" },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              className={`mode-pill ${dateMode === m.id ? "mode-pill-active" : ""}`}
              onClick={() => setDateMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>

        {dateMode === "day" && (
          <div className="date-tabs" role="tablist" aria-label="Target date">
            {dayTabs.map((d) => (
              <button
                key={d.date}
                type="button"
                className={`date-tab ${selectedDay === d.date ? "date-tab-active" : ""}`}
                onClick={() => setSelectedDay(d.date)}
              >
                {d.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="kpi-row-4">
        <div className="kpi-card">
          <span className="kpi-card-label">Orders</span>
          <span className="kpi-card-value">{orders.length}</span>
          <span className="kpi-card-sub">in current view</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Jars Ordered</span>
          <span className="kpi-card-value">{totalJars}</span>
          <span className="kpi-card-sub">excluding cancelled</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Sales</span>
          <span className="kpi-card-value">{formatRM(totalSalesSen)}</span>
          <span className="kpi-card-sub">customer & settled</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Unpaid / To Settle</span>
          <span className="kpi-card-value">{formatRM(unpaidBalanceSen)}</span>
          <span className="kpi-card-sub">
            {toSettleCount > 0 ? `${toSettleCount} event/showroom to settle` : "all settled"}
          </span>
        </div>
      </div>

      {/* 2-Column Workspace: Left Filters + Right Clean Table */}
      <div className="portal-workspace">
        <aside className="filter-panel" aria-label="Order filters">
          <h3 className="filter-heading">Filters</h3>

          <label className="field">
            <span>Channel</span>
            <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
              <option value="all">All channels</option>
              <option value="customer">Customer Order</option>
              <option value="event">Event / Bazaar</option>
              <option value="showroom">Showroom Top-up</option>
            </select>
          </label>

          <label className="field">
            <span>Status</span>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All statuses</option>
              <option value="active">Active (New / In progress / Ready)</option>
              <option value="new">New</option>
              <option value="in_progress">In progress</option>
              <option value="ready">Ready</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>

          <label className="field">
            <span>Payment</span>
            <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)}>
              <option value="all">All payments</option>
              <option value="unpaid">Unpaid</option>
              <option value="deposit">Deposit paid</option>
              <option value="paid">Paid in full</option>
            </select>
          </label>

          <label className="field">
            <span>Product</span>
            <select value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
              <option value="all">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </aside>

        <section className="table-card">
          <div className="table-toolbar">
            <input
              type="search"
              className="table-search"
              placeholder="Search customer, event, or product..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <span className="muted" style={{ fontSize: "0.8rem" }}>
              {orders.length} order{orders.length === 1 ? "" : "s"} · click a row to open
            </span>
          </div>

          {error && <p className="inline-error" style={{ margin: 12 }}>{error}</p>}

          {loading ? (
            <p className="muted" style={{ padding: 16 }}>
              Loading orders...
            </p>
          ) : orders.length === 0 ? (
            <p className="muted" style={{ padding: 16 }}>
              No orders match these filters.
            </p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Channel</th>
                    <th>Products</th>
                    <th>Target Date</th>
                    <th className="td-num">Total</th>
                    <th>Payment</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => {
                    const needsSettle =
                      (o.channel === "event" || o.channel === "showroom") &&
                      o.status !== "cancelled" &&
                      o.is_settled === 0;
                    return (
                      <tr key={o.id} onClick={() => void openOrderDetail(o.id)}>
                        <td>
                          <strong>{o.display_name}</strong>
                          <div className="muted" style={{ fontSize: "0.75rem" }}>
                            #{o.id}
                            {o.channel === "customer" && o.customer_phone
                              ? ` · ${o.customer_phone}`
                              : ""}
                          </div>
                        </td>
                        <td>
                          <span className={`badge badge-ch-${o.channel}`}>
                            {CHANNEL_LABELS[o.channel]}
                          </span>
                        </td>
                        <td>
                          {o.items.map((it) => `${it.qty}× ${it.product_name}`).join(", ")}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>{o.target_date}</td>
                        <td className="td-num">
                          <strong>{formatRM(o.total_sen)}</strong>
                          {needsSettle && (
                            <div className="muted" style={{ fontSize: "0.7rem" }}>
                              est. until settled
                            </div>
                          )}
                        </td>
                        <td>
                          {needsSettle ? (
                            <span className="badge badge-pay-deposit">To settle</span>
                          ) : (
                            <span className={`badge badge-pay-${o.payment_status}`}>
                              {PAYMENT_LABELS[o.payment_status]}
                            </span>
                          )}
                        </td>
                        <td>
                          <span className={`badge badge-status-${o.status}`}>
                            {STATUS_LABELS[o.status]}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
