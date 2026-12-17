'use strict';

// Explicit development-only project generator; not called by Expo or release CI.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const xcode = require('xcode');

const appID = 'com.robert.repwright';
const widgetID = appID + '.workout-widget';
const widget = 'BeyondRepWorkoutWidget';
const folder = widget;
const source = widget + '.swift';
const plist = 'Info.plist';
const product = widget + '.appex';
const embedName = 'Embed BeyondRep Workout Widget';
const q = s => '"' + s + '"';
const unquote = s => String(s ?? '').replace(/^"|"$/g, '');
const entries = section => Object.entries(section ?? {}).filter(([k]) => !k.endsWith('_comment'));

function configurations(project, target) {
  const objects = project.hash.project.objects;
  const list = objects.XCConfigurationList[target.buildConfigurationList];
  assert.ok(list?.buildConfigurations?.length, 'Missing build configurations');
  return new Map(list.buildConfigurations.map(({ value }) => {
    const cfg = objects.XCBuildConfiguration[value];
    assert.ok(cfg?.buildSettings, 'Incomplete build configuration');
    return [unquote(cfg.name), cfg.buildSettings];
  }));
}

function verify(project, widgetTarget, host, settings) {
  const objects = project.hash.project.objects;
  const target = widgetTarget.pbxNativeTarget;
  assert.equal(unquote(target.productType), 'com.apple.product-type.app-extension');
  assert.equal(unquote(objects.PBXFileReference[target.productReference]?.path), product);
  const copies = host.buildPhases.map(({ value }) => objects.PBXCopyFilesBuildPhase?.[value]).filter(Boolean);
  const placements = copies.flatMap(phase => phase.files
    .filter(({ value }) => objects.PBXBuildFile[value]?.fileRef === target.productReference)
    .map(file => [phase, file]));
  assert.equal(placements.length, 1, 'Expected precisely one embedded widget product');
  const [[embed, file]] = placements;
  assert.equal(unquote(embed.name), embedName);
  assert.equal(Number(embed.dstSubfolderSpec), 13, 'The widget must embed in PlugIns');
  assert.deepEqual(objects.PBXBuildFile[file.value]?.settings?.ATTRIBUTES?.map(unquote), ['RemoveHeadersOnCopy']);
  assert.equal(host.dependencies.filter(({ value }) =>
    objects.PBXTargetDependency?.[value]?.target === widgetTarget.uuid).length, 1);
  const code = target.buildPhases.map(({ value }) => objects.PBXSourcesBuildPhase?.[value]).filter(Boolean);
  assert.equal(code.length, 1);
  assert.equal(code[0].files.length, 1);
  const sourceRef = objects.PBXBuildFile[code[0].files[0].value].fileRef;
  assert.equal(unquote(objects.PBXFileReference[sourceRef]?.path), source);
  assert.equal(entries(objects.PBXGroup).filter(([, group]) =>
    unquote(group.path) === folder && group.children.some(({ value }) => value === sourceRef)).length, 1);
  for (const [name, actual] of configurations(project, target)) {
    const expected = settings.get(name);
    assert.ok(expected, 'Unexpected widget build configuration');
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(unquote(actual[key]), value, 'Unexpected widget build setting: ' + key);
    }
    assert.ok(!actual.CODE_SIGN_ENTITLEMENTS && !actual.PROVISIONING_PROFILE_SPECIFIER,
      'Do not copy host entitlement or provisioning settings into widget');
  }
}

