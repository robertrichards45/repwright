const cached = new Map();
const barcodeValid = code => /^(?:\d{8}|\d{12,14})$/.test(code);

function productDetails(code, payload) {
  const p = payload?.product;
  const n = p?.nutriments;
  if (!p || !n || payload.status === 0) return null;
  const nutrition = {};
  for (const [key, field] of Object.entries({cal:"energy-kcal_100g", protein:"proteins_100g", carbs:"carbohydrates_100g", fat:"fat_100g"})) {
    const raw = n[field];
    // Keep a missing/invalid label value absent, rather than coercing it to
    // a measured zero (e.g. Number(" "), Number(false) or Number([])).
    const text = typeof raw === "string" ? raw.trim() : "";
    const value = typeof raw === "number" ? raw
      : /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) ? Number(text) : NaN;
    if (Number.isFinite(value) && value >= 0) nutrition[key] = value;
  }
  if (nutrition.cal == null) return null;
  return {
    code, name:String(p.product_name_en || p.product_name || p.brands || "Packaged food").slice(0,140),
    serving:String(p.serving_size || "").slice(0,60),
    nutrition, source:"Open Food Facts"
  };
}

async function lookup(code, request = fetch) {
  if (!barcodeValid(code)) return null;
  const existing = cached.get(code);
  if (existing && Date.now() - existing.time < 24 * 60 * 60 * 1000) return existing.product;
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
