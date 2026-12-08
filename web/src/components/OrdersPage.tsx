import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen, senToInput } from "../lib/money";
import type { Customer } from "./CustomersPage";
import type { Product } from "./ProductsPage";

type OrderStatus = "new" | "in_progress" | "ready" | "completed" | "cancelled";
type Fulfilment = "pickup" | "delivery";
type PaymentStatus = "unpaid" | "deposit" | "paid";
type PageView = "list" | "new" | "walkin";
type CustomerMode = "new" | "existing";

type OrderItem = {
  id: number;
  product_id: number;
  product_name: string;
  jars_per_batch: number;
  qty: number;
  unit_price_sen: number;
  dough_batches_suggested: number;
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
  order_date: string;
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

function todayMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export function OrdersPage() {
  const [view, setView] = useState<PageView>("list");
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stockWarnings, setStockWarnings] = useState<string[]>([]);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>("active");
  const [monthFilter, setMonthFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");

  // New Order / Walk-in form state
  const [customerMode, setCustomerMode] = useState<CustomerMode>("new");
  const [customerId, setCustomerId] = useState("");
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [orderDate, setOrderDate] = useState(todayMY);
  const [fulfilment, setFulfilment] = useState<Fulfilment>("pickup");
  const [address, setAddress] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(todayMY);
  const [deliveryTime, setDeliveryTime] = useState("");
  const [deliveryChargeRM, setDeliveryChargeRM] = useState("0.00");
  const [deliveryCostRM, setDeliveryCostRM] = useState("0.00");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { key: 1, product_id: "", qty: "1", unit_price_rm: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Expanded order detail (for payments & full breakdown)
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [expandedOrder, setExpandedOrder] = useState<Order | null>(null);
  const [payAmountRM, setPayAmountRM] = useState("");
  const [payDate, setPayDate] = useState(todayMY);
  const [payNote, setPayNote] = useState("");
  const [payError, setPayError] = useState<string | null>(null);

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
      if (statusFilter && statusFilter !== "all") params.set("status", statusFilter);
      if (monthFilter) params.set("month", monthFilter);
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

  async function loadOrderDetail(id: number) {
    const res = await fetch(`/api/orders/${id}`);
    if (res.ok) {
      const data = (await res.json()) as { order: Order };
      setExpandedOrder(data.order);
      setPayAmountRM(data.order.balance_sen > 0 ? senToInput(data.order.balance_sen) : "");
      setPayDate(todayMY());
      setPayNote("");
      setPayError(null);
    }
  }

  useEffect(() => {
    void loadMasterData();
  }, []);

  useEffect(() => {
    if (view !== "list") return;
    const timer = setTimeout(() => {
      void loadOrders();
    }, 150);
    return () => clearTimeout(timer);
  }, [statusFilter, monthFilter, search, view]);

  function openNewOrderPage(mode: "new" | "walkin") {
    const walkIn = customers.find((c) => c.is_walk_in === 1);
    const savedNormals = customers.filter((c) => c.is_walk_in === 0);

    if (mode === "walkin") {
      setCustomerMode("existing");
      setCustomerId(walkIn ? String(walkIn.id) : "");
      setNewCustomerName("");
      setNewCustomerPhone("");
      setNote("Bazaar / Walk-in");
    } else {
      // Default to typing a new customer name if none saved yet, otherwise let owner switch easily
      setCustomerMode(savedNormals.length > 0 ? "existing" : "new");
      setCustomerId(savedNormals[0] ? String(savedNormals[0].id) : walkIn ? String(walkIn.id) : "");
      setNewCustomerName("");
      setNewCustomerPhone("");
      setNote("");
    }

    setOrderDate(todayMY());
    setFulfilment("pickup");
    setAddress("");
    setDeliveryDate(todayMY());
    setDeliveryTime("");
    setDeliveryChargeRM("0.00");
    setDeliveryCostRM("0.00");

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
    setView(mode);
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
    if (view === "new" && fulfilment === "delivery") {
      const charge = parseRMToSen(deliveryChargeRM);
      if (charge !== null) sum += charge;
    }
    return sum;
  }, [lines, view, fulfilment, deliveryChargeRM]);

  async function handleCreateOrder(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const isWalkIn = view === "walkin";
    const payload: Record<string, unknown> = {
      order_date: orderDate,
      status: isWalkIn ? "completed" : "new",
      fulfilment: isWalkIn ? "pickup" : fulfilment,
      note,
      pay_in_full: isWalkIn,
    };

    if (!isWalkIn && customerMode === "new") {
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

    if (!isWalkIn && fulfilment === "delivery") {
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
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save order.");
        return;
      }
      await loadMasterData();
      if (isWalkIn && statusFilter === "active") {
        setStatusFilter("all");
      }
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
    setError(null);
    setStockWarnings([]);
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
    if (data.warnings && data.warnings.length > 0) {
      setStockWarnings(data.warnings);
    }
    await loadOrders();
    if (expandedId === orderId) await loadOrderDetail(orderId);
  }

  async function toggleExpand(orderId: number) {
    if (expandedId === orderId) {
      setExpandedId(null);
      setExpandedOrder(null);
      return;
    }
    setExpandedId(orderId);
    await loadOrderDetail(orderId);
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
    await loadOrders();
    await loadOrderDetail(orderId);
  }

  async function handleDeletePayment(orderId: number, paymentId: number) {
    if (!window.confirm("Delete this payment record?")) return;
    const res = await fetch(`/api/orders/${orderId}/payments/${paymentId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      setPayError("Failed to delete payment.");
      return;
    }
    await loadOrders();
    await loadOrderDetail(orderId);
  }

  // Dedicated page for New Order / Walk-in Sale so the screen stays calm and focused
  if (view === "new" || view === "walkin") {
    const isWalkIn = view === "walkin";
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Orders
          </button>
          <h2 className="page-title">{isWalkIn ? "Walk-in / Bazaar Sale" : "New Order"}</h2>
        </div>

        <form className="stack" onSubmit={handleCreateOrder}>
          <section className="card stack">
            <h2 style={{ marginBottom: 0 }}>Customer</h2>
            {isWalkIn ? (
              <p className="muted">
                Recorded under <strong>Walk-in sale</strong> as <strong>Completed</strong> and{" "}
                <strong>Paid in full</strong>.
              </p>
            ) : (
              <>
                <div className="segmented" role="radiogroup" aria-label="Customer type">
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

            <label className="field">
              <span>Order date</span>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                required
              />
            </label>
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
                      <span>Unit price (RM)</span>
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
                    <span className="muted" style={{ fontSize: "0.8125rem" }}>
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

          {!isWalkIn && (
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
                placeholder="e.g. Event discount RM7/jar"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>

            <div className="total-bar">
              <span>Order Total</span>
              <strong>{formatRM(draftTotalSen)}</strong>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : isWalkIn ? "Save Walk-in Sale" : "Save Order"}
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

  return (
    <div className="stack">
      <div className="toolbar">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => openNewOrderPage("new")}
          disabled={products.length === 0}
        >
          + New Order
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => openNewOrderPage("walkin")}
          disabled={products.length === 0}
        >
          + Walk-in Sale
        </button>
      </div>

      {products.length === 0 && (
        <section className="card">
          <p className="muted">
            Add at least one active product under <strong>More → Products</strong> before recording
            orders.
          </p>
        </section>
      )}

      <section className="card">
        <div className="filter-bar">
          <input
            type="search"
            className="search-input"
            style={{ marginBottom: 0 }}
            placeholder="Search customer, phone, or note..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <input
            type="month"
            className="month-input"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            aria-label="Filter by month"
          />
        </div>

        <div className="chips">
          {[
            { id: "active", label: "Active" },
            { id: "all", label: "All" },
            { id: "new", label: "New" },
            { id: "in_progress", label: "In progress" },
            { id: "ready", label: "Ready" },
            { id: "completed", label: "Completed" },
            { id: "cancelled", label: "Cancelled" },
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`chip ${statusFilter === chip.id ? "chip-active" : ""}`}
              onClick={() => setStatusFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {error && <p className="inline-error">{error}</p>}
        {stockWarnings.length > 0 && (
          <div className="inline-error">
            <strong>Stock note:</strong> {stockWarnings.join(" ")}
          </div>
        )}

        {loading ? (
          <p className="muted">Loading orders...</p>
        ) : orders.length === 0 ? (
          <p className="muted">No orders match this filter.</p>
        ) : (
          <ul className="list">
            {orders.map((o) => {
              const isOpen = expandedId === o.id;
              const detail = isOpen && expandedOrder?.id === o.id ? expandedOrder : o;
              return (
                <li key={o.id} className="order-card">
                  <div className="order-head" onClick={() => void toggleExpand(o.id)}>
                    <div className="item-main">
                      <div className="item-title">
                        <strong>
                          #{o.id} · {o.customer_name}
                        </strong>
                        <span className={`badge badge-status-${o.status}`}>
                          {STATUS_LABELS[o.status]}
                        </span>
                        <span className={`badge badge-pay-${o.payment_status}`}>
                          {PAYMENT_LABELS[o.payment_status]}
                        </span>
                      </div>
                      <p className="item-meta">
                        {o.order_date} · {o.fulfilment === "delivery" ? "Delivery" : "Pickup"} ·{" "}
                        {o.items.map((it) => `${it.qty}× ${it.product_name}`).join(", ")}
                      </p>
                    </div>
                    <div className="order-amounts">
                      <strong>{formatRM(o.total_sen)}</strong>
                      {o.balance_sen > 0 && o.status !== "cancelled" && (
                        <span className="bal-due">Due {formatRM(o.balance_sen)}</span>
                      )}
                    </div>
                  </div>

                  {isOpen && (
                    <div className="order-body">
                      <div className="row-2" style={{ alignItems: "end" }}>
                        <label className="field">
                          <span>Order status</span>
                          <select
                            value={detail.status}
                            disabled={detail.status === "cancelled"}
                            onChange={(e) =>
                              void handleStatusChange(detail.id, e.target.value as OrderStatus)
                            }
                          >
                            {Object.entries(STATUS_LABELS).map(([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="muted" style={{ fontSize: "0.8125rem" }}>
                          {detail.customer_phone && <div>Phone: {detail.customer_phone}</div>}
                          {detail.note && <div>Note: {detail.note}</div>}
                        </div>
                      </div>

                      <div className="sub-box">
                        <strong style={{ fontSize: "0.8125rem" }}>Items & Dough Batches</strong>
                        <ul className="mini-list">
                          {detail.items.map((it) => (
                            <li key={it.id}>
                              <span>
                                {it.qty} jars × {it.product_name} @ {formatRM(it.unit_price_sen)}
                                {" · "}
                                <em>
                                  {it.dough_batches_suggested} dough batch
                                  {it.dough_batches_suggested === 1 ? "" : "es"}
                                </em>
                              </span>
                              <strong>{formatRM(it.qty * it.unit_price_sen)}</strong>
                            </li>
                          ))}
                          {detail.fulfilment === "delivery" && (
                            <li>
                              <span>
                                Delivery ({detail.delivery_date}
                                {detail.delivery_time ? ` ${detail.delivery_time}` : ""}) —{" "}
                                {detail.address}
                                {" · "}
                                <em>Real cost: {formatRM(detail.delivery_cost_sen)}</em>
                              </span>
                              <strong>{formatRM(detail.delivery_charge_sen)}</strong>
                            </li>
                          )}
                        </ul>
                      </div>

                      <div className="sub-box">
                        <div className="section-head" style={{ marginBottom: 6 }}>
                          <strong style={{ fontSize: "0.8125rem" }}>
                            Payments ({formatRM(detail.total_paid_sen)} /{" "}
                            {formatRM(detail.total_sen)})
                          </strong>
                          <span className="muted" style={{ fontSize: "0.8125rem" }}>
                            Balance: {formatRM(detail.balance_sen)}
                          </span>
                        </div>

                        {detail.payments && detail.payments.length > 0 ? (
                          <ul className="mini-list">
                            {detail.payments.map((p) => (
                              <li key={p.id}>
                                <span>
                                  {p.paid_at} · {formatRM(p.amount_sen)}
                                  {p.note ? ` (${p.note})` : ""}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  onClick={() => void handleDeletePayment(detail.id, p.id)}
                                >
                                  Delete
                                </button>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="muted" style={{ fontSize: "0.8125rem" }}>
                            No payments recorded yet.
                          </p>
                        )}

                        {detail.status !== "cancelled" && detail.balance_sen > 0 && (
                          <form
                            className="pay-form"
                            onSubmit={(e) => void handleRecordPayment(e, detail.id)}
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
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
