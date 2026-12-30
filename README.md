# Legal Document Comparison: Contract AI backend

One-click Azure template for the Contract AI backend used by the Legal Document Comparison SPFx app:

- **Part A**: drafts clause standards from your own contract templates.
- **Part B**: checks a counterparty contract against a published standard.

Documents are read in memory and never stored. The app signs in to Azure services with its managed identity (no
secrets) and can open **only the one SharePoint site** it is installed for.

## Install

**Recommended: from the SPFx app.** A Global Administrator who is Owner of a paid Azure subscription chooses
**Azure setup** in the web part, signs in, accepts "Contract AI Installer" (first time only) and chooses Install.
Everything is created and the API address and key are saved back in the SPFx settings. No manual step.
Installer page: `https://veeleadgit.github.io/Legal-Document-Comparison/installer/` (opened by the SPFx app with the
site and tenant filled in). SPFx side: [docs/SPFX-DEPLOY-HANDOVER.md](docs/SPFX-DEPLOY-HANDOVER.md).

**Alternative: Azure portal.**

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2FVeeleadGit%2FLegal-Document-Comparison%2Fv1.0.5%2Finfra%2Fazuredeploy.json/createUIDefinitionUri/https%3A%2F%2Fraw.githubusercontent.com%2FVeeleadGit%2FLegal-Document-Comparison%2Fv1.0.5%2Finfra%2FcreateUiDefinition.json)

Choose **Yes** when Azure asks "Do you trust the authors' code?" (the form looks up models in your region). After
deployment a Global Administrator runs `infra/site-access.ps1` once to give the app access to the site, then puts the
API address and key into the SPFx settings.

Full guide, including updating from v1.0.4 or earlier: [docs/TEMPLATE.md](docs/TEMPLATE.md).

## Endpoints (Function key required)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/setup/check` | Plain-language status of permissions, lists and AI models |
| POST | `/api/process` | Part A: draft a standard from a template document |
| POST | `/api/publish` | Part A: publish a standard |
| POST | `/api/compare` | Part B: check a counterparty draft |
