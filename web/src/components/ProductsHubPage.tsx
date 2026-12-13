import { useState } from "react";
import { IngredientsPage } from "./IngredientsPage";
import { ProductsPage } from "./ProductsPage";

type SubTab = "products" | "materials";

export function ProductsHubPage() {
  const [sub, setSub] = useState<SubTab>("products");
  const [productView, setProductView] = useState<"cards" | "add" | "detail">("cards");

  const showTabs = sub === "materials" || productView === "cards";

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Products & Costing</p>
          <h2 className="portal-title">Products</h2>
          <p className="portal-sub">
            Click any product card to edit its 1-dough-batch recipe, packaging, selling price, and
            live profit per bottle.
          </p>
        </div>
      </div>

      {showTabs && (
        <div className="segmented" role="tablist" aria-label="Products sections">
          <button
            type="button"
            role="tab"
            aria-selected={sub === "products"}
            className={`seg-btn ${sub === "products" ? "seg-btn-active" : ""}`}
            onClick={() => setSub("products")}
          >
            Products & Recipes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sub === "materials"}
            className={`seg-btn ${sub === "materials" ? "seg-btn-active" : ""}`}
            onClick={() => setSub("materials")}
          >
            Raw Materials & Packaging
          </button>
        </div>
      )}

      {sub === "products" ? (
        <ProductsPage onViewChange={setProductView} />
      ) : (
        <IngredientsPage />
      )}
    </div>
  );
}
