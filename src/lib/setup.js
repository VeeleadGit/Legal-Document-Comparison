// Setup check: reports, in plain words, whether everything the backend needs is in place.
// On first run it also creates our own lists (LDC_Clauses, LDC_ProcessingRuns). Nothing else is changed.
import { getConfig } from "./config.js";
import { getSiteId } from "./graph.js";
import { ensureLists, missingLists, loadReferenceLists } from "./sharepoint.js";
import { chatJson } from "./ai.js";

// Lists the SPFx app's template creates. The backend reads (and for standards, writes) them.
const SPFX_LISTS = ["LDC_ContractStandards", "LDC_AppSettings", "LDC_ClassificationRules"];
const WAIT = "If the permission was granted in the last few minutes, wait 5 minutes and open this check again.";

const PING_SCHEMA = {
  name: "ping",
  strict: true,
  schema: { type: "object", additionalProperties: false, required: ["ok"], properties: { ok: { type: "boolean" } } },
};

async function check(name, fn) {
  try {
    const detail = await fn();
    return { name, ok: true, detail };
  } catch (e) {
    return { name, ok: false, detail: e.hint || e.message };
  }
}
const fail = (hint) => Object.assign(new Error(hint), { hint });

async function aiCheck(deployment) {
  const r = await chatJson("Reply with JSON.", { say: "ok" }, PING_SCHEMA, 50, deployment).catch((e) => {
    if (/ 40[13]:/.test(e.message)) throw fail(`The app cannot use the AI model yet (${e.message}). The template gives it the "Cognitive Services OpenAI User" role; ${WAIT}`);
    if (/ 404:/.test(e.message)) throw fail(`AI deployment "${deployment}" was not found on ${getConfig().aoaiEndpoint}.`);
    throw e;
  });
  if (!r.answer) throw fail(`AI deployment "${deployment}" answered, but not with valid JSON (${r.error}). Choose a newer model.`);
  return `Deployment "${deployment}" answers with structured JSON.`;
}

export async function runSetupCheck() {
  const c = getConfig();
  const checks = [];

  const site = await check("SharePoint permission", async () => {
    await getSiteId().catch((e) => {
      if (e.status === 401 || e.status === 403) throw fail(`The app is not allowed to open the SharePoint site yet. A Global Administrator must run Azure setup from the SharePoint app again (or, for portal installs, infra/site-access.ps1). ${WAIT}`);
      if (e.status === 404) throw fail(`The site https://${c.siteHost}${c.sitePath} was not found. Check the site address setting.`);
      throw e;
    });
    return `Can open https://${c.siteHost}${c.sitePath}.`;
  });
  checks.push(site);

  if (site.ok) {
    const spfx = await check("SPFx app lists", async () => {
      const missing = await missingLists(SPFX_LISTS);
      if (missing.length) throw fail(`Missing: ${missing.join(", ")}. Install the SPFx app (and its list template) on this site first.`);
      return `Found ${SPFX_LISTS.join(", ")}.`;
    });
    checks.push(spfx);
    if (spfx.ok) {
      checks.push(
        await check("Backend lists", async () => {
          const missing = await missingLists(["LDC_Clauses", "LDC_ProcessingRuns"]);
          await ensureLists(() => {});
          return missing.length ? `Created ${missing.join(", ")}.` : "LDC_Clauses and LDC_ProcessingRuns are ready.";
        }),
      );
      checks.push(
        await check("Review teams", async () => {
          const l = await loadReferenceLists();
          return `${l.departments.join(", ")} (unmatched work goes to ${l.fallbackDepartment}).`;
        }),
      );
    }
  }

  checks.push(await check("AI model for Part A (standards)", () => aiCheck(c.aoaiDeployment)));
  if (c.compareDeployment !== c.aoaiDeployment) checks.push(await check("AI model for Part B (contract check)", () => aiCheck(c.compareDeployment)));

  return { ready: checks.every((x) => x.ok), checks };
}
