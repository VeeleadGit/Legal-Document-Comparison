// Reads settings from environment variables (Function App settings in Azure,
// local.settings.json under `func start`, or .env for the scripts).
//
// Sign-in: when AZURE_CLIENT_SECRET / AZURE_OPENAI_API_KEY are set (local development, or the original
// cross-tenant setup) they are used. When they are not set (the one-click template) the Function App's
// managed identity is used instead, so no secret is stored anywhere.
const REQUIRED = [
  "SHAREPOINT_SITE_URL",
  "SHAREPOINT_LIBRARY",
  "AZURE_OPENAI_ENDPOINT",
  "AZURE_OPENAI_DEPLOYMENT",
  "AZURE_OPENAI_API_VERSION",
];
const APP_REGISTRATION = ["AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"];

let cached;

export function getConfig() {
  if (cached) return cached;
  const useSecret = !!process.env.AZURE_CLIENT_SECRET;
  const missing = [...REQUIRED, ...(useSecret ? APP_REGISTRATION : [])].filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing required settings: ${missing.join(", ")}`);
  if (!useSecret && !process.env.IDENTITY_ENDPOINT) {
    throw new Error("No sign-in configured: set AZURE_CLIENT_SECRET (with tenant and client ID) or run in Azure with a managed identity.");
  }
  const site = new URL(process.env.SHAREPOINT_SITE_URL);
  cached = {
    tenantId: process.env.AZURE_TENANT_ID,
    clientId: process.env.AZURE_CLIENT_ID,
    clientSecret: process.env.AZURE_CLIENT_SECRET,
    siteHost: site.hostname.toLowerCase(),
    sitePath: site.pathname.replace(/\/+$/, ""), // e.g. /sites/LegalDocComparison
    library: process.env.SHAREPOINT_LIBRARY,
    aoaiEndpoint: process.env.AZURE_OPENAI_ENDPOINT.replace(/\/+$/, ""),
    aoaiKey: process.env.AZURE_OPENAI_API_KEY, // empty = managed identity
    aoaiDeployment: process.env.AZURE_OPENAI_DEPLOYMENT,
    // Part B (comparison) model; falls back to the Part A model.
    compareDeployment: process.env.AZURE_OPENAI_COMPARE_DEPLOYMENT || process.env.AZURE_OPENAI_DEPLOYMENT,
    aoaiApiVersion: process.env.AZURE_OPENAI_API_VERSION,
    maxFileBytes: Number(process.env.MAX_FILE_MB || 20) * 1024 * 1024,
    aiConcurrency: Number(process.env.AI_CONCURRENCY || 3),
  };
  return cached;
}

// Managed identity token (Azure Functions / App Service). Cached per resource until 5 minutes before expiry.
const miTokens = new Map();
export async function managedIdentityToken(resource) {
  const hit = miTokens.get(resource);
  if (hit && Date.now() < hit.expiresAt - 300_000) return hit.value;
  const url = `${process.env.IDENTITY_ENDPOINT}?resource=${encodeURIComponent(resource)}&api-version=2019-08-01`;
  const res = await fetch(url, { headers: { "X-IDENTITY-HEADER": process.env.IDENTITY_HEADER } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Managed identity sign-in failed for ${resource}: ${res.status}`);
  const value = { value: body.access_token, expiresAt: Number(body.expires_on) * 1000 };
  miTokens.set(resource, value);
  return value.value;
}

// For scripts run with plain `node`: load .env from the project root if present.
export function loadDotEnv() {
  try {
    process.loadEnvFile(new URL("../../.env", import.meta.url));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
