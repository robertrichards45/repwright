/* BeyondRep nutrition core: on-device food understanding and dashboard math. No network, no AI, no cost.
   parseMeal("two scrambled eggs, three pieces of bacon, two slices of toast and a cup of coffee") finds each food,
   reads the amount, and estimates nutrition from a table of typical values. Everything it returns is an estimate
   to review: values are typical published amounts, not package data, and anything it can't read with confidence is
   returned as unresolved instead of being guessed. Mixed dishes ("chicken sandwich") are left to the AI estimate.
   Values per base unit: [calories, protein g, carbs g, fat g, fiber g]. */
(function (root) {
  "use strict";
  // base: "each" | "cup" | "oz" | "tbsp" | "floz". g: grams in one base unit. alt: other units in base units.
  // def: base units when no amount is given. v: "varies" marks foods whose real values swing widely.
  const T = [
    // eggs, breakfast meats, breakfast foods
    {n:"Egg", a:["egg","whole egg","large egg"], base:"each", g:50, per:[72,6.3,.4,4.8,0], def:1, size:true, unitWord:"large"},
    {n:"Egg white", a:["egg white"], base:"each", g:33, per:[17,3.6,.2,.1,0], def:1},
    {n:"Liquid egg whites", a:["liquid egg white","carton egg white"], base:"cup", g:243, per:[126,26,2,0,0], def:.5},
    {n:"Bacon", a:["bacon","bacon strip","strip of bacon","slice of bacon"], base:"each", g:8, per:[43,3,.1,3.3,0], def:2, unitWord:"slice"},
    {n:"Turkey bacon", a:["turkey bacon"], base:"each", g:15, per:[30,2.4,.3,2.1,0], def:2, unitWord:"slice"},
    {n:"Breakfast sausage link", a:["sausage link","breakfast sausage","sausage"], base:"each", g:25, per:[85,4.6,.5,7,0], def:2, unitWord:"link"},
    {n:"Sausage patty", a:["sausage patty"], base:"each", g:35, per:[100,5.5,.5,8.5,0], def:1, unitWord:"patty"},
    {n:"Ham", a:["ham","deli ham"], base:"oz", g:28.35, per:[30,5,1,1,0], def:2},
    {n:"Pancake (6 in)", a:["pancake","hotcake","flapjack"], base:"each", g:77, per:[175,5,22,7.5,1], def:2, v:true},
    {n:"Waffle", a:["waffle","frozen waffle","eggo"], base:"each", g:35, per:[95,2,15,3,.8], def:2, v:true},
    {n:"Oatmeal, cooked", a:["oatmeal","porridge","cooked oats"], base:"cup", g:234, per:[166,5.9,28,3.6,4], def:1},
    {n:"Oats, dry", a:["oats","rolled oats","dry oats","quick oats"], base:"cup", g:81, per:[307,10.7,55,5.3,8.2], def:.5},
    {n:"Cereal", a:["cereal","cheerios","corn flakes","bran flakes"], base:"cup", g:30, per:[110,2.5,23,1.2,2.5], def:1, v:true},
    {n:"Granola", a:["granola"], base:"cup", g:122, per:[560,14,64,28,7], def:.5, v:true},
    // breads and grains
    {n:"Toast, white", a:["toast","white bread","white toast","bread","slice of bread"], base:"each", g:28, per:[75,2.6,14,1,.8], def:1, unitWord:"slice"},
    {n:"Whole wheat toast", a:["whole wheat toast","wheat toast","whole wheat bread","wheat bread","whole grain bread"], base:"each", g:32, per:[80,4,14,1.1,2], def:1, unitWord:"slice"},
    {n:"Sourdough", a:["sourdough","sourdough toast","sourdough bread"], base:"each", g:32, per:[93,3.8,18,.6,.8], def:1, unitWord:"slice"},
    {n:"Bagel", a:["bagel","plain bagel"], base:"each", g:100, per:[270,10,53,1.7,2.3], def:1},
    {n:"English muffin", a:["english muffin"], base:"each", g:57, per:[132,5,26,1,2], def:1},
    {n:"Flour tortilla (8 in)", a:["tortilla","flour tortilla","wrap"], base:"each", g:45, per:[146,3.9,24.6,3.6,1.7], def:1},
    {n:"Corn tortilla", a:["corn tortilla"], base:"each", g:26, per:[52,1.4,10.7,.7,1.5], def:2},
    {n:"White rice, cooked", a:["rice","white rice","jasmine rice","basmati rice"], base:"cup", g:158, per:[205,4.3,45,.4,.6], def:1},
    {n:"Brown rice, cooked", a:["brown rice"], base:"cup", g:195, per:[218,4.5,46,1.6,3.5], def:1},
    {n:"Pasta, cooked", a:["pasta","spaghetti","penne","noodles","macaroni"], base:"cup", g:140, per:[221,8.1,43,1.3,2.5], def:1},
    {n:"Quinoa, cooked", a:["quinoa"], base:"cup", g:185, per:[222,8.1,39,3.6,5.2], def:1},
    // proteins (per ounce, cooked)
    {n:"Chicken breast, cooked", a:["chicken breast","grilled chicken","chicken","baked chicken","chicken breasts"], base:"oz", g:28.35, per:[47,8.8,0,1,0], def:6, alt:{each:6}},
    {n:"Chicken thigh, cooked", a:["chicken thigh"], base:"oz", g:28.35, per:[59,7.4,0,3,0], def:3, alt:{each:3}},
    {n:"Ground beef 90/10, cooked", a:["lean ground beef","ground beef 90/10","90/10 ground beef","lean beef"], base:"oz", g:28.35, per:[58,6.5,0,3.3,0], def:4},
    {n:"Ground beef 80/20, cooked", a:["ground beef","hamburger meat","ground beef 80/20"], base:"oz", g:28.35, per:[72,6.8,0,4.8,0], def:4},
    {n:"Ground turkey, cooked", a:["ground turkey"], base:"oz", g:28.35, per:[57,7.3,0,3,0], def:4},
    {n:"Steak (sirloin), cooked", a:["steak","sirloin","sirloin steak","ribeye","beef steak"], base:"oz", g:28.35, per:[55,8,0,2.3,0], def:6, v:false},
    {n:"Salmon, cooked", a:["salmon"], base:"oz", g:28.35, per:[58,6.3,0,3.5,0], def:6},
    {n:"Tilapia, cooked", a:["tilapia","white fish","cod"], base:"oz", g:28.35, per:[36,7.4,0,.8,0], def:6},
    {n:"Shrimp, cooked", a:["shrimp","prawns"], base:"oz", g:28.35, per:[28,6.8,.2,.3,0], def:4},
    {n:"Tuna, canned in water", a:["tuna","canned tuna","tuna fish"], base:"each", g:142, per:[120,26,0,1,0], def:1, unitWord:"can", unitsAsEach:["can"]},
    {n:"Pork chop, cooked", a:["pork chop","pork"], base:"oz", g:28.35, per:[57,7.5,0,2.8,0], def:5},
    {n:"Turkey breast, deli", a:["turkey","deli turkey","turkey breast","sliced turkey"], base:"oz", g:28.35, per:[30,6,.6,.3,0], def:3},
    {n:"Tofu, firm", a:["tofu"], base:"oz", g:28.35, per:[22,2.5,.6,1.3,.3], def:4},
    {n:"Black beans, cooked", a:["black beans","beans","pinto beans","kidney beans"], base:"cup", g:172, per:[227,15,41,.9,15], def:.5},
    // legumes, produce and seasonings used by the meal planner's recipes
    {n:"Lentils, cooked", a:["lentils","lentil"], base:"cup", g:198, per:[230,18,40,.8,15.6], def:.75},
    {n:"Chickpeas, cooked", a:["chickpeas","garbanzo beans"], base:"cup", g:164, per:[269,14.5,45,4.2,12.5], def:.75},
    {n:"White beans, cooked", a:["white beans","cannellini beans","navy beans"], base:"cup", g:179, per:[249,17,45,.6,11], def:.75},
    {n:"Tomato", a:["tomato","tomatoes"], base:"each", g:123, per:[22,1.1,4.8,.2,1.5], def:1, size:true},
    {n:"Cucumber", a:["cucumber"], base:"cup", g:119, per:[16,.7,3.8,.1,.5], def:1},
    {n:"Lemon", a:["lemon","lemon juice"], base:"each", g:58, per:[17,.6,5.4,.2,1.6], def:.5},
    {n:"Lime", a:["lime","lime juice"], base:"each", g:67, per:[20,.5,7,.1,1.9], def:.5},
    {n:"Corn", a:["corn","sweet corn"], base:"cup", g:145, per:[132,5,29,1.8,4], def:.5},
    {n:"Bell pepper", a:["bell pepper","bell peppers","red pepper","green pepper"], base:"each", g:119, per:[31,1,7,.3,2.5], def:1, size:true},
    {n:"Onion", a:["onion","onions"], base:"each", g:110, per:[44,1.2,10,.1,1.9], def:.5, size:true},
    {n:"Scallions", a:["scallions","scallion","green onions","green onion"], base:"each", g:15, per:[5,.3,1.1,0,.4], def:2},
    {n:"Ginger", a:["ginger","fresh ginger"], base:"tbsp", g:6, per:[5,.1,1.1,0,.1], def:1},
    {n:"Cinnamon", a:["cinnamon"], base:"tsp", g:2.6, per:[6,.1,2,0,1.4], def:.5},
    {n:"Pumpkin seeds", a:["pumpkin seeds","pepitas"], base:"oz", g:28.35, per:[158,8.6,3,13.9,1.7], def:1},
    {n:"Tahini", a:["tahini"], base:"tbsp", g:15, per:[89,2.6,3.2,8,1.4], def:1},
    {n:"Whole-wheat pasta, cooked", a:["whole-wheat pasta","whole wheat pasta","wholewheat pasta"], base:"cup", g:140, per:[174,7.5,37,.8,6.3], def:1},
    // dairy
    {n:"Milk, 2%", a:["milk","2% milk","2 percent milk","reduced fat milk"], base:"cup", g:244, per:[122,8.1,11.7,4.8,0], def:1},
    {n:"Whole milk", a:["whole milk"], base:"cup", g:244, per:[149,7.7,11.7,7.9,0], def:1},
    {n:"Skim milk", a:["skim milk","nonfat milk","fat free milk"], base:"cup", g:245, per:[83,8.3,12.2,.2,0], def:1},
    {n:"Almond milk, unsweetened", a:["almond milk"], base:"cup", g:240, per:[37,1.4,1.4,2.7,.5], def:1},
    {n:"Oat milk", a:["oat milk"], base:"cup", g:240, per:[120,3,16,5,2], def:1, v:true},
    {n:"Greek yogurt, nonfat", a:["greek yogurt","nonfat greek yogurt","plain greek yogurt"], base:"cup", g:227, per:[133,23,8,.9,0], def:.75, alt:{each:.75, container:.75}},
    {n:"Yogurt, flavored", a:["yogurt","flavored yogurt","fruit yogurt"], base:"each", g:170, per:[150,6,25,2,0], def:1, unitWord:"container", unitsAsEach:["container","cup"], v:true},
    {n:"Cottage cheese, 2%", a:["cottage cheese"], base:"cup", g:226, per:[183,24,9.5,5,0], def:.5},
    {n:"Cheddar cheese", a:["cheese","cheddar","cheddar cheese","cheese slice","slice of cheese","american cheese"], base:"oz", g:28.35, per:[113,7,.4,9.3,0], def:1, alt:{each:.75}},
    {n:"String cheese", a:["string cheese","cheese stick","mozzarella stick"], base:"each", g:28, per:[80,7,1,6,0], def:1},
    {n:"Cream cheese", a:["cream cheese"], base:"tbsp", g:14.5, per:[50,.9,.8,5,0], def:2},
    {n:"Butter", a:["butter"], base:"tbsp", g:14.2, per:[102,.1,0,11.5,0], def:1, alt:{each:.33, pat:.33}},
    // fats, spreads, add-ins
    {n:"Olive oil", a:["olive oil","oil","cooking oil","vegetable oil"], base:"tbsp", g:13.5, per:[119,0,0,13.5,0], def:1},
    {n:"Peanut butter", a:["peanut butter","pb"], base:"tbsp", g:16, per:[95,3.5,3.5,8,1], def:2},
    {n:"Jam or jelly", a:["jelly","jam","preserves"], base:"tbsp", g:20, per:[56,.1,14,0,.2], def:1},
    {n:"Honey", a:["honey"], base:"tbsp", g:21, per:[64,.1,17,0,0], def:1},
    {n:"Sugar", a:["sugar"], base:"tsp", g:4.2, per:[16,0,4.2,0,0], def:1},
    {n:"Half-and-half", a:["cream","half and half","half-and-half"], base:"tbsp", g:15, per:[20,.4,.6,1.7,0], def:1},
    {n:"Coffee creamer", a:["creamer","coffee creamer"], base:"tbsp", g:15, per:[35,0,5,1.5,0], def:1, v:true},
    {n:"Avocado", a:["avocado"], base:"each", g:136, per:[227,2.7,12,21,9.2], def:.5, size:true},
    {n:"Guacamole", a:["guacamole","guac"], base:"tbsp", g:15, per:[25,.3,1.3,2.2,1], def:2},
    {n:"Salsa", a:["salsa"], base:"tbsp", g:16, per:[5,.2,1,0,.3], def:2},
    {n:"Ketchup", a:["ketchup"], base:"tbsp", g:17, per:[17,.2,4.5,0,0], def:1},
    {n:"Mayonnaise", a:["mayo","mayonnaise"], base:"tbsp", g:13.8, per:[94,.1,.1,10.3,0], def:1},
    {n:"Ranch dressing", a:["ranch","ranch dressing"], base:"tbsp", g:15, per:[65,.2,.9,6.7,0], def:2},
    // fruit and vegetables
    {n:"Banana", a:["banana"], base:"each", g:118, per:[105,1.3,27,.4,3.1], def:1, size:true},
    {n:"Apple", a:["apple"], base:"each", g:182, per:[95,.5,25,.3,4.4], def:1, size:true},
    {n:"Orange", a:["orange"], base:"each", g:131, per:[62,1.2,15.4,.2,3.1], def:1, size:true},
    {n:"Strawberries", a:["strawberries","strawberry"], base:"cup", g:152, per:[49,1,11.7,.5,3], def:1},
    {n:"Blueberries", a:["blueberries","blueberry"], base:"cup", g:148, per:[84,1.1,21,.5,3.6], def:1},
    {n:"Grapes", a:["grapes","grape"], base:"cup", g:151, per:[104,1.1,27,.2,1.4], def:1},
    {n:"Broccoli, cooked", a:["broccoli"], base:"cup", g:156, per:[55,3.7,11,.6,5.1], def:1},
    {n:"Spinach, raw", a:["spinach"], base:"cup", g:30, per:[7,.9,1.1,.1,.7], def:2},
    {n:"Green beans", a:["green beans"], base:"cup", g:125, per:[44,2.4,10,.4,4], def:1},
    {n:"Carrot", a:["carrot","baby carrots"], base:"each", g:61, per:[25,.6,6,.1,1.7], def:1},
    {n:"Baked potato", a:["potato","baked potato"], base:"each", g:173, per:[161,4.3,37,.2,3.8], def:1, size:true},
    {n:"Sweet potato", a:["sweet potato","yam"], base:"each", g:130, per:[112,2,26,.1,3.9], def:1, size:true},
    // nuts and snacks
    {n:"Almonds", a:["almonds","almond"], base:"oz", g:28.35, per:[164,6,6,14,3.5], def:1, alt:{handful:1}},
    {n:"Peanuts", a:["peanuts"], base:"oz", g:28.35, per:[161,7.3,4.6,14,2.4], def:1, alt:{handful:1}},
    {n:"Walnuts", a:["walnuts"], base:"oz", g:28.35, per:[185,4.3,3.9,18.5,1.9], def:1, alt:{handful:1}},
    {n:"Potato chips", a:["chips","potato chips"], base:"oz", g:28.35, per:[152,2,15,10,1], def:1, alt:{bag:1}, v:true},
    {n:"Dark chocolate", a:["dark chocolate","chocolate"], base:"oz", g:28.35, per:[170,2.2,13,12,3.1], def:1, v:true},
    {n:"Whey protein", a:["whey","protein powder","scoop of protein","whey protein","protein scoop"], base:"each", g:31, per:[120,24,3,1.5,0], def:1, unitWord:"scoop", unitsAsEach:["scoop"]},
    {n:"Protein shake (ready to drink)", a:["protein shake","protein drink","premier protein","fairlife shake"], base:"each", per:[160,30,6,3,1], def:1, unitWord:"bottle", unitsAsEach:["bottle"], v:true},
    {n:"Protein bar", a:["protein bar","quest bar"], base:"each", per:[210,20,22,7,3], def:1, v:true},
    {n:"Granola bar", a:["granola bar"], base:"each", per:[100,2,18,3,1], def:1, v:true},
    // drinks (per fluid ounce, or per cup where natural)
    {n:"Coffee, black", a:["coffee","black coffee","cup of coffee","iced coffee","americano"], base:"cup", per:[2,.3,0,0,0], def:1, note:"black; add cream or sugar as their own items", alt:{each:1.5}},
    {n:"Espresso", a:["espresso","shot of espresso"], base:"each", per:[1,.1,0,0,0], def:1, unitWord:"shot", unitsAsEach:["shot"]},
    {n:"Tea, unsweetened", a:["tea","green tea","black tea","unsweetened tea"], base:"cup", per:[2,0,.5,0,0], def:1},
    {n:"Orange juice", a:["orange juice","oj","juice"], base:"cup", per:[112,1.7,26,.5,.5], def:1},
    {n:"Soda", a:["soda","coke","pepsi","sprite","pop"], base:"floz", per:[11.7,0,3.25,0,0], def:12, note:"regular, not diet"},
    {n:"Diet soda", a:["diet soda","diet coke","coke zero","diet pepsi"], base:"floz", per:[0,0,0,0,0], def:12},
    {n:"Beer", a:["beer"], base:"floz", per:[12.8,.13,1.05,0,0], def:12},
    {n:"Light beer", a:["light beer"], base:"floz", per:[8.6,.08,.48,0,0], def:12},
    {n:"Wine", a:["wine","red wine","white wine","glass of wine"], base:"floz", per:[24.6,.02,.76,0,0], def:5, alt:{glass:5}},
    {n:"Sports drink", a:["gatorade","powerade","sports drink"], base:"floz", per:[7,0,1.8,0,0], def:20},
    {n:"Water", a:["water","sparkling water","seltzer"], base:"floz", per:[0,0,0,0,0], def:16},
  ];

  // Nutrients beyond calories and macros. The first three always showed; the rest are off until the person picks them in
  // Nutrition > Customize. unit is what entries store. max: the most one entry can hold. label: the printed-label field.
  const NUTRIENTS = [
    {key:"fiber", label:"Fiber", unit:"g", dp:1, max:500, field:"fiber_g"}, {key:"sugar", label:"Sugar", unit:"g", dp:1, max:500, field:"sugar_g"},
    {key:"sodium", label:"Sodium", unit:"mg", dp:0, max:20000, field:"sodium_mg"},
    {key:"potassium", label:"Potassium", unit:"mg", dp:0, max:20000, field:"potassium_mg"},
    {key:"satFat", label:"Saturated fat", unit:"g", dp:1, max:300, field:"saturated_fat_g"},
    {key:"cholesterol", label:"Cholesterol", unit:"mg", dp:0, max:10000, field:"cholesterol_mg"},
    {key:"calcium", label:"Calcium", unit:"mg", dp:0, max:20000, field:"calcium_mg"},
    {key:"iron", label:"Iron", unit:"mg", dp:1, max:500, field:"iron_mg"},
    {key:"magnesium", label:"Magnesium", unit:"mg", dp:0, max:10000, field:"magnesium_mg"},
    {key:"zinc", label:"Zinc", unit:"mg", dp:1, max:500, field:"zinc_mg"},
    {key:"vitaminC", label:"Vitamin C", unit:"mg", dp:1, max:10000, field:"vitamin_c_mg"},
    {key:"vitaminD", label:"Vitamin D", unit:"mcg", dp:1, max:2500, field:"vitamin_d_mcg"}];
  const DEFAULT_NUTRIENTS = ["fiber", "sugar", "sodium"], NUTRIENT_KEYS = NUTRIENTS.map(n => n.key);
  // Custom keys carry their own name and unit so entries remain understandable after hiding a nutrient,
  // copying a food, restoring a backup, or opening the journal on another device.
  const CUSTOM_MAX = 1000000;
  function customNutrientOf(k) {
    const m = typeof k === "string" && /^custom_([a-z0-9]+(?:-[a-z0-9]+)*)_(g|mg|mcg|iu|ml)$/.exec(k);
    if (!m || m[1].length > 48) return null;
    const label = m[1].split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");
    return {key:k,label,unit:m[2]==="iu"?"IU":m[2],dp:3,max:CUSTOM_MAX,custom:true};
  }
  function customNutrientKey(label, unit) {
    const name = String(label || "").trim().toLowerCase().replace(/ +/g," ");
    unit = String(unit || "").toLowerCase();
    if (!/^[a-z0-9]+(?:[ -][a-z0-9]+)*$/.test(name) || name.length > 48) return null;
    const built = NUTRIENTS.find(n => n.label.toLowerCase() === name || n.key.toLowerCase() === name);
    if (built) return built.unit.toLowerCase() === unit ? built.key : null;
    if (["calories","cal","protein","carbs","carbohydrates","fat"].includes(name)) return null;
    const key = "custom_" + name.replace(/ /g,"-") + "_" + unit;
    return customNutrientOf(key) ? key : null;
  }
  const nutrientOf = k => NUTRIENTS.find(n => n.key === k) || customNutrientOf(k);
  const roundNutrient = (k, v) => { const f = 10 ** (nutrientOf(k)?.dp ?? 1); return Math.round(v * f) / f; };
  // The nutrients the person tracks, in list order; the original three until they choose.
  const trackedNutrients = chosen => Array.isArray(chosen) ? [...NUTRIENT_KEYS.filter(k => chosen.includes(k)), ...new Set(chosen.filter(k => customNutrientOf(k)))].slice(0, 60) : DEFAULT_NUTRIENTS.slice();
  const nutrientText = (k, v) => `${roundNutrient(k, v).toLocaleString()} ${nutrientOf(k).unit}`;
  const recordedNutrient = v => typeof v === "number" && Number.isFinite(v) && v >= 0;
  // Day total from the foods that record it, and how many do. A food without it is never counted as zero.
  function nutrientTotal(items, k) {
    const known = (Array.isArray(items) ? items : []).filter(f => f && recordedNutrient(f[k]));
    return {sum:roundNutrient(k, known.reduce((t, f) => t + f[k], 0)), known:known.length, of:(items || []).length};
  }
  // Every recorded extra on an entry, for copying it.
  const nutrientsOf = entry => Object.fromEntries([...NUTRIENT_KEYS, ...Object.keys(entry || {}).filter(k => customNutrientOf(k))].filter(k => recordedNutrient(entry?.[k]) && entry[k] <= (nutrientOf(k)?.custom ? CUSTOM_MAX : Infinity)).map(k => [k, entry[k]]));

  // Per base unit of the table above, in this order. Source: USDA National Nutrient Database for Standard Reference,
  // Release 28 (public domain). Foods that vary by brand (cereal, bars, shakes, protein powder) are left out: unrecorded, not guessed.
  const MICRO_KEYS = ["potassium", "satFat", "cholesterol", "calcium", "iron", "magnesium", "zinc", "vitaminC", "vitaminD"];
  const MICROS = {
    "Egg":[69,1.56,186,28,.88,6,.65,0,1],"Egg white":[53.8,0,0,2.31,.03,3.63,.01,0,0],"Liquid egg whites":[396.1,0,0,17,.19,26.7,.07,0,0],
    "Bacon":[39.9,.96,7.92,.88,.08,2.48,.24,0,.03],"Breakfast sausage link":[85.5,2.21,21.5,2.25,.3,4,.61,0,.35],
    "Sausage patty":[119.7,3.09,30.1,3.15,.42,5.6,.86,0,.49],"Ham":[138.9,.19,11.6,1.42,.16,5.1,.45,0,.2],
    "Pancake (6 in)":[101.6,1.63,45.4,168.6,1.39,12.3,.43,.23,null],"Waffle":[43.8,.54,4.9,107.8,1.96,8.05,.21,0,null],
    "Oatmeal, cooked":[163.8,.73,0,21.1,2.11,63.2,2.34,0,0],"Oats, dry":[293.2,.9,0,42.1,3.44,111.8,2.95,0,0],
    "Granola":[657.6,4.83,0,92.7,4.82,205,5.09,1.46,0],"Toast, white":[35.3,.2,0,40.3,1.01,6.44,.21,0,0],
    "Whole wheat toast":[81.3,.23,0,51.5,.79,24,.57,0,0],"Sourdough":[37.4,.17,0,16.6,1.25,10.2,.33,0,0],"Bagel":[107,.36,0,219,3.57,29,.83,0,0],
    "English muffin":[62.1,.42,0,92.9,2.28,13.7,.6,1.03,0],"Flour tortilla (8 in)":[56.2,1.32,0,65.7,1.63,9.9,.24,0,0],
    "Corn tortilla":[48.4,.12,0,21.1,.32,18.7,.34,0,0],"White rice, cooked":[55.3,.12,0,15.8,1.9,19,.77,0,0],
    "Brown rice, cooked":[167.7,.51,0,5.85,1.09,76,1.38,0,0],"Pasta, cooked":[61.6,.25,0,9.8,1.79,25.2,.71,0,0],
    "Quinoa, cooked":[318.2,.43,0,31.4,2.76,118.4,2.02,0,0],"Chicken breast, cooked":[72.6,.29,24.1,4.25,.29,8.22,.28,0,.03],
    "Chicken thigh, cooked":[76.3,.66,37.7,2.55,.32,6.8,.54,0,.06],"Ground beef 90/10, cooked":[94.4,1.31,24.9,3.69,.77,6.24,1.81,0,0],
    "Ground beef 80/20, cooked":[86.2,1.92,24.9,6.8,.7,5.67,1.77,0,0],"Ground turkey, cooked":[83.3,.76,26.4,7.94,.43,8.51,.88,0,.06],
    "Steak (sirloin), cooked":[107.7,.71,23.5,4.82,.59,7.37,1.63,0,null],"Salmon, cooked":[108.9,.68,17.9,4.25,.1,8.51,.12,1.05,3.71],
    "Tilapia, cooked":[107.7,.27,16.2,3.97,.2,9.64,.12,0,1.05],"Shrimp, cooked":[48.2,.15,59.8,25.8,.09,10.5,.46,0,.03],
    "Tuna, canned in water":[254.2,.3,51.1,24.1,2.31,32.7,.98,0,1.7],"Pork chop, cooked":[104,.59,20.4,1.42,.18,7.65,.61,0,.17],
    "Turkey breast, deli":[113.7,.09,14.2,1.98,.1,5.67,.23,0,.03],"Tofu, firm":[42,.22,0,57,.46,10.5,.24,.06,0],
    "Black beans, cooked":[610.6,.24,0,46.4,3.61,120.4,1.93,0,0],"Lentils, cooked":[730.6,.1,0,37.6,6.59,71.3,2.51,2.97,0],
    "Chickpeas, cooked":[477.2,.44,0,80.4,4.74,78.7,2.51,2.13,0],"White beans, cooked":[1004.2,.16,0,161.1,6.62,112.8,2.47,0,0],
    "Tomato":[291.5,.03,0,12.3,.33,13.5,.21,16.9,0],"Cucumber":[174.9,.04,0,19,.33,15.5,.24,3.33,0],"Lemon":[80,.02,0,15.1,.35,4.64,.03,30.7,0],
    "Lime":[68.3,.01,0,22.1,.4,4.02,.07,19.5,0],"Corn":[391.5,.47,0,2.9,.75,53.6,.67,9.86,0],"Bell pepper":[251.1,.03,0,8.33,.51,14.3,.3,152,0],
    "Onion":[160.6,.05,0,25.3,.23,11,.19,8.14,0],"Scallions":[41.4,0,0,10.8,.22,3,.06,2.82,0],"Ginger":[24.9,.01,0,.96,.04,2.58,.02,.3,0],
    "Cinnamon":[11.2,.01,0,26.1,.22,1.56,.05,.1,0],"Pumpkin seeds":[229.4,2.45,0,13,2.5,167.8,2.21,.54,0],"Tahini":[62.1,1.13,0,63.9,1.34,14.2,.69,0,0],
    "Whole-wheat pasta, cooked":[134.4,.34,0,18.2,2.41,75.6,1.88,0,0],"Milk, 2%":[341.6,3.07,19.5,292.8,.05,26.8,1.17,.49,2.93],
    "Whole milk":[322.1,4.55,24.4,275.7,.07,24.4,.9,0,3.17],"Skim milk":[382.2,.14,4.9,298.9,.07,26.9,1.03,0,2.94],
    "Almond milk, unsweetened":[160.8,0,0,472.8,.84,16.8,.17,0,2.4],"Greek yogurt, nonfat":[320.1,.27,11.3,249.7,.16,25,1.18,0,0],
    "Yogurt, flavored":[300.9,1.26,8.5,234.6,.1,22.1,1.14,1.02,0],"Cottage cheese, 2%":[282.5,2.79,27.1,250.9,.29,20.3,1.15,0,0],
    "Cheddar cheese":[21.5,5.35,28.1,201.3,.04,7.65,1.03,0,.17],"String cheese":[23.5,2.83,17.9,219,.06,6.44,.77,0,.08],
    "Cream cheese":[19.1,2.93,14.6,14.1,.02,1.3,.07,0,0],"Butter":[3.41,7.29,30.5,3.41,0,.28,.01,0,0],"Olive oil":[.14,1.86,0,.14,.08,0,0,0,0],
    "Peanut butter":[89.3,1.65,0,7.84,.28,26.9,.4,0,0],"Jam or jelly":[15.4,0,0,4,.1,.8,.01,1.76,0],"Honey":[10.9,0,0,1.26,.09,.42,.05,.1,0],
    "Sugar":[.08,0,0,.04,0,0,0,0,0],"Half-and-half":[19.8,1.05,5.25,16.1,.01,1.5,.06,.14,0],"Avocado":[659.6,2.89,0,16.3,.75,39.4,.87,13.6,0],
    "Salsa":[44,0,0,4.8,.07,2.4,.03,.3,0],"Ketchup":[47.8,0,0,2.55,.06,2.21,.03,.7,0],"Mayonnaise":[2.76,1.62,5.8,1.1,.03,.14,.02,0,.03],
    "Ranch dressing":[9.6,1.04,3.9,4.2,.04,.75,.03,0,.01],"Banana":[422.4,.13,0,5.9,.31,31.9,.18,10.3,0],"Apple":[194.7,.05,0,10.9,.22,9.1,.07,8.37,0],
    "Orange":[237.1,.02,0,52.4,.13,13.1,.09,69.7,0],"Strawberries":[232.6,.02,0,24.3,.62,19.8,.21,89.4,0],
    "Blueberries":[114,.04,0,8.88,.41,8.88,.24,14.4,0],"Grapes":[288.4,.08,0,15.1,.54,10.6,.11,4.83,0],
    "Broccoli, cooked":[457.1,.12,0,62.4,1.05,32.8,.7,101.2,0],"Spinach, raw":[167.4,.02,0,29.7,.81,23.7,.16,8.43,0],
    "Green beans":[182.5,.08,0,55,.81,22.5,.31,12.1,0],"Carrot":[195.2,.02,0,20.1,.18,7.32,.15,3.6,0],
    "Baked potato":[925.5,.06,0,25.9,1.87,48.4,.62,16.6,0],"Sweet potato":[617.5,.07,0,49.4,.9,35.1,.42,25.5,0],
    "Almonds":[207.8,1.08,0,76.3,1.05,76.5,.88,0,0],"Peanuts":[179.7,2.19,0,16.4,.45,50.5,.79,0,0],"Walnuts":[125,1.74,0,27.8,.82,44.8,.88,.37,0],
    "Potato chips":[339.1,.96,0,5.95,.36,17.9,.31,6.12,0],"Dark chocolate":[202.7,6.94,.85,20.7,3.37,64.6,.94,null,null],
    "Coffee, black":[116.1,0,0,4.74,.02,7.11,.05,0,0],"Espresso":[34.5,.03,0,.6,.04,24,.01,.06,0],"Tea, unsweetened":[87.7,0,0,0,.05,7.11,.05,0,0],
    "Orange juice":[496,.06,0,27.3,.5,27.3,.12,124,0],"Soda":[1.53,0,0,.31,.01,0,.03,0,0],"Beer":[8.02,0,0,1.19,.01,1.78,0,0,0],
    "Light beer":[6.2,0,0,1.18,.01,1.48,0,0,0],"Wine":[29.2,0,0,2.36,.11,3.25,.04,0,0]};
  const microsFor = (food, units) => Object.fromEntries(MICRO_KEYS.map((k, i) => [k, MICROS[food.n]?.[i]])
    .filter(([, v]) => typeof v === "number").map(([k, v]) => [k, roundNutrient(k, v * units)]));

  // Mixed or restaurant dishes are deliberately absent: a sandwich, burrito or bowl goes to the reviewed AI estimate.
  const NUM_WORDS = {a:1, an:1, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12,
    half:.5, quarter:.25, couple:2, dozen:12, single:1, double:2, few:3};
  const UNIT_WORDS = {
    cup:"cup", cups:"cup", c:"cup", tablespoon:"tbsp", tablespoons:"tbsp", tbsp:"tbsp", tbs:"tbsp", tbl:"tbsp",
    teaspoon:"tsp", teaspoons:"tsp", tsp:"tsp", ounce:"oz", ounces:"oz", oz:"oz", gram:"g", grams:"g", g:"g",
    pound:"lb", pounds:"lb", lb:"lb", lbs:"lb", ml:"ml", milliliter:"ml", milliliters:"ml",
    slice:"each", slices:"each", piece:"each", pieces:"each", pc:"each", pcs:"each", strip:"each", strips:"each",
    link:"each", links:"each", patty:"each", patties:"each", whole:"each", item:"each", items:"each", egg:"each",
    scoop:"scoop", scoops:"scoop", can:"can", cans:"can", bottle:"bottle", bottles:"bottle", glass:"glass", glasses:"glass",
    container:"container", containers:"container", serving:"serving", servings:"serving", bowl:"bowl", bowls:"bowl",
    handful:"handful", handfuls:"handful", bag:"bag", bags:"bag", pat:"pat", pats:"pat", shot:"shot", shots:"shot",
    mug:"cup", mugs:"cup", breast:"each", breasts:"each", fillet:"each", fillets:"each", stick:"each", sticks:"each",
  };
  const SIZE = {small:.75, medium:1, large:1.25, big:1.25, "extra large":1.5, jumbo:1.5};
  const PREP = ["scrambled","fried","boiled","hard boiled","hard-boiled","poached","grilled","baked","roasted","toasted",
    "steamed","sauteed","sautéed","raw","cooked","plain","fresh","sliced","chopped","crispy","over easy","sunny side up"];
  const FILLER = new Set(["of","some","the","my","i","had","ate","have","drank","with","just","about","around","approximately",
    "roughly","like","also","then","for","breakfast","lunch","dinner","snack","and","plus","x","maybe","probably","mostly","and a"]);
  const FAT_PREP = new Set(["scrambled","fried","sauteed","sautéed","over easy","sunny side up"]);

  const norm = s => String(s || "").normalize("NFKC").toLowerCase().replace(/[’']/g, "").replace(/½/g, " 1/2").replace(/¼/g, " 1/4").replace(/¾/g, " 3/4")
    .replace(/(\d)(oz|g|ml|lb|lbs|cups?|tbsp|tsp)\b/g, "$1 $2").replace(/[^a-z0-9/.%\s-]/g, " ").replace(/(?<!\d)\.|\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();
  const sing = w => w.length > 3 && /ies$/.test(w) ? w.slice(0, -3) + "y" : w.length > 3 && /(ches|shes|xes|oes)$/.test(w) ? w.slice(0, -2) : w.length > 2 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;
  const key = s => norm(s).split(" ").map(sing).join(" ");

  // Alias index, longest alias first, so "whole wheat toast" wins over "toast" and "turkey bacon" over "bacon".
  const ALIASES = [];
  for (const food of T) for (const alias of [food.n, ...food.a]) ALIASES.push({k:key(alias), food});
  ALIASES.sort((x, y) => y.k.split(" ").length - x.k.split(" ").length || y.k.length - x.k.length);

  // Splitting. "mac and cheese" style names would split badly, but none are in the table, so a split piece that
  // doesn't resolve simply goes to review. "with" splits too: "coffee with cream" is coffee plus cream.
  // Dish names that contain "and" stay whole (and so go to review); "half and half" is a cream.
  const COMPOUND = /\b(?:mac and cheese|macaroni and cheese|half and half|peanut butter and jelly|pb and j|salt and pepper|fish and chips|rice and beans|surf and turf|bread and butter|biscuits and gravy|chicken and waffles|chicken and rice)\b/g;
  const WORD_AND_HALF = /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+(?:a\s+)?half\b/g;
  function segments(text) {
    const parts = String(text || "").split(/\s*(?:[,;\n]|&|\+)\s*/);
    const out = [];
    for (const part of parts) {
      const n = norm(part).replace(COMPOUND, m => m.replace(/ /g, "-")).replace(WORD_AND_HALF, (m, w) => String(NUM_WORDS[w] + .5)).replace(/\b(\d+)\s+and\s+(?:a\s+)?(?:half|1\/2)\b/g, "$1.5").replace(/\b(?:a|one)\s+and\s+(?:a\s+)?half\b/g, "1.5");
      for (const piece of n.split(/\s+(?:and|with|plus|then)\s+|^(?:and|with|plus|then)\s+/)) if (piece.trim()) out.push(piece.trim());
    }
    return out;
  }
  function readNumber(tokens, i) {
    const t = tokens[i];
    if (t == null) return null;
    let m = /^(\d+)\/(\d+)$/.exec(t);
    if (m && +m[2]) return {value:+m[1] / +m[2], used:1};
    if (/^\d+(?:\.\d+)?$/.test(t)) {
      const next = /^(\d+)\/(\d+)$/.exec(tokens[i + 1] || "");      // "1 1/2"
      if (next && +next[2]) return {value:+t + +next[1] / +next[2], used:2};
      return {value:+t, used:1};
    }
    if (Object.hasOwn(NUM_WORDS, t)) {
      if ((t === "a" || t === "an") && (tokens[i + 1] === "half" || tokens[i + 1] === "quarter")) return {value:NUM_WORDS[tokens[i + 1]], used:2, vague:false};
      if (t === "a" && tokens[i + 1] === "couple") return {value:2, used:2, vague:true};
      if (t === "a" && tokens[i + 1] === "few") return {value:3, used:2, vague:true};
      return {value:NUM_WORDS[t], used:1, vague:t === "few" || t === "couple", article:t === "a" || t === "an"};
    }
    return null;
  }

  // Longest alias found as consecutive words. Returns the food and the token positions it used.
  function findFood(tokens) {
    const words = tokens.map(sing);
    for (const {k, food} of ALIASES) {
      const want = k.split(" ");
      for (let i = 0; i + want.length <= words.length; i++) {
        if (want.every((w, j) => words[i + j] === w)) return {food, alias:k, from:i, to:i + want.length};
      }
    }
    return null;
  }

  // How many base units the stated amount is, or null when the unit doesn't fit the food.
  function toBase(food, qty, unit) {
    const b = food.base, alt = food.alt || {};
    if (!unit) return b === "each" ? qty : qty * food.def;
    if (unit === "serving") return qty * food.def;
    if (Object.hasOwn(alt, unit)) return qty * alt[unit];
    if (b === "each" && (unit === "each" || food.unitsAsEach?.includes(unit))) return qty;
    if (unit === "each") return null;
    const volume = {cup:1, tbsp:1 / 16, tsp:1 / 48, floz:1 / 8, ml:1 / 236.6, glass:1, can:1.5, bottle:2, bowl:1.5};
    const weight = {oz:1, lb:16, g:1 / 28.35};
    if (b === "cup" && Object.hasOwn(volume, unit)) return qty * volume[unit];
    if (b === "tbsp" && Object.hasOwn(volume, unit)) return qty * volume[unit] * 16;
    if (b === "tsp" && Object.hasOwn(volume, unit)) return qty * volume[unit] * 48;
    if (b === "floz" && Object.hasOwn(volume, unit)) return qty * volume[unit] * 8;
    if (b === "floz" && unit === "oz") return qty;                      // "16 oz water" means fluid ounces
    if (b === "oz" && Object.hasOwn(weight, unit)) return qty * weight[unit];
    if (Object.hasOwn(weight, unit) && food.g) return qty * weight[unit] * 28.35 / food.g;   // weight of a per-item or per-cup food
    return null;
  }

  const FRACTION = {25:"1/4", 33:"1/3", 50:"1/2", 67:"2/3", 75:"3/4"};
  const fmt = n => {
    const whole = Math.floor(n + 1e-9), part = Math.round((n - whole) * 100);
    if (part === 0 || part === 100) return String(Math.round(n));
    if (FRACTION[part]) return whole ? `${whole} ${FRACTION[part]}` : FRACTION[part];
    return String(Math.round(n * 10) / 10);
  };
  const PLURAL = {patty:"patties", glass:"glasses", oz:"oz", "fl oz":"fl oz", tbsp:"tbsp", tsp:"tsp", g:"g", lb:"lb", ml:"ml"};
  const plural = (word, n) => !word ? "" : n <= 1 ? word : PLURAL[word] || word + "s";
  const UNIT_LABEL = {floz:"fl oz", each:null, can:"can", bottle:"bottle", glass:"glass", container:"container", serving:"serving",
    bowl:"bowl", handful:"handful", bag:"bag", pat:"pat", shot:"shot", scoop:"scoop"};
  function amountText(food, qty, unit, sized, sizeWord) {
    if (unit) {
      const word = Object.hasOwn(UNIT_LABEL, unit) ? (UNIT_LABEL[unit] ?? (food.unitWord && food.unitWord !== "large" ? food.unitWord : "")) : unit;
      return `${fmt(qty)}${word ? " " + plural(word, qty) : ""}`;
    }
    if (food.base === "each") {
      const word = food.unitWord && food.unitWord !== "large" ? food.unitWord : "";
      return `${fmt(qty)}${food.size && sizeWord ? " " + sizeWord : ""}${word ? " " + plural(word, qty) : ""}`;
    }
    const word = food.base === "floz" ? "fl oz" : food.base;
    return `${fmt(sized)} ${plural(word, sized)}`;
  }

  // Two-word phrases become one token before reading, so "whole milk", "fl oz" and "over easy" stay together.
  const PHRASES = [[/\bfl(?:uid)?\.? ?(?:oz|ounces?)\b/g, "floz"], [/\bextra large\b/g, "extralarge"], [/\bhard[ -]boiled\b/g, "hardboiled"],
    [/\bover easy\b/g, "overeasy"], [/\bsunny side up\b/g, "sunnysideup"]];
  const SIZE_TOKEN = {...SIZE, extralarge:1.5};
  const PREP_TOKEN = new Set([...PREP.filter(p => !p.includes(" ")), "hardboiled", "overeasy", "sunnysideup"]);
  const FAT_TOKEN = new Set(["scrambled","fried","sauteed","sautéed","overeasy","sunnysideup"]);
  const UNIT_TOKEN = {...UNIT_WORDS, floz:"floz"};
  const PREP_LABEL = {hardboiled:"hard-boiled", overeasy:"over-easy", sunnysideup:"sunny-side-up"};

  function parseSegment(segment) {
    let text = segment;
    for (const [re, to] of PHRASES) text = text.replace(re, to);
    const tokens = text.split(" ").filter(Boolean);
    let qty = null, vague = false, i = 0;
    const lead = readNumber(tokens, 0);
    if (lead) { qty = lead.value; vague = !!lead.vague; i = lead.used; }
    const rest = tokens.slice(i);
    const hit = findFood(rest);
    if (!hit) return {unresolved:segment};
    let unit = null, size = 1, sizeWord = "";
    const prep = [];
    for (let j = 0; j < rest.length; j++) {
      if (j >= hit.from && j < hit.to) continue;
      const t = rest[j];
      if (PREP_TOKEN.has(t)) { prep.push(t); continue; }
      if (Object.hasOwn(SIZE_TOKEN, t)) { size = SIZE_TOKEN[t]; sizeWord = t === "extralarge" ? "extra large" : t; continue; }
      if (Object.hasOwn(UNIT_TOKEN, t) && !unit) { unit = UNIT_TOKEN[t]; continue; }
      if (qty === null) { const n = readNumber(rest, j); if (n) { qty = n.value; vague = !!n.vague; j += n.used - 1; continue; } }
      if (FILLER.has(t) || t === "a" || t === "an") continue;
      // A word that isn't part of the food name means a different or mixed food ("chicken sandwich",
      // "steak burrito"): leave it for review rather than guess.
      return {unresolved:segment};
    }
    const food = hit.food;
    const stated = qty !== null;
    // No amount with a plural name ("eggs", "tomatoes") means more than one: use the usual portion, at least 2.
    const plural = !stated && food.base === "each" && !unit && rest[hit.to - 1] !== sing(rest[hit.to - 1]);
    if (!stated) qty = plural ? Math.max(2, food.def) : 1;
    const base = toBase(food, qty, unit);
    if (base === null || !Number.isFinite(base) || base <= 0) return {unresolved:segment, reason:"unit"};
    if (base > food.def * 40) return {unresolved:segment, reason:"amount"};   // "200 eggs" is a typo, not a meal
    const sized = food.size ? base * size : base;
    const v = food.per.map(x => x * sized);
    const assumptions = [];
    const portionAssumed = !unit && food.base !== "each";
    if (portionAssumed) assumptions.push(`assumed ${amountText(food, qty, null, sized, sizeWord)}`);
    else if (plural) assumptions.push(`assumed ${amountText(food, qty, null, sized, sizeWord)}`);
    else if (!stated && food.base === "each" && food.def !== 1) assumptions.push(`assumed 1${food.unitWord && food.unitWord !== "large" ? " " + food.unitWord : ""}`);
    if (vague) assumptions.push("amount was approximate");
    if (prep.some(p => FAT_TOKEN.has(p))) assumptions.push("cooking butter or oil not included");
    if (food.note) assumptions.push(food.note);
    if (food.v) assumptions.push("brands and recipes vary widely");
    const prepToken = prep.find(p => p !== "cooked" && p !== "plain" && p !== "fresh") || "";
    const prepWord = PREP_LABEL[prepToken] || prepToken;
    const label = prepWord ? prepWord[0].toUpperCase() + prepWord.slice(1) + " " + food.n.charAt(0).toLowerCase() + food.n.slice(1) : food.n;
    const name = `${label} (${amountText(food, qty, unit, sized, sizeWord)})`.slice(0, 120);
    const confidence = food.v || vague || portionAssumed || plural ? "medium" : "high";
    return {item:{name, food:food.n, cal:Math.round(v[0]), protein:Math.round(v[1] * 10) / 10, carbs:Math.round(v[2] * 10) / 10,
      fat:Math.round(v[3] * 10) / 10, fiber:Math.round(v[4] * 10) / 10, ...microsFor(food, sized), confidence, assumptions}};
  }

  // Returns {items, unresolved, complete}. complete means every part of the text was understood.
  function parseMeal(text) {
    const raw = String(text || "").slice(0, 1200);
    const items = [], unresolved = [];
    for (const segment of segments(raw)) {
      const words = segment.split(" ").filter(w => !FILLER.has(w));
      if (!words.length) continue;
      const r = parseSegment(segment);
      if (r.item) items.push(r.item); else unresolved.push(r.unresolved);
    }
    return {items:items.slice(0, 20), unresolved, complete:items.length > 0 && !unresolved.length};
  }

  // Dashboard math. A ring never claims progress for an unrecorded nutrient, and remaining never goes negative:
  // over target is reported as "over".
  function ring(consumed, target) {
    const c = Number.isFinite(consumed) && consumed > 0 ? consumed : 0;
    if (!Number.isFinite(target) || target <= 0) return {pct:0, remaining:null, over:0, hasTarget:false};
    return {pct:Math.min(1, c / target), remaining:Math.max(0, Math.round(target - c)), over:Math.max(0, Math.round(c - target)), hasTarget:true};
  }
  // Share of recorded calories from each macro (only entries that record that macro count).
  function macroSplit(totals) {
    const p = (totals.protein || 0) * 4, c = (totals.carbs || 0) * 4, f = (totals.fat || 0) * 9, sum = p + c + f;
    if (!sum) return null;
    return {protein:Math.round(p / sum * 100), carbs:Math.round(c / sum * 100), fat:Math.round(f / sum * 100)};
  }
  // Foods logged recently, newest first, one per name, for one-tap re-logging. Reads stored diary days only.
  function recentFoods(food, today, days = 14, limit = 8) {
    const out = [], seen = new Set();
    if (!food || typeof food !== "object") return out;
    const keys = Object.keys(food).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today).sort().reverse();
    const oldest = new Date(Date.parse(today) - days * 86400e3).toISOString().slice(0, 10);
    for (const d of keys) {
      if (d < oldest) break;
      const rows = Array.isArray(food[d]) ? food[d] : [];
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        if (!r || typeof r.name !== "string" || !r.name.trim()) continue;
        if (!(typeof r.cal === "number" && Number.isFinite(r.cal) && r.cal >= 0)) continue;
        const k = r.name.trim().toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k); out.push({day:d, entry:r});
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  // Coach questions about today's diary that can be answered on the device, read-only:
  // "how much protein do I have left?", "how many calories have I eaten today?", "how much water have I had?".
  // Anything about what someone should eat, or another day, is not matched and goes to the usual Coach.
  const NUTRIENT = {protein:"protein", calories:"cal", calorie:"cal", kcal:"cal", cals:"cal", carbs:"carbs", carb:"carbs",
    carbohydrates:"carbs", fat:"fat", fats:"fat", water:"water", fiber:"fiber", fibre:"fiber"};
  function parseNutritionQuestion(text) {
    const q = String(text || "").toLowerCase().replace(/[’']/g, "").replace(/[?.!]+/g, " ").replace(/\s+/g, " ").trim();
    if (q.length > 90 || /\b(should|could|would|need to|supposed|yesterday|week|tomorrow|last|ago|for (breakfast|lunch|dinner))\b/.test(q)) return null;
    let m = /^(?:hey coach )?(?:how (?:much|many)(?: grams of)? |what(?:s| is| are) my )(protein|calories|calorie|kcal|cals|carbs|carb|carbohydrates|fats?|water|fiber|fibre)(?: do i have| have i got| is| are| i have)? (?:left|remaining)(?: for| today| for today)?$/.exec(q)
      || /^(protein|calories|carbs|fat|water) (?:left|remaining)(?: today)?$/.exec(q);
    if (m) return {kind:"left", nutrient:NUTRIENT[m[1]]};
    m = /^(?:hey coach )?how (?:much|many)(?: grams of)? (protein|calories|calorie|kcal|cals|carbs|carb|carbohydrates|fats?|water|fiber|fibre) (?:have i|did i|i)(?: had| have| eaten| eat| ate| logged| drunk| drank| drink| had so far)(?: so far)?(?: today)?$/.exec(q);
    if (m) return {kind:"eaten", nutrient:NUTRIENT[m[1]]};
    return null;
  }

  // The last 7 days ending yesterday plus today, from recorded amounts only. A day with nothing logged is "not
  // logged", never zero eaten. Averages use logged days; target hits count only days with that nutrient recorded.
  function weekTrend(food, today, targets = {}, waterMlByDay = null, waterTarget = 0, span = 7) {
    const days = [], n = span === 30 ? 30 : 7;
    for (let i = n - 1; i >= 0; i--) {
      const day = new Date(Date.parse(today + "T00:00:00Z") - i * 86400e3).toISOString().slice(0, 10);
      const rows = Array.isArray(food?.[day]) ? food[day].filter(r => r && typeof r === "object") : [];
      const sum = k => { const known = rows.filter(r => typeof r[k] === "number" && Number.isFinite(r[k]) && r[k] >= 0); return known.length ? known.reduce((t, r) => t + r[k], 0) : null; };
      days.push({day, logged:rows.length > 0, cal:rows.length ? sum("cal") : null, protein:rows.length ? sum("protein") : null,
        water:waterMlByDay ? (waterMlByDay[day] || 0) : null, today:day === today});
    }
    const past = days.filter(d => !d.today);                 // today is still in progress
    const logged = past.filter(d => d.logged && d.cal != null);
    const avg = logged.length ? Math.round(logged.reduce((t, d) => t + d.cal, 0) / logged.length) : null;
    const proteinDays = past.filter(d => d.protein != null);
    const proteinHit = targets.protein > 0 ? proteinDays.filter(d => d.protein >= targets.protein * .95).length : null;
    const waterHit = waterMlByDay && waterTarget > 0 ? past.filter(d => d.water >= waterTarget).length : null;
    const calInRange = targets.cal > 0 ? logged.filter(d => Math.abs(d.cal - targets.cal) <= targets.cal * .1).length : null;
    return {days, loggedDays:logged.length, avgCal:avg, proteinHit, proteinDays:proteinDays.length, waterHit, calInRange, pastDays:past.length};
  }

  // Search for manual entry: foods already in the diary first (the person's own recorded values), then the
  // typical-values table at its usual portion. Names match by word start; nothing is invented.
  function searchFoods(query, food, limit = 8) {
    const q = key(query).trim();
    if (q.length < 2) return [];
    const words = q.split(" ");
    const hit = name => { const k = " " + key(name); return words.every(w => k.includes(" " + w)); };
    const out = [], seen = new Set();
    const days = food && typeof food === "object" ? Object.keys(food).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse() : [];
    for (const d of days) for (const r of (Array.isArray(food[d]) ? food[d] : []).slice().reverse()) {
      if (!r || typeof r.name !== "string" || !(typeof r.cal === "number" && Number.isFinite(r.cal)) || !hit(r.name)) continue;
      const k = r.name.trim().toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      out.push({name:r.name.trim().slice(0, 120), cal:r.cal, protein:r.protein, carbs:r.carbs, fat:r.fat, ...nutrientsOf(r), from:"diary"});
      if (out.length >= limit) return out;
    }
    for (const f of T) {
      if (![f.n, ...f.a].some(hit)) continue;
      const units = f.def, v = f.per.map(x => x * units);
      const item = {name:`${f.n} (${amountText(f, f.base === "each" ? units : 1, null, units, "")})`.slice(0, 120),
        cal:Math.round(v[0]), protein:Math.round(v[1] * 10) / 10, carbs:Math.round(v[2] * 10) / 10, fat:Math.round(v[3] * 10) / 10, fiber:Math.round(v[4] * 10) / 10, ...microsFor(f, units)};
      const k = item.name.toLowerCase(); if (seen.has(k)) continue; seen.add(k);
      out.push({...item, from:"table"});
      if (out.length >= limit) break;
    }
    return out;
  }

  // Nutrition label photo: the AI reads the printed panel; this keeps only values that are printed and possible.
  // Per serving as printed. Anything missing stays missing; the person reviews every number before saving.
  const LABEL_FIELDS = [["cal","calories",3000],["protein","protein_g",300],["carbs","carbs_g",500],["fat","fat_g",300],
    ["fiber","fiber_g",150], ...NUTRIENTS.slice(1).map(n => [n.key, n.field, n.max])];
  function labelFromAi(json) {
    if (!json || typeof json !== "object") return null;
    const per = {};
    for (const [k, field, max] of LABEL_FIELDS) {
      const v = typeof json[field] === "number" ? json[field] : typeof json[field] === "string" && /^\d+(?:\.\d+)?$/.test(json[field].trim()) ? Number(json[field]) : NaN;
      if (Number.isFinite(v) && v >= 0 && v <= max) per[k] = Math.round(v * 10) / 10;
    }
    if (per.cal == null) return null;                                   // no calories read: not a usable label
    if (per.sugar != null && per.carbs != null && per.sugar > per.carbs + 1) delete per.sugar;
    if (per.fiber != null && per.carbs != null && per.fiber > per.carbs + 1) delete per.fiber;
    if (per.satFat != null && per.fat != null && per.satFat > per.fat + 1) delete per.satFat;
    const text = v => typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    const macroCal = (per.protein || 0) * 4 + (per.carbs || 0) * 4 + (per.fat || 0) * 9;
    const mismatch = per.protein != null && per.carbs != null && per.fat != null && per.cal > 20 && Math.abs(macroCal - per.cal) > Math.max(40, per.cal * .25);
    return {name:text(json.name), serving:text(json.serving), per, mismatch};
  }
  function scaleLabel(per, servings) {
    if (!Number.isFinite(servings) || servings <= 0 || servings > 20) return null;
    return Object.fromEntries(Object.entries(per).map(([k, v]) => [k, k === "cal" ? Math.round(v * servings) : roundNutrient(k, v * servings)]));
  }

  // Grocery list from a meal outline: each ingredient once, how many meals use it, grouped by store aisle.
  // Amounts aren't invented: the outline has none, so the list says how often each item is used.
  const AISLES = [["Produce",/spinach|tomato|cucumber|lemon|lime|bell pepper|pepper|broccoli|onion|garlic|ginger|avocado|banana|berr|apple|lettuce|greens|kale|carrot|corn|sweet potato|potato|zucchini|mushroom|herb|cilantro|parsley|basil|fruit|vegetable|salad|celery|cabbage|squash|asparagus|orange|grape|mango/],
    ["Meat, fish and eggs",/chicken|turkey|beef|steak|pork|fish|salmon|tuna|shrimp|cod|egg|bacon|sausage|ham/],
    ["Dairy and alternatives",/milk|yogurt|cheese|cottage|butter|cream|kefir|tofu|tempeh/],
    ["Grains and bread",/rice|quinoa|oat|pasta|bread|tortilla|wrap|bagel|noodle|couscous|barley|cereal|granola/],
    ["Beans, nuts and seeds",/lentil|bean|chickpea|hummus|almond|peanut|walnut|cashew|seed|nut/],
    ["Pantry",/./]];
  function groceryList(ingredientLists) {
    const counts = new Map();
    for (const list of ingredientLists || []) {
      const items = (Array.isArray(list) ? list : String(list || "").split(",")).map(x => String(x).trim().toLowerCase()).filter(Boolean);
      for (const item of new Set(items)) counts.set(item, (counts.get(item) || 0) + 1);
    }
    const groups = new Map(AISLES.map(([a]) => [a, []]));
    for (const [item, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
      const aisle = AISLES.find(([, re]) => re.test(item))[0];
      groups.get(aisle).push({item, count});
    }
    return [...groups].filter(([, items]) => items.length).map(([aisle, items]) => ({aisle, items}));
  }
  const groceryText = groups => groups.map(g => `${g.aisle}\n${g.items.map(i => `- ${i.item}${i.count > 1 ? ` (${i.count} meals)` : ""}`).join("\n")}`).join("\n\n");

  // Shopping totals for the exact portioned plan, not the alternative recipe outline.
  // Never combine mismatched units or convert cooked quantities to raw purchase weights.
  function portionGroceryList(days) {
    const totals = new Map();
    for (const day of days || []) for (const meal of day.meals || []) {
      const seen = new Set();
      for (const row of meal.items || []) {
        if (typeof row?.name !== "string" || !row.name.trim() || typeof row.unit !== "string" ||
            !row.unit.trim() || !Number.isFinite(row.amount) || row.amount <= 0) continue;
        const item = row.name.trim(), unit = row.unit.trim(), key = JSON.stringify([item.toLowerCase(), unit]);
        const entry = totals.get(key) || {item, unit, amount:0, count:0};
        entry.amount = Math.round((entry.amount + row.amount) * 100) / 100;
        if (!seen.has(key)) { entry.count++; seen.add(key); }
        totals.set(key, entry);
      }
    }
    const groups = new Map(AISLES.map(([aisle]) => [aisle, []]));
    for (const item of [...totals.values()].sort((a,b)=>a.item.localeCompare(b.item)||a.unit.localeCompare(b.unit))) {
      groups.get(AISLES.find(([,re])=>re.test(item.item.toLowerCase()))[0]).push(item);
    }
    return [...groups].filter(([,items])=>items.length).map(([aisle,items])=>({aisle,items}));
  }
  const groceryLine = i => Number.isFinite(i.amount)
    ? `${i.item} — ${i.amount}${i.unit==="each"?"": " "+i.unit} (${i.count} meal${i.count===1?"":"s"})`
    : `${i.item} (${i.count} meal${i.count===1?"":"s"})`;
  const groceryDocument = ({groups,title,days,meals,note}) => [title,`${days} day${days===1?"":"s"} · ${meals} planned meal${meals===1?"":"s"}`,note,
    ...groups.map(g=>[g.aisle,...g.items.map(i=>`[ ] ${groceryLine(i)}`)].join("\n"))].filter(Boolean).join("\n\n");
  // A small ASCII-only multipage PDF for printing/sharing on devices without window.print.
  // Every offset is measured in bytes because the PDF contains only ASCII.
  function groceryPdf(text) {
    const ascii = String(text).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[—–]/g,"-").replace(/·/g," | ").replace(/[^\x20-\x7e\n]/g,"?");
    const lines = ascii.split("\n").flatMap(line=>{
      if(!line) return [""];
      const out=[]; let rest=line;
      while(rest.length>88){let cut=rest.lastIndexOf(" ",88);if(cut<=0)cut=88;out.push(rest.slice(0,cut));rest=rest.slice(cut).trimStart();}
      return [...out,rest];
    });
    const pages = Array.from({length:Math.max(1,Math.ceil(lines.length/48))},(_,i)=>lines.slice(i*48,(i+1)*48));
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${4+i*2} 0 R`).join(" ")}] >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    const pdfString = v => v.replace(/[\\()]/g, c=>"\\"+c);
    for (const [i,page] of pages.entries()) {
      const content=`BT /F1 11 Tf 14 TL 42 750 Td ${page.map((line,j)=>`${j?"T* ":""}(${pdfString(line)}) Tj`).join("\n")} ET`;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5+i*2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    }
    let pdf="%PDF-1.4\n", offsets=[0];
    for (const [i,obj] of objs.entries()){offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;}
    const xref=pdf.length;
    return pdf+`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n ").join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  }

  // Meal ideas around training, built from the typical-values table so every number is computed, not guessed.
  // Each idea lists what it contains, so diets and exclusions from the fitness profile can rule it out.
  const IDEAS = {
    post:[
      ["Chicken and rice", [["Chicken breast, cooked",5],["White rice, cooked",1]], ["meat"]],
      ["Greek yogurt and banana", [["Greek yogurt, nonfat",1],["Banana",1]], ["milk"]],
      ["Protein shake and a bagel", [["Protein shake (ready to drink)",1],["Bagel",1]], ["milk","wheat","gluten"]],
      ["Tuna on toast", [["Tuna, canned in water",1],["Whole wheat toast",2]], ["fish","wheat","gluten"]],
      ["Eggs and toast", [["Egg",3],["Whole wheat toast",2]], ["eggs","wheat","gluten"]],
      ["Tofu rice bowl with broccoli", [["Tofu, firm",6],["White rice, cooked",1],["Broccoli, cooked",1]], ["soy"]],
      ["Black beans and rice", [["Black beans, cooked",1],["Brown rice, cooked",1]], []],
      ["Salmon and sweet potato", [["Salmon, cooked",5],["Sweet potato",1]], ["fish"]],
      ["Cottage cheese and blueberries", [["Cottage cheese, 2%",1],["Blueberries",1]], ["milk"]],
    ],
    pre:[
      ["Banana with peanut butter", [["Banana",1],["Peanut butter",1]], ["peanuts"]],
      ["Oatmeal and banana", [["Oatmeal, cooked",1],["Banana",1]], ["oats"]],
      ["Bagel with jam", [["Bagel",1],["Jam or jelly",1]], ["wheat","gluten"]],
      ["Toast with honey", [["Whole wheat toast",2],["Honey",1]], ["wheat","gluten"]],
      ["Greek yogurt and blueberries", [["Greek yogurt, nonfat",.75],["Blueberries",1]], ["milk"]],
      ["A banana", [["Banana",1]], []],
      ["Rice with a little chicken", [["White rice, cooked",1],["Chicken breast, cooked",3]], ["meat"]],
    ]};
  const ANIMAL = ["meat","fish","shellfish","milk","eggs"];
  function ideaAllowed(idea, prefs) {
    const [name, parts, tags] = idea, diet = prefs?.diet || "any";
    if (diet === "vegan" && tags.some(t => ANIMAL.includes(t)) ) return false;
    if (diet === "vegetarian" && tags.some(t => t === "meat" || t === "fish" || t === "shellfish")) return false;
    if (diet === "pescatarian" && tags.includes("meat")) return false;
    const excluded = (Array.isArray(prefs?.exclusions) ? prefs.exclusions : []).map(x => String(x).toLowerCase());
    if (tags.some(t => excluded.includes(t) || (t === "peanuts" && excluded.includes("peanuts")))) return false;
    if (excluded.includes("gluten") && tags.includes("oats")) return false;    // oats are often cross-contaminated
    const words = String(prefs?.avoid || "").toLowerCase().split(/[,;\n]+|\band\b/).map(w => w.trim()).filter(w => w.length > 2);
    const text = (name + " " + parts.map(p => p[0]).join(" ")).toLowerCase();
    return !words.some(w => text.includes(w) || text.includes(w.replace(/s$/, "")));
  }
  function ideaTotals(parts) {
    const t = [0, 0, 0, 0];
    for (const [n, units] of parts) { const f = T.find(x => x.n === n); if (!f) return null; f.per.slice(0, 4).forEach((v, i) => { t[i] += v * units; }); }
    return {cal:Math.round(t[0]), protein:Math.round(t[1]), carbs:Math.round(t[2]), fat:Math.round(t[3])};
  }
  function mealIdeas(when, remaining = {}, prefs = {}, limit = 3) {
    const list = (IDEAS[when] || IDEAS.post).filter(i => ideaAllowed(i, prefs)).map(([name, parts]) => ({name, ...ideaTotals(parts)})).filter(i => Number.isFinite(i.cal));
    const room = Number.isFinite(remaining.cal) && remaining.cal > 0 ? remaining.cal + 100 : null;
    const fits = room == null ? list : list.filter(i => i.cal <= room);
    const pool = fits.length ? fits : list.slice().sort((a, b) => a.cal - b.cal);
    const score = when === "pre" ? i => i.carbs - i.fat * 2 - i.cal / 15 : i => i.protein * 2 + i.carbs / 4 - i.fat;
    return {ideas:pool.slice().sort((a, b) => score(b) - score(a)).slice(0, limit), overBudget:room != null && !fits.length};
  }
  function parseMealTimingQuestion(text) {
    const q = String(text || "").toLowerCase().replace(/[’']/g, "").replace(/[?.!]+/g, " ").replace(/\s+/g, " ").trim();
    if (q.length > 90) return null;
    let m = /^(?:hey coach )?what (?:should|can|could|do) i (?:eat|have)(?: to eat)? (after|before)(?: (?:this|my|a|the|todays|tonights))? (?:workout|training|lift|lifting|session|run|ride|practice|gym|leg day|game)(?: today| tonight)?$/.exec(q);
    if (m) return {when:m[1] === "before" ? "pre" : "post"};
    m = /^(?:give me |any |some )?(post|pre)[ -]?workout (?:meal|snack|food)s?(?: ideas?)?$/.exec(q);
    if (m) return {when:m[1]};
    return null;
  }

  // Favorite foods: a copy of the recorded values, one per name (newest wins), at most 30.
  const FAV_FIELDS = ["cal","protein","carbs","fat",...NUTRIENT_KEYS];
  function cleanFavorites(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.filter(f => f && typeof f.name === "string" && f.name.trim() && typeof f.cal === "number" && Number.isFinite(f.cal) && f.cal >= 0)
      .filter(f => { const k = f.name.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 30);
  }
  function toggleFavorite(list, entry, id) {
    const current = cleanFavorites(list), k = String(entry?.name || "").trim().toLowerCase();
    if (!k) return current;
    if (current.some(f => f.name.trim().toLowerCase() === k)) return current.filter(f => f.name.trim().toLowerCase() !== k);
    const fav = {id:String(id), name:entry.name.trim().slice(0, 120)};
    for (const f of FAV_FIELDS) if (typeof entry[f] === "number" && Number.isFinite(entry[f]) && entry[f] >= 0) fav[f] = entry[f];
    Object.assign(fav, nutrientsOf(entry));
    if (fav.cal == null) return current;
    return cleanFavorites([fav, ...current]);
  }
  const isFavorite = (list, name) => cleanFavorites(list).some(f => f.name.trim().toLowerCase() === String(name || "").trim().toLowerCase());

  // A recipe's typical total from its ingredient list at the table's usual portions. Only when every ingredient is
  // known; otherwise null, so a partial number is never shown as the meal's total.
  function mealEstimate(ingredients) {
    const r = parseMeal(Array.isArray(ingredients) ? ingredients.join(", ") : String(ingredients || ""));
    if (!r.complete) return null;
    const t = r.items.reduce((a, i) => ({cal:a.cal + i.cal, protein:a.protein + i.protein, carbs:a.carbs + i.carbs, fat:a.fat + i.fat}), {cal:0, protein:0, carbs:0, fat:0});
    return {cal:Math.round(t.cal), protein:Math.round(t.protein), carbs:Math.round(t.carbs), fat:Math.round(t.fat)};
  }

  // Scale a planned day toward a calorie target: one factor for every portion, kept between 0.6 and 1.6 so the
  // plan stays recognisable; outside that range the day needs another meal, not bigger or smaller plates.
  function scaleDay(total, targetCal) {
    if (!total || !(total.cal > 0) || !(targetCal > 0)) return null;
    const raw = targetCal / total.cal;
    const factor = Math.round(Math.min(1.6, Math.max(.6, raw)) * 20) / 20;
    return {factor, cal:Math.round(total.cal * factor), protein:Math.round(total.protein * factor),
      fits:raw >= .6 && raw <= 1.6, direction:raw > 1.6 ? "add" : raw < .6 ? "remove" : null};
  }

  // ---- Meal slots (Breakfast, Lunch, Dinner, Snacks, plus meals the person adds), kept apart from the foods ----
  // Stored as {v:1, days:{"YYYY-MM-DD":{entryId:slotKey|""}}, slots?:[{key,label}]}; "" means not sorted.
  // slots, once the person adds, renames, reorders or removes a meal, is the full ordered list (like MyNetDiary's
  // custom meals): any meal can be renamed, moved or removed as long as one remains; added meals have keys "c_" + 6
  // letters or digits. A built-in meal missing from the list was removed by the person.
  const MEAL_SLOTS = [["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"], ["snack", "Snacks"]];
  const BUILTIN = new Set(MEAL_SLOTS.map(([k]) => k));
  const CUSTOM_KEY = /^c_[a-z0-9]{6}$/;
  const MAX_SLOTS = 12, LABEL_MAX = 30;
  const slotKeyOk = k => typeof k === "string" && (BUILTIN.has(k) || CUSTOM_KEY.test(k));
  const cleanLabel = l => typeof l === "string" ? l.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX) : "";
  const validDay = d => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  function cleanSlots(list) {
    if (!Array.isArray(list)) return null;
    const out = [], seen = new Set();
    for (const s of list) {
      const key = s?.key, label = cleanLabel(s?.label);
      if (!slotKeyOk(key) || seen.has(key) || !label || out.length >= MAX_SLOTS) continue;
      seen.add(key); out.push({key, label});
    }
    return out.length ? out : null;
  }
  // The person's meals in order, as [key, label] pairs.
  function mealSlots(value) {
    const list = cleanSlots(value?.slots);
    return list ? list.map(s => [s.key, s.label]) : MEAL_SLOTS.map(([k, l]) => [k, l]);
  }
  const slotLabel = (value, key) => mealSlots(value).find(([k]) => k === key)?.[1] || "";
  function mealForHour(hour) {
    const h = Number(hour);
    if (!Number.isFinite(h)) return "snack";
    if (h >= 4 && h < 11) return "breakfast";
    if (h >= 11 && h < 16) return "lunch";
    if (h >= 16 && h < 21) return "dinner";
    return "snack";
  }
  function cleanMealMap(value, today, keepDays = 400) {
    const out = {v:1, days:{}};
    const slots = cleanSlots(value?.slots);
    if (slots) out.slots = slots;
    const days = value && typeof value === "object" && value.days && typeof value.days === "object" ? value.days : {};
    const cutoff = validDay(today) ? new Date(new Date(today + "T12:00:00").getTime() - keepDays * 864e5).toISOString().slice(0, 10) : "";
    for (const [day, map] of Object.entries(days)) {
      if (!validDay(day) || (cutoff && day < cutoff) || !map || typeof map !== "object") continue;
      const clean = {};
      for (const [id, slot] of Object.entries(map)) if (typeof id === "string" && id && id.length <= 80 && (slot === "" || slotKeyOk(slot))) clean[id] = slot;
      if (Object.keys(clean).length) out.days[day] = clean;
    }
    return out;
  }
  const hasSlot = (map, key) => mealSlots(map).some(([k]) => k === key);
  // The time-of-day meal when it exists; when the person removed it, the nearest remaining built-in meal by time,
  // else their first meal. Foods are always movable afterwards.
  const NEAREST = {breakfast:["breakfast", "lunch", "snack", "dinner"], lunch:["lunch", "snack", "breakfast", "dinner"],
    dinner:["dinner", "snack", "lunch", "breakfast"], snack:["snack", "dinner", "lunch", "breakfast"]};
  function autoSlot(map, hour) {
    const keys = mealSlots(map).map(([k]) => k);
    return NEAREST[mealForHour(hour)].find(k => keys.includes(k)) || keys[0] || "";
  }
  // Give newly logged foods on today a meal: the meal the person chose to add to, otherwise the one for the time of
  // day. The first time a day is seen, foods already there stay "not sorted" (they were logged before slots existed).
  // Foods on other days are never sorted automatically. Returns {map, changed}.
  function assignMeals(value, day, ids, {today, hour, pending} = {}) {
    const map = cleanMealMap(value, today);
    const list = (ids || []).filter(id => typeof id === "string" && id);
    if (!validDay(day) || day !== today || !list.length) return {map, changed:false};
    const firstSight = value == null || !value.days;
    const current = {...(map.days[day] || {})};
    let changed = false;
    const slot = pending && hasSlot(map, pending) ? pending : autoSlot(map, hour);
    for (const id of list) {
      if (Object.prototype.hasOwnProperty.call(current, id)) continue;
      current[id] = firstSight ? "" : slot; changed = true;
    }
    if (changed) map.days[day] = current;
    return {map, changed:changed || firstSight};
  }
  function setMeal(value, day, id, slot, today) {
    const map = cleanMealMap(value, today);
    if (!validDay(day) || typeof id !== "string" || !id || !(slot === "" || hasSlot(map, slot))) return map;
    map.days[day] = {...(map.days[day] || {}), [id]: slot};
    return map;
  }
  // Editing the meal list. Each returns {map, ok, key?, reason?}; the map is unchanged when ok is false.
  const slotsOf = map => mealSlots(map).map(([key, label]) => ({key, label}));
  function addMealSlot(value, label, {after, today, rand = Math.random} = {}) {
    const map = cleanMealMap(value, today), list = slotsOf(map), name = cleanLabel(label);
    if (!name) return {map, ok:false, reason:"name"};
    if (list.length >= MAX_SLOTS) return {map, ok:false, reason:"full"};
    if (list.some(s => s.label.toLowerCase() === name.toLowerCase())) return {map, ok:false, reason:"duplicate"};
    let key = "";
    for (let i = 0; i < 20 && (!key || list.some(s => s.key === key)); i++)
      key = "c_" + Array.from({length:6}, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(rand() * 36) % 36]).join("");
    const at = after === "" ? 0 : after && list.some(s => s.key === after) ? list.findIndex(s => s.key === after) + 1 : list.length;
    list.splice(at, 0, {key, label:name});
    map.slots = list;
    return {map, ok:true, key};
  }
  function renameMealSlot(value, key, label, today) {
    const map = cleanMealMap(value, today), list = slotsOf(map), name = cleanLabel(label), s = list.find(x => x.key === key);
    if (!s) return {map, ok:false, reason:"missing"};
    if (!name) return {map, ok:false, reason:"name"};
    if (list.some(x => x.key !== key && x.label.toLowerCase() === name.toLowerCase())) return {map, ok:false, reason:"duplicate"};
    s.label = name; map.slots = list;
    return {map, ok:true, key};
  }
  function moveMealSlot(value, key, step, today) {
    const map = cleanMealMap(value, today), list = slotsOf(map), i = list.findIndex(x => x.key === key), j = i + (step < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return {map, ok:false, reason:"edge"};
    [list[i], list[j]] = [list[j], list[i]]; map.slots = list;
    return {map, ok:true, key};
  }
  // Removing a meal keeps its foods; they show under "Not sorted" so nothing logged disappears. One meal always stays.
  function removeMealSlot(value, key, today) {
    const map = cleanMealMap(value, today);
    if (!hasSlot(map, key)) return {map, ok:false, reason:"missing"};
    if (mealSlots(map).length <= 1) return {map, ok:false, reason:"last"};
    map.slots = slotsOf(map).filter(s => s.key !== key);
    for (const day of Object.keys(map.days)) for (const [id, slot] of Object.entries(map.days[day])) if (slot === key) map.days[day][id] = "";
    return {map, ok:true, key};
  }
  // Group a day's foods for display, keeping each food's position in the day list (actions use it).
  function groupByMeal(items, value, day, {showEmpty = false} = {}) {
    const slots = value?.days?.[day] || {};
    const groups = mealSlots(value).map(([key, label]) => ({key, label, rows:[]})), other = {key:"", label:"Not sorted", rows:[]};
    (items || []).forEach((f, i) => {
      const slot = f && typeof f.id === "string" ? slots[f.id] : undefined;
      (groups.find(g => g.key === slot) || other).rows.push({f, i});
    });
    const total = (rows, k) => Math.round(rows.reduce((a, {f}) => a + (Number.isFinite(Number(f?.[k])) && f?.[k] !== null && f?.[k] !== "" ? Number(f[k]) : 0), 0));
    return [...groups, other].filter(g => g.rows.length || (showEmpty && g.key))
      .map(g => ({...g, cal:total(g.rows, "cal"), protein:total(g.rows, "protein")}));
  }

  const api = {NUTRIENTS, DEFAULT_NUTRIENTS, customNutrientKey, customNutrientOf, nutrientOf, trackedNutrients, nutrientText, nutrientTotal, nutrientsOf, roundNutrient, mealSwaps, prepPlan, MEAL_SLOTS, mealSlots, slotLabel, autoSlot, addMealSlot, renameMealSlot, moveMealSlot, removeMealSlot, mealForHour, cleanMealMap, assignMeals, setMeal, groupByMeal, scaleDay, mealEstimate, cleanFavorites, toggleFavorite, isFavorite, parseMeal, segments, ring, macroSplit, recentFoods, parseNutritionQuestion, weekTrend, searchFoods, labelFromAi, scaleLabel, groceryList, groceryText, portionGroceryList, groceryLine, groceryDocument, groceryPdf, mealIdeas, parseMealTimingQuestion, table:T, key};
  // Swap options for one planned meal: the allowed meals closest in calories and protein (the caller passes only
  // meals that already pass the person's diet, allergen and avoid filters). Meals without an estimate are skipped.
  function mealSwaps(current, options, limit = 2) {
    if (!current || !(current.cal > 0)) return [];
    const dist = o => Math.abs(o.cal - current.cal) / current.cal + Math.abs(o.protein - current.protein) / Math.max(current.protein, 10);
    return (options || []).filter(o => o && o.id !== current.id && o.cal > 0 && Number.isFinite(o.protein) && dist(o) <= .6)
      .sort((a, b) => dist(a) - dist(b) || a.name.localeCompare(b.name)).slice(0, limit);
  }
  // Meal prep: meals that appear more than once in the plan, so they can be cooked once and portioned.
  function prepPlan(schedule) {
    const counts = new Map();
    for (const id of (schedule || []).flat()) if (id) counts.set(id, (counts.get(id) || 0) + 1);
    return [...counts].filter(([, n]) => n > 1).map(([id, count]) => ({id, count})).sort((a, b) => b.count - a.count || String(a.id).localeCompare(String(b.id)));
  }

  if (typeof module === "object" && module.exports) module.exports = api; else root.RWNutrition = api;
})(typeof window === "undefined" ? globalThis : window);
