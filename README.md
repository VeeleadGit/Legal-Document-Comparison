# Legal Document Comparison: Contract AI backend

One-click Azure template for the Contract AI backend used by the Legal Document Comparison SPFx app:

- **Part A**: drafts clause standards from your own contract templates.
- **Part B**: checks a counterparty contract against a published standard.

Documents are read in memory and never stored. The app signs in to SharePoint and Azure OpenAI with its managed
identity: no app registration, no secrets.

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2FVeeleadGit%2FLegal-Document-Comparison%2Fv1.0.4%2Finfra%2Fazuredeploy.json/createUIDefinitionUri/https%3A%2F%2Fraw.githubusercontent.com%2FVeeleadGit%2FLegal-Document-Comparison%2Fv1.0.4%2Finfra%2FcreateUiDefinition.json)

## Before you click

- The SPFx app and its lists are installed on your SharePoint site (same Microsoft 365 tenant as the Azure subscription).
- You are a **Global Admin** and Owner on a **paid** Azure subscription.
- For a new AI service: model quota in the region you pick.
- When Azure asks "Do you trust the authors' code?", choose **Yes** (the form looks up models in your region).

The form has 3 pages: Basics, AI model, SharePoint. The app's SharePoint permission is granted during deployment, so there is no manual step. After deployment, wait
5-10 minutes and open the setup check URL from the **Outputs** page.

Full guide: [docs/TEMPLATE.md](docs/TEMPLATE.md). Installing from the SPFx app instead of the portal: [docs/SPFX-DEPLOY-HANDOVER.md](docs/SPFX-DEPLOY-HANDOVER.md)

## Endpoints (Function key required)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/setup/check` | Plain-language status of permissions, lists and AI models |
| POST | `/api/process` | Part A: draft a standard from a template document |
| POST | `/api/publish` | Part A: publish a standard |
| POST | `/api/compare` | Part B: check a counterparty draft |
