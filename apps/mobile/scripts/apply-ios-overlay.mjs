import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const mobileDir = join(scriptDir, '..');
const overlayDir = join(mobileDir, 'native', 'ios');
const iosDir = join(mobileDir, 'ios');
const appDir = join(iosDir, 'App');
const pbxprojPath = join(appDir, 'App.xcodeproj', 'project.pbxproj');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function id(name) {
  return createHash('sha1').update(`superfocus-ios:${name}`).digest('hex').slice(0, 24).toUpperCase();
}

if (!(await exists(pbxprojPath))) {
  console.error('apps/mobile/ios is missing. Run "cap add ios" first.');
  process.exit(1);
}

const copies = [
  ['App', 'App', ['App.swift', 'AppDelegate.swift', 'CapacitorView.swift', 'AppShortcuts.swift', 'Entitlements.swift', 'E2ERunner.swift', 'LiveActivityController.swift', 'NotificationController.swift', 'SceneDelegate.swift', 'ScreenTimeController.swift', 'SpeechController.swift', 'SuperfocusNativePlugin.swift', 'TextRecognitionController.swift', 'Info.plist', 'App.entitlements', 'e2e-helper.js', 'e2e-script.js']],
  ['Shared', 'Shared', ['SuperfocusIntents.swift']],
  ['SuperfocusWidgets', 'SuperfocusWidgets', ['SuperfocusWidgetsBundle.swift', 'SuperfocusWidgets.swift', 'FocusLiveActivity.swift', 'Info.plist', 'SuperfocusWidgets.entitlements']],
  ['SuperfocusShare', 'SuperfocusShare', ['ShareViewController.swift', 'Info.plist', 'SuperfocusShare.entitlements']],
];

for (const [fromDir, toDir, files] of copies) {
  const destination = toDir === 'App' ? join(appDir, 'App') : join(appDir, 'App', toDir);
  await mkdir(destination, { recursive: true });
  for (const file of files) {
    await cp(join(overlayDir, fromDir, file), join(destination, file), { force: true });
  }
}

const kitSource = join(overlayDir, 'SuperfocusKit');
const kitDestination = join(appDir, 'SuperfocusKit');
await mkdir(join(kitDestination, 'Sources', 'SuperfocusKit'), { recursive: true });
await mkdir(join(kitDestination, 'Sources', 'SuperfocusKitChecks'), { recursive: true });
await cp(join(kitSource, 'Package.swift'), join(kitDestination, 'Package.swift'), { force: true });
for (const file of ['BlockingPolicy.swift', 'DeepLink.swift', 'FocusActivityAttributes.swift', 'Models.swift', 'ReminderPlanner.swift', 'ReportNotificationPlanner.swift', 'SuperfocusStore.swift', 'Theme.swift', 'WidgetPlanner.swift']) {
  await cp(join(kitSource, 'Sources', 'SuperfocusKit', file), join(kitDestination, 'Sources', 'SuperfocusKit', file), { force: true });
}
for (const file of ['Checks.swift', 'main.swift']) {
  await cp(join(kitSource, 'Sources', 'SuperfocusKitChecks', file), join(kitDestination, 'Sources', 'SuperfocusKitChecks', file), { force: true });
}

let pbxproj = await readFile(pbxprojPath, 'utf8');

const overlayMarkers = [
  'SuperfocusWidgets.appex in Embed App Extensions',
  'SuperfocusShare.appex in Embed App Extensions',
  'XCLocalSwiftPackageReference "SuperfocusKit"',
];
if (overlayMarkers.every((marker) => pbxproj.includes(marker))) {
  console.log('Applied Superfocus iOS native overlay to apps/mobile/ios (project already patched).');
  process.exit(0);
}

const IDs = {
  appTarget: '504EC3031FED79650016851F',
  appProduct: '504EC3041FED79650016851F',
  appSources: '504EC3001FED79650016851F',
  appFrameworks: '504EC3011FED79650016851F',
  appResources: '504EC3021FED79650016851F',
  appGroup: '504EC3061FED79650016851F',
  productsGroup: '504EC3051FED79650016851F',
  project: '504EC2FC1FED79650016851F',
  projectConfigList: '504EC2FF1FED79650016851F',
  appConfigList: '504EC3161FED79650016851F',
  appDebug: '504EC3171FED79650016851F',
  appRelease: '504EC3181FED79650016851F',
  projectDebug: '504EC3141FED79650016851F',
  projectRelease: '504EC3151FED79650016851F',
  capPkg: 'D4C12C0A2AAA248700AAC8A2',
  capProductDep: '4D22ABE82AF431CB00220026',
  capBuildFile: '4D22ABE92AF431CB00220026',
};

