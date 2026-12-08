import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Bindings } from "../../src/types";

/**
 * Lightweight D1Database adapter backed by Node's built-in SQLite (in-memory).
 * Applies all SQL files in migrations/ so tests verify real SQL & constraints.
 */
export function createTestD1(migrationsDir = join(process.cwd(), "migrations")): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    sqlite.exec(sql);
  }

  function makeStatement(sql: string, bound: SQLInputValue[] = []) {
    const stmt = {
      bind(...values: SQLInputValue[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const prepared = sqlite.prepare(sql);
        const row = prepared.get(...bound) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async all<T = Record<string, unknown>>() {
        const prepared = sqlite.prepare(sql);
        const results = prepared.all(...bound) as T[];
        return { results, success: true, meta: {} };
      },
      async run() {
        const prepared = sqlite.prepare(sql);
        const info = prepared.run(...bound);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
          },
        };
      },
    };
    return stmt;
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      const results = [];
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) {
          results.push(await s.run());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };

  return db as unknown as D1Database;
}

export function createTestEnv(db = createTestD1()): Bindings {
  return {
    DB: db,
    ASSETS: {
      fetch: async () => new Response("<html>app</html>", { status: 200 }),
    } as unknown as Fetcher,
    ENVIRONMENT: "development",
    ALLOWED_EMAIL: "sayammar81@gmail.com",
    DEV_EMAIL: "sayammar81@gmail.com",
    ACCESS_TEAM_DOMAIN: "",
    ACCESS_AUD: "",
  };
}
