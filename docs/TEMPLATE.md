# Installing the Contract AI backend

Installs the Contract AI backend (Part A clause standards + Part B contract check) into a customer's Azure
subscription, in the same tenant as their SharePoint. The app signs in with a managed identity: no secrets, no API
keys for Azure services. It can open **only the one SharePoint site** it is installed for.

There are two ways to install:

| Way | Who | Manual work |
|---|---|---|
| **Azure setup in the SPFx app** (recommended) | Global Administrator who is Owner of a paid Azure subscription | None |
| Deploy to Azure button (portal) | Same | Run `infra/site-access.ps1` once, then paste the API URL and key into the SPFx settings |

## Part 1: For us, publishing a version

The repo must be **public** (the portal and the installer read files from it; the deployed code is readable by the
customer anyway). GitHub Pages must be on: Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`.

1. Rebuild for the new version: `npm run template -- VeeleadGit/Legal-Document-Comparison vX.Y.Z`. Also set
   `templateUrl` and `templateVersion` in `installer/installer.config.json` to the same tag.
2. Check: `node <skill>/scripts/template-doctor.js --build` shows no FAIL.
3. Commit, tag and push (`git tag vX.Y.Z && git push origin main vX.Y.Z`). The `release` workflow checks the template
   and attaches `ldc-backend.zip` to the release. GitHub Pages publishes the installer page from `main`.

| File | Read by | Purpose |
|---|---|---|
| `installer/` | GitHub Pages → the admin's browser | The installer page the SPFx app opens |
| `infra/azuredeploy.json` | Azure (installer and portal) | What gets built (compiled from `infra/main.bicep`, never edit by hand) |
| `infra/createUiDefinition.json` | Azure portal | The portal form |
| `infra/release.json` | Bicep, at build time | Repo and tag, used for the code package URL |
| `infra/site-access.ps1` | Global Admin, portal installs only | Gives the app access to its one site |
| `ldc-backend.zip` (release asset) | The new Function App | The code, installed during deployment |

## Part 2: For the customer

### Before you start
- The SPFx app and its lists are installed on the SharePoint site (`LDC_ContractStandards`, `LDC_AppSettings`,
  `LDC_ClassificationRules`, library `LDC_ContractDocuments`).
- You are a **Global Administrator** and **Owner** of a **paid** Azure subscription with Azure OpenAI quota in the
  region you will pick (free trial subscriptions have none).
- If your company blocks new apps: approve **Contract AI Installer** first in the Entra admin center → Enterprise
  applications, or approve it when the sign-in screen asks.

### With the SPFx app (recommended)
1. In the web part, choose **Azure setup**. A window opens.
2. **Sign in with Microsoft**. The first time, Microsoft asks you to approve "Contract AI Installer" for your
   organisation: tick the box and choose **Accept**. (It says "unverified": that is expected.)
3. Pick the subscription, region, a short name and the AI models for Part A and Part B. Only models with free quota
   are listed. Choose **Install**.
4. Wait about 10 minutes. The installer creates the Azure resources, gives the app access to this site only, waits
   until the setup check is green, and saves the API address and key in the SPFx settings. The window then says
   **Connected** and closes.

If the window closes early, choose **Azure setup** again: it continues where it stopped. Running it again later also
updates the backend to the newest version.

### With the Deploy to Azure button
1. Open the Deploy link of the version, choose **Yes** when the portal asks "Do you trust the authors' code?" (the
   form looks up the models in your region), fill the form and create.
2. Before the first install on a subscription that never used alerts, run once:
   `az provider register --namespace Microsoft.AlertsManagement`
   (Application Insights adds a "Failure Anomalies" alert rule by itself; without this it fails in a separate small
   deployment. The backend works either way.)
3. When it has finished, open the deployment's **Outputs** page and run, as a Global Administrator:
   ```powershell
   ./infra/site-access.ps1 -Mode Check -SiteUrl <your site> -FunctionAppName <functionAppName> -Identity <grantTo> -TenantId <your tenant ID>
   ./infra/site-access.ps1 -Mode Grant  ...same values...
   ```
4. Wait 5–10 minutes, open `setupCheckUrl` with the default key (Function App → Functions → App keys) until every
   check is `ok: true`, then put `apiBaseUrl` and the key into the SPFx settings.

### What it builds
Function App (Flex Consumption, Node 24) with a system-assigned identity, storage account (no shared keys),
Application Insights + Log Analytics, and Azure OpenAI (API keys disabled) with one or two model deployments (or an
existing Azure OpenAI resource, portal only). Azure roles: Storage Blob Data Owner, Queue and Table Data Contributor,
Monitoring Metrics Publisher, Cognitive Services OpenAI User. Microsoft Graph: **Sites.Selected** plus `manage`
permission on the one site (create the backend's two lists, read documents, read and write list items). CORS allows
the SharePoint host and the installer page. Documents are read in memory and never stored.

## Updating from an older version (v1.0.4 or earlier)

Older versions granted **Sites.ReadWrite.All** and **Sites.Manage.All** (every site in the tenant). Azure does not
remove them when the template changes.

- **Azure setup** removes them automatically, after the one-site access works.
- **By hand** (Global Administrator, after `site-access.ps1 -Mode Grant` and a green setup check):
  ```powershell
  Connect-MgGraph -Scopes "AppRoleAssignment.ReadWrite.All","Application.Read.All"
  $mi = Get-MgServicePrincipal -Filter "displayName eq '<functionAppName>'"
  Get-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $mi.Id | Format-Table Id, AppRoleId
  Remove-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $mi.Id -AppRoleAssignmentId <Id>
  ```
  Remove the rows with AppRoleId `9492366f-7969-46a4-8d15-ed1a20078fff` (Sites.ReadWrite.All) and
  `0c0bf378-bf22-4481-8f81-9e89a9b4960a` (Sites.Manage.All). `site-access.ps1 -Mode Grant` also removes them.

## Adding permissions later (for example mail)

Add the Microsoft Graph app role to `appRoles` in `installer/installer.config.json` (and to `site-access.ps1` for
portal installs), publish a new version, and run Azure setup again. Limiting mail to some mailboxes (Exchange RBAC for
Applications) stays a separate admin step.
