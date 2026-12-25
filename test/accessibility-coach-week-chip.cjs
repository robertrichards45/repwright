// Regression test: Week chip button should have minimum 44x44px and minimum width for accessibility
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');

test('coach week chip has sufficient touch target size', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf-8');
  // Find the weekChip button in HTML
  const match = html.match(/<button[^>]*id="weekChip"[^>]*>(.*?)<\/button>/);
  assert.ok(match, 'weekChip button not found in index.html');
  // Check for min-width and padding in design-forged.css
  const css = fs.readFileSync(path.join(__dirname, '../public/design-forged.css'), 'utf-8');
  const weekChipRule = css.match(/#weekChip\s*{[^}]*}/);
  assert.ok(weekChipRule, '#weekChip CSS rule not found');
  assert.match(weekChipRule[0], /min-height:\s*44px/);
  assert.match(weekChipRule[0], /height:\s*44px/);
  // The following assertion will fail on current code before the patch (must check new min-width rule)
  assert.match(weekChipRule[0], /min-width:\s*48px/);
});
