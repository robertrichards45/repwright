#!/usr/bin/env node
/* BeyondRep Natural Language Architecture compliance scanner (owner decision 2026-12-20).
 * Policy: docs/NATURAL_LANGUAGE_ARCHITECTURE.md. Ordinary user requests are understood by the AI and executed through
 * registered, validated application tools. New hardcoded phrase recognition as the way to understand a request is
 * prohibited. This scanner parses the scoped source files (acorn syntax tree, not text search) and flags:
 *   regex     regular expressions whose source matches conversational sentence structure (word phrases, word alternations)
 *   phrases   array literals of three or more lowercase multi-word phrases (utterance lists, synonym lists)
 *   compare   exact comparisons / includes / startsWith against a lowercase sentence of three or more words
 * Existing code is recorded in legacy-baseline.json (fingerprint -> count per file) so enforcement starts now without
 * removing working features. A new finding, or another copy of a legacy one, fails. Editing a legacy pattern changes its
 * fingerprint, so expanding legacy code fails too. Approved deterministic uses (wake phrase, numbers, dates, units,
 * security, offline controls) go in exceptions.json with a category and justification, which CI accepts only with the
 * owner's approval label. CI runs the base branch's copy of this scanner and policy, so a change can't weaken its own check.
 *
 * Usage:
 *   node tools/nl-architecture/check.cjs                     scan; exit 1 on violations
 *   node tools/nl-architecture/check.cjs --json              machine-readable findings
 *   node tools/nl-architecture/check.cjs --inventory         legacy inventory summary (counts per file and rule)
 *   node tools/nl-architecture/check.cjs --shrink-baseline   drop baseline entries no longer in the code (never adds)
 *   node tools/nl-architecture/check.cjs --guard BASE_DIR    tamper check: compare protected files against BASE_DIR copies
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const acorn = require("./vendor/acorn.js");

const HERE = __dirname;
const ROOT = process.env.NL_ROOT ? path.resolve(process.env.NL_ROOT) : path.resolve(HERE, "../..");
const DATA = process.env.NL_DATA ? path.resolve(process.env.NL_DATA) : HERE;
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const POLICY = readJson(path.join(DATA, "policy.json"), null);
if (!POLICY) { console.error("nl-architecture: policy.json missing or unreadable"); process.exit(2); }

// Words that legitimately appear in deterministic extraction (dates, numbers, units, timer and set vocabulary). A regex
// built only from these is extraction, not conversational routing.
const EXTRACTION = new Set([
  "sunday","monday","tuesday","wednesday","thursday","friday","saturday","sun","mon","tue","tues","wed","thu","thur","thurs","fri","sat",
  "day","days","week","weeks","month","months","year","years","today","tomorrow","yesterday","tonight","now","am","pm",
  "january","february","march","april","may","june","july","august","september","october","november","december",
  "jan","feb","mar","apr","jun","jul","aug","sep","sept","oct","nov","dec",
  "min","mins","minute","minutes","sec","secs","second","seconds","hr","hrs","hour","hours","ms",
  "lb","lbs","pound","pounds","kg","kgs","kilo","kilos","kilogram","kilograms","oz","ounce","ounces","g","gram","grams",
  "mi","mile","miles","km","kilometer","kilometers","kilometre","kilometres","meter","meters","metre","metres","yd","yard","yards","ft","feet","inch","inches","cm",
  "cal","kcal","calorie","calories","rpe","rir","bpm","rep","reps","set","sets","x","st","nd","rd","th",
  "one","two","three","four","five","six","seven","eight","nine","ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen",
  "seventeen","eighteen","nineteen","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety","hundred","half","quarter","a","an",
  "first","second","third","fourth","fifth","sixth","last","https","http","www","com","png","jpg","jpeg","webp","svg","pdf","json","csv","js","css","html",
]);

function regexWords(src) {
  // Word continuations in optional groups ("wed(?:nes)?day", "sat(?:ur)?") belong to the word before them.
  let folded = String(src), prev;
  do { prev = folded; folded = folded.replace(/([A-Za-z])\(\?:[a-z?|]{1,8}\)\??/g, "$1"); } while (folded !== prev);
  const cleaned = folded
    .replace(/\\[pP]\{[^}]*\}/g, " ").replace(/\\u\{?[0-9a-fA-F]+\}?|\\x[0-9a-fA-F]{2}|\\c[A-Za-z]/g, " ")
    .replace(/\\[bBsSdDwWnrtfv0]/g, " ").replace(/\[(?:\\.|[^\]\\])*\]/g, " ").replace(/\\./g, " ").replace(/\(\?<[a-z]\w*>/gi, " ");
  return (cleaned.match(/[A-Za-z]{2,}/g) || []).map(w => w.toLowerCase());
}
// Conversational structure: content words (not extraction vocabulary) joined as phrases, or alternatives between words.
function conversationalRegex(src) {
  const content = regexWords(src).filter(w => !EXTRACTION.has(w));
  if (content.length < POLICY.thresholds.regexContentWords) return false;
  const phrase = /[A-Za-z]{2,}(?:\)?\??)(?: |\\s[+*?]?(?:\{\d+,?\d*\})?)(?:\(\?:)?[A-Za-z]{2,}/.test(src);
  const alternatives = (String(src).match(/(?:^|[|(:])[A-Za-z]{3,}(?=[|)])/g) || []).length;
  return phrase || alternatives >= POLICY.thresholds.regexAlternatives;
}
const sentenceWords = s => String(s).trim().split(/\s+/).filter(Boolean);
const lowercaseSentence = (s, min) => typeof s === "string" && /^[a-z][a-z'’ -]*$/.test(s.trim()) && sentenceWords(s).length >= min;

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === "string") walk(c, visit, node); }
    else if (v && typeof v.type === "string") walk(v, visit, node);
  }
}
const sha = s => crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);
function staticString(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis.map(q => q.value.cooked ?? q.value.raw).join("\u0000");
  return null;
}

function scanSource(code, file) {
  let ast;
  try { ast = acorn.parse(code, {ecmaVersion:"latest", sourceType:"script", locations:true, allowHashBang:true, allowReturnOutsideFunction:true}); }
  catch { try { ast = acorn.parse(code, {ecmaVersion:"latest", sourceType:"module", locations:true, allowHashBang:true}); }
  catch (e) { return [{file, rule:"parse", line:e.loc?.line || 0, fingerprint:"parse:error", excerpt:String(e.message).slice(0, 120)}]; } }
  const findings = [];
  const add = (rule, node, key, excerpt) => findings.push({file, rule, line:node.loc.start.line, fingerprint:`${rule}:${sha(key)}`, excerpt:String(excerpt).slice(0, 160)});
  walk(ast, (node, parent) => {
    if (node.type === "Literal" && node.regex) {
      if (conversationalRegex(node.regex.pattern)) add("regex", node, `${node.regex.pattern}/${node.regex.flags}`, `/${node.regex.pattern}/${node.regex.flags}`);
    } else if ((node.type === "NewExpression" || node.type === "CallExpression") && node.callee?.type === "Identifier" && node.callee.name === "RegExp") {
      const src = staticString(node.arguments[0]);
      if (src != null && conversationalRegex(src.replace(/\u0000/g, " "))) add("regex", node, `new:${src}`, `new RegExp(${src.replace(/\u0000/g, "${…}")})`);
    } else if (node.type === "ArrayExpression") {
      const phrases = node.elements.filter(e => e?.type === "Literal" && lowercaseSentence(e.value, 2));
      if (phrases.length >= POLICY.thresholds.phraseListSize) add("phrases", node, phrases.map(e => e.value).join("|"), `[${phrases.slice(0, 3).map(e => JSON.stringify(e.value)).join(", ")}${phrases.length > 3 ? ", …" : ""}]`);
    } else if (node.type === "BinaryExpression" && ["===", "==", "!==", "!="].includes(node.operator)) {
      for (const side of [node.left, node.right]) if (side?.type === "Literal" && lowercaseSentence(side.value, POLICY.thresholds.compareWords))
        add("compare", node, `eq:${side.value}`, `${node.operator} ${JSON.stringify(side.value)}`);
    } else if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" && !node.callee.computed &&
        ["includes", "startsWith", "endsWith", "indexOf"].includes(node.callee.property?.name)) {
      const arg = node.arguments[0];
      if (arg?.type === "Literal" && lowercaseSentence(arg.value, POLICY.thresholds.compareWords))
        add("compare", node, `${node.callee.property.name}:${arg.value}`, `.${node.callee.property.name}(${JSON.stringify(arg.value)})`);
    }
  });
  return findings;
}

function scopedFiles() {
  const out = new Set();
  for (const entry of POLICY.scope) {
    if (entry.endsWith("/*.js")) {
      const dir = path.join(ROOT, entry.slice(0, -5));
      if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (f.endsWith(".js")) out.add(path.posix.join(entry.slice(0, -5), f));
    } else if (entry.includes("*")) {
      const dir = path.posix.dirname(entry), re = new RegExp("^" + path.posix.basename(entry).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
      const abs = path.join(ROOT, dir);
      if (fs.existsSync(abs)) for (const f of fs.readdirSync(abs)) if (re.test(f)) out.add(path.posix.join(dir, f));
    } else if (fs.existsSync(path.join(ROOT, entry))) out.add(entry);
  }
  for (const ex of POLICY.excludeFiles || []) out.delete(ex);
  return [...out].sort();
}

function scanAll() {
  const findings = [];
  for (const file of scopedFiles()) findings.push(...scanSource(fs.readFileSync(path.join(ROOT, file), "utf8"), file));
  return findings;
}
function countBy(findings) {
  const map = {};
  for (const f of findings) { (map[f.file] ||= {}); map[f.file][f.fingerprint] = (map[f.file][f.fingerprint] || 0) + 1; }
  return map;
}
function allowance(baseline, exceptions) {
  const allowed = JSON.parse(JSON.stringify(baseline.files || {}));
  for (const e of exceptions.entries || []) { (allowed[e.file] ||= {}); allowed[e.file][e.fingerprint] = (allowed[e.file][e.fingerprint] || 0) + (e.count || 1); }
  return allowed;
}
function violations(findings, baseline, exceptions) {
  const allowed = allowance(baseline, exceptions), seen = {}, out = [];
  for (const f of findings) {
    const key = `${f.file}\u0000${f.fingerprint}`;
    seen[key] = (seen[key] || 0) + 1;
    if (f.rule === "parse" || seen[key] > ((allowed[f.file] || {})[f.fingerprint] || 0)) out.push(f);
  }
  return out;
}

// Tamper guard: protected files may only change with the owner's approval; the baseline may only shrink; exceptions may
// only grow with approval. baseDir holds the base branch's copies of tools/nl-architecture and the workflow.
function guard(baseDir, approved) {
  const problems = [];
  const protectedFiles = POLICY.protected || [];
  for (const rel of protectedFiles) {
    const a = path.join(baseDir, rel), b = path.join(ROOT, rel);
    if (!fs.existsSync(a)) continue; // new in this change (first introduction)
    const before = fs.readFileSync(a, "utf8"), after = fs.existsSync(b) ? fs.readFileSync(b, "utf8") : null;
    if (rel.endsWith("legacy-baseline.json")) {
      const was = JSON.parse(before).files || {}, now = after ? JSON.parse(after).files || {} : {};
      for (const [file, prints] of Object.entries(now)) for (const [fp, n] of Object.entries(prints))
        if (n > ((was[file] || {})[fp] || 0)) problems.push(`legacy baseline grew: ${file} ${fp} (${(was[file] || {})[fp] || 0} → ${n}). The baseline may only shrink.`);
      continue;
    }
    if (rel.endsWith("exceptions.json")) {
      const was = new Set((JSON.parse(before).entries || []).map(e => `${e.file}\u0000${e.fingerprint}\u0000${e.count || 1}`));
      const added = (after ? JSON.parse(after).entries || [] : []).filter(e => !was.has(`${e.file}\u0000${e.fingerprint}\u0000${e.count || 1}`));
      for (const e of added) {
        if (!approved) problems.push(`new exception needs the owner's approval label: ${e.file} ${e.fingerprint}`);
        if (!e.category || !(POLICY.exceptionCategories || []).includes(e.category) || !e.justification) problems.push(`exception without an approved category and justification: ${e.file} ${e.fingerprint}`);
      }
      continue;
    }
    if (after !== before && !approved) problems.push(`${rel} is protected; changing it needs the owner's approval label (${POLICY.approvalLabel}).`);
    if (after === null && !approved) problems.push(`${rel} was deleted; enforcement files can't be removed without the owner's approval.`);
  }
  return problems;
}

function main(argv) {
  const baseline = readJson(path.join(DATA, "legacy-baseline.json"), {files:{}});
  const exceptions = readJson(path.join(DATA, "exceptions.json"), {entries:[]});
  if (argv.includes("--guard")) {
    const baseDir = argv[argv.indexOf("--guard") + 1];
    const problems = guard(path.resolve(baseDir), process.env.NL_OWNER_APPROVED === "1");
    for (const p of problems) console.log(`::error title=Natural language architecture::${p}`);
    console.log(problems.length ? `nl-architecture guard: ${problems.length} problem(s)` : "nl-architecture guard: protected files intact");
    return problems.length ? 1 : 0;
  }
  const findings = scanAll();
  if (argv.includes("--inventory")) {
    const by = {};
    for (const f of findings) { (by[f.file] ||= {regex:0, phrases:0, compare:0, parse:0}); by[f.file][f.rule]++; }
    const total = findings.length;
    console.log(JSON.stringify({total, files:Object.keys(by).length, byFile:by}, null, 2));
    return 0;
  }
  if (argv.includes("--shrink-baseline")) {
    const now = countBy(findings), next = {};
    for (const [file, prints] of Object.entries(baseline.files || {})) for (const [fp, n] of Object.entries(prints)) {
      const keep = Math.min(n, (now[file] || {})[fp] || 0);
      if (keep) (next[file] ||= {})[fp] = keep;
    }
    fs.writeFileSync(path.join(DATA, "legacy-baseline.json"), JSON.stringify({...baseline, files:next}, null, 1) + "\n");
    console.log("Baseline shrunk to what is still in the code.");
    return 0;
  }
  if (argv.includes("--init-baseline")) {
    // Owner-run only: records today's legacy code. CI rejects any growth of the baseline (--guard).
    fs.writeFileSync(path.join(DATA, "legacy-baseline.json"), JSON.stringify({recorded:new Date().toISOString().slice(0, 10),
      note:"Legacy phrase-dependent code at the time enforcement started. May only shrink as it migrates to AI tools.", files:countBy(findings)}, null, 1) + "\n");
    console.log(`Recorded ${findings.length} legacy findings.`);
    return 0;
  }
  const bad = violations(findings, baseline, exceptions);
  if (argv.includes("--json")) { console.log(JSON.stringify({violations:bad, total:findings.length}, null, 2)); return bad.length ? 1 : 0; }
  for (const v of bad) console.log(`::error file=${v.file},line=${v.line},title=Phrase-dependent conversational routing (${v.rule})::${v.excerpt} — understand requests through the AI and a registered tool instead (docs/NATURAL_LANGUAGE_ARCHITECTURE.md).`);
  console.log(bad.length ? `nl-architecture: ${bad.length} new phrase-dependent pattern(s). See docs/NATURAL_LANGUAGE_ARCHITECTURE.md.`
    : `nl-architecture: compliant (${findings.length} legacy findings, none new).`);
  return bad.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = {scanSource, conversationalRegex, violations, guard, countBy, scopedFiles};
