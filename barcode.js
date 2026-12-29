const cached = new Map();
const pending = new Map();
const DAY_MS = 24 * 60 * 60 * 1000;
// Physical limits for values listed per 100 g. A nutrient cannot weigh more
// than the food it is measured in, and nothing is more energy-dense than pure
// fat (about 9 kcal/g). Open Food Facts lists liquids per 100 ml, where dense
// syrups and honey legitimately carry more than 100 g of sugar.
const LIMITS = {
  solid: {energy:905, nutrient:101, macros:105},
  liquid: {energy:905, nutrient:150, macros:150},
};
const liquidServing = label => /\d\s*(?:ml|millilit(?:er|re)s?|cl|dl|l|lit(?:er|re)s?|fl\.?\s*oz)\b/i.test(label);
const barcodeValid = code => /^(?:\d{8}|\d{12,14})$/.test(code);

function productDetails(code, payload) {
  const p = payload?.product;
  const n = p?.nutriments;
  if (!p || !n || payload.status === 0) return null;
  const nutrition = {};
  const label = String(p.serving_size || "").trim();
  const leading = label.match(/^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:g|grams?)(?:\s*\(([^()]*)\))?$/i);
  const measure = label.match(/^([^()]+?)\s*\(\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:g|grams?)\s*\)$/i);
  const extra = leading?.[2] ?? measure?.[1] ?? "";
  const grams = /\b\d[\d.,]*\s*(?:g|grams?|mg|kg)\b|[×*]|\b\d\s*x\s*\d/i.test(extra) ? NaN : Number((leading?.[1] ?? measure?.[2])?.replace(",", "."));
  const validServing = Number.isFinite(grams) && grams >= 1 && grams <= 5000;
  const read = raw => {
    const text = typeof raw === "string" ? raw.trim() : "";
    const value = typeof raw === "number" ? raw
      : /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) ? Number(text) : NaN;
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  // Keep the API contract per 100 g. Prefer explicit serving values when
  // the package has an unambiguous gram weight; normalize exactly once.
  for (const [key, field] of Object.entries({cal:"energy-kcal", protein:"proteins", carbs:"carbohydrates", fat:"fat"})) {
    const serving = validServing ? read(n[field+"_serving"]) : undefined;
    const normalized = serving === undefined ? undefined : serving / grams * 100;
    const value = Number.isFinite(normalized) ? normalized : read(n[field+"_100g"]);
    if (value !== undefined) nutrition[key] = value;
  }
  // Crowd-sourced records occasionally carry kJ in the kcal field, a
  // per-package value in a per-100 g field, or a serving weight that does not
  // match its serving values. Those numbers are impossible, so they are
  // withheld (shown as not listed for the athlete to enter from the label)
  // instead of being presented as package facts.
  const limit = liquidServing(label) ? LIMITS.liquid : LIMITS.solid;
  const withheld = [];
  if (nutrition.cal > limit.energy) { delete nutrition.cal; withheld.push("cal"); }
  const macros = ["protein","carbs","fat"];
  for (const key of macros) if (nutrition[key] > limit.nutrient) { delete nutrition[key]; withheld.push(key); }
  if (macros.reduce((sum, key) => sum + (nutrition[key] ?? 0), 0) > limit.macros)
    for (const key of macros) if (key in nutrition) { delete nutrition[key]; withheld.push(key); }
  if (nutrition.cal == null) return null;
  // Extra label facts per 100 g (sodium in mg). Shown and saved only when listed and physically possible.
  const labelExtra = {};
  for (const [key, field, scale, max] of [["fiber","fiber",1,limit.nutrient],["sugar","sugars",1,limit.nutrient],["sodium","sodium",1000,40000],
    // Open Food Facts keeps minerals and vitamins in grams; entries store mg (mcg for vitamin D).
    ["potassium","potassium",1000,20000],["satFat","saturated-fat",1,limit.nutrient],["cholesterol","cholesterol",1000,5000],["calcium","calcium",1000,10000],
    ["iron","iron",1000,200],["magnesium","magnesium",1000,5000],["zinc","zinc",1000,200],["vitaminC","vitamin-c",1000,5000],["vitaminD","vitamin-d",1e6,1000]]) {
    const serving = validServing ? read(n[field+"_serving"]) : undefined;
    const per100 = serving === undefined ? read(n[field+"_100g"]) : serving / grams * 100;
    const value = Number.isFinite(per100) ? per100 * scale : undefined;
    if (value !== undefined && value <= max) labelExtra[key] = Math.round(value * 100) / 100;
  }
  if (labelExtra.sugar != null && nutrition.carbs != null && labelExtra.sugar > nutrition.carbs + 1) delete labelExtra.sugar;   // sugar is part of carbs
  if (labelExtra.fiber != null && nutrition.carbs != null && labelExtra.fiber > nutrition.carbs + 1) delete labelExtra.fiber;
  if (labelExtra.satFat != null && nutrition.fat != null && labelExtra.satFat > nutrition.fat + 1) delete labelExtra.satFat;   // part of fat
  return {
    code, name:String(p.product_name_en || p.product_name || p.brands || "Packaged food").slice(0,140),
    serving:String(p.serving_size || "").slice(0,60),
    nutrition, ...(Object.keys(labelExtra).length ? {extra:labelExtra} : {}), ...(withheld.length ? {withheld:macros.filter(key => withheld.includes(key))} : {}), source:"Open Food Facts"
  };
}

// Several taps, devices or users asking for one product at the same moment
// share one upstream request instead of each spending Open Food Facts quota.
function lookup(code, request = fetch) {
  if (!barcodeValid(code)) return Promise.resolve(null);
  const existing = cached.get(code);
  if (existing && Date.now() - existing.time < DAY_MS) return Promise.resolve(existing.product);
  if (pending.has(code)) return pending.get(code);
  const work = fetchProduct(code, request).finally(() => pending.delete(code));
  pending.set(code, work);
  return work;
}

async function fetchProduct(code, request) {
  const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${code}.json`);
  url.searchParams.set("fields", "product_name,product_name_en,brands,serving_size,nutriments");
  const response = await request(url, {headers:{"User-Agent":"Repwright/1.0 (https://github.com/robertrichards45/repwright)"}, signal:AbortSignal.timeout(9000)});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Open Food Facts lookup unavailable");
  const product = productDetails(code, await response.json());
  if (cached.size >= 300) cached.delete(cached.keys().next().value);
  cached.set(code, {time:Date.now(), product});
  return product;
}

module.exports = { barcodeValid, productDetails, lookup };