const kitPkg = id('pkg:SuperfocusKit');
const kitDepApp = id('dep:kit:app');
const kitDepWidgets = id('dep:kit:widgets');
const kitDepShare = id('dep:kit:share');

const widgets = {
  target: id('target:widgets'),
  product: id('product:widgets'),
  sources: id('sources:widgets'),
  frameworks: id('frameworks:widgets'),
  resources: id('resources:widgets'),
  configList: id('configlist:widgets'),
  debug: id('config:widgets:debug'),
  release: id('config:widgets:release'),
  embed: id('embed:widgets'),
  dependency: id('dependency:widgets'),
  proxy: id('proxy:widgets'),
};

const share = {
  target: id('target:share'),
  product: id('product:share'),
  sources: id('sources:share'),
  frameworks: id('frameworks:share'),
  resources: id('resources:share'),
  configList: id('configlist:share'),
  debug: id('config:share:debug'),
  release: id('config:share:release'),
  embed: id('embed:share'),
  dependency: id('dependency:share'),
  proxy: id('proxy:share'),
};

const appEmbedPhase = id('phase:embed');

const fileRefs = {};
const buildFiles = [];

function addFile(key, { path, name = path, type, group }) {
  const ref = id(`fileref:${key}`);
  fileRefs[key] = { ref, path, name, type, group };
  return ref;
}

function addBuild(key, { fileRef, name, phase, settings = null, product = false }) {
  const buildId = id(`buildfile:${key}`);
  buildFiles.push({ buildId, fileRef, name, phase, settings, product });
  return buildId;
}

const appSwiftFiles = [
  'AppShortcuts.swift',
  'Entitlements.swift',
  'E2ERunner.swift',
  'LiveActivityController.swift',
  'NotificationController.swift',
  'ScreenTimeController.swift',
  'SpeechController.swift',
  'SuperfocusNativePlugin.swift',
  'TextRecognitionController.swift',
];
for (const file of appSwiftFiles) {
  addFile(`App/${file}`, { path: file, type: 'sourcecode.swift', group: 'App' });
}
addFile('App/App.entitlements', { path: 'App.entitlements', type: 'text.plist.entitlements', group: 'App' });
addFile('App/e2e-helper.js', { path: 'e2e-helper.js', type: 'sourcecode.javascript', group: 'App' });
addFile('App/e2e-script.js', { path: 'e2e-script.js', type: 'sourcecode.javascript', group: 'App' });
addFile('Shared/SuperfocusIntents.swift', { path: 'SuperfocusIntents.swift', type: 'sourcecode.swift', group: 'Shared' });
addFile('SuperfocusWidgets/SuperfocusWidgetsBundle.swift', { path: 'SuperfocusWidgetsBundle.swift', type: 'sourcecode.swift', group: 'SuperfocusWidgets' });
addFile('SuperfocusWidgets/SuperfocusWidgets.swift', { path: 'SuperfocusWidgets.swift', type: 'sourcecode.swift', group: 'SuperfocusWidgets' });
addFile('SuperfocusWidgets/FocusLiveActivity.swift', { path: 'FocusLiveActivity.swift', type: 'sourcecode.swift', group: 'SuperfocusWidgets' });
addFile('SuperfocusWidgets/Info.plist', { path: 'Info.plist', type: 'text.plist.xml', group: 'SuperfocusWidgets' });
addFile('SuperfocusWidgets/SuperfocusWidgets.entitlements', { path: 'SuperfocusWidgets.entitlements', type: 'text.plist.entitlements', group: 'SuperfocusWidgets' });
addFile('SuperfocusShare/ShareViewController.swift', { path: 'ShareViewController.swift', type: 'sourcecode.swift', group: 'SuperfocusShare' });
addFile('SuperfocusShare/Info.plist', { path: 'Info.plist', type: 'text.plist.xml', group: 'SuperfocusShare' });
addFile('SuperfocusShare/SuperfocusShare.entitlements', { path: 'SuperfocusShare.entitlements', type: 'text.plist.entitlements', group: 'SuperfocusShare' });

