import { useEffect, useState } from "react";
import { CustomersPage } from "./components/CustomersPage";
import { IngredientsPage } from "./components/IngredientsPage";
import { OrdersPage } from "./components/OrdersPage";
import { ProductionPage } from "./components/ProductionPage";
import { ProductsPage } from "./components/ProductsPage";
import { RecipesPage } from "./components/RecipesPage";
import { StockPage } from "./components/StockPage";

type Tab = "dashboard" | "orders" | "production" | "costs" | "more";
type MoreSection = "products" | "customers";
type CostsSection = "ingredients" | "recipes";
type ProductionSection = "batches" | "stock";

const TABS: { id: Tab; label: string; phase: string }[] = [
  { id: "dashboard", label: "Dashboard", phase: "Phase 8" },
  { id: "orders", label: "Orders", phase: "Phase 3" },
  { id: "production", label: "Production", phase: "Phase 6" },
  { id: "costs", label: "Costs", phase: "Phase 4–7" },
  { id: "more", label: "More", phase: "Phase 2" },
];

export function App() {
  const [tab, setTab] = useState<Tab>("orders");
  const [moreSection, setMoreSection] = useState<MoreSection>("products");
  const [costsSection, setCostsSection] = useState<CostsSection>("ingredients");
  const [prodSection, setProdSection] = useState<ProductionSection>("batches");
  const [email, setEmail] = useState<string | null>(null);
  const [dbOk, setDbOk] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/me").then(async (r) => {
        if (!r.ok) throw new Error(`Login check failed (${r.status})`);
        return (await r.json()) as { email: string };
      }),
      fetch("/api/health").then(async (r) => {
        if (!r.ok) throw new Error(`Health check failed (${r.status})`);
        return (await r.json()) as { ok: boolean; db: boolean };
      }),
    ])
      .then(([me, health]) => {
        setEmail(me.email);
        setDbOk(health.db);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to connect");
      });
  }, []);

  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="app-layout">
      <aside className="sidebar" aria-label="Desktop navigation">
        <div className="sidebar-brand">
          <h1 className="brand">Hidayah Cookies</h1>
          <p className="subtitle">
            {email ? email : error ? "Access error" : "Checking login..."}
          </p>
          <span className={`pill ${dbOk ? "pill-ok" : "pill-muted"}`} style={{ marginTop: 8, display: "inline-block" }}>
            {dbOk ? "DB Ready" : dbOk === false ? "DB Error" : "..."}
          </span>
        </div>

        <nav className="sidebar-nav">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`side-btn ${tab === item.id ? "side-btn-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>

      <div className="app-shell">
        <header className="top-bar">
          <div>
            <h1 className="brand">Hidayah Cookies</h1>
            <p className="subtitle">
              {email ? `Signed in as ${email}` : error ? "Access error" : "Checking login..."}
            </p>
          </div>
          <span className={`pill ${dbOk ? "pill-ok" : "pill-muted"}`}>
            {dbOk ? "DB Ready" : dbOk === false ? "DB Error" : "..."}
          </span>
        </header>

        <main className="main-content">
          {error ? (
            <section className="card card-error">
              <h2>Unable to load</h2>
              <p>{error}</p>
            </section>
          ) : tab === "orders" ? (
            <OrdersPage />
          ) : tab === "production" ? (
            <div className="stack">
              <div className="segmented" role="tablist" aria-label="Production">
                <button
                  type="button"
                  role="tab"
                  aria-selected={prodSection === "batches"}
                  className={`seg-btn ${prodSection === "batches" ? "seg-btn-active" : ""}`}
                  onClick={() => setProdSection("batches")}
                >
                  Production Batches
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={prodSection === "stock"}
                  className={`seg-btn ${prodSection === "stock" ? "seg-btn-active" : ""}`}
                  onClick={() => setProdSection("stock")}
                >
                  Finished Goods Stock
                </button>
              </div>
              {prodSection === "batches" ? <ProductionPage /> : <StockPage />}
            </div>
          ) : tab === "costs" ? (
            <div className="stack">
              <div className="segmented" role="tablist" aria-label="Costs">
                <button
                  type="button"
                  role="tab"
                  aria-selected={costsSection === "ingredients"}
                  className={`seg-btn ${costsSection === "ingredients" ? "seg-btn-active" : ""}`}
                  onClick={() => setCostsSection("ingredients")}
                >
                  Ingredients & Packaging
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={costsSection === "recipes"}
                  className={`seg-btn ${costsSection === "recipes" ? "seg-btn-active" : ""}`}
                  onClick={() => setCostsSection("recipes")}
                >
                  Recipes
                </button>
              </div>
              {costsSection === "ingredients" ? <IngredientsPage /> : <RecipesPage />}
            </div>
          ) : tab === "more" ? (
            <div className="stack">
              <div className="segmented" role="tablist" aria-label="Manage">
                <button
                  type="button"
                  role="tab"
                  aria-selected={moreSection === "products"}
                  className={`seg-btn ${moreSection === "products" ? "seg-btn-active" : ""}`}
                  onClick={() => setMoreSection("products")}
                >
                  Products
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={moreSection === "customers"}
                  className={`seg-btn ${moreSection === "customers" ? "seg-btn-active" : ""}`}
                  onClick={() => setMoreSection("customers")}
                >
                  Customers
                </button>
              </div>
              {moreSection === "products" ? <ProductsPage /> : <CustomersPage />}
            </div>
          ) : (
            <section className="card">
              <h2>{current.label}</h2>
              <p className="muted">
                {current.label} will be built in <strong>{current.phase}</strong>.
              </p>
            </section>
          )}
        </main>

        <nav className="bottom-nav" aria-label="Main navigation">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-btn ${tab === item.id ? "nav-btn-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