function generate(project, config) {
  assert.equal(config.ios.bundleIdentifier, appID);
  assert.match(config.ios.buildNumber, /^\d+(?:\.\d+){0,2}$/);
  assert.match(config.version, /^\d+(?:\.\d+){0,2}$/);
  const first = project.getFirstTarget();
  const host = first.firstTarget;
  const projectObject = project.getFirstProject().firstProject;
  const objects = project.hash.project.objects;
  const applications = entries(objects.PBXNativeTarget)
    .filter(([, target]) => unquote(target.productType) === 'com.apple.product-type.application');
  assert.equal(applications.length, 1, 'Expected a single iOS application target');
  assert.equal(applications[0][0], first.uuid, 'The app must be the first project target');
  const hostConfigs = configurations(project, host);
  assert.deepEqual([...hostConfigs.keys()].sort(), ['Debug', 'Release']);
  const projectConfigs = configurations(project, projectObject);
  const settings = new Map([...hostConfigs].map(([name, hostSettings]) => {
    assert.equal(unquote(hostSettings.PRODUCT_BUNDLE_IDENTIFIER), appID);
    const minimum = unquote(hostSettings.IPHONEOS_DEPLOYMENT_TARGET ?? projectConfigs.get(name)?.IPHONEOS_DEPLOYMENT_TARGET);
    assert.match(minimum, /^\d+\.\d+(?:\.\d+)?$/);
    assert.ok(Number(minimum.split('.')[0]) >= 15, 'Unsupported iOS widget deployment target');
    return [name, {
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      CODE_SIGN_STYLE: 'Automatic',
      CURRENT_PROJECT_VERSION: config.ios.buildNumber,
      GENERATE_INFOPLIST_FILE: 'NO',
      INFOPLIST_FILE: folder + '/' + plist,
      IPHONEOS_DEPLOYMENT_TARGET: minimum,
      MARKETING_VERSION: config.version,
      PRODUCT_BUNDLE_IDENTIFIER: widgetID,
      PRODUCT_NAME: widget,
      SDKROOT: 'iphoneos',
      SKIP_INSTALL: 'YES',
      SWIFT_VERSION: '5.0',
      TARGETED_DEVICE_FAMILY: '1'
    }];
  }));
  const existing = entries(objects.PBXNativeTarget).filter(([, t]) => unquote(t.name) === widget);
  if (existing.length) {
    assert.equal(existing.length, 1);
    verify(project, { uuid: existing[0][0], pbxNativeTarget: existing[0][1] }, host, settings);
    return false;
  }
  assert.ok(!entries(objects.PBXCopyFilesBuildPhase).some(([, p]) => unquote(p.name) === 'Copy Files'),
    'Ambiguous Copy Files phase; inspect before embedding a widget');
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  const target = project.addTarget(widget, 'app_extension', folder, widgetID);
  const refs = entries(objects.PBXCopyFilesBuildPhase).filter(([, p]) => unquote(p.name) === 'Copy Files');
  assert.equal(refs.length, 1, 'Expected own copy phase');
  const [embedID, embed] = refs[0];
  const hostPhase = host.buildPhases.find(p => p.value === embedID);
  assert.ok(hostPhase, 'Widget copy phase belongs on the host');
  embed.name = q(embedName);
  hostPhase.comment = embedName;
  objects.PBXCopyFilesBuildPhase[embedID + '_comment'] = embedName;
  assert.equal(embed.files.length, 1);
  objects.PBXBuildFile[embed.files[0].value].settings = { ATTRIBUTES: ['RemoveHeadersOnCopy'] };
  project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
  project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
  project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
  const group = project.addPbxGroup([], widget, folder);
  project.addToPbxGroup(group.uuid, projectObject.mainGroup);
  assert.ok(project.addSourceFile(source, { target: target.uuid }, group.uuid));
  assert.ok(project.addFile(plist, group.uuid));
  for (const [name, buildSettings] of configurations(project, target.pbxNativeTarget)) {
    for (const [key, value] of Object.entries(settings.get(name))) buildSettings[key] = q(value);
  }
  verify(project, target, host, settings);
  return true;
}

function main(projectPath, configPath = path.resolve(__dirname, '../app.json')) {
  const config = JSON.parse(fs.readFileSync(configPath)).expo;
  const resolved = path.resolve(projectPath);
  assert.equal(path.basename(resolved), 'project.pbxproj');
  assert.equal(path.extname(path.dirname(resolved)), '.xcodeproj');
  const p = xcode.project(resolved).parseSync();
  const changed = generate(p, config);
  const dst = path.resolve(path.dirname(resolved), '..', folder);
  const files = [source, plist].map(name => ({
    path: path.join(dst, name), data: fs.readFileSync(path.join(__dirname, name))
  }));
  if (fs.existsSync(dst)) assert.ok(fs.lstatSync(dst).isDirectory(), 'Not a local widget directory');
  for (const file of files) {
    if (fs.existsSync(file.path)) assert.ok(fs.lstatSync(file.path).isFile() &&
      fs.readFileSync(file.path).equals(file.data), 'Conflicting widget source: ' + file.path);
  }
  fs.mkdirSync(dst, { recursive: true });
  for (const file of files) if (!fs.existsSync(file.path)) fs.writeFileSync(file.path, file.data, { flag: 'wx' });
  if (changed) {
    const tmp = resolved + '.widget-new';
    fs.writeFileSync(tmp, p.writeSync(), { flag: 'wx' });
    try {
      assert.equal(generate(xcode.project(tmp).parseSync(), config), false,
        'Written Xcode project failed its idempotence check');
      fs.renameSync(tmp, resolved);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }
  return changed;
}

if (require.main === module) {
  assert.ok(process.argv.length === 3 || process.argv.length === 4,
    'Usage: node widget-source/embed-workout-widget.cjs path/to/project.pbxproj [build-time app.json]');
  console.log(main(process.argv[2], process.argv[3]) ? 'Embedded workout widget project target' : 'Existing workout widget target verified');
}
module.exports = { generate, main };
