// Contract AI backend (Part A clause standards + Part B contract check): one-click template.
// Same-tenant only: the Function App signs in to SharePoint and Azure OpenAI with its managed identity.
// Build: az bicep build --file infra/main.bicep --outfile infra/azuredeploy.json
extension microsoftGraphV1

// ---------- form inputs ----------
@description('Short name used in every resource name: 3-10 lowercase letters or digits.')
@minLength(3)
@maxLength(10)
param appName string

param location string = resourceGroup().location

@description('new = create an Azure OpenAI resource here; existing = use one the company already has.')
@allowed(['new', 'existing'])
param aiMode string = 'new'

@description('New AI only: model for Part A (drafting standards) and its version.')
param partAModel string = ''
param partAModelVersion string = ''
@description('New AI only: model for Part B (checking contracts). Same as Part A = one deployment.')
param partBModel string = ''
param partBModelVersion string = ''
@description('New AI only: capacity per model deployment, in thousand tokens per minute.')
@minValue(10)
@maxValue(500)
param modelCapacity int = 50

@description('Existing AI only: the Azure OpenAI resource and its resource group / subscription.')
param existingAoaiName string = ''
param existingAoaiResourceGroup string = ''
param existingAoaiSubscriptionId string = subscription().subscriptionId
@description('Existing AI only: deployment names to use for Part A and Part B.')
param existingPartADeployment string = ''
param existingPartBDeployment string = ''

@description('SharePoint site where the SPFx app and its lists are installed, e.g. https://contoso.sharepoint.com/sites/Legal')
param siteUrl string

@description('site = this site only (Sites.Selected, plus one site grant); all = all sites (Sites.ReadWrite.All + Sites.Manage.All).')
@allowed(['site', 'all'])
param sharePointAccess string = 'site'

@description('Tick only if the person deploying is a Global Admin or Privileged Role Admin: grants the Graph permission automatically.')
param grantGraphPermission bool = false

// ---------- fixed for this product (not shown in the form) ----------
@description('Code package installed into the Function App. Set from infra/release.json when the template is built.')
param packageUri string = 'https://github.com/${loadJsonContent('release.json').repo}/releases/download/${loadJsonContent('release.json').tag}/ldc-backend.zip'
param aoaiApiVersion string = '2024-10-21'

var library = 'LDC_ContractDocuments'
var newAi = aiMode == 'new'
var oneModel = partBModel == partAModel
var suffix = take(uniqueString(resourceGroup().id), 6)
var names = {
  storage: toLower('st${appName}${suffix}')
  aoai: 'aoai-${appName}-${suffix}'
  plan: 'plan-${appName}-${suffix}'
  func: 'func-${appName}-${suffix}'
  appi: 'appi-${appName}-${suffix}'
  law: 'log-${appName}-${suffix}'
}
var deployContainer = 'app-package'
var cleanSiteUrl = endsWith(siteUrl, '/') ? take(siteUrl, max(length(siteUrl) - 1, 0)) : siteUrl
var spHost = split(cleanSiteUrl, '/')[2]
var spPath = substring(cleanSiteUrl, length('https://${spHost}'))

// ---------- storage (identity-based, no keys) ----------
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: names.storage
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}
resource blobSvc 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}
resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobSvc
  name: deployContainer
}

// ---------- monitoring ----------
resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: names.law
  location: location
  properties: { sku: { name: 'PerGB2018' }, retentionInDays: 30 }
}
resource appi 'Microsoft.Insights/components@2020-02-02' = {
  name: names.appi
  location: location
  kind: 'web'
  properties: { Application_Type: 'web', WorkspaceResourceId: law.id, DisableLocalAuth: true }
}

// ---------- Azure OpenAI (new) ----------
resource aoai 'Microsoft.CognitiveServices/accounts@2024-10-01' = if (newAi) {
  name: names.aoai
  location: location
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: names.aoai
    publicNetworkAccess: 'Enabled'
    disableLocalAuth: true // no API keys: managed identity only
  }
}
resource modelA 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = if (newAi) {
  parent: aoai
  name: newAi ? partAModel : 'unused'
  sku: { name: 'GlobalStandard', capacity: modelCapacity }
  properties: { model: { format: 'OpenAI', name: partAModel, version: partAModelVersion } }
}
resource modelB 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = if (newAi && !oneModel) {
  parent: aoai
  name: (newAi && !oneModel) ? partBModel : 'unused-b'
  sku: { name: 'GlobalStandard', capacity: modelCapacity }
  properties: { model: { format: 'OpenAI', name: partBModel, version: partBModelVersion } }
  dependsOn: [modelA] // deployments on one account must be created one at a time
}

// ---------- Function App (Flex Consumption, Node) ----------
resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: names.plan
  location: location
  kind: 'functionapp'
  sku: { tier: 'FlexConsumption', name: 'FC1' }
  properties: { reserved: true }
}

// Existing AI: give the app the OpenAI User role there and read its endpoint.
module existingAi 'modules/aoai-role.bicep' = if (!newAi) {
  name: 'existing-aoai-role'
  scope: resourceGroup(existingAoaiSubscriptionId, existingAoaiResourceGroup)
  params: {
    aoaiName: existingAoaiName
    principalId: func.identity.principalId
  }
}

