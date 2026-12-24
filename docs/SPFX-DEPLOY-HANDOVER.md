# SPFx installer for the Contract AI backend: handover

**For:** the SPFx team building the "Install AI backend" popup.
**From:** the backend team. **Template version:** `v1.0.4`.

The popup installs the Contract AI backend (Part A + Part B) into the customer's Azure subscription by calling the
Azure Resource Manager (ARM) API directly, with the signed-in admin's own rights. There is no Azure portal and no
"trust the authors" prompt. At the end the popup saves the API address and key into the app's settings.

Who uses it: a **Global Admin** who is also **Owner** on a **paid** Azure subscription, in the **same tenant** as the
SharePoint site.

---

## 1. Flow

```
1. Popup opens         site URL = this.context.pageContext.web.absoluteUrl   (no typing)
2. Admin picks         subscription → region → AI models (only models with free quota)  [§4.1–4.4]
3. "Install"           look up Graph ID [§4.5] → create resource group [§4.6] → validate [§4.7] → deploy [§4.8]
4. Progress            poll the deployment every 10 s until Succeeded / Failed  [§4.9]  (5–10 min)
5. Finished            read outputs [§4.9] → read the Function key [§4.10] → save settings [§5]
6. Setup check         call GET {apiBaseUrl}/setup/check until ready (permissions take 5–10 min)  [§4.11]
```

If the popup is closed during step 4, the deployment keeps running in Azure. Save the subscription, resource group
and deployment name (§5) as soon as step 3 starts, so the popup can resume polling next time.

---

## 2. One-time setup in the SPFx package

`config/package-solution.json`:

```json
"webApiPermissionRequests": [
  { "resource": "Windows Azure Service Management API", "scope": "user_impersonation" },
  { "resource": "Microsoft Graph", "scope": "Application.Read.All" }
]
```

After the package is deployed, a Global Admin approves both in **SharePoint admin center → Advanced → API access**.

Clients in code:

```ts
const arm = await this.context.aadHttpClientFactory.getClient("https://management.azure.com");
const graph = await this.context.msGraphClientFactory.getClient("3");
```

Every ARM call runs as the signed-in user, so it can only do what that user is allowed to do in Azure.
The approval applies to all SPFx solutions in the tenant (a SharePoint platform rule): mention it to the customer's
admin.

---

## 3. Fixed values

| Name | Value |
|---|---|
| ARM base | `https://management.azure.com` |
| Template URL (`TEMPLATE_URL`) | `https://raw.githubusercontent.com/VeeleadGit/Legal-Document-Comparison/v1.0.4/infra/azuredeploy.json` |
| Deployments API version | `2024-03-01` |
| Resource groups API version | `2021-04-01` |
| Subscriptions / locations API version | `2022-12-01` |
| Cognitive Services API version | `2024-10-01` |
| Web (Function App) API version | `2024-04-01` |
| Microsoft Graph app ID (constant in every tenant) | `00000003-0000-0000-c000-000000000000` |

Keep `TEMPLATE_URL` in one place (or in `LDC_AppSettings`) so a new backend version is a one-line change.

---

## 4. API calls

All ARM calls: `arm.fetch(url, AadHttpClient.configurations.v1, { method, headers: { "Content-Type": "application/json" }, body })`.

### 4.1 Subscriptions the admin can use
```http
GET https://management.azure.com/subscriptions?api-version=2022-12-01
```
Use `value[].subscriptionId` and `value[].displayName`. Show only `state == "Enabled"`.

### 4.2 Regions
```http
GET https://management.azure.com/subscriptions/{subscriptionId}/locations?api-version=2022-12-01
```
Use `value[].name` (e.g. `eastus2`) and `value[].displayName`. Suggested default: `eastus2`.

### 4.3 AI models offered in the region
```http
GET https://management.azure.com/subscriptions/{subscriptionId}/providers/Microsoft.CognitiveServices/locations/{region}/models?api-version=2024-10-01
```
Keep items where:
- `kind == "OpenAI"`
- `model.capabilities.chatCompletion == "true"` (a **string**)
- `model.lifecycleStatus == "GenerallyAvailable"`
- `model.skus[].name` contains `"GlobalStandard"`
- `model.name` does not contain `audio`, `realtime`, `router`

Value to keep per model: `model.name` + `model.version`.

### 4.4 Free quota per model (show only models with room)
```http
GET https://management.azure.com/subscriptions/{subscriptionId}/providers/Microsoft.CognitiveServices/locations/{region}/usages?api-version=2024-10-01
```
Find `value[]` where `name.value == "OpenAI.GlobalStandard." + model.name`. Free = `limit - currentValue`
(thousand tokens per minute). Show a model only if free ≥ the chosen capacity (default 50). No row = no quota.
If no model has quota, say so before installing: "This subscription has no Azure OpenAI quota in {region}. Request
quota or choose another region."

