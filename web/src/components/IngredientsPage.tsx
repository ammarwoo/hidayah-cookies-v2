import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatRM, parseRMToSen } from "../lib/money";

export type IngredientKind = "ingredient" | "packaging";
export type BaseUnit = "g" | "ml" | "pcs";
type AdjustmentReason = "spoiled" | "spilled" | "recount" | "other";
type ViewMode = "list" | "add_item" | "purchase" | "adjust" | "detail";

export type IngredientSummary = {
  id: number;
  name: string;
  kind: IngredientKind;
  base_unit: BaseUnit;
  is_active: number;
  stock_qty: number;
  stock_value_sen: number;
  avg_cost_sen_per_unit: number;
  avg_cost_rm_per_unit: number;
  is_negative_stock: boolean;
};

type Purchase = {
  id: number;
  ingredient_id: number;
  supplier: string;
  receipt_no: string;
  purchase_date: string;
  qty: number;
  total_price_sen: number;
  status: "active" | "voided";
  void_reason: string;
  voided_at: string;
};

type Movement = {
  id: number;
  moved_at: string;
  qty: number;
  value_sen: number;
  type: "purchase" | "batch_use" | "adjustment" | "void_reversal";
  reason: string;
  note: string;
};

const REASON_LABELS: Record<AdjustmentReason, string> = {
  spoiled: "Spoiled",
  spilled: "Spilled",
  recount: "Recount",
  other: "Other",
};

const CREATE_NEW_ITEM = "__new_item__";
const CREATE_NEW_SUPPLIER = "__new_supplier__";

