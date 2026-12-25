const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const htmlPath = path.resolve(__dirname, '../public/index.html');
const cssPath  = path.resolve(__dirname, '../public/design-forged.css');

// Useful selectors
const WEEK_CHIP_SELECTOR = '#weekChip';

test('weekChip touch target accessibility on mobile sizing', () => {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const css  = fs.readFileSync(cssPath, 'utf8');

  // 1. Must have a button with id="weekChip"
  assert.match(html, /<button[^>]*id=["']weekChip["'][^>]*>/i, 'Missing #weekChip button in header');

  // 2. Extract all relevant CSS for #weekChip or .chip (in case it is styled as chip)
  // We assume #weekChip may have a .chip class, but selector should match the element id directly or class.
  // Accept both #weekChip { ... } or .chip { ... } selectors in CSS (matching the element)
  const chipCssBlocks = [];

  // CSS blocks may be #weekChip { ... } or .chip { ... }
  const regex = /(#[\w-]+|\.[\w-]+)\s*{([^}]*)}/g;
  let m;
  while ((m = regex.exec(css)) !== null) {
    if (m[1] === '#weekChip' || m[1] === '.chip') {
      chipCssBlocks.push(m[2]);
    }
  }

  // For accessibility, there must explicitly be either min-width: 44px and min-height: 44px,
  // or width and height of at least 44px, set (not <44!) on any matching selector
  // (Apple and Google minimum accessible touch target)

  // Build a map of properties
  const properties = {};
  chipCssBlocks.forEach(block => {
    block.split(';').forEach(decl => {
      const [k, v] = decl.split(':').map(x => x && x.trim());
      if (k) properties[k] = v;
    });
  });

  // Acceptable if *either* min-width or width is >= 44px, likewise height
  function pxValue(prop) {
    if (/^\d+(\.\d+)?px$/.test(prop)) {
      return parseFloat(prop);
    }
    return NaN;
  }
  const width = properties['width'] && pxValue(properties['width']);
  const minWidth = properties['min-width'] && pxValue(properties['min-width']);
  const height = properties['height'] && pxValue(properties['height']);
  const minHeight = properties['min-height'] && pxValue(properties['min-height']);

  const meetsWidth = (width >= 44) || (minWidth >= 44);
  const meetsHeight = (height >= 44) || (minHeight >= 44);

  assert(
    meetsWidth && meetsHeight,
    'weekChip button does not supply a 44x44px minimum touch target via CSS (#weekChip or .chip)'
  );
});
