// Contract AI: product-specific part of the installer (see the azure-oneclick-template skill).
// Creates a new Azure OpenAI resource with one model for Part A (drafting standards) and one for Part B
// (checking contracts). Companies that want to reuse an existing Azure OpenAI resource use the portal button.

export const defaultRegion = "eastus2";

const API = "2024-10-01";
const CAPACITY = 50;   // thousand tokens per minute per deployment (template default)
let current = null;

export async function renderChoices({ arm, subscriptionId, region }, box) {
  box.replaceChildren();
  const name = field(box, "Short name for the Azure resources (3-10 lowercase letters or digits)", "input");
  name.value = "contract";
  name.maxLength = 10;
  const partA = field(box, "AI model for Part A: drafting clause standards", "select");
  const partB = field(box, "AI model for Part B: checking counterparty contracts", "select");
  const note = document.createElement("p");
  note.className = "muted";
  box.append(note);

  const base = `/subscriptions/${subscriptionId}/providers/Microsoft.CognitiveServices/locations/${region}`;
  let models = [], usages = [];
  try {
    [models, usages] = await Promise.all([
      arm("GET", `${base}/models?api-version=${API}`).then((r) => r.value || []),
      arm("GET", `${base}/usages?api-version=${API}`).then((r) => r.value || []),
    ]);
  } catch (e) {
    note.textContent = `Could not read AI models in this region (${e.message}). Pick another region.`;
  }
  const free = new Map(usages.map((u) => [u.name?.value, (u.limit || 0) - (u.currentValue || 0)]));
  const seen = new Set();
  const list = [];
  for (const m of models) {
    const x = m.model || {};
    const n = String(x.name || "");
    if (m.kind !== "OpenAI" || x.capabilities?.chatCompletion !== "true" || x.lifecycleStatus !== "GenerallyAvailable") continue;
    if (!x.skus?.some((s) => s.name === "GlobalStandard")) continue;
    if (/audio|realtime|router/i.test(n)) continue;
    const quota = free.get(`OpenAI.GlobalStandard.${n}`) || 0;
    const id = `${n}|${x.version}`;
    if (quota < CAPACITY || seen.has(id)) continue;
    seen.add(id);
    list.push({ id, name: n, version: x.version, quota });
  }
  list.sort((a, b) => a.name.localeCompare(b.name) || String(b.version).localeCompare(String(a.version)));
  for (const m of list) {
    add(partA, m.id, `${m.name} (${m.version}), free quota ${m.quota}`);
    if (!/nano/i.test(m.name)) add(partB, m.id, `${m.name} (${m.version}), free quota ${m.quota}`); // Part B compares numbers: no nano models
  }
  if (!list.length) note.textContent = "No AI model has free quota in this region for this subscription. Pick another region.";
  else note.textContent = "Only models with enough free quota in this region are listed. Choosing the same model for both parts creates one deployment.";
  current = { name, partA, partB, free };
}

export async function getParameters({ siteUrl }) {
  const appName = current.name.value.trim();
  if (!/^[a-z0-9]{3,10}$/.test(appName)) throw new Error("The short name must be 3-10 lowercase letters or digits.");
  if (!current.partA.value || !current.partB.value) throw new Error("Pick a region where AI models have free quota.");
  const [aModel, aVersion] = current.partA.value.split("|");
  const [bModel, bVersion] = current.partB.value.split("|");
  // Two versions of one model share that model's quota.
  if (aModel === bModel && aVersion !== bVersion && (current.free.get(`OpenAI.GlobalStandard.${aModel}`) || 0) < 2 * CAPACITY)
    throw new Error(`Two versions of ${aModel} need ${2 * CAPACITY} free quota. Pick the same version for both parts, or another model.`);
  return {
    resourceGroup: `rg-contract-ai-${appName}`,
    parameters: {
      appName: { value: appName },
      aiMode: { value: "new" },
      partAModel: { value: aModel },
      partAModelVersion: { value: aVersion },
      partBModel: { value: bModel },
      partBModelVersion: { value: bVersion },
      modelCapacity: { value: CAPACITY },
      siteUrl: { value: siteUrl },
    },
  };
}

// Saved in LDC_AppSettings, row Title = aiBackend, column LDC_SettingValue (merged with the install state).
export async function settingsValue(outputs, key) {
  return {
    apiBaseUrl: outputs.apiBaseUrl,
    functionKey: key,
    functionAppName: outputs.functionAppName,
    functionAppResourceId: outputs.functionAppResourceId,
    status: "Succeeded",
    installedOn: new Date().toISOString(),
  };
}

export function explainFailure(messages) {
  const all = messages.join(" ");
  if (/unusual activity/i.test(all)) return "Microsoft blocked creating Azure OpenAI in this subscription. Open an Azure support request with the tracking ID in the message, or use another subscription.";
  if (/quota|InsufficientQuota/i.test(all)) return "No AI quota left for this model in this region. Pick another model or region and run Azure setup again.";
  if (/AuthorizationFailed/i.test(all)) return "You must be Owner of the Azure subscription.";
  if (/already (taken|exists)|AccountNameInvalid|not available/i.test(all)) return "A resource name is taken. Choose another short name.";
  return null;
}

function field(box, labelText, tag) {
  const label = document.createElement("label");
  label.textContent = labelText;
  const el = document.createElement(tag);
  label.append(el);
  box.append(label);
  return el;
}
function add(select, value, text) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text;
  select.append(o);
}
