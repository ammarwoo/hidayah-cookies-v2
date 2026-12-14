import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AppEnv } from "../types";

/**
 * Second layer of login protection behind Cloudflare Access.
 *
 * Cloudflare Access signs every allowed request with a JWT in
 * `Cf-Access-Jwt-Assertion`. We verify signature (team JWKS), issuer,
 * audience, expiry, and that the email matches the single allowed owner.
 * Anything missing or invalid fails closed.
 */
export type AccessOptions = {
  /** Override key lookup in tests. Defaults to the team's remote JWKS. */
  getKey?: JWTVerifyGetKey;
};

const ACCESS_HEADER = "cf-access-jwt-assertion";
const remoteKeySets = new Map<string, JWTVerifyGetKey>();

export function normalizeTeamDomain(domain: string): string {
  const trimmed = domain.trim().replace(/\/+$/, "");
  return trimmed.startsWith("https://") ? trimmed : `https://${trimmed}`;
}

function remoteKeys(teamDomain: string): JWTVerifyGetKey {
  let keys = remoteKeySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    remoteKeySets.set(teamDomain, keys);
  }
  return keys;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function accessAuth(options: AccessOptions = {}) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const env = c.env;
    const allowed = env.ALLOWED_EMAIL ? normalizeEmail(env.ALLOWED_EMAIL) : "";

    // Public portfolio/demo environment: ONLY active on the separate demo Worker
    // where ENVIRONMENT === "demo" (isolated D1 database with dummy data).
    if (env.ENVIRONMENT === "demo") {
      c.set("email", "Demo Mode (Portfolio)");
      return next();
    }

    // Local development bypass: ONLY active when ENVIRONMENT === "development".
    // Never active in production even if ACCESS_* vars are missing.
    if (env.ENVIRONMENT === "development" && env.DEV_EMAIL) {
      if (!allowed || normalizeEmail(env.DEV_EMAIL) !== allowed) {
        return c.json({ error: "Forbidden" }, 403);
      }
      c.set("email", allowed);
      return next();
    }

    if (!allowed || !env.ACCESS_TEAM_DOMAIN?.trim() || !env.ACCESS_AUD?.trim()) {
      console.error(JSON.stringify({ msg: "access_config_missing" }));
      return c.json({ error: "Server login is not configured" }, 500);
    }

    const token = c.req.header(ACCESS_HEADER);
    if (!token) {
      return c.json({ error: "Not signed in" }, 401);
    }

    const issuer = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
    let email: unknown;
    try {
      const { payload } = await jwtVerify(
        token,
        options.getKey ?? remoteKeys(issuer),
        {
          issuer,
          audience: env.ACCESS_AUD.trim(),
        },
      );
      email = payload.email;
    } catch {
      return c.json({ error: "Not signed in" }, 401);
    }

    if (typeof email !== "string" || normalizeEmail(email) !== allowed) {
      return c.json({ error: "Forbidden" }, 403);
    }

    c.set("email", normalizeEmail(email));
    return next();
  });
}
