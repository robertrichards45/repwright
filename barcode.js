const cached = new Map();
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