Form rules:
- Part A and Part B models can be the same model, which creates one deployment.
- Do not offer `nano` models for Part B (it compares numbers and conditions).
- Recommended default for both: the newest `gpt-5*-mini` with quota.

### 4.5 Microsoft Graph's ID in this tenant (Graph call)
```ts
const sp = await graph.api("/servicePrincipals(appId='00000003-0000-0000-c000-000000000000')").select("id").get();
// sp.id → parameter graphServicePrincipalId
```

### 4.6 Create the resource group
```http
PUT https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}?api-version=2021-04-01

{ "location": "{region}", "tags": { "app": "contract-ai" } }
```
Suggested name: `rg-contract-ai-{shortName}`. 200/201 = OK. An existing group is reused (that is how updates work).

### 4.7 Validate first (catches most errors in ~10 s)
```http
POST https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}/providers/Microsoft.Resources/deployments/{deploymentName}/validate?api-version=2024-03-01

(same body as 4.8)
```
200 = valid. 400 = show `error.message` (and `error.details[].message`) to the admin and stop.

### 4.8 Start the deployment
```http
PUT https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}/providers/Microsoft.Resources/deployments/{deploymentName}?api-version=2024-03-01

{
  "properties": {
    "mode": "Incremental",
    "templateLink": { "uri": "{TEMPLATE_URL}" },
    "parameters": {
      "appName":                 { "value": "contoso" },
      "location":                { "value": "eastus2" },
      "aiMode":                  { "value": "new" },
      "partAModel":              { "value": "gpt-5-mini" },
      "partAModelVersion":       { "value": "2025-08-07" },
      "partBModel":              { "value": "gpt-5-mini" },
      "partBModelVersion":       { "value": "2025-08-07" },
      "modelCapacity":           { "value": 50 },
      "siteUrl":                 { "value": "https://contoso.sharepoint.com/sites/Legal" },
      "graphServicePrincipalId": { "value": "{sp.id from 4.5}" }
    }
  }
}
```
`deploymentName`: `contract-ai-{yyyyMMddHHmmss}`. Response 200/201 = started.

**Parameters**