resource func 'Microsoft.Web/sites@2024-04-01' = {
  name: names.func
  location: location
  kind: 'functionapp,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deployContainer}'
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      scaleAndConcurrency: { maximumInstanceCount: 40, instanceMemoryMB: 2048 }
      runtime: { name: 'node', version: '24' }
    }
    siteConfig: {
      minTlsVersion: '1.2'
      cors: { allowedOrigins: ['https://${spHost}'], supportCredentials: false }
    }
  }
}

// App settings are a separate resource so the existing-AI endpoint (known only after the role module runs) can be used.
resource settings 'Microsoft.Web/sites/config@2024-04-01' = {
  parent: func
  name: 'appsettings'
  properties: {
    AzureWebJobsStorage__accountName: storage.name
    AzureWebJobsStorage__credential: 'managedidentity'
    APPLICATIONINSIGHTS_CONNECTION_STRING: appi.properties.ConnectionString
    APPLICATIONINSIGHTS_AUTHENTICATION_STRING: 'Authorization=AAD'
    SHAREPOINT_SITE_URL: cleanSiteUrl
    SHAREPOINT_LIBRARY: library
    AZURE_OPENAI_ENDPOINT: newAi ? aoai!.properties.endpoint : existingAi!.outputs.endpoint
    AZURE_OPENAI_DEPLOYMENT: newAi ? partAModel : existingPartADeployment
    AZURE_OPENAI_COMPARE_DEPLOYMENT: newAi ? partBModel : existingPartBDeployment
    AZURE_OPENAI_API_VERSION: aoaiApiVersion
    MAX_FILE_MB: '20'
    AI_CONCURRENCY: '3'
  }
}

// ---------- role assignments for the app's identity ----------
var roles = {
  blobOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  queueContrib: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  tableContrib: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  metricsPublisher: '3913510d-42f4-4e42-8a64-420c390055eb'
  openAiUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
}
resource rStorage 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for r in [roles.blobOwner, roles.queueContrib, roles.tableContrib]: {
    scope: storage
    name: guid(storage.id, func.id, r)
    properties: {
      principalId: func.identity.principalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', r)
    }
  }
]
resource rMetrics 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: appi
  name: guid(appi.id, func.id, roles.metricsPublisher)
  properties: {
    principalId: func.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.metricsPublisher)
  }
}
resource rOpenAi 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (newAi) {
  scope: aoai
  name: guid(names.aoai, func.id, roles.openAiUser)
  properties: {
    principalId: func.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.openAiUser)
  }
}

// ---------- Microsoft Graph (SharePoint) permission ----------
var graphRoles = sharePointAccess == 'all'
  ? [
      '9492366f-7969-46a4-8d15-ed1a20078fff' // Sites.ReadWrite.All
      '0c0bf378-bf22-4481-8f81-9e89a9b4960a' // Sites.Manage.All (creates the backend's two lists)
    ]
  : [
      '883ea226-0bf2-4a8f-9f9d-92c9162a727d' // Sites.Selected (access only where granted)
    ]

resource graphSp 'Microsoft.Graph/servicePrincipals@v1.0' existing = {
  appId: '00000003-0000-0000-c000-000000000000'
}
resource graphGrant 'Microsoft.Graph/appRoleAssignedTo@v1.0' = [
  for roleId in graphRoles: if (grantGraphPermission) {
    appRoleId: roleId
    principalId: func.identity.principalId
    resourceId: graphSp.id
  }
]

// ---------- code ----------
resource code 'Microsoft.Web/sites/extensions@2024-04-01' = {
  parent: func
  name: 'onedeploy'
  properties: { packageUri: packageUri, remoteBuild: false }
  dependsOn: [rStorage, settings, container]
}

// ---------- what the person sees on the Outputs page ----------
var roleLines = grantGraphPermission
  ? ''
  : '$g = Get-MgServicePrincipal -Filter "appId eq \'00000003-0000-0000-c000-000000000000\'"; ${join(map(graphRoles, r => 'New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $mi.Id -PrincipalId $mi.Id -ResourceId $g.Id -AppRoleId ${r}'), '; ')}; '
var siteLine = sharePointAccess == 'site'
  ? '$site = Get-MgSite -SiteId \'${spHost}:${spPath}\'; New-MgSitePermission -SiteId $site.Id -BodyParameter @{roles=@(\'manage\'); grantedToIdentities=@(@{application=@{id=$mi.AppId; displayName=$mi.DisplayName}})}'
  : ''
var needsAdmin = !grantGraphPermission || sharePointAccess == 'site'

output apiBaseUrl string = 'https://${func.properties.defaultHostName}/api'
output setupCheckUrl string = 'https://${func.properties.defaultHostName}/api/setup/check?code=<key>'
output keyLocation string = 'Azure portal > ${func.name} > Functions > App keys > default'
output managedIdentityObjectId string = func.identity.principalId
output adminStep string = needsAdmin
  ? 'A Global Admin runs this once in PowerShell (Install-Module Microsoft.Graph first): Connect-MgGraph -Scopes AppRoleAssignment.ReadWrite.All,Application.Read.All,Sites.FullControl.All; $mi = Get-MgServicePrincipal -ServicePrincipalId ${func.identity.principalId}; ${roleLines}${siteLine}'
  : 'None: the SharePoint permission was granted during deployment.'
output nextSteps string = 'Wait 5 minutes after the admin step, open the setup check URL with the key, then give the API URL and key to the SPFx app settings.'