for (const file of appSwiftFiles) {
  addBuild(`App/${file}`, { fileRef: fileRefs[`App/${file}`].ref, name: `${file} in Sources`, phase: 'appSources' });
}
addBuild('Shared/SuperfocusIntents.swift:app', { fileRef: fileRefs['Shared/SuperfocusIntents.swift'].ref, name: 'SuperfocusIntents.swift in Sources', phase: 'appSources' });
addBuild('App/e2e-helper.js', { fileRef: fileRefs['App/e2e-helper.js'].ref, name: 'e2e-helper.js in Resources', phase: 'appResources' });
addBuild('App/e2e-script.js', { fileRef: fileRefs['App/e2e-script.js'].ref, name: 'e2e-script.js in Resources', phase: 'appResources' });

for (const file of ['SuperfocusWidgetsBundle.swift', 'SuperfocusWidgets.swift', 'FocusLiveActivity.swift']) {
  addBuild(`SuperfocusWidgets/${file}`, { fileRef: fileRefs[`SuperfocusWidgets/${file}`].ref, name: `${file} in Sources`, phase: 'widgetSources' });
}
addBuild('Shared/SuperfocusIntents.swift:widgets', { fileRef: fileRefs['Shared/SuperfocusIntents.swift'].ref, name: 'SuperfocusIntents.swift in Sources', phase: 'widgetSources' });
addBuild('SuperfocusShare/ShareViewController.swift', { fileRef: fileRefs['SuperfocusShare/ShareViewController.swift'].ref, name: 'ShareViewController.swift in Sources', phase: 'shareSources' });

const kitBuildFileIds = {
  app: addBuild('kit:app', { fileRef: kitDepApp, name: 'SuperfocusKit in Frameworks', phase: 'appFrameworks', product: true }),
  widgets: addBuild('kit:widgets', { fileRef: kitDepWidgets, name: 'SuperfocusKit in Frameworks', phase: 'widgetFrameworks', product: true }),
  share: addBuild('kit:share', { fileRef: kitDepShare, name: 'SuperfocusKit in Frameworks', phase: 'shareFrameworks', product: true }),
};
const embedWidgetsBuild = addBuild('embed:widgets', { fileRef: widgets.product, name: 'SuperfocusWidgets.appex in Embed App Extensions', phase: 'appEmbed', settings: 'ATTRIBUTES = (RemoveHeadersOnCopy, ); ' });
const embedShareBuild = addBuild('embed:share', { fileRef: share.product, name: 'SuperfocusShare.appex in Embed App Extensions', phase: 'appEmbed', settings: 'ATTRIBUTES = (RemoveHeadersOnCopy, ); ' });

function insertBefore(text, marker, content) {
  const index = text.indexOf(marker);
  if (index === -1) throw new Error(`Missing marker: ${marker}`);
  return `${text.slice(0, index)}${content}\n${text.slice(index)}`;
}

function insertBeforeSectionEnd(text, section, content) {
  return insertBefore(text, `/* End ${section} section */`, content);
}

function replaceOnce(text, from, to) {
  const index = text.indexOf(from);
  if (index === -1) throw new Error(`Missing block to replace: ${from.slice(0, 80)}`);
  return `${text.slice(0, index)}${to}${text.slice(index + from.length)}`;
}

const buildFileLines = buildFiles
  .map(({ buildId, fileRef, name, settings, product }) => {
    if (product) {
      return `\t\t${buildId} /* ${name} */ = {isa = PBXBuildFile; productRef = ${fileRef} /* SuperfocusKit */; };`;
    }
    if (settings) {
      return `\t\t${buildId} /* ${name} */ = {isa = PBXBuildFile; fileRef = ${fileRef} /* ${name.replace(/ in .*$/, '')} */; settings = {${settings}}; };`;
    }
    return `\t\t${buildId} /* ${name} */ = {isa = PBXBuildFile; fileRef = ${fileRef} /* ${name.replace(/ in .*$/, '')} */; };`;
  })
  .join('\n');
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXBuildFile', buildFileLines);

const fileRefLines = Object.values(fileRefs)
  .map(({ ref, path, type }) => `\t\t${ref} /* ${path} */ = {isa = PBXFileReference; lastKnownFileType = ${type}; path = ${path}; sourceTree = "<group>"; };`)
  .join('\n');
