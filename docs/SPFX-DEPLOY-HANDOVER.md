# Contract AI: Azure setup from SPFx, handover

**For:** the SPFx team. **From:** the backend team. **Template and installer version:** `v1.0.5`.

The "Azure setup" button installs the Contract AI backend (Part A + Part B) into the customer's Azure subscription.
The SPFx app no longer calls Azure itself. The button opens our **installer page**, which:
1. signs the Global Admin in
2. creates the Azure resources
3. gives the backend access to **this one SharePoint site only**
4. waits until the backend is ready
5. writes the API address and key into `LDC_AppSettings`

SPFx then re-reads that row. Nobody copies anything and nobody runs a script.

Who runs it: a Global Administrator who is also Owner of a paid Azure subscription, in the same tenant as the site.

This replaces the v1.0.4 handover (SPFx calling Azure Resource Manager directly). That design could deploy, but it
could never grant the SharePoint permission (`Authorization_RequestDenied`, even for a Global Admin), so it always
ended with a manual script.

---

## 1. What the admin sees

1. Chooses "Azure setup" in the web part, and a popup opens.
2. Signs in with Microsoft. The first time only, a consent screen for **Contract AI Installer** appears: they tick
   "Consent on behalf of your organization" and choose **Accept**. It shows "unverified"; that is expected.
3. Picks the subscription, region, a short name, and the AI models for Part A and Part B (only models with free
   quota are listed), then chooses **Install**.
4. Waits about 10 minutes while progress is shown per stage. The popup then says **Connected**, tells the web part,
   and closes.

## 2. Fixed values

| Name | Value |
|---|---|
| `INSTALLER_URL` | `https://veeleadgit.github.io/Legal-Document-Comparison/installer/` |
| `INSTALLER_ORIGIN` | `https://veeleadgit.github.io` |
| Template version | `v1.0.5` |
| Settings row | list `LDC_AppSettings`, row `Title = "aiBackend"`, JSON in `LDC_SettingValue` |

**No `webApiPermissionRequests` are needed.** Remove the "Windows Azure Service Management API" request (and the
Graph `Application.Read.All` request) added for v1.0.4, unless the app uses them for something else. A Global Admin
can then also remove the approvals in SharePoint admin center → Advanced → API access.

## 3. Code

```ts
const INSTALLER_URL = "https://veeleadgit.github.io/Legal-Document-Comparison/installer/";
const INSTALLER_ORIGIN = "https://veeleadgit.github.io";

private openAzureSetup(): void {
  const url = `${INSTALLER_URL}?site=${encodeURIComponent(this.context.pageContext.web.absoluteUrl)}`
            + `&tenant=${this.context.pageContext.aadInfo.tenantId}`;
  const popup = window.open(url, "contract-ai-installer", "width=760,height=860");
  if (!popup) { this.showMessage("Allow pop-ups for this site, then choose Azure setup again."); return; }
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== INSTALLER_ORIGIN || e.data?.type !== "installer-result") return;   // exact origin check
    window.removeEventListener("message", onMessage);
    this.reloadSettings();            // re-read LDC_AppSettings; never use values from the message itself
    if (e.data.status === "done") popup.close();
  };
  window.addEventListener("message", onMessage);
}
```

The page refuses to run unless `site` is a `https://<tenant>.sharepoint.com[/sites|/teams/<name>]` address and
`tenant` is a GUID. Also add a **"Check again"** button that calls `reloadSettings()`: if the popup was closed, the row
still has the latest state.

Example of a finished URL:
`https://veeleadgit.github.io/Legal-Document-Comparison/installer/?site=https%3A%2F%2Fcontoso.sharepoint.com%2Fsites%2FLegal&tenant=00000000-0000-0000-0000-000000000000`

## 4. The settings row

`LDC_AppSettings`, `Title = aiBackend`, `LDC_SettingValue`:

```json
{
  "stage": "deploying | granted | done",
  "subscriptionId": "…",
  "resourceGroup": "rg-contract-ai-<short name>",
  "deploymentName": "contract-ai-20261230101500",
  "templateVersion": "v1.0.5",
  "apiBaseUrl": "https://func-<short name>-ab12cd.azurewebsites.net/api",
  "functionKey": "…",
  "functionAppName": "func-<short name>-ab12cd",
  "functionAppResourceId": "/subscriptions/…/providers/Microsoft.Web/sites/func-…",
  "status": "Succeeded",
  "installedOn": "…",
  "updatedOn": "…"
}
```

| `stage` | Show |
|---|---|
| no row, or no `stage` | "Not set up" + Azure setup button |
| `deploying` or `granted` | "Setup not finished" + "Open setup again" (it resumes) |
| `done` | "Connected (v1.0.5)". Call the API with `apiBaseUrl` and header `x-functions-key: functionKey` |

Keep reading the row the way the app reads `LDC_AppSettings` today. The installer only changes `LDC_SettingValue` of
the `aiBackend` row (and creates the row if missing).

**The key:** anyone who can read this row can call the API. The web part sends the key from every user's browser
anyway, so this is the same exposure as before. If the list should be admin-only, give the web part another way to
get the key. Removing the key completely (Microsoft Entra sign-in on the Function App) is a separate design.

## 5. Messages the installer may show

| When | Message |
|---|---|
| Not a Global Admin | Only a Global Administrator (or Privileged Role Administrator) can run this setup. Nothing was changed |
| Signed in to another organisation | You signed in to a different organisation than this SharePoint site |
| No active subscription | Your account has no active Azure subscription. You must be Owner of a paid subscription |
| No model quota in the region | No AI model has free quota in this region for this subscription. Pick another region |
| "unusual activity" | Microsoft blocked creating Azure OpenAI in this subscription. Open an Azure support request with the tracking ID, or use another subscription |
| Name taken | A resource name is taken. Choose another short name |
| Not ready after 15 minutes | Installed, but not ready yet (with the failing check). Open Azure setup again later to finish |

Failures are also sent to the web part as `{ type: "installer-result", status: "failed", message }`.

## 6. Updating and uninstalling

- **Update:** after we publish a new version, the admin chooses Azure setup again with the same short name. The
  installer updates the same resource group and keeps the row. On an install from v1.0.4 or earlier it also removes
  the old tenant-wide permissions, once the one-site access works.
- **Uninstall:** delete the resource group in the Azure portal, then clear the `aiBackend` row. SharePoint lists stay.

## 7. Test checklist

- [ ] Global Admin: consent → install → Connected; the row holds the values above; Part A and Part B calls work.
- [ ] Non-admin: the installer refuses and nothing is created.
- [ ] Close the popup during install; "Open setup again" resumes.
- [ ] Pop-ups blocked: the clear message shows.
- [ ] Run Azure setup again on a finished install: still Connected, nothing duplicated.
- [ ] The resource group shows no failed "Failure Anomalies" deployment.

## 8. Not yet verified by the backend team

- The full installer flow in a real tenant (sign-in popup, consent, deploy, site permission, settings row). The
  pieces were checked one by one; the end-to-end run is the first test.
- Whether Microsoft accepts the `manage` site role when the permission is created. If not, the installer creates
  it with `write` and raises it to `manage` automatically.
- Behaviour when the client's tenant blocks app consent for admins too.