| Parameter | Type | Rule |
|---|---|---|
| `appName` | string | 3–10 lowercase letters/digits, regex `^[a-z0-9]{3,10}$`. Used in every resource name |
| `location` | string | Region `name` from 4.2 |
| `aiMode` | string | `new` (create Azure OpenAI) or `existing` (use the company's) |
| `partAModel`, `partAModelVersion` | string | `new` only: from 4.3 |
| `partBModel`, `partBModelVersion` | string | `new` only: from 4.3. Same as Part A = one deployment |
| `modelCapacity` | int | `new` only: 10–300, default 50, at most the free quota from 4.4 |
| `existingAoaiName` | string | `existing` only: Azure OpenAI resource name |
| `existingAoaiResourceGroup` | string | `existing` only: its resource group |
| `existingAoaiSubscriptionId` | string | `existing` only: its subscription (default: the deployment's) |
| `existingPartADeployment`, `existingPartBDeployment` | string | `existing` only: deployment names on that resource |
| `siteUrl` | string | `pageContext.web.absoluteUrl` (`https://<tenant>.sharepoint.com/sites/<site>`) |
| `graphServicePrincipalId` | string | From 4.5 |

Do not send `packageUri` or `aoaiApiVersion`: they are fixed by the template version.

**Existing AI option** (optional for v1 of the popup): list resources with
`GET /subscriptions/{sub}/providers/Microsoft.CognitiveServices/accounts?api-version=2024-10-01` (keep `kind == "OpenAI"`;
the resource group is segment 4 of `id`), then deployments with `GET {account id}/deployments?api-version=2024-10-01`.

### 4.9 Poll progress and read the outputs
```http
GET https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}/providers/Microsoft.Resources/deployments/{deploymentName}?api-version=2024-03-01
```
Every 10 seconds. `properties.provisioningState`:
- `Accepted` / `Running`: keep polling. Optional progress: count of operations in 4.9a.
- `Succeeded`: read `properties.outputs` (below).
- `Failed` / `Canceled`: show `properties.error.message`, plus the failed operations from 4.9a.

**Outputs** (`properties.outputs.<name>.value`)

| Output | Example | Use |
|---|---|---|
| `apiBaseUrl` | `https://func-contoso-ab12cd.azurewebsites.net/api` | Base for `/process`, `/publish`, `/compare` |
| `setupCheckUrl` | `…/api/setup/check?code=<key>` | Display only. Call it as in 4.11 |
| `functionAppName` | `func-contoso-ab12cd` | Display; also the app's name in Entra ID |
| `functionAppResourceId` | `/subscriptions/…/sites/func-contoso-ab12cd` | For 4.10 |
| `managedIdentityObjectId` | GUID | Display (support) |
| `templateVersion` | `v1.0.4` | Save, to know which version is installed |
| `permissions`, `keyLocation`, `nextSteps` | text | Optional display |

### 4.9a Failed steps (for clear error messages)
```http
GET https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}/providers/Microsoft.Resources/deployments/{deploymentName}/operations?api-version=2024-03-01
```
Show items where `properties.provisioningState == "Failed"`: `properties.targetResource.resourceName` and
`properties.statusMessage.error.message`. Common ones:

| Message contains | Tell the admin |
|---|---|
| `quota` / `InsufficientQuota` | No model quota in this region. Pick another model, region or a lower capacity |
| `Authorization` / `does not have permission` on a role assignment | You must be Owner on the subscription |
| `Insufficient privileges` on `graphGrant` | You must be a Global Admin (or Privileged Role Administrator) |
| `onedeploy` failed | Roles were still being applied: click Install again (same resource group, it resumes) |

### 4.10 Read the Function key
```http
POST https://management.azure.com{functionAppResourceId}/host/default/listkeys?api-version=2024-04-01
```
Use `functionKeys.default`. **Never** use or store `masterKey` or `systemKeys`.

### 4.11 Setup check (call directly from the browser)
```http
GET {apiBaseUrl}/setup/check
x-functions-key: {functionKeys.default}
```
CORS allows the SharePoint host. Response:

```json
{ "ready": true,
  "checks": [ { "name": "SharePoint permission", "ok": true, "detail": "Can open https://…" }, … ] }
```

Show each check's `name`, a tick or cross, and `detail` (it is written for admins). Until `ready` is true, retry every
60 s for up to 15 minutes, because new permissions take 5–10 minutes. The first successful run also creates the
backend's lists `LDC_Clauses` and `LDC_ProcessingRuns`.

---

## 5. What to save in SharePoint

In `LDC_AppSettings`, one row, `Title = aiBackend`, `LDC_SettingValue` =

```json
{
  "apiBaseUrl": "https://func-contoso-ab12cd.azurewebsites.net/api",
  "functionAppResourceId": "/subscriptions/…/resourceGroups/rg-contract-ai-contoso/providers/Microsoft.Web/sites/func-contoso-ab12cd",
  "subscriptionId": "…",
  "resourceGroup": "rg-contract-ai-contoso",
  "deploymentName": "contract-ai-20261224120000",
  "templateVersion": "v1.0.4",
  "status": "Running | Succeeded | Failed",
  "installedOn": "2026-12-24T12:10:00Z"
}
```

Write it at step 3 with `status: "Running"`, so a closed popup can resume. Update it at the end.

**The key:** store it wherever the app keeps the key today (the same place the admin currently pastes it). Anyone who
can read that place can call the API, so it must not be readable by all site visitors. A later backend version can
switch to Microsoft Entra ID sign-in (`AadHttpClient` to the Function App), which removes the key completely. We will
tell you if we do.

"Sync" button (optional): re-reads 4.9 outputs and 4.10 key with the saved `functionAppResourceId` and updates the
saved values, for example after a key was renewed in Azure.

---

## 6. Updating to a new backend version

Same calls with the new `TEMPLATE_URL` (e.g. `v1.1.0`), the **same** subscription, resource group and `appName`, and
a new `deploymentName`. Existing resources are updated in place; nothing is deleted. Then re-read the outputs.

## 7. Uninstall

```http
DELETE https://management.azure.com/subscriptions/{subscriptionId}/resourcegroups/{resourceGroup}?api-version=2021-04-01
```
Deletes everything the installer created. Confirm with the admin first. SharePoint lists are not touched.

---

## 8. Test checklist

- [ ] Admin approval of both API permissions shows "Approved" in SharePoint admin center.
- [ ] Subscription, region and model lists load; a region with no quota shows the warning.
- [ ] Validate fails cleanly with a bad `appName` (e.g. `AB`).
- [ ] Full install as a Global Admin + Owner: `Succeeded` in 5–10 minutes.
- [ ] Closing the popup mid-install and reopening resumes polling.
- [ ] Key read with 4.10; setup check reaches `ready: true` within 15 minutes.
- [ ] Saved `apiBaseUrl` + key work for a Part B call (`POST {apiBaseUrl}/compare`).
- [ ] Install by a non-admin fails at `graphGrant` with the clear message from 4.9a.

## 9. Not yet verified by the backend team

- The Microsoft Graph permission grant inside the deployment, when started from SPFx (not the portal) by a Global
  Admin. Please report the result of the first full install, including the `graphGrant` operation status.
- gpt-5 family models with the backend code: the setup check reports whether the chosen model answers correctly.
