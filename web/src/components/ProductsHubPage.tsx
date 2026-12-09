import { useState } from "react";
import { IngredientsPage } from "./IngredientsPage";
import { ProductsPage } from "./ProductsPage";
import { RecipesPage } from "./RecipesPage";

type SubTab = "products" | "recipes" | "materials";

export function ProductsHubPage() {
  const [sub, setSub] = useState<SubTab>("products");

  return (
    <div className="stack">
      <div className="portal-header">
        <div>
          <p className="portal-eyebrow">Products & Costing</p>
          <h2 className="portal-title">Products</h2>
          <p className="portal-sub">
            Manage cookie products, 1-dough-batch recipes, and raw material & packaging costs.
          </p>
        </div>
      </div>

      <div className="segmented" role="tablist" aria-label="Products sections">
        <button
          type="button"
          role="tab"
          aria-selected={sub === "products"}
          className={`seg-btn ${sub === "products" ? "seg-btn-active" : ""}`}
          onClick={() => setSub("products")}
        >
          Products
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sub === "recipes"}
          className={`seg-btn ${sub === "recipes" ? "seg-btn-active" : ""}`}
          onClick={() => setSub("recipes")}
        >
          Recipes (1 Dough Batch)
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

      {sub === "products" ? (
        <ProductsPage />
      ) : sub === "recipes" ? (
        <RecipesPage />
      ) : (
        <IngredientsPage />
      )}
    </div>
  );
}
