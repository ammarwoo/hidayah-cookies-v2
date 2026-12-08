export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  ENVIRONMENT: string;
  ALLOWED_EMAIL: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  /** Local development only (set in .dev.vars, ignored in production). */
  DEV_EMAIL?: string;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: { email: string };
};
