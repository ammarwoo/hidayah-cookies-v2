import { Hono } from "hono";
import { accessAuth, type AccessOptions } from "./auth/access";
import { costsRoutes } from "./routes/costs";
import { customersRoutes } from "./routes/customers";
import { dashboardRoutes } from "./routes/dashboard";
import { exportRoutes } from "./routes/export";
import { ingredientsRoutes } from "./routes/ingredients";
import { ordersRoutes } from "./routes/orders";
import { productionRoutes } from "./routes/production";
import { productsRoutes } from "./routes/products";
import { recipesRoutes } from "./routes/recipes";
import { stockRoutes } from "./routes/stock";
import type { AppEnv } from "./types";

export function createApp(options: AccessOptions = {}) {
  const app = new Hono<AppEnv>();

  // Every request — pages and /api/* alike — must pass the login check.
  app.use("*", accessAuth(options));

  app.get("/api/me", (c) => c.json({ email: c.get("email") }));

  app.get("/api/health", async (c) => {
    const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({ ok: true, db: row?.ok === 1 });
  });

  app.route("/api/products", productsRoutes);
  app.route("/api/customers", customersRoutes);
  app.route("/api/orders", ordersRoutes);
  app.route("/api/ingredients", ingredientsRoutes);
  app.route("/api/recipes", recipesRoutes);
  app.route("/api/production", productionRoutes);
  app.route("/api/stock", stockRoutes);
  app.route("/api/costs", costsRoutes);
  app.route("/api/dashboard", dashboardRoutes);
  app.route("/api/export", exportRoutes);

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  // Everything else is the React app (SPA fallback handled by the assets binding).
  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((err, c) => {
    console.error(JSON.stringify({ msg: "unhandled_error", error: String(err) }));
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

export default createApp();
