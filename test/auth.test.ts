import { beforeAll, describe, expect, it } from "vitest";
import { exportJWK, generateKeyPair, importJWK, SignJWT } from "jose";
import { createApp } from "../src/index";
import type { Bindings } from "../src/types";

const TEAM_DOMAIN = "https://hidayah.cloudflareaccess.com";
const AUD = "test-aud-tag-123";
const OWNER_EMAIL = "sayammar81@gmail.com";

let privateKey: CryptoKey;
let publicKey: CryptoKey;
let wrongPrivateKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const jwk = await exportJWK(pair.publicKey);
  publicKey = (await importJWK(jwk, "RS256")) as CryptoKey;

  const other = await generateKeyPair("RS256");
  wrongPrivateKey = other.privateKey;
});

async function signToken(
  claims: Record<string, unknown>,
  opts?: {
    key?: CryptoKey;
    issuer?: string;
    audience?: string;
    expiresIn?: string | number;
  },
) {
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(opts?.issuer ?? TEAM_DOMAIN)
    .setAudience(opts?.audience ?? AUD)
    .setIssuedAt();

  if (typeof opts?.expiresIn === "number") {
    jwt.setExpirationTime(opts.expiresIn);
  } else {
    jwt.setExpirationTime(opts?.expiresIn ?? "1h");
  }

  return jwt.sign(opts?.key ?? privateKey);
}

function makeEnv(overrides: Partial<Bindings> = {}): Bindings {
  const fakeDb = {
    prepare: () => ({
      first: async () => ({ ok: 1 }),
    }),
  } as unknown as D1Database;

  const fakeAssets = {
    fetch: async () => new Response("<html>app</html>", { status: 200 }),
  } as unknown as Fetcher;

  return {
    DB: fakeDb,
    ASSETS: fakeAssets,
    ENVIRONMENT: "production",
    ALLOWED_EMAIL: OWNER_EMAIL,
    ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
    ACCESS_AUD: AUD,
    ...overrides,
  };
}

describe("Phase 1: Cloudflare Access JWT authentication", () => {
  const app = createApp({ getKey: async () => publicKey });

  it("allows the owner with a valid JWT to access /api/me", async () => {
    const token = await signToken({ email: OWNER_EMAIL });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: OWNER_EMAIL });
  });

  it("matches owner email case-insensitively", async () => {
    const token = await signToken({ email: "Sayammar81@Gmail.com" });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: OWNER_EMAIL });
  });

  it("allows the owner to access /api/health and pages", async () => {
    const token = await signToken({ email: OWNER_EMAIL });
    const healthRes = await app.request(
      "/api/health",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, db: true });

    const pageRes = await app.request(
      "/",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(pageRes.status).toBe(200);
    expect(await pageRes.text()).toContain("<html>app</html>");
  });

  it("rejects a valid JWT belonging to a different email with 403", async () => {
    const token = await signToken({ email: "intruder@example.com" });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(res.status).toBe(403);
  });

  it("rejects missing JWT header with 401 on API, health, and pages", async () => {
    for (const path of ["/api/me", "/api/health", "/"]) {
      const res = await app.request(path, {}, makeEnv());
      expect(res.status).toBe(401);
    }
  });

  it("rejects JWT signed with wrong key with 401", async () => {
    const token = await signToken({ email: OWNER_EMAIL }, { key: wrongPrivateKey });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(res.status).toBe(401);
  });

  it("rejects expired JWT with 401", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    const token = await signToken({ email: OWNER_EMAIL }, { expiresIn: past });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv(),
    );
    expect(res.status).toBe(401);
  });

  it("rejects JWT with wrong audience or issuer with 401", async () => {
    const wrongAud = await signToken({ email: OWNER_EMAIL }, { audience: "other-aud" });
    const resAud = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": wrongAud } },
      makeEnv(),
    );
    expect(resAud.status).toBe(401);

    const wrongIss = await signToken(
      { email: OWNER_EMAIL },
      { issuer: "https://other.cloudflareaccess.com" },
    );
    const resIss = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": wrongIss } },
      makeEnv(),
    );
    expect(resIss.status).toBe(401);
  });

  it("fails closed with 500 when Access config is missing in production", async () => {
    const token = await signToken({ email: OWNER_EMAIL });
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": token } },
      makeEnv({ ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "", DEV_EMAIL: OWNER_EMAIL }),
    );
    expect(res.status).toBe(500);
  });

  it("allows DEV_EMAIL only in development mode and still enforces ALLOWED_EMAIL", async () => {
    const okRes = await app.request(
      "/api/me",
      {},
      makeEnv({ ENVIRONMENT: "development", DEV_EMAIL: OWNER_EMAIL }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ email: OWNER_EMAIL });

    const badRes = await app.request(
      "/api/me",
      {},
      makeEnv({ ENVIRONMENT: "development", DEV_EMAIL: "someoneelse@gmail.com" }),
    );
    expect(badRes.status).toBe(403);
  });
});