const productRefLines = [
  `\t\t${widgets.product} /* SuperfocusWidgets.appex */ = {isa = PBXFileReference; explicitFileType = "wrapper.app-extension"; includeInIndex = 0; path = SuperfocusWidgets.appex; sourceTree = BUILT_PRODUCTS_DIR; };`,
  `\t\t${share.product} /* SuperfocusShare.appex */ = {isa = PBXFileReference; explicitFileType = "wrapper.app-extension"; includeInIndex = 0; path = SuperfocusShare.appex; sourceTree = BUILT_PRODUCTS_DIR; };`,
].join('\n');
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXFileReference', `${fileRefLines}\n${productRefLines}`);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t${IDs.appFrameworks} /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\t${IDs.capBuildFile} /* CapApp-SPM in Frameworks */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};`,
  `\t\t${IDs.appFrameworks} /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\t${IDs.capBuildFile} /* CapApp-SPM in Frameworks */,
\t\t\t\t${kitBuildFileIds.app} /* SuperfocusKit in Frameworks */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};`,
);

const newFrameworkPhases = `\t\t${widgets.frameworks} /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\t${kitBuildFileIds.widgets} /* SuperfocusKit in Frameworks */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
\t\t${share.frameworks} /* Frameworks */ = {
\t\t\tisa = PBXFrameworksBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\t${kitBuildFileIds.share} /* SuperfocusKit in Frameworks */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXFrameworksBuildPhase', newFrameworkPhases);

const appGroupChildren = [
  ...appSwiftFiles.map((file) => `\t\t\t\t${fileRefs[`App/${file}`].ref} /* ${file} */,`),
  `\t\t\t\t${fileRefs['App/App.entitlements'].ref} /* App.entitlements */,`,
  `\t\t\t\t${fileRefs['App/e2e-helper.js'].ref} /* e2e-helper.js */,`,
  `\t\t\t\t${fileRefs['App/e2e-script.js'].ref} /* e2e-script.js */,`,
  `\t\t\t\t${id('group:Shared')} /* Shared */,`,
  `\t\t\t\t${id('group:SuperfocusWidgets')} /* SuperfocusWidgets */,`,
  `\t\t\t\t${id('group:SuperfocusShare')} /* SuperfocusShare */,`,
].join('\n');
pbxproj = replaceOnce(
  pbxproj,
  `\t\t\t\t2FAD9762203C412B000D30F8 /* config.xml */,
\t\t\t\t50B271D01FEDC1A000F3C39B /* public */,
\t\t\t);`,
  `\t\t\t\t2FAD9762203C412B000D30F8 /* config.xml */,
\t\t\t\t50B271D01FEDC1A000F3C39B /* public */,
${appGroupChildren}
\t\t\t);`,
);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\tchildren = (
\t\t\t\t${IDs.appProduct} /* App.app */,
\t\t\t);`,
  `\t\t\tchildren = (
\t\t\t\t${IDs.appProduct} /* App.app */,
\t\t\t\t${widgets.product} /* SuperfocusWidgets.appex */,
\t\t\t\t${share.product} /* SuperfocusShare.appex */,
\t\t\t);`,
);