function todayMY(): string {
  const shifted = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function currentMonthMY(): string {
  return todayMY().slice(0, 7);
}

function formatUnitCost(senPerUnit: number, unit: BaseUnit): string {
  const rm = senPerUnit / 100;
  const decimals = unit === "pcs" && rm >= 0.1 ? 2 : 4;
  return `RM${rm.toFixed(decimals)} / ${unit}`;
}

function formatQty(qty: number, unit: BaseUnit): string {
  return `${qty.toLocaleString("en-MY")} ${unit}`;
}

export function IngredientsPage() {
  const [view, setView] = useState<ViewMode>("list");
  const [month, setMonth] = useState(currentMonthMY);
  const [monthlyPurchasesSen, setMonthlyPurchasesSen] = useState(0);
  const [monthlyReceiptCount, setMonthlyReceiptCount] = useState(0);
  const [totalInventoryValueSen, setTotalInventoryValueSen] = useState(0);
  const [items, setItems] = useState<IngredientSummary[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "ingredient" | "packaging" | "negative">("all");
  const [showInactive, setShowInactive] = useState(false);

  // Add item form
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<IngredientKind>("ingredient");
  const [newUnit, setNewUnit] = useState<BaseUnit>("g");

  // Purchase form
  const [selectedId, setSelectedId] = useState("");
  const [supplier, setSupplier] = useState("");
  const [customSupplier, setCustomSupplier] = useState("");
  const [receiptNo, setReceiptNo] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(todayMY);
  const [purchaseQty, setPurchaseQty] = useState("");
  const [purchasePriceRM, setPurchasePriceRM] = useState("");

  // Adjustment form
  const [adjDirection, setAdjDirection] = useState<"subtract" | "add">("subtract");
  const [adjQty, setAdjQty] = useState("");
  const [adjReason, setAdjReason] = useState<AdjustmentReason>("recount");
  const [adjDate, setAdjDate] = useState(todayMY);
  const [adjNote, setAdjNote] = useState("");

  // Detail page
  const [detailItem, setDetailItem] = useState<IngredientSummary | null>(null);
  const [detailPurchases, setDetailPurchases] = useState<Purchase[]>([]);
  const [detailMovements, setDetailMovements] = useState<Movement[]>([]);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const activeItems = useMemo(() => items.filter((i) => i.is_active === 1), [items]);
  const negativeItems = useMemo(
    () => items.filter((i) => i.is_active === 1 && i.is_negative_stock),
    [items],
  );
  const selectedItem = useMemo(
    () => items.find((i) => i.id === Number(selectedId)) ?? null,
    [items, selectedId],
  );

  async function loadItems(targetMonth = month) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/ingredients?month=${encodeURIComponent(targetMonth)}`);
      if (!res.ok) throw new Error(`Failed to load items (${res.status})`);
      const data = (await res.json()) as {
        ingredients: IngredientSummary[];
        suppliers?: string[];
        monthly_purchases_sen?: number;
        monthly_receipt_count?: number;
        total_inventory_value_sen?: number;
      };
      setItems(data.ingredients);
      setSuppliers(data.suppliers ?? []);
      setMonthlyPurchasesSen(Number(data.monthly_purchases_sen ?? 0));
      setMonthlyReceiptCount(Number(data.monthly_receipt_count ?? 0));
      setTotalInventoryValueSen(Number(data.total_inventory_value_sen ?? 0));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load items");
    } finally {
      setLoading(false);
    }
  }

  async function openDetail(id: number) {
    setError(null);
    const res = await fetch(`/api/ingredients/${id}`);
    if (!res.ok) {
      setError("Failed to load item details.");
      return;
    }
    const data = (await res.json()) as {
      ingredient: IngredientSummary;
      purchases: Purchase[];
      movements: Movement[];
    };
    setDetailItem(data.ingredient);
    setDetailPurchases(data.purchases);
    setDetailMovements(data.movements);
    setView("detail");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  useEffect(() => {
    void loadItems(month);
  }, [month]);

  function openAddItem() {
    setNewName("");
    setNewKind("ingredient");
    setNewUnit("g");
    setFormError(null);
    setView("add_item");
  }

  function openPurchase(prefillId?: number) {
    const targetId = prefillId ?? activeItems[0]?.id ?? CREATE_NEW_ITEM;
    setSelectedId(String(targetId));
    setNewName("");
    setNewKind("ingredient");
    setNewUnit("g");
    setSupplier("");
    setCustomSupplier("");
    setReceiptNo("");
    setPurchaseDate(todayMY());
    setPurchaseQty("");
    setPurchasePriceRM("");
    setFormError(null);
    setView("purchase");
  }

  function openAdjust(prefillId?: number) {
    const targetId = prefillId ?? activeItems[0]?.id ?? "";
    setSelectedId(String(targetId));
    setAdjDirection("subtract");
    setAdjQty("");
    setAdjReason("recount");
    setAdjDate(todayMY());
    setAdjNote("");
    setFormError(null);
    setView("adjust");
  }

  async function handleAddItem(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!newName.trim()) {
      setFormError("Item name is required.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/ingredients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), kind: newKind, base_unit: newUnit }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not add item.");
        return;
      }
      await loadItems();
      setView("list");
    } finally {
      setSaving(false);
    }
  }

  async function handleRecordPurchase(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const isCreatingNew = selectedId === CREATE_NEW_ITEM;
    const qty = Number(purchaseQty);
    const priceSen = parseRMToSen(purchasePriceRM);

    if (isCreatingNew && !newName.trim()) {
      setFormError("Enter a name for the new item.");
      return;
    }
    if (!isCreatingNew) {
      const existingId = Number(selectedId);
      if (!Number.isInteger(existingId) || existingId < 1) {
        setFormError("Select an item.");
        return;
      }
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setFormError("Enter a purchase quantity greater than 0.");
      return;
    }
    if (priceSen === null) {
      setFormError("Enter a valid total price in RM.");
      return;
    }

    setSaving(true);
    try {
      let targetId = Number(selectedId);
      if (isCreatingNew) {
        const createRes = await fetch("/api/ingredients", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: newName.trim(), kind: newKind, base_unit: newUnit }),
        });
        const createData = (await createRes.json()) as {
          ingredient?: { id: number };
          error?: string;
        };
        if (!createRes.ok || !createData.ingredient) {
          setFormError(createData.error ?? "Could not create new item.");
          return;
        }
        targetId = createData.ingredient.id;
      }

      const finalSupplier =
        supplier === CREATE_NEW_SUPPLIER ? customSupplier.trim() : supplier.trim();

      const res = await fetch(`/api/ingredients/${targetId}/purchases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier: finalSupplier,
          receipt_no: receiptNo.trim(),
          purchase_date: purchaseDate,
          qty,
          total_price_sen: priceSen,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not record purchase.");
        return;
      }
      await loadItems();
      await openDetail(targetId);
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustStock(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const id = Number(selectedId);
    const rawQty = Number(adjQty);
    if (!Number.isInteger(id) || id < 1) {
      setFormError("Select an item.");
      return;
    }
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      setFormError("Enter a quantity greater than 0.");
      return;
    }

    const signedQty = adjDirection === "subtract" ? -rawQty : rawQty;
    setSaving(true);
    try {
      const res = await fetch(`/api/ingredients/${id}/adjustments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          qty: signedQty,
          reason: adjReason,
          moved_at: adjDate,
          note: adjNote.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save adjustment.");
        return;
      }
      await loadItems();
      await openDetail(id);
    } finally {
      setSaving(false);
    }
  }

  async function handleVoidPurchase(p: Purchase) {
    const reason = window.prompt(
      `Void purchase of ${p.qty} (${formatRM(p.total_price_sen)})? Enter a short reason:`,
      "Wrong entry",
    );
    if (reason === null) return;
    const res = await fetch(`/api/ingredients/purchases/${p.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (!res.ok) {
      setError("Failed to void purchase.");
      return;
    }
    await loadItems();
    await openDetail(p.ingredient_id);
  }

  async function toggleActive(item: IngredientSummary) {
    const res = await fetch(`/api/ingredients/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: item.is_active === 1 ? 0 : 1 }),
    });
    if (!res.ok) return;
    await loadItems();
    await openDetail(item.id);
  }

  // Dedicated Add Item page
  if (view === "add_item") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back
          </button>
          <h2 className="page-title">Add Ingredient or Packaging</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleAddItem}>
            <label className="field">
              <span>Item name *</span>
              <input
                type="text"
                required
                placeholder="e.g. Flour, Butter, Cookie Jar"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>

            <div className="row-2">
              <label className="field">
                <span>Type</span>
                <select
                  value={newKind}
                  onChange={(e) => {
                    const k = e.target.value as IngredientKind;
                    setNewKind(k);
                    if (k === "packaging") setNewUnit("pcs");
                  }}
                >
                  <option value="ingredient">Ingredient</option>
                  <option value="packaging">Packaging</option>
                </select>
              </label>

              <label className="field">
                <span>Base unit</span>
                <select value={newUnit} onChange={(e) => setNewUnit(e.target.value as BaseUnit)}>
                  <option value="g">g (grams)</option>
                  <option value="ml">ml (millilitres)</option>
                  <option value="pcs">pcs (pieces)</option>
                </select>
              </label>
            </div>

            <p className="muted" style={{ fontSize: "0.8125rem" }}>
              Purchases and recipes for this item will always be entered in{" "}
              <strong>{newUnit}</strong>.
            </p>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Item"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  // Dedicated Record Purchase page
  if (view === "purchase") {
    const isCreatingNew = selectedId === CREATE_NEW_ITEM;
    const activeUnit: BaseUnit = isCreatingNew ? newUnit : (selectedItem?.base_unit ?? "g");
    const qtyNum = Number(purchaseQty);
    const priceSen = parseRMToSen(purchasePriceRM);
    const unitPreview =
      Number.isFinite(qtyNum) && qtyNum > 0 && priceSen !== null
        ? formatUnitCost(priceSen / qtyNum, activeUnit)
        : null;

    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back
          </button>
          <h2 className="page-title">Record Purchase</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleRecordPurchase}>
            <label className="field">
              <span>Item *</span>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                required
              >
                {activeItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.kind}, in {i.base_unit})
                  </option>
                ))}
                <option value={CREATE_NEW_ITEM}>+ Add new item...</option>
              </select>
            </label>

            {isCreatingNew && (
              <div className="line-box stack" style={{ gap: 10 }}>
                <label className="field">
                  <span>New item name *</span>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="e.g. Cocoa Powder, Cornflakes, Gift Box"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <div className="row-2">
                  <label className="field">
                    <span>Type *</span>
                    <select
                      value={newKind}
                      onChange={(e) => {
                        const k = e.target.value as IngredientKind;
                        setNewKind(k);
                        if (k === "packaging") setNewUnit("pcs");
                      }}
                    >
                      <option value="ingredient">Ingredient</option>
                      <option value="packaging">Packaging</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Base unit *</span>
                    <select
                      value={newUnit}
                      onChange={(e) => setNewUnit(e.target.value as BaseUnit)}
                    >
                      <option value="g">Grams (g)</option>
                      <option value="ml">Milliliters (ml)</option>
                      <option value="pcs">Pieces (pcs)</option>
                    </select>
                  </label>
                </div>
              </div>
            )}

            <div className="row-2">
              <label className="field">
                <span>Quantity ({activeUnit}) *</span>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  placeholder={activeUnit === "g" ? "e.g. 25000" : "e.g. 100"}
                  value={purchaseQty}
                  onChange={(e) => setPurchaseQty(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Total price (RM) *</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="e.g. 50.00"
                  value={purchasePriceRM}
                  onChange={(e) => setPurchasePriceRM(e.target.value)}
                />
              </label>
            </div>

            {unitPreview && (
              <div className="total-bar">
                <span>This purchase unit cost</span>
                <strong>{unitPreview}</strong>
              </div>
            )}

            <div className="row-2">
              <label className="field">
                <span>Supplier (optional)</span>
                <select
                  value={supplier}
                  onChange={(e) => {
                    setSupplier(e.target.value);
                    if (e.target.value !== CREATE_NEW_SUPPLIER) setCustomSupplier("");
                  }}
                >
                  <option value="">— Select supplier —</option>
                  {suppliers.map((sup) => (
                    <option key={sup} value={sup}>
                      {sup}
                    </option>
                  ))}
                  <option value={CREATE_NEW_SUPPLIER}>+ Add new supplier...</option>
                </select>
              </label>

              <label className="field">
                <span>Receipt / Invoice No. (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. INV-2026-088"
                  value={receiptNo}
                  onChange={(e) => setReceiptNo(e.target.value)}
                />
              </label>
            </div>

            {supplier === CREATE_NEW_SUPPLIER && (
              <label className="field">
                <span>New supplier name *</span>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. Bake With Yen Shah Alam"
                  value={customSupplier}
                  onChange={(e) => setCustomSupplier(e.target.value)}
                />
              </label>
            )}

            <label className="field">
              <span>Purchase date *</span>
              <input
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
              />
            </label>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Purchase"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  // Dedicated Adjust Stock page
  if (view === "adjust") {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back
          </button>
          <h2 className="page-title">Adjust Ingredient / Packaging Stock</h2>
        </div>

        <section className="card">
          <form className="form" onSubmit={handleAdjustStock}>
            <label className="field">
              <span>Item *</span>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                required
              >
                {activeItems.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} (Current: {formatQty(i.stock_qty, i.base_unit)})
                  </option>
                ))}
              </select>
            </label>

            <div className="segmented" role="radiogroup" aria-label="Adjustment direction">
              <button
                type="button"
                className={`seg-btn ${adjDirection === "subtract" ? "seg-btn-active" : ""}`}
                onClick={() => setAdjDirection("subtract")}
              >
                Subtract (−)
              </button>
              <button
                type="button"
                className={`seg-btn ${adjDirection === "add" ? "seg-btn-active" : ""}`}
                onClick={() => setAdjDirection("add")}
              >
                Add (+)
              </button>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Quantity ({selectedItem?.base_unit ?? "unit"}) *</span>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  placeholder="e.g. 2000"
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Reason *</span>
                <select
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as AdjustmentReason)}
                >
                  {Object.entries(REASON_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Date *</span>
                <input
                  type="date"
                  required
                  value={adjDate}
                  onChange={(e) => setAdjDate(e.target.value)}
                />
              </label>

              <label className="field">
                <span>Note (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. Recount found 2kg missing"
                  value={adjNote}
                  onChange={(e) => setAdjNote(e.target.value)}
                />
              </label>
            </div>

            {formError && <p className="inline-error">{formError}</p>}

            <div className="actions">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Adjustment"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setView("list")}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      </div>
    );
  }

  // Dedicated Item Detail page (purchase history, void, movements)
  if (view === "detail" && detailItem) {
    return (
      <div className="stack">
        <div className="page-back-bar">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("list")}>
            ← Back to Items
          </button>
          <h2 className="page-title">{detailItem.name}</h2>
        </div>

        <section className="card stack">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div className="item-title">
              <span className="badge badge-accent">
                {detailItem.kind === "packaging" ? "Packaging" : "Ingredient"}
              </span>
              <span className="badge badge-muted">Unit: {detailItem.base_unit}</span>
              {detailItem.is_negative_stock && (
                <span className="badge badge-pay-unpaid">Negative stock</span>
              )}
              {detailItem.is_active === 0 && <span className="badge badge-muted">Inactive</span>}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => void toggleActive(detailItem)}
            >
              {detailItem.is_active === 1 ? "Deactivate" : "Reactivate"}
            </button>
          </div>

          <div className="kpi-grid">
            <div className="kpi-box">
              <span className="kpi-label">Remaining stock</span>
              <strong>{formatQty(detailItem.stock_qty, detailItem.base_unit)}</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Weighted avg cost</span>
              <strong>{formatUnitCost(detailItem.avg_cost_sen_per_unit, detailItem.base_unit)}</strong>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Stock value</span>
              <strong>{formatRM(detailItem.stock_value_sen)}</strong>
            </div>
          </div>

          <div className="toolbar">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => openPurchase(detailItem.id)}
            >
              + Record Purchase
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => openAdjust(detailItem.id)}
            >
              ± Adjust Stock
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Purchase History ({detailPurchases.length})</h2>
          {detailPurchases.length === 0 ? (
            <p className="muted">No purchases recorded yet.</p>
          ) : (
            <ul className="list">
              {detailPurchases.map((p) => (
                <li
                  key={p.id}
                  className={`list-item ${p.status === "voided" ? "is-inactive" : ""}`}
                >
                  <div className="item-main">
                    <div className="item-title">
                      <strong>
                        {formatQty(p.qty, detailItem.base_unit)} · {formatRM(p.total_price_sen)}
                      </strong>
                      {p.status === "voided" && <span className="badge badge-muted">Voided</span>}
                    </div>
                    <p className="item-meta">
                      {p.purchase_date}
                      {p.supplier ? ` · ${p.supplier}` : ""}
                      {p.receipt_no ? ` · Receipt #${p.receipt_no}` : ""} ·{" "}
                      {formatUnitCost(p.total_price_sen / p.qty, detailItem.base_unit)}
                      {p.status === "voided" && p.void_reason ? ` · Void: ${p.void_reason}` : ""}
                    </p>
                  </div>
                  {p.status === "active" && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => void handleVoidPurchase(p)}
                    >
                      Void
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h2>Stock Movements ({detailMovements.length})</h2>
          {detailMovements.length === 0 ? (
            <p className="muted">No movements yet.</p>
          ) : (
            <ul className="mini-list">
              {detailMovements.map((m) => (
                <li key={m.id}>
                  <span>
                    {m.moved_at} · <strong>{m.type.replace("_", " ")}</strong>
                    {m.reason ? ` (${m.reason})` : ""}
                    {m.note ? ` — ${m.note}` : ""}
                  </span>
                  <span>
                    <strong>
                      {m.qty > 0 ? "+" : ""}
                      {formatQty(m.qty, detailItem.base_unit)}
                    </strong>{" "}
                    <span className="muted">({formatRM(m.value_sen)})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  }

  // Main list view
  const filtered = items.filter((i) => {
    if (!showInactive && i.is_active === 0) return false;
    if (filter === "ingredient") return i.kind === "ingredient";
    if (filter === "packaging") return i.kind === "packaging";
    if (filter === "negative") return i.is_negative_stock;
    return true;
  });
  const inactiveCount = items.filter((i) => i.is_active === 0).length;

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Raw Materials & Packaging</p>
          <h2 className="portal-title">Inventory</h2>
          <p className="portal-sub">
            Record supplier receipts, track remaining stock, and auto-calculate weighted average
            costs for your recipes.
          </p>
        </div>

        <div className="toolbar" style={{ alignItems: "end" }}>
          <label className="field" style={{ minWidth: 150 }}>
            <span>Receipts Month</span>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openPurchase()}
          >
            + Record Purchase
          </button>
        </div>
      </div>

      <div className="kpi-row-4">
        <div className="kpi-card">
          <span className="kpi-card-label">Purchases ({month})</span>
          <span className="kpi-card-value">{formatRM(monthlyPurchasesSen)}</span>
          <span className="kpi-card-sub">
            {monthlyReceiptCount} {monthlyReceiptCount === 1 ? "receipt" : "receipts"} recorded
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Stock Value on Shelf</span>
          <span className="kpi-card-value">{formatRM(totalInventoryValueSen)}</span>
          <span className="kpi-card-sub">unused ingredients & packaging</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Active Items</span>
          <span className="kpi-card-value">{activeItems.length}</span>
          <span className="kpi-card-sub">tracked in g / ml / pcs</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-card-label">Negative Stock</span>
          <span
            className="kpi-card-value"
            style={{ color: negativeItems.length > 0 ? "var(--err-text)" : undefined }}
          >
            {negativeItems.length}
          </span>
          <span className="kpi-card-sub">
            {negativeItems.length === 0 ? "all stocks healthy" : "needs restock entry"}
          </span>
        </div>
      </div>

      <div className="toolbar">
        <button type="button" className="btn btn-sm" onClick={openAddItem}>
          + Add New Item
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => openAdjust()}
          disabled={activeItems.length === 0}
        >
          ± Adjust Stock (Spoiled / Recount)
        </button>
      </div>

      {negativeItems.length > 0 && (
        <section className="card card-error">
          <strong>Negative stock alert:</strong>{" "}
          {negativeItems.map((i) => `${i.name} (${formatQty(i.stock_qty, i.base_unit)})`).join(", ")}.
          Record missing purchases to clear this warning.
        </section>
      )}

      <section className="card">
        <div className="section-head">
          <h2>Ingredients & Packaging ({filtered.length})</h2>
          {inactiveCount > 0 && (
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
              />
              <span>Show inactive ({inactiveCount})</span>
            </label>
          )}
        </div>

        <div className="chips">
          {[
            { id: "all" as const, label: "All" },
            { id: "ingredient" as const, label: "Ingredients" },
            { id: "packaging" as const, label: "Packaging" },
            { id: "negative" as const, label: `Negative stock (${negativeItems.length})` },
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chip ${filter === c.id ? "chip-active" : ""}`}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>

        {error && <p className="inline-error">{error}</p>}

        {loading ? (
          <p className="muted">Loading items...</p>
        ) : filtered.length === 0 ? (
          <p className="muted">
            No items yet. Click <strong>+ Add Item</strong> to add flour, butter, jars, stickers, etc.
          </p>
        ) : (
          <ul className="list">
            {filtered.map((item) => (
              <li
                key={item.id}
                className={`list-item ${item.is_active === 0 ? "is-inactive" : ""}`}
                style={{ cursor: "pointer" }}
                onClick={() => void openDetail(item.id)}
              >
                <div className="item-main">
                  <div className="item-title">
                    <strong>{item.name}</strong>
                    <span className="badge badge-accent">
                      {item.kind === "packaging" ? "Packaging" : "Ingredient"}
                    </span>
                    {item.is_negative_stock && (
                      <span className="badge badge-pay-unpaid">Negative</span>
                    )}
                    {item.is_active === 0 && <span className="badge badge-muted">Inactive</span>}
                  </div>
                  <p className="item-meta">
                    Stock: {formatQty(item.stock_qty, item.base_unit)} · Avg:{" "}
                    {formatUnitCost(item.avg_cost_sen_per_unit, item.base_unit)}
                  </p>
                </div>
                <div className="order-amounts">
                  <strong>{formatRM(item.stock_value_sen)}</strong>
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    Details →
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
