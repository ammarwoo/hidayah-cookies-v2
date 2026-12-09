import { useEffect, useState } from "react";
import { CostsPage } from "./components/CostsPage";
import { CustomersPage } from "./components/CustomersPage";
import { OrdersPage } from "./components/OrdersPage";
import { ProductsHubPage } from "./components/ProductsHubPage";
import { ReadyStockPage } from "./components/ReadyStockPage";

type RouteKey = "dashboard" | "orders" | "ready_stock" | "products" | "costs" | "customers";

export function App() {
  const [route, setRoute] = useState<RouteKey>("orders");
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

  function renderMain() {
    if (error) {
      return (
        <section className="card card-error">
          <h2>Unable to load</h2>
          <p>{error}</p>
        </section>
      );
    }

    switch (route) {
      case "orders":
        return <OrdersPage />;
      case "ready_stock":
        return <ReadyStockPage />;
      case "products":
        return <ProductsHubPage />;
      case "costs":
        return <CostsPage />;
      case "customers":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Directory</p>
                <h2 className="portal-title">Customers</h2>
              </div>
            </div>
            <CustomersPage />
          </div>
        );
      case "dashboard":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Overview</p>
                <h2 className="portal-title">Dashboard</h2>
              </div>
            </div>
            <section className="card">
              <p className="muted">
                Monthly profit, cost analysis, and Power BI Excel export are next up.
              </p>
            </section>
          </div>
        );
    }
  }

  return (
    <div className="app-layout">
      <aside className="sidebar" aria-label="Desktop navigation">
        <div className="sidebar-brand">
          <h1 className="brand">Hidayah Cookies</h1>
          <p className="subtitle">
            {email ? email : error ? "Access error" : "Checking login..."}
          </p>
          <span
            className={`pill ${dbOk ? "pill-ok" : "pill-muted"}`}
            style={{ marginTop: 8, display: "inline-block" }}
          >
            {dbOk ? "DB Ready" : dbOk === false ? "DB Error" : "..."}
          </span>
        </div>

        <nav className="sidebar-nav">
          {(
            [
              { id: "dashboard", label: "Dashboard" },
              { id: "orders", label: "Orders" },
              { id: "ready_stock", label: "Ready-stock" },
              { id: "products", label: "Products" },
              { id: "costs", label: "Costs" },
              { id: "customers", label: "Customers" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`side-btn ${route === item.id ? "side-btn-active" : ""}`}
              onClick={() => setRoute(item.id)}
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
              {email ? email : error ? "Access error" : "Checking login..."}
            </p>
          </div>
          <span className={`pill ${dbOk ? "pill-ok" : "pill-muted"}`}>
            {dbOk ? "DB Ready" : dbOk === false ? "DB Error" : "..."}
          </span>
        </header>

        <main className="main-content">{renderMain()}</main>

        <nav className="bottom-nav" aria-label="Main navigation">
          {(
            [
              { id: "orders", label: "Orders" },
              { id: "ready_stock", label: "Ready-stock" },
              { id: "products", label: "Products" },
              { id: "costs", label: "Costs" },
              { id: "dashboard", label: "Dashboard" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-btn ${route === item.id ? "nav-btn-active" : ""}`}
              onClick={() => setRoute(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
