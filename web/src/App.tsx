import { useEffect, useState, type ReactNode } from "react";
import { CostsPage } from "./components/CostsPage";
import { CustomersPage } from "./components/CustomersPage";
import { DailyProductionPage } from "./components/DailyProductionPage";
import { DashboardPage } from "./components/DashboardPage";
import { IngredientsPage } from "./components/IngredientsPage";
import {
  CalendarCheckIcon,
  CartIcon,
  ChevronIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  DashboardIcon,
  LayersIcon,
  PackageIcon,
  ReceiptIcon,
  RecipeBookIcon,
  UsersIcon,
  WalletIcon,
} from "./components/NavIcons";
import { OrdersPage } from "./components/OrdersPage";
import { ProductsPage } from "./components/ProductsPage";
import { ReadyStockPage } from "./components/ReadyStockPage";

type RouteKey =
  | "dashboard"
  | "orders"
  | "production"
  | "ready_stock"
  | "products"
  | "inventory"
  | "costs"
  | "customers";

type NavCategoryKey = "sales" | "production_group" | "inventory_costs";

type NavCategory = {
  id: NavCategoryKey;
  label: string;
  icon: ReactNode;
  items: { id: RouteKey; label: string; icon: ReactNode }[];
};

const NAV_CATEGORIES: NavCategory[] = [
  {
    id: "sales",
    label: "Sales & Orders",
    icon: <CartIcon />,
    items: [
      { id: "orders", label: "Orders", icon: <ClipboardListIcon /> },
      { id: "ready_stock", label: "Ready-stock", icon: <PackageIcon /> },
      { id: "customers", label: "Customers", icon: <UsersIcon /> },
    ],
  },
  {
    id: "production_group",
    label: "Production",
    icon: <ClipboardCheckIcon />,
    items: [
      { id: "production", label: "Production Plan", icon: <CalendarCheckIcon /> },
      { id: "products", label: "Products & Recipes", icon: <RecipeBookIcon /> },
    ],
  },
  {
    id: "inventory_costs",
    label: "Inventory & Costs",
    icon: <WalletIcon />,
    items: [
      { id: "inventory", label: "Inventory", icon: <LayersIcon /> },
      { id: "costs", label: "Monthly Costs", icon: <ReceiptIcon /> },
    ],
  },
];

export function App() {
  const [route, setRoute] = useState<RouteKey>("orders");
  const [openGroups, setOpenGroups] = useState<Record<NavCategoryKey, boolean>>({
    sales: true,
    production_group: true,
    inventory_costs: true,
  });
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

  function toggleGroup(id: NavCategoryKey) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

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
      case "production":
        return <DailyProductionPage />;
      case "ready_stock":
        return <ReadyStockPage />;
      case "products":
        return (
          <div className="stack">
            <div className="portal-header">
              <div>
                <p className="portal-eyebrow">Products & Recipes</p>
                <h2 className="portal-title">Products</h2>
                <p className="portal-sub">
                  Click any product card to edit its 1-dough-batch recipe, packaging, selling price,
                  and live profit per bottle.
                </p>
              </div>
            </div>
            <ProductsPage />
          </div>
        );
      case "inventory":
        return <IngredientsPage />;
      case "costs":
        return <CostsPage onOpenInventory={() => setRoute("inventory")} />;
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
        return <DashboardPage />;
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
            <span className="side-btn-label">
              <DashboardIcon />
              <span>Dashboard</span>
            </span>
          </button>

          {NAV_CATEGORIES.map((cat) => {
            const isOpen = openGroups[cat.id];
            const hasActiveChild = cat.items.some((it) => it.id === route);
            return (
              <div key={cat.id} className="side-category">
                <button
                  type="button"
                  className={`side-cat-btn ${hasActiveChild ? "side-cat-has-active" : ""}`}
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(cat.id)}
                >
                  <span className="side-btn-label">
                    {cat.icon}
                    <span>{cat.label}</span>
                  </span>
                  <ChevronIcon
                    className={`side-chevron ${isOpen ? "" : "side-chevron-collapsed"}`}
                  />
                </button>

                {isOpen && (
                  <div className="side-sub-list">
                    {cat.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`side-btn side-sub-btn ${
                          route === item.id ? "side-btn-active" : ""
                        }`}
                        onClick={() => setRoute(item.id)}
                      >
                        <span className="side-btn-label">
                          {item.icon}
                          <span>{item.label}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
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
              { id: "dashboard", label: "Dashboard" },
              { id: "orders", label: "Orders" },
              { id: "production", label: "Bake" },
              { id: "ready_stock", label: "Stock" },
              { id: "products", label: "Products" },
              { id: "inventory", label: "Inventory" },
              { id: "costs", label: "Costs" },
              { id: "customers", label: "Customers" },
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
