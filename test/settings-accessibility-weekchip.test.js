import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import path from 'node:path';

test('Settings week selector meets 44px minimum touch target', () => {
  const html = readFileSync(path.resolve(path.dirname(import.meta.url.replace('file://','')), '../public/index.html'), 'utf8');
  const css = readFileSync(path.resolve(path.dirname(import.meta.url.replace('file://','')), '../public/design-forged.css'), 'utf8');
  // Find id="weekChip" in HTML to ensure it exists
  assert.match(html, /id="weekChip"/, 'weekChip button is present in the DOM');

  // Check that the CSS sets min-height and height to at least 44px
  // Parse the #weekChip selector, checking for min-height at least 44px and height at least 44px
  const weekChipBlock = css.match(/#weekChip\s*{([^}]*)}/);
  assert(weekChipBlock, 'CSS for #weekChip exists');
  const rules = weekChipBlock[1];
  // Look for min-height and height values (allow px or rem, accept 44 or above)
  assert.match(rules, /min-height\s*:\s*44px/, 'min-height is at least 44px');
  assert.match(rules, /height\s*:\s*44px/, 'height is at least 44px');
});
