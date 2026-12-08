import { useEffect, useState } from "react";

type Tab = "dashboard" | "orders" | "production" | "costs" | "more";

const TABS: { id: Tab; label: string; phase: string }[] = [
  { id: "dashboard", label: "Dashboard", phase: "Phase 8" },
  { id: "orders", label: "Orders", phase: "Phase 3" },
  { id: "production", label: "Production", phase: "Phase 6" },
  { id: "costs", label: "Costs", phase: "Phase 4–7" },
  { id: "more", label: "More", phase: "Phase 2" },
];

export function App() {
  const [tab, setTab] = useState<Tab>("dashboard");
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
        ) : (
          <section className="card">
            <h2>{current.label}</h2>
            <p className="muted">
              Phase 1 foundation and login shell is ready. {current.label} features will be built in{" "}
              <strong>{current.phase}</strong>.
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
  );
}
