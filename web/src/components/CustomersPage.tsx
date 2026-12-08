import { useEffect, useState, type FormEvent } from "react";

export type Customer = {
  id: number;
  name: string;
  phone: string;
  note: string;
  is_walk_in: number;
};

export function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Form state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function loadCustomers(search: string) {
    setLoading(true);
    setError(null);
    try {
      const qs = search.trim() ? `?q=${encodeURIComponent(search.trim())}` : "";
      const res = await fetch(`/api/customers${qs}`);
      if (!res.ok) throw new Error(`Failed to load customers (${res.status})`);
      const data = (await res.json()) as { customers: Customer[] };
      setCustomers(data.customers);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load customers");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCustomers(query);
    }, 150);
    return () => clearTimeout(timer);
  }, [query]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setPhone("");
    setNote("");
    setFormError(null);
  }

  function startEdit(c: Customer) {
    setEditingId(c.id);
    setName(c.name);
    setPhone(c.phone);
    setNote(c.note);
    setFormError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError("Customer name is required.");
      return;
    }

    setSaving(true);
    try {
      const url = editingId ? `/api/customers/${editingId}` : "/api/customers";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          note: note.trim(),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFormError(data.error ?? "Could not save customer.");
        return;
      }
      resetForm();
      await loadCustomers(query);
    } catch {
      setFormError("Network error while saving customer.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(c: Customer) {
    if (!window.confirm(`Delete customer "${c.name}"?`)) return;
    setError(null);
    const res = await fetch(`/api/customers/${c.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      setError(data.error ?? "Could not delete customer.");
      return;
    }
    if (editingId === c.id) resetForm();
    await loadCustomers(query);
  }

  return (
    <div className="stack">
      <section className="card">
        <h2>{editingId ? "Edit Customer" : "Add Customer"}</h2>
        <form className="form" onSubmit={handleSubmit}>
          <label className="field">
            <span>Name</span>
            <input
              type="text"
              required
              placeholder="e.g. Kak Aminah"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <label className="field">
            <span>WhatsApp phone number</span>
            <input
              type="tel"
              placeholder="e.g. 012-3456789"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Note (optional)</span>
            <input
              type="text"
              placeholder="e.g. Orders for kenduri"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          {formError && <p className="inline-error">{formError}</p>}

          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : editingId ? "Save changes" : "Add customer"}
            </button>
            {editingId && (
              <button type="button" className="btn btn-ghost" onClick={resetForm}>
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <div className="section-head">
          <h2>Customers ({customers.length})</h2>
        </div>

        <input
          type="search"
          className="search-input"
          placeholder="Search by name or phone (e.g. 345)..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        {error && <p className="inline-error">{error}</p>}

        {loading ? (
          <p className="muted">Loading customers...</p>
        ) : customers.length === 0 ? (
          <p className="muted">No customers match "{query}".</p>
        ) : (
          <ul className="list">
            {customers.map((c) => (
              <li key={c.id} className="list-item">
                <div className="item-main">
                  <div className="item-title">
                    <strong>{c.name}</strong>
                    {c.is_walk_in === 1 && <span className="badge badge-accent">System</span>}
                  </div>
                  {(c.phone || c.note) && (
                    <p className="item-meta">
                      {[c.phone, c.note].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
                {c.is_walk_in === 0 && (
                  <div className="item-actions">
                    <button type="button" className="btn btn-sm" onClick={() => startEdit(c)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => void handleDelete(c)}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