const newGroups = `\t\t${id('group:Shared')} /* Shared */ = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t${fileRefs['Shared/SuperfocusIntents.swift'].ref} /* SuperfocusIntents.swift */,
\t\t\t);
\t\t\tpath = Shared;
\t\t\tsourceTree = "<group>";
\t\t};
\t\t${id('group:SuperfocusWidgets')} /* SuperfocusWidgets */ = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t${fileRefs['SuperfocusWidgets/SuperfocusWidgetsBundle.swift'].ref} /* SuperfocusWidgetsBundle.swift */,
\t\t\t\t${fileRefs['SuperfocusWidgets/SuperfocusWidgets.swift'].ref} /* SuperfocusWidgets.swift */,
\t\t\t\t${fileRefs['SuperfocusWidgets/FocusLiveActivity.swift'].ref} /* FocusLiveActivity.swift */,
\t\t\t\t${fileRefs['SuperfocusWidgets/Info.plist'].ref} /* Info.plist */,
\t\t\t\t${fileRefs['SuperfocusWidgets/SuperfocusWidgets.entitlements'].ref} /* SuperfocusWidgets.entitlements */,
\t\t\t);
\t\t\tpath = SuperfocusWidgets;
\t\t\tsourceTree = "<group>";
\t\t};
\t\t${id('group:SuperfocusShare')} /* SuperfocusShare */ = {
\t\t\tisa = PBXGroup;
\t\t\tchildren = (
\t\t\t\t${fileRefs['SuperfocusShare/ShareViewController.swift'].ref} /* ShareViewController.swift */,
\t\t\t\t${fileRefs['SuperfocusShare/Info.plist'].ref} /* Info.plist */,
\t\t\t\t${fileRefs['SuperfocusShare/SuperfocusShare.entitlements'].ref} /* SuperfocusShare.entitlements */,
\t\t\t);
\t\t\tpath = SuperfocusShare;
\t\t\tsourceTree = "<group>";
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXGroup', newGroups);

const appTargetBlock = `\t\t${IDs.appTarget} /* App */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${IDs.appConfigList} /* Build configuration list for PBXNativeTarget "App" */;
\t\t\tbuildPhases = (
\t\t\t\t${IDs.appSources} /* Sources */,
\t\t\t\t${IDs.appFrameworks} /* Frameworks */,
\t\t\t\t${IDs.appResources} /* Resources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);
\t\t\tname = App;
\t\t\tpackageProductDependencies = (
\t\t\t\t${IDs.capProductDep} /* CapApp-SPM */,
\t\t\t);
\t\t\tproductName = App;
\t\t\tproductReference = ${IDs.appProduct} /* App.app */;
\t\t\tproductType = "com.apple.product-type.application";
\t\t};`;
const appTargetReplacement = `\t\t${IDs.appTarget} /* App */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${IDs.appConfigList} /* Build configuration list for PBXNativeTarget "App" */;
\t\t\tbuildPhases = (
\t\t\t\t${IDs.appSources} /* Sources */,
\t\t\t\t${IDs.appFrameworks} /* Frameworks */,
\t\t\t\t${IDs.appResources} /* Resources */,
\t\t\t\t${appEmbedPhase} /* Embed App Extensions */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t\t${widgets.dependency} /* PBXTargetDependency */,
\t\t\t\t${share.dependency} /* PBXTargetDependency */,
\t\t\t);
\t\t\tname = App;
\t\t\tpackageProductDependencies = (
\t\t\t\t${IDs.capProductDep} /* CapApp-SPM */,
\t\t\t\t${kitDepApp} /* SuperfocusKit */,
\t\t\t);
\t\t\tproductName = App;
\t\t\tproductReference = ${IDs.appProduct} /* App.app */;
\t\t\tproductType = "com.apple.product-type.application";
\t\t};`;
pbxproj = replaceOnce(pbxproj, appTargetBlock, appTargetReplacement);

const newTargets = `\t\t${widgets.target} /* SuperfocusWidgets */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${widgets.configList} /* Build configuration list for PBXNativeTarget "SuperfocusWidgets" */;
\t\t\tbuildPhases = (
\t\t\t\t${widgets.sources} /* Sources */,
\t\t\t\t${widgets.frameworks} /* Frameworks */,
\t\t\t\t${widgets.resources} /* Resources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);
\t\t\tname = SuperfocusWidgets;
\t\t\tpackageProductDependencies = (
\t\t\t\t${kitDepWidgets} /* SuperfocusKit */,
\t\t\t);
\t\t\tproductName = SuperfocusWidgets;
\t\t\tproductReference = ${widgets.product} /* SuperfocusWidgets.appex */;
\t\t\tproductType = "com.apple.product-type.app-extension";
\t\t};
\t\t${share.target} /* SuperfocusShare */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${share.configList} /* Build configuration list for PBXNativeTarget "SuperfocusShare" */;
\t\t\tbuildPhases = (
\t\t\t\t${share.sources} /* Sources */,
\t\t\t\t${share.frameworks} /* Frameworks */,
\t\t\t\t${share.resources} /* Resources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);
\t\t\tname = SuperfocusShare;
\t\t\tpackageProductDependencies = (
\t\t\t\t${kitDepShare} /* SuperfocusKit */,
\t\t\t);
\t\t\tproductName = SuperfocusShare;
\t\t\tproductReference = ${share.product} /* SuperfocusShare.appex */;
\t\t\tproductType = "com.apple.product-type.app-extension";
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXNativeTarget', newTargets);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\t\tTargetAttributes = {
\t\t\t\t\t${IDs.appTarget} = {
\t\t\t\t\t\tCreatedOnToolsVersion = 9.2;
\t\t\t\t\t\tLastSwiftMigration = 1100;
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t};`,
  `\t\t\t\tTargetAttributes = {
\t\t\t\t\t${IDs.appTarget} = {
\t\t\t\t\t\tCreatedOnToolsVersion = 9.2;
\t\t\t\t\t\tLastSwiftMigration = 1100;
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t\t${widgets.target} = {
\t\t\t\t\t\tCreatedOnToolsVersion = 15.0;
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t\t${share.target} = {
\t\t\t\t\t\tCreatedOnToolsVersion = 15.0;
\t\t\t\t\t\tProvisioningStyle = Automatic;
\t\t\t\t\t};
\t\t\t\t};`,
);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\tpackageReferences = (
\t\t\t\t${IDs.capPkg} /* XCLocalSwiftPackageReference "CapApp-SPM" */,
\t\t\t);`,
  `\t\t\tpackageReferences = (
\t\t\t\t${IDs.capPkg} /* XCLocalSwiftPackageReference "CapApp-SPM" */,
\t\t\t\t${kitPkg} /* XCLocalSwiftPackageReference "SuperfocusKit" */,
\t\t\t);`,
);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\ttargets = (
\t\t\t\t${IDs.appTarget} /* App */,
\t\t\t);`,
  `\t\t\ttargets = (
\t\t\t\t${IDs.appTarget} /* App */,
\t\t\t\t${widgets.target} /* SuperfocusWidgets */,
\t\t\t\t${share.target} /* SuperfocusShare */,
\t\t\t);`,
);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\tfiles = (
\t\t\t\t504EC3121FED79650016851F /* LaunchScreen.storyboard in Resources */,
\t\t\t\t50B271D11FEDC1A000F3C39B /* public in Resources */,
\t\t\t\t504EC30F1FED79650016851F /* Assets.xcassets in Resources */,
\t\t\t\t50379B232058CBB4000EE86E /* capacitor.config.json in Resources */,
\t\t\t\t2FAD9763203C412B000D30F8 /* config.xml in Resources */,
\t\t\t);`,
  `\t\t\tfiles = (
\t\t\t\t504EC3121FED79650016851F /* LaunchScreen.storyboard in Resources */,
\t\t\t\t50B271D11FEDC1A000F3C39B /* public in Resources */,
\t\t\t\t504EC30F1FED79650016851F /* Assets.xcassets in Resources */,
\t\t\t\t50379B232058CBB4000EE86E /* capacitor.config.json in Resources */,
\t\t\t\t2FAD9763203C412B000D30F8 /* config.xml in Resources */,
\t\t\t\t${id('buildfile:App/e2e-helper.js')} /* e2e-helper.js in Resources */,
\t\t\t\t${id('buildfile:App/e2e-script.js')} /* e2e-script.js in Resources */,
\t\t\t);`,
);

