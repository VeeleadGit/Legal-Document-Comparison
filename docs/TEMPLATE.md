# One-click template (Deploy to Azure)

Installs the Contract AI backend (Part A clause standards + Part B contract check) into a customer's Azure
subscription. Same tenant as their SharePoint only. The app signs in with a managed identity: no app registration,
no secrets, no API keys.

## Part 1: For us, publishing a version from a Git repo

The Deploy button needs files the internet can read, so the repo that holds the template must be **public**
(the deployed code is readable by the customer anyway).

1. Point the template at the repo and version, and rebuild it:
   ```bash
   npm run template -- <owner>/<repo> v1.0.0
   ```
   This writes `infra/release.json`, rebuilds `infra/azuredeploy.json` and prints the Deploy link.
2. Commit, tag and push:
   ```bash
   git add -A && git commit -m "Template v1.0.0"
   git tag v1.0.0
   git push origin main v1.0.0
   ```
3. The `release` workflow (GitHub Actions) checks that the template points at this repo and tag, builds
   `ldc-backend.zip` (code + Node packages) and attaches it to the GitHub release `v1.0.0`.
4. Give customers the Deploy link printed in step 1. It looks like:
   ```
   https://portal.azure.com/#create/Microsoft.Template/uri/<encoded raw URL of infra/azuredeploy.json at v1.0.0>/createUIDefinitionUri/<encoded raw URL of infra/createUiDefinition.json at v1.0.0>
   ```
   As a Markdown button: `[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](<that link>)`

The link is pinned to a tag, so a customer always gets a tested version. For an update, repeat with `v1.1.0` and send
the new link. Redeploying it into the same resource group updates the app in place.

### How the pieces connect

| File | Read by | Purpose |
|---|---|---|
| `infra/createUiDefinition.json` | Azure portal | The 3-page form |
| `infra/azuredeploy.json` | Azure portal | What gets built (compiled from `infra/main.bicep`, never edit by hand) |
| `infra/release.json` | Bicep, at build time | Repo and tag, used for the code package URL |
| `ldc-backend.zip` (release asset) | the new Function App | The code, installed during deployment |

## Part 2: For the customer, setup guide

### Before clicking
- The SPFx app and its list template are installed on the SharePoint site
  (`LDC_ContractStandards`, `LDC_AppSettings`, `LDC_ClassificationRules`, library `LDC_ContractDocuments`).
- The person clicking is a **Global Admin** (or Privileged Role Administrator) and Owner on a **paid** Azure
  subscription. The app's Microsoft Graph permissions are granted during deployment: no manual step afterwards.
- When the portal asks "Do you trust the authors' code?", choose **Yes**: the form looks up the models offered in
  your region. With **No** the model lists stay empty.
- New AI service: model quota in the chosen region (new subscriptions often have none: request it first).
- Existing AI service: the person clicking is Owner or User Access Administrator on that resource.

### The form
| Page | Field | Used for |
|---|---|---|
| Basics | Subscription, resource group, region | Where everything is built and billed |
| Basics | Short name | Part of every resource name |
| AI model | New or existing Azure OpenAI | Build a new AI service, or reuse the company's own |
| AI model | Model for Part A / Part B (new) | Drafting standards / checking contracts. Same model = one deployment |
| AI model | Capacity (new) | Speed limit per model, thousand tokens per minute |
| AI model | Resource + deployments (existing) | Which AI the app calls. It gets the OpenAI User role there |
| SharePoint | Site address | The only value that differs per customer |

Fixed, never asked: list and library names, 20 MB file limit, 3 AI calls at a time, code version.

### After deployment
1. Open the deployment's **Outputs** page.
2. Wait 5-10 minutes for the Graph permissions to take effect, then open `setupCheckUrl` with the key from `keyLocation`
   (Function App > Functions > App keys > default). Every check should be `ok: true`. On first run it also
   creates the backend's own lists, `LDC_Clauses` and `LDC_ProcessingRuns`.
3. Put `apiBaseUrl` and the key into the SPFx app's settings.

### What it builds
Function App (Flex Consumption, Node 24) with a system-assigned identity, storage account (no shared keys),
Application Insights + Log Analytics, and optionally Azure OpenAI (API keys disabled) with one or two model
deployments. Role assignments: Storage Blob Data Owner, Queue and Table Data Contributor, Monitoring Metrics
Publisher, Cognitive Services OpenAI User. Microsoft Graph application permissions: Sites.ReadWrite.All and
Sites.Manage.All (granted during deployment). CORS allows only the SharePoint host. Documents are read in memory and
never stored.

## Adding permissions later (for example mail)

The Graph permissions are one list in `infra/main.bicep` (`graphRoles`). To let the app read mail, create drafts or
send mail, add the permission's app role ID there, run `npm run template -- <owner>/<repo> <new tag>` and publish
the new version. Common IDs: Mail.Read `810c84a8-4a9e-49e6-bf7d-12d183f40d01`, Mail.ReadWrite (drafts)
`e2a3a72e-5f79-4c64-b1b1-878b674786c9`, Mail.Send `b633e1c5-b582-4048-a93e-9f11b44c7e96`.

Application permissions cover the whole tenant (every mailbox, every site). Limiting the app to some mailboxes
(Exchange RBAC for Applications) or one site (Sites.Selected) is an extra admin step outside the template.
Features that must act as the signed-in user need delegated permissions and an app registration instead.
