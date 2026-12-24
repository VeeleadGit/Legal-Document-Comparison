// Points the template at a GitHub repo and version, rebuilds infra/azuredeploy.json and prints the Deploy link.
// Usage: npm run template -- <owner/repo> <tag>     e.g. npm run template -- contoso/contract-ai v1.0.0
//        npm run template                            (rebuild and print the link for the current values)
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

const file = new URL("../infra/release.json", import.meta.url);
const release = JSON.parse(readFileSync(file, "utf8"));
const [repo, tag] = process.argv.slice(2);
if (repo || tag) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || "") || !/^v\d+\.\d+\.\d+$/.test(tag || "")) {
    console.error("Usage: npm run template -- <owner/repo> <vX.Y.Z>");
    process.exit(1);
  }
  Object.assign(release, { repo, tag });
  writeFileSync(file, JSON.stringify(release, null, 2) + "\n");
}

execSync("az bicep build --file infra/main.bicep --outfile infra/azuredeploy.json", { stdio: "inherit" }); // fixed command, no user input

const raw = (f) => encodeURIComponent(`https://raw.githubusercontent.com/${release.repo}/${release.tag}/infra/${f}`);
console.log(`\nTemplate set to ${release.repo} ${release.tag}.`);
console.log(`Code package: https://github.com/${release.repo}/releases/download/${release.tag}/ldc-backend.zip`);
console.log(`\nDeploy to Azure link (works after the tag is pushed and the release workflow has finished):`);
console.log(`https://portal.azure.com/#create/Microsoft.Template/uri/${raw("azuredeploy.json")}/createUIDefinitionUri/${raw("createUiDefinition.json")}`);
