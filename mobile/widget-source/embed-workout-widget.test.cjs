'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const xcode = require('xcode');
const { main } = require('./embed-workout-widget.cjs');

const template = process.env.BEYONDREP_EXPO_IOS_TEMPLATE;
assert.ok(template, 'Set BEYONDREP_EXPO_IOS_TEMPLATE to the SDK-matched bare minimum project.pbxproj');
const original = fs.readFileSync(template, 'utf8');
assert.ok(original.includes('org.name.HelloWorld'));

function fixture(t, bundle = 'com.robert.repwright') {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'beyondrep-widget-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const projectDirectory = path.join(temp, 'BeyondRep.xcodeproj');
  fs.mkdirSync(projectDirectory);
  const projectPath = path.join(projectDirectory, 'project.pbxproj');
  fs.writeFileSync(projectPath, original.replaceAll('org.name.HelloWorld', bundle));
  return { projectPath, source: path.join(temp, 'BeyondRepWorkoutWidget', 'BeyondRepWorkoutWidget.swift') };
}

test('embeds the widget once in an Expo app; preserves the host identity and unrelated build phases', t => {
  const { projectPath, source } = fixture(t);
  const before = xcode.project(projectPath).parseSync().getFirstTarget().firstTarget;
  assert.equal(main(projectPath), true);
  const bytes = fs.readFileSync(projectPath);
  const parsed = xcode.project(projectPath).parseSync();
  const host = parsed.getFirstTarget().firstTarget;
  const objects = parsed.hash.project.objects;
  const widgetGroup = objects.PBXGroup[parsed.getFirstProject().firstProject.mainGroup].children
    .map(({ value }) => objects.PBXGroup[value])
    .filter(g => g?.path === 'BeyondRepWorkoutWidget');
  assert.equal(widgetGroup.length, 1);
  assert.deepEqual(host.buildPhases.slice(0, before.buildPhases.length), before.buildPhases);
  for (const key of ['productName', 'productReference', 'name', 'buildConfigurationList']) assert.equal(host[key], before[key]);
  assert.ok(fs.readFileSync(source).equals(fs.readFileSync(path.join(__dirname, 'BeyondRepWorkoutWidget.swift'))));
  assert.equal(main(projectPath), false);
  assert.ok(bytes.equals(fs.readFileSync(projectPath)));
});

test('rejects an unrelated iOS app without modifying it', t => {
  const { projectPath, source } = fixture(t, 'com.robert.other');
  const bytes = fs.readFileSync(projectPath);
  assert.throws(() => main(projectPath), /com\.robert\.repwright/);
  assert.ok(bytes.equals(fs.readFileSync(projectPath)));
  assert.equal(fs.existsSync(source), false);
});

test('rejects a preexisting widget source without overwriting it', t => {
  const { projectPath, source } = fixture(t);
  const bytes = fs.readFileSync(projectPath);
  fs.mkdirSync(path.dirname(source));
  fs.writeFileSync(source, '// another developer\n');
  assert.throws(() => main(projectPath), /Conflicting widget source/);
  assert.ok(bytes.equals(fs.readFileSync(projectPath)));
  assert.equal(fs.readFileSync(source, 'utf8'), '// another developer\n');
});

test('rejects a damaged existing embed phase instead of adding a second copy', t => {
  const { projectPath } = fixture(t);
  assert.equal(main(projectPath), true);
  const p = xcode.project(projectPath).parseSync();
  const obj = p.hash.project.objects.PBXCopyFilesBuildPhase;
  const phase = Object.values(obj).find(v => v?.name === '"Embed BeyondRep Workout Widget"');
  phase.dstSubfolderSpec = 16;
  const bytes = p.writeSync();
  fs.writeFileSync(projectPath, bytes);
  assert.throws(() => main(projectPath), /must embed in PlugIns/);
  assert.equal(fs.readFileSync(projectPath, 'utf8'), bytes);
});
