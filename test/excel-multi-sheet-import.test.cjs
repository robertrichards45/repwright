"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const RWPlanWorkbook = require("../public/plan-workbook.js");
const RWPlanImport = require("../public/plan-import.js");
const RWCoachActions = require("../public/coach-actions.js");

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, content, deflate = true } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function colName(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function escXml(v) {
  return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function buildXlsx(sheets) {
  const entries = [
    {
      name: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
    },
  ];

  sheets.forEach((s, sIdx) => {
    const rowsXml = s.rows.map((row, rIdx) => {
      const cellsXml = row.map((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === "") return "";
        const ref = `${colName(cIdx)}${rIdx + 1}`;
        if (typeof cell === "object" && cell.formula) {
          return `<c r="${ref}"><f>${escXml(cell.formula)}</f><v>${escXml(cell.cached)}</v></c>`;
        }
        if (typeof cell === "number") {
          return `<c r="${ref}" t="n"><v>${cell}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t>${escXml(cell)}</t></is></c>`;
      }).join("");
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    }).join("");
    entries.push({
      name: `xl/worksheets/sheet${sIdx + 1}.xml`,
      content: `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    });
  });

  return buildZip(entries);
}

const LIB = [
  { id: "bench", n: "Barbell bench press", kind: "strength" },
  { id: "squat", n: "Back squat", kind: "strength" },
  { id: "row", n: "Barbell row", kind: "strength" },
  { id: "bike", n: "Stationary bike", kind: "cardio" },
  { id: "carry", n: "Suitcase carry", kind: "strength" },
];
const resolve = name => {
  const f = LIB.find(x => x.n.toLowerCase() === String(name || "").trim().toLowerCase());
  return f ? { id: f.id, name: f.n, kind: f.kind } : null;
};

test("single-sheet .xlsx with varied headings and cached formula values parses cleanly", async () => {
  const buf = buildXlsx([{
    name: "Hypertrophy",
    rows: [
      ["Spring Strength Block"],
      ["Day", "Focus", "Movement", "Working Sets", "Rep Range", "Rest (s)", "Weight", "Coaching Cues"],
      ["Monday", "Upper", "Barbell bench press", 3, "8-10", 90, { formula: "B2*1.05", cached: "185" }, "Pause 1s"],
      ["Wednesday", "Conditioning", "Stationary bike", 1, "20 min", 0, "", "Zone 2"],
    ],
  }]);
  const wb = await RWPlanWorkbook.extractWorkbook(buf);
  assert.equal(wb.sheets.length, 1);
  const plan = RWPlanImport.parseWorkbook(wb.sheets, resolve);
  assert.equal(plan.weeksTotal, 1);
  assert.equal(plan.rowCount, 2);
  assert.equal(plan.blocks[0].days[0].items[0].load, "185");
  assert.equal(plan.blocks[0].days[1].items[0].kind, "cardio");
  assert.equal(plan.blocks[0].days[1].items[0].reps, "20 min");
});

test("4-week multi-sheet .xlsx with deload tab, supersets, missing cols, unsupported exercise, and Coach edit", async () => {
  const buf = buildXlsx([
    { name: "Overview", rows: [["Coach Notes"], ["4 week strength progression"]] },
    {
      name: "Week 1",
      rows: [
        ["Weekday", "Workout", "Exercise", "Sets", "Reps", "Rest", "Load", "Superset"],
        ["Monday", "Upper", "Barbell bench press", 4, "6-8", 120, "185 lb", "A1"],
        ["Monday", "Upper", "Barbell row", 4, "8-10", 90, "155 lb", "A2"],
      ],
    },
    {
      name: "Week 2",
      rows: [
        ["Weekday", "Workout", "Exercise", "Sets", "Reps", "Rest", "Load"],
        ["Monday", "Upper", "Barbell bench press", 4, "6-8", 120, "190 lb"],
        ["Tuesday", "Lower", "Back squat", 4, "5", 150, "245 lb"],
        ["Tuesday", "Lower", "Bulgarian chain press", "", "", "", "45 lb"],
      ],
    },
    {
      name: "Week 3",
      rows: [
        ["Weekday", "Workout", "Exercise", "Sets", "Reps", "Rest", "Load"],
        ["Monday", "Upper", "Barbell bench press", 4, "6-8", 120, "195 lb"],
      ],
    },
    {
      name: "Week 4 - Deload",
      rows: [
        ["Weekday", "Workout", "Exercise", "Sets", "Reps"],
        ["Monday", "Deload Upper", "Barbell bench press", 2, "8"],
      ],
    },
  ]);

  const wb = await RWPlanWorkbook.extractWorkbook(buf);
  assert.equal(wb.sheets.length, 5);
  const plan = RWPlanImport.parseWorkbook(wb.sheets, resolve);
  assert.equal(plan.weeksTotal, 4);
  assert.equal(plan.sheetsProcessed, 4);
  assert.ok(plan.warnings.some(w => w.includes('Skipped worksheet "Overview"')));
  assert.ok(plan.unmappedExercises.includes("Bulgarian chain press"));
  assert.ok(plan.ambiguities.some(a => a.includes("Bulgarian chain press")));
  assert.ok(plan.blocks.some(b => /Deload/i.test(b.name)));
  assert.match(plan.blocks[0].days[0].items[0].note, /Superset A1/);

  // Authoritative program representation & Coach edit compatibility on Week 2
  const prog = { id: "imp-4wk", name: "4-Week Excel", weeksTotal: plan.weeksTotal, source: "Imported from Excel workbook", blocks: plan.blocks };
  const editRes = RWCoachActions.applyOperations(
    prog,
    { scope: "week", week: 2, operations: [{ op: "prescribe", exercise: "Barbell bench press", load: "195 lb" }] },
    { currentWeek: 2, week: 2, dow: null, units: "lb" },
    LIB
  );
  assert.equal(editRes.rejected.length, 0);
  const wk2Bench = editRes.next.blocks.find(b => b.weeks.includes(2)).days[0].items.find(i => i.exId === "bench");
  assert.equal(wk2Bench.load, "195 lb");
});

test("8-week and 12-week multi-sheet .xlsx workbooks parse all weeks cleanly", async () => {
  const mk12 = Array.from({ length: 12 }, (_, i) => ({
    name: `Week ${i + 1}`,
    rows: [
      ["Day", "Exercise", "Sets", "Reps"],
      ["Monday", "Back squat", 3 + (i % 2), "5-8"],
    ],
  }));
  const wb12 = await RWPlanWorkbook.extractWorkbook(buildXlsx(mk12));
  const plan12 = RWPlanImport.parseWorkbook(wb12.sheets, resolve);
  assert.equal(plan12.weeksTotal, 12);
  assert.equal(plan12.sheetsProcessed, 12);

  const wb8 = await RWPlanWorkbook.extractWorkbook(buildXlsx([
    { name: "Weeks 1-4", rows: [["Day", "Exercise", "Sets", "Reps"], ["Monday", "Back squat", 4, "8"]] },
    { name: "Weeks 5-8", rows: [["Day", "Exercise", "Sets", "Reps"], ["Monday", "Back squat", 5, "5"]] },
  ]));
  const plan8 = RWPlanImport.parseWorkbook(wb8.sheets, resolve);
  assert.equal(plan8.weeksTotal, 8);
  assert.equal(plan8.blocks.length, 2);
});

test("corrupted .xlsx and macro-enabled .xlsx fail closed with explicit error", async () => {
  await assert.rejects(() => RWPlanWorkbook.extractWorkbook(Buffer.from("not-a-zip")), /workbook/i);
  const macroZip = buildZip([
    { name: "xl/vbaProject.bin", content: "macro" },
    { name: "[Content_Types].xml", content: "<Types/>" },
  ]);
  await assert.rejects(() => RWPlanWorkbook.extractWorkbook(macroZip), /macros/i);
});
