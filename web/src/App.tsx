import { useEffect, useState } from "react";
import { CustomersPage } from "./components/CustomersPage";
import { IngredientsPage } from "./components/IngredientsPage";
import { OrdersPage } from "./components/OrdersPage";
import { ProductionPage } from "./components/ProductionPage";
import { ProductsPage } from "./components/ProductsPage";
import { ReadyStockPage } from "./components/ReadyStockPage";
import { RecipesPage } from "./components/RecipesPage";

type RouteKey =
  | "dashboard"
  | "orders"
  | "ready_stock"
  | "prod_batches"
  | "costs_ingredients"
  | "costs_recipes"
  | "catalog_products"
  | "catalog_customers";

type MobileTab = "orders" | "ready_stock" | "production" | "costs" | "catalog";

function mobileTabOf(route: RouteKey): MobileTab {
  if (route === "orders") return "orders";
  if (route === "ready_stock") return "ready_stock";
  if (route === "prod_batches") return "production";
  if (route.startsWith("costs_")) return "costs";
  return "catalog";
}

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

  const activeMobile = mobileTabOf(route);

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
      case "prod_batches":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Production</p>
                <h2 className="portal-title">Production Batches</h2>
              </div>
            </div>
            <ProductionPage />
          </div>
        );
      case "costs_ingredients":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Costs</p>
                <h2 className="portal-title">Ingredients & Packaging</h2>
              </div>
            </div>
            <IngredientsPage />
          </div>
        );
      case "costs_recipes":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Costs</p>
                <h2 className="portal-title">Product Recipes</h2>
              </div>
            </div>
            <RecipesPage />
          </div>
        );
      case "catalog_products":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Catalog</p>
                <h2 className="portal-title">Products</h2>
              </div>
            </div>
            <ProductsPage />
          </div>
        );
      case "catalog_customers":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Catalog</p>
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
                Monthly profit, cost analysis, and Power BI Excel export will be built in the next
                steps.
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
          <button
            type="button"
            className={`side-btn ${route === "dashboard" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("dashboard")}
          >
            Dashboard
          </button>

          <button
            type="button"
            className={`side-btn ${route === "orders" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("orders")}
          >
            Orders
          </button>

          <button
            type="button"
            className={`side-btn ${route === "ready_stock" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("ready_stock")}
          >
            Ready-stock
          </button>

          <span className="side-group-label">Production</span>
          <button
            type="button"
            className={`side-btn ${route === "prod_batches" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("prod_batches")}
          >
            Production Batches
          </button>

          <span className="side-group-label">Costs</span>
          <button
            type="button"
            className={`side-btn ${route === "costs_ingredients" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("costs_ingredients")}
          >
            Ingredients & Packaging
          </button>
          <button
            type="button"
            className={`side-btn ${route === "costs_recipes" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("costs_recipes")}
          >
            Recipes
          </button>

          <span className="side-group-label">Catalog</span>
          <button
            type="button"
            className={`side-btn ${route === "catalog_products" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("catalog_products")}
          >
            Products
          </button>
          <button
            type="button"
            className={`side-btn ${route === "catalog_customers" ? "side-btn-active" : ""}`}
            onClick={() => setRoute("catalog_customers")}
          >
            Customers
          </button>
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
              { id: "orders", label: "Orders", defaultRoute: "orders" },
              { id: "ready_stock", label: "Ready-stock", defaultRoute: "ready_stock" },
              { id: "production", label: "Production", defaultRoute: "prod_batches" },
              { id: "costs", label: "Costs", defaultRoute: "costs_ingredients" },
              { id: "catalog", label: "Catalog", defaultRoute: "catalog_products" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-btn ${activeMobile === item.id ? "nav-btn-active" : ""}`}
              onClick={() => setRoute(item.defaultRoute)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
