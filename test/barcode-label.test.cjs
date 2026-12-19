const test=require("node:test"),assert=require("node:assert/strict");
const {productDetails}=require("../barcode");
const product=n=>({status:1,product:{product_name:"Bar",serving_size:"40 g",nutriments:n}});
test("fiber, sugar and sodium come from the label per 100 g, sodium in mg",()=>{
  const r=productDetails("12345678",product({"energy-kcal_100g":400,proteins_100g:20,carbohydrates_100g:50,fat_100g:12,fiber_100g:8,sugars_100g:22,sodium_100g:0.45}));
  assert.deepEqual(r.extra,{fiber:8,sugar:22,sodium:450});
});
test("serving values are normalized once; impossible extras are withheld",()=>{
  const r=productDetails("12345678",product({"energy-kcal_100g":400,proteins_100g:20,carbohydrates_100g:10,fat_100g:12,sugars_serving:8,sodium_100g:90}));
  assert.equal(r.extra?.sugar,undefined,"more sugar than carbs");
  assert.equal(r.extra?.sodium,undefined,"90 g sodium per 100 g");
  const s=productDetails("12345678",product({"energy-kcal_100g":400,proteins_100g:20,carbohydrates_100g:50,fat_100g:12,sugars_serving:8}));
  assert.equal(s.extra.sugar,20);
});
test("no extras listed means no extra field",()=>{
  assert.equal(productDetails("12345678",product({"energy-kcal_100g":100})).extra,undefined);
});