const newResourcePhases = `\t\t${widgets.resources} /* Resources */ = {
\t\t\tisa = PBXResourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
\t\t${share.resources} /* Resources */ = {
\t\t\tisa = PBXResourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXResourcesBuildPhase', newResourcePhases);

pbxproj = replaceOnce(
  pbxproj,
  `\t\t\tfiles = (
\t\t\t\t9575E845302683A8004C1ED7 /* App.swift in Sources */,
\t\t\t\t504EC3081FED79650016851F /* AppDelegate.swift in Sources */,
\t\t\t\t9575E847302683C1004C1ED7 /* CapacitorView.swift in Sources */,
\t\t\t\t9575E849302683D7004C1ED7 /* SceneDelegate.swift in Sources */,
\t\t\t);`,
  `\t\t\tfiles = (
\t\t\t\t9575E845302683A8004C1ED7 /* App.swift in Sources */,
\t\t\t\t504EC3081FED79650016851F /* AppDelegate.swift in Sources */,
\t\t\t\t9575E847302683C1004C1ED7 /* CapacitorView.swift in Sources */,
\t\t\t\t9575E849302683D7004C1ED7 /* SceneDelegate.swift in Sources */,
${appSwiftFiles.map((file) => `\t\t\t\t${id(`buildfile:App/${file}`)} /* ${file} in Sources */,`).join('\n')}
\t\t\t\t${id('buildfile:Shared/SuperfocusIntents.swift:app')} /* SuperfocusIntents.swift in Sources */,
\t\t\t);`,
);

const widgetSourceBuilds = ['SuperfocusWidgetsBundle.swift', 'SuperfocusWidgets.swift', 'FocusLiveActivity.swift']
  .map((file) => `\t\t\t\t${id(`buildfile:SuperfocusWidgets/${file}`)} /* ${file} in Sources */,`)
  .join('\n');
const newSourcePhases = `\t\t${widgets.sources} /* Sources */ = {
\t\t\tisa = PBXSourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
${widgetSourceBuilds}
\t\t\t\t${id('buildfile:Shared/SuperfocusIntents.swift:widgets')} /* SuperfocusIntents.swift in Sources */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
\t\t${share.sources} /* Sources */ = {
\t\t\tisa = PBXSourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
\t\t\t\t${id('buildfile:SuperfocusShare/ShareViewController.swift')} /* ShareViewController.swift in Sources */,
\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'PBXSourcesBuildPhase', newSourcePhases);

const newSections = `/* Begin PBXContainerItemProxy section */
\t\t${widgets.proxy} /* PBXContainerItemProxy */ = {
\t\t\tisa = PBXContainerItemProxy;
\t\t\tcontainerPortal = ${IDs.project} /* Project object */;
\t\t\tproxyType = 1;
\t\t\tremoteGlobalIDString = ${widgets.target};
\t\t\tremoteInfo = SuperfocusWidgets;
\t\t};
\t\t${share.proxy} /* PBXContainerItemProxy */ = {
\t\t\tisa = PBXContainerItemProxy;
\t\t\tcontainerPortal = ${IDs.project} /* Project object */;
\t\t\tproxyType = 1;
\t\t\tremoteGlobalIDString = ${share.target};
\t\t\tremoteInfo = SuperfocusShare;
\t\t};
/* End PBXContainerItemProxy section */

/* Begin PBXCopyFilesBuildPhase section */
\t\t${appEmbedPhase} /* Embed App Extensions */ = {
\t\t\tisa = PBXCopyFilesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tdstPath = "";
\t\t\tdstSubfolderSpec = 13;
\t\t\tfiles = (
\t\t\t\t${embedWidgetsBuild} /* SuperfocusWidgets.appex in Embed App Extensions */,
\t\t\t\t${embedShareBuild} /* SuperfocusShare.appex in Embed App Extensions */,
\t\t\t);
\t\t\tname = "Embed App Extensions";
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXCopyFilesBuildPhase section */

/* Begin PBXTargetDependency section */
\t\t${widgets.dependency} /* PBXTargetDependency */ = {
\t\t\tisa = PBXTargetDependency;
\t\t\ttarget = ${widgets.target} /* SuperfocusWidgets */;
\t\t\ttargetProxy = ${widgets.proxy} /* PBXContainerItemProxy */;
\t\t};
\t\t${share.dependency} /* PBXTargetDependency */ = {
\t\t\tisa = PBXTargetDependency;
\t\t\ttarget = ${share.target} /* SuperfocusShare */;
\t\t\ttargetProxy = ${share.proxy} /* PBXContainerItemProxy */;
\t\t};
/* End PBXTargetDependency section */

`;
pbxproj = insertBefore(pbxproj, '/* Begin PBXVariantGroup section */', newSections);

pbxproj = pbxproj.replaceAll(
  `\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tINFOPLIST_FILE = App/Info.plist;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 16.0;`,
  `\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tINFOPLIST_FILE = App/Info.plist;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;`,
);
pbxproj = pbxproj.replaceAll('IPHONEOS_DEPLOYMENT_TARGET = 16.0;', 'IPHONEOS_DEPLOYMENT_TARGET = 17.0;');
pbxproj = pbxproj.replaceAll(
  /\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g,
  '\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = me.superfocus.clone;',
);

function targetConfig(idValue, name, settings) {
  return `\t\t${idValue} /* ${name} */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
${settings}
\t\t\t};
\t\t\tname = ${name};
\t\t};`;
}

const widgetSettings = (debug) => `\t\t\t\tAPPLICATION_EXTENSION_API_ONLY = YES;
\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/SuperfocusWidgets/SuperfocusWidgets.entitlements;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tGENERATE_INFOPLIST_FILE = NO;
\t\t\t\tINFOPLIST_FILE = App/SuperfocusWidgets/Info.plist;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;
\t\t\t\tLD_RUNPATH_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"@executable_path/Frameworks",
\t\t\t\t\t"@executable_path/../../Frameworks",
\t\t\t\t);
\t\t\t\tMARKETING_VERSION = 1.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = me.superfocus.clone.widgets;
\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";
\t\t\t\tSKIP_INSTALL = YES;
\t\t\t\tSWIFT_ACTIVE_COMPILATION_CONDITIONS = ${debug ? 'DEBUG' : '""'};
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t\tTARGETED_DEVICE_FAMILY = "1,2";`;

const shareSettings = (debug) => `\t\t\t\tAPPLICATION_EXTENSION_API_ONLY = YES;
\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/SuperfocusShare/SuperfocusShare.entitlements;
\t\t\t\tCODE_SIGN_STYLE = Automatic;
\t\t\t\tCURRENT_PROJECT_VERSION = 1;
\t\t\t\tGENERATE_INFOPLIST_FILE = NO;
\t\t\t\tINFOPLIST_FILE = App/SuperfocusShare/Info.plist;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;
\t\t\t\tLD_RUNPATH_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"@executable_path/Frameworks",
\t\t\t\t\t"@executable_path/../../Frameworks",
\t\t\t\t);
\t\t\t\tMARKETING_VERSION = 1.0;
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = me.superfocus.clone.share;
\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";
\t\t\t\tSKIP_INSTALL = YES;
\t\t\t\tSWIFT_ACTIVE_COMPILATION_CONDITIONS = ${debug ? 'DEBUG' : '""'};
\t\t\t\tSWIFT_VERSION = 5.0;
\t\t\t\tTARGETED_DEVICE_FAMILY = "1,2";`;

const newConfigs = [
  targetConfig(widgets.debug, 'Debug', widgetSettings(true)),
  targetConfig(widgets.release, 'Release', widgetSettings(false)),
  targetConfig(share.debug, 'Debug', shareSettings(true)),
  targetConfig(share.release, 'Release', shareSettings(false)),
].join('\n');
pbxproj = insertBeforeSectionEnd(pbxproj, 'XCBuildConfiguration', newConfigs);

const newConfigLists = `\t\t${widgets.configList} /* Build configuration list for PBXNativeTarget "SuperfocusWidgets" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t${widgets.debug} /* Debug */,
\t\t\t\t${widgets.release} /* Release */,
\t\t\t);
\t\t\tdefaultConfigurationIsVisible = 0;
\t\t\tdefaultConfigurationName = Release;
\t\t};
\t\t${share.configList} /* Build configuration list for PBXNativeTarget "SuperfocusShare" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t${share.debug} /* Debug */,
\t\t\t\t${share.release} /* Release */,
\t\t\t);
\t\t\tdefaultConfigurationIsVisible = 0;
\t\t\tdefaultConfigurationName = Release;
\t\t};`;
pbxproj = insertBeforeSectionEnd(pbxproj, 'XCConfigurationList', newConfigLists);

pbxproj = insertBeforeSectionEnd(
  pbxproj,
  'XCLocalSwiftPackageReference',
  `\t\t${kitPkg} /* XCLocalSwiftPackageReference "SuperfocusKit" */ = {
\t\t\tisa = XCLocalSwiftPackageReference;
\t\t\trelativePath = SuperfocusKit;
\t\t};`,
);

const kitDeps = [
  [kitDepApp, 'app'],
  [kitDepWidgets, 'widgets'],
  [kitDepShare, 'share'],
]
  .map(([depId]) => `\t\t${depId} /* SuperfocusKit */ = {
\t\t\tisa = XCSwiftPackageProductDependency;
\t\t\tpackage = ${kitPkg} /* XCLocalSwiftPackageReference "SuperfocusKit" */;
\t\t\tproductName = SuperfocusKit;
\t\t};`)
  .join('\n');
pbxproj = insertBeforeSectionEnd(pbxproj, 'XCSwiftPackageProductDependency', kitDeps);

await writeFile(pbxprojPath, pbxproj);
console.log('Applied Superfocus iOS native overlay to apps/mobile/ios.');
