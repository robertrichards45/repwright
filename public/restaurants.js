/* BeyondRep restaurant nutrition: official, publicly published values only, each chain with its source page and the
   date it was read. Nothing here is estimated; a chain or item that isn't listed is answered as unavailable, never
   guessed. Rows: [item, category, serving, calories, fat g, carbs g, protein g, sodium mg, fiber g, sugar g, flags].
   Flags (from the menu description, not the nutrition table): "m" contains meat or fish, "v" meatless, "s" sharing
   size (searchable, never suggested as one person's meal). Unflagged means unknown and is never offered to a
   vegetarian. Vegan details aren't known for any chain, so vegan diets get no menu suggestions.
   Allergen details are not stored: answers tell the person to confirm allergens with the restaurant. */
(function (root) {
  "use strict";
  const CHAINS = [
    {id:"chick-fil-a", name:"Chick-fil-A", aliases:["chick fil a","chickfila","chick-fil-a","cfa"],
      source:"https://www.chick-fil-a.com/nutrition-allergens", retrieved:"2026-12-18", items:[
      ["Chick-fil-A Chicken Sandwich","Entrées","183 g",420,16,41,29,1470,1,6,"m"],
      ["Spicy Chicken Sandwich","Entrées","188 g",450,18,44,28,1740,1,6,"m"],
      ["Chick-fil-A Deluxe Sandwich","Entrées","247 g",490,21,43,32,1710,1,7,"m"],
      ["Chick-fil-A Deluxe Sandwich, no cheese","Entrées","233 g",430,16,42,29,1480,1,7,"m"],
      ["Spicy Deluxe Sandwich","Entrées","259 g",540,24,46,34,1890,2,7,"m"],
      ["Spicy Deluxe Sandwich, no cheese","Entrées","238 g",460,18,46,28,1740,2,7,"m"],
      ["Grilled Chicken Sandwich","Entrées","206 g",390,11,45,28,765,3,11,"m"],
      ["Grilled Chicken Club Sandwich","Entrées","237 g",520,22,45,37,1055,3,12,"m"],
      ["Grilled Chicken Club Sandwich, no cheese","Entrées","216 g",440,15,45,31,905,3,11,"m"],
      ["Chick-fil-A Nuggets, 8 ct","Entrées","113 g",250,11,11,27,1210,0,1,"m"],
      ["Chick-fil-A Nuggets, 12 ct","Entrées","170 g",380,17,16,40,1820,0,1,"m"],
      ["Chick-fil-A Nuggets, 30 ct","Entrées","425 g",950,43,41,100,4550,0,4,"ms"],
      ["Grilled Nuggets, 8 ct","Entrées","95 g",130,3,1,25,440,0,1,"m"],
      ["Grilled Nuggets, 12 ct","Entrées","142 g",200,4.5,2,38,660,0,1,"m"],
      ["Grilled Nuggets, 30 ct","Entrées","369 g",510,11,4,98,1710,1,3,"ms"],
      ["Chick-n-Strips, 2 ct","Entrées","91 g",200,9,11,19,580,0,1,"m"],
      ["Chick-n-Strips, 3 ct","Entrées","136 g",310,14,16,29,870,0,2,"m"],
      ["Chick-n-Strips, 4 ct","Entrées","181 g",410,19,22,39,1150,0,2,"m"],
      ["Chick-fil-A Cool Wrap","Entrées","231 g",660,45,32,43,1420,14,5,"m"],
      ["Cobb Salad with nuggets","Salads","411 g",830,60,31,41,2180,5,8,"m"],
      ["Cobb Salad with grilled nuggets","Salads","378 g",630,45,16,39,1330,5,8,"m"],
      ["Cobb Salad with grilled filet","Salads","368 g",600,44,16,35,1260,5,8,"m"],
      ["Cobb Salad, no chicken","Salads","284 g",500,42,15,14,890,5,7,"m"],
      ["Spicy Southwest Salad","Salads","424 g",680,49,27,33,1570,7,7,"m"],
      ["Spicy Southwest Salad with grilled nuggets","Salads","434 g",700,49,26,39,1290,7,7,"m"],
      ["Spicy Southwest Salad, no chicken","Salads","339 g",570,47,25,14,850,7,6,"v"],
      ["Market Salad","Salads","326 g",550,31,42,28,1010,5,26,"m"],
      ["Market Salad with grilled nuggets","Salads","335 g",570,32,41,32,1080,6,27,"m"],
      ["Market Salad, no chicken","Salads","241 g",440,29,40,7,640,5,26,"v"],
      ["Waffle Potato Fries, small","Sides","96 g",320,19,35,4,190,4,1,"v"],
      ["Waffle Potato Fries, medium","Sides","125 g",420,24,45,5,240,5,1,"v"],
      ["Waffle Potato Fries, large","Sides","179 g",600,35,65,7,340,7,1,"v"],
      ["Fruit Cup, small","Sides","107 g",60,0,14,1,0,2,11,"v"],
      ["Fruit Cup, medium","Sides","125 g",70,0,16,1,0,2,12,"v"],
      ["Fruit Cup, large","Sides","215 g",120,0,28,1,0,4,21,"v"],
      ["Mac & Cheese, small","Sides","136 g",270,17,17,12,710,2,2,"v"],
      ["Mac & Cheese, medium","Sides","227 g",450,29,28,20,1190,3,3,"v"],
      ["Chicken Noodle Soup, cup","Sides","252 g",190,4.5,27,11,1290,2,2,"m"],
      ["Chicken Noodle Soup, bowl","Sides","476 g",320,8,42,20,2280,3,3,"m"],
      ["Chicken Tortilla Soup","Sides","265 g",350,11,39,25,1115,18,4,"m"],
      ["Kale Crunch Side","Sides","112 g",170,12,13,4,250,4,8,"v"],
      ["Side Salad","Sides","166 g",470,42,14,6,700,4,5,"v"],
      ["Berry Parfait","Sides","206 g",270,9,35,13,85,1,26,"v"],
      ["Waffle Potato Chips","Sides","43 g",220,13,25,3,250,2,0,"v"],
      ["Buddy Fruits Apple Sauce","Sides","90 g",45,0,12,0,0,1,8,"v"],
      ["Chick-n-Minis, 4 ct","Breakfast","127 g",360,13,41,20,1060,2,8,"m"],
      ["Chick-n-Minis, 10 ct","Breakfast","318 g",910,34,103,49,2640,6,19,"ms"],
      ["Egg White Grill","Breakfast","172 g",300,8,29,27,990,1,2,"m"],
      ["Chick-fil-A Chicken Biscuit","Breakfast","153 g",460,23,45,19,1510,2,6,"m"],
      ["Spicy Chicken Biscuit","Breakfast","153 g",450,22,44,19,1570,3,5,"m"],
      ["Chicken, Egg & Cheese Muffin","Breakfast","187 g",410,18,36,27,1320,1,4,"m"],
      ["Bacon, Egg & Cheese Muffin","Breakfast","126 g",300,13,28,16,710,1,2,"m"],
      ["Sausage, Egg & Cheese Muffin","Breakfast","173 g",490,32,29,23,1000,1,1,"m"],
      ["Chicken, Egg & Cheese Biscuit","Breakfast","211 g",550,28,48,27,1870,3,7,"m"],
      ["Bacon, Egg & Cheese Biscuit","Breakfast","145 g",420,23,38,15,1220,2,4,"m"],
      ["Sausage, Egg & Cheese Biscuit","Breakfast","192 g",620,42,38,22,1510,2,4,"m"],
      ["Hash Brown Scramble Burrito","Breakfast","304 g",700,40,51,34,1770,3,2,"m"],
      ["Hash Brown Scramble Burrito with grilled filet","Breakfast","301 g",650,36,46,35,1630,3,2,"m"],
      ["Hash Brown Scramble Bowl","Breakfast","233 g",470,30,19,29,1350,2,2,"m"],
      ["Hash Brown Scramble Bowl with grilled filet, no hash browns","Breakfast","187 g",270,16,2,29,960,0,2,"m"],
      ["Hash Browns","Breakfast","77 g",270,18,23,3,440,3,0,"v"],
      ["Hash Browns, large","Breakfast","121 g",420,29,35,4,700,4,0,"v"],
      ["English Muffin","Breakfast","58 g",200,1,43,5,190,1,13,"v"],
      ["Chick-fil-A Sauce","Sauces","28 g",140,13,6,0,170,0,6,"v"],
      ["Polynesian Sauce","Sauces","28 g",110,6,14,0,210,0,13,"v"],
      ["Honey Mustard Sauce","Sauces","28 g",50,0,11,0,160,0,10,"v"],
      ["Barbeque Sauce","Sauces","28 g",45,0,11,0,200,0,9,"v"],
      ["Garden Herb Ranch Sauce","Sauces","21 g",100,11,1,0,170,0,0,"v"],
      ["Zesty Buffalo Sauce","Sauces","21 g",25,2.5,1,0,570,0,0,"v"],
      ["Sweet & Spicy Sriracha Sauce","Sauces","28 g",45,0,11,0,380,0,10,"v"],
      ["Light Italian Dressing","Dressings","57 g",25,1,3,0,470,0,2,"v"],
      ["Light Balsamic Vinaigrette","Dressings","57 g",80,4,10,0,360,0,9,"v"],
      ["Fat-Free Honey Mustard Dressing","Dressings","57 g",90,0,22,0,330,1,18,"v"],
      ["Garden Herb Ranch Dressing","Dressings","57 g",280,29,2,1,440,0,1,"v"],
      ["Zesty Apple Cider Vinaigrette","Dressings","56 g",230,19,16,0,450,0,14,"v"],
      ["Creamy Salsa Dressing","Dressings","57 g",290,31,2,1,630,0,1,"v"],
    ]},
    {id:"taco-bell", name:"Taco Bell", aliases:["tacobell", "taco bell"],
      source:"https://www.tacobell.com/nutrition/info", retrieved:"2026-12-19", items:[
      ["Crunchy Taco", "Tacos", "1 taco", 170, 9, 13, 7, 310, 3, 0, "m"],
      ["Crunchy Taco Supreme", "Tacos", "1 taco", 190, 10, 16, 8, 320, 3, 1, "m"],
      ["Soft Taco - Beef", "Tacos", "1 taco", 180, 8, 18, 9, 500, 3, 1, "m"],
      ["Soft Taco - Chicken", "Tacos", "1 taco", 160, 5, 16, 12, 510, 1, 1, "m"],
      ["Cantina Chicken Soft Taco", "Tacos", "1 taco", 210, 10, 19, 12, 530, 3, 2, "m"],
      ["Cantina Chicken Crispy Taco", "Tacos", "1 taco", 270, 15, 19, 15, 520, 4, 0, "m"],
      ["Crispy Chicken Taco - Avocado Ranch", "Tacos", "1 taco", 260, 12, 27, 11, 680, 3, 2, "m"],
      ["Chalupa Supreme - Beef", "Specialties", "1 chalupa", 350, 20, 32, 12, 570, 4, 3, "m"],
      ["Black Bean Chalupa Supreme", "Specialties", "1 chalupa", 340, 17, 36, 10, 450, 7, 4, "v"],
      ["Crunchwrap Supreme", "Specialties", "1 crunchwrap", 530, 20, 74, 15, 1210, 6, 6, "m"],
      ["Black Bean Crunchwrap Supreme", "Specialties", "1 crunchwrap", 520, 17, 78, 13, 1090, 8, 6, "v"],
      ["Crispy Chicken Crunchwrap", "Specialties", "1 crunchwrap", 670, 35, 62, 26, 1610, 6, 3, "m"],
      ["Mexican Pizza", "Specialties", "1 pizza", 530, 27, 51, 19, 1000, 8, 3, "m"],
      ["Veggie Mexican Pizza", "Specialties", "1 pizza", 460, 23, 48, 14, 740, 7, 3, "v"],
      ["Tajin Cheesy Gordita Crunch", "Specialties", "1 item", 460, 22, 45, 19, 1150, 6, 7, "m"],
      ["Bean Burrito", "Burritos", "1 burrito", 360, 10, 54, 13, 1080, 8, 3, "v"],
      ["Burrito Supreme - Beef", "Burritos", "1 burrito", 390, 14, 52, 16, 1160, 8, 4, "m"],
      ["Burrito Supreme - Chicken", "Burritos", "1 burrito", 370, 11, 49, 19, 1170, 6, 4, "m"],
      ["Cantina Chicken Burrito", "Burritos", "1 burrito", 530, 28, 44, 24, 1190, 5, 4, "m"],
      ["Chicken Enchilada Burrito", "Burritos", "1 burrito", 370, 11, 50, 18, 1150, 4, 3, "m"],
      ["Crispy Chicken Burrito - Creamy Chipotle Sauce", "Burritos", "1 burrito", 640, 33, 61, 23, 1450, 6, 4, "m"],
      ["Cantina Chicken Bowl", "Bowls", "1 bowl", 580, 29, 55, 26, 1320, 11, 4, "m"],
      ["Butter Chicken Quesadilla", "Quesadillas", "1 quesadilla", 510, 25, 46, 25, 1280, 4, 5, "m"],
      ["Birria Dipping Quesadilla", "Quesadillas", "1 quesadilla", 520, 24, 50, 26, 1410, 5, 5, "m"],
      ["Crispy Chicken Strips - 2 piece", "Chicken", "2 strips", 230, 11, 19, 14, 710, 3, 0, "m"],
      ["Crispy Chicken Strips - 4 piece", "Chicken", "4 strips", 460, 22, 39, 28, 1420, 5, 0, "m"],
      ["Nachos BellGrande - Beef", "Nachos", "1 order", 730, 38, 81, 17, 1180, 13, 4, "m"],
      ["Black Beans & Rice", "Sides", "1 side", 160, 4.5, 25, 4, 370, 5, 0, "v"],
      ["Black Beans", "Sides", "1 side", 50, 1.5, 7, 3, 140, 4, 0, "v"],
      ["Cinnamon Twists", "Sweets", "1 order", 170, 6, 27, 2, 150, 0, 11, "v"],
    ]},
  ];
  // Restaurants the owner asked for whose published values haven't been added yet: answered honestly, not guessed.
  const PENDING = ["McDonald's","Subway","Wendy's","Chipotle","Starbucks","Burger King","Popeyes","Panera Bread","Panda Express","Texas Roadhouse","Olive Garden","Buffalo Wild Wings","Dunkin'"];

  const norm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[®™’'.]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
  const FIELDS = ["cal","fat","carbs","protein","sodium","fiber","sugar"];
  const toItem = (chain, row) => ({chain:chain.id, chainName:chain.name, name:row[0], category:row[1], serving:row[2],
    ...Object.fromEntries(FIELDS.map((k, i) => [k, row[3 + i]])), meatless:/v/.test(row[10] || ""), sharing:/s/.test(row[10] || ""),
    source:chain.source, retrieved:chain.retrieved});

  function findChain(text) {
    const t = " " + norm(text) + " ";
    for (const c of CHAINS) for (const a of [c.name, ...c.aliases]) if (t.includes(" " + norm(a) + " ")) return c;
    return null;
  }
  function pendingChain(text) {
    const t = " " + norm(text) + " ";
    return PENDING.find(n => t.includes(" " + norm(n) + " ") || t.includes(" " + norm(n).replace(/ s$/, "s") + " ")) || null;
  }
  function search(query, chainId = null, limit = 20) {
    const words = norm(query).split(" ").filter(w => w.length > 1);
    const out = [];
    for (const c of CHAINS) {
      if (chainId && c.id !== chainId) continue;
      const chainWords = new Set(norm([c.name, ...c.aliases].join(" ")).split(" "));
      const wanted = words.filter(w => !chainWords.has(w));
      for (const row of c.items) {
        const hay = " " + norm(row[0] + " " + row[1]) + " ";
        if (wanted.every(w => hay.includes(" " + w) || hay.includes(" " + w.replace(/s$/, "")))) out.push(toItem(c, row));
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
  function allowed(item, prefs) {
    const n = norm(item.name), diet = prefs?.diet || "any";
    if (diet === "vegan") return false;                                   // no verified vegan details
    if ((diet === "vegetarian" || diet === "pescatarian") && !item.meatless) return false;
    const avoid = String(prefs?.avoid || "").toLowerCase().split(/[,;\n]+/).map(w => norm(w)).filter(w => w.length > 2);
    return !avoid.some(w => n.includes(w) || n.includes(w.replace(/s$/, "")));
  }
  // What to order: a main, optionally with a side, that fits what's left of today's calories. Mains are ranked by
  // protein per calorie (or by protein when the person still needs a lot of it). Sauces and dressings aren't mains.
  function orderIdeas(chainId, remaining = {}, prefs = {}, limit = 3) {
    const c = CHAINS.find(x => x.id === chainId);
    if (!c) return null;
    const items = c.items.map(r => toItem(c, r)).filter(i => allowed(i, prefs));
    // Everything that is not a side, sweet, drink or condiment is a main; breakfast counts only with real protein.
    const NOT_MAIN = /^(sides|sweets|desserts|treats|drinks|beverages|sauces|dressings|condiments|extras)$/i;
    const mains = items.filter(i => !i.sharing && !NOT_MAIN.test(i.category) && (i.category !== "Breakfast" || i.protein >= 10));
    const sides = items.filter(i => i.category === "Sides" && i.cal <= 200);
    const room = Number.isFinite(remaining.cal) && remaining.cal > 0 ? remaining.cal : null;
    const needProtein = Number.isFinite(remaining.protein) ? remaining.protein : null;
    const combos = [];
    for (const m of mains) {
      combos.push({parts:[m]});
      for (const s of sides) combos.push({parts:[m, s]});
    }
    const total = parts => Object.fromEntries(FIELDS.map(k => [k, Math.round(parts.reduce((t, p) => t + (p[k] || 0), 0) * 10) / 10]));
    let scored = combos.map(x => ({...x, ...total(x.parts)})).filter(x => room == null || x.cal <= room);
    const over = room != null && !scored.length;
    if (over) scored = combos.map(x => ({...x, ...total(x.parts)})).sort((a, b) => a.cal - b.cal).slice(0, limit);
    const score = x => needProtein != null && needProtein > 40 ? x.protein - x.cal / 60 : x.protein / Math.max(x.cal, 1) * 100 + (x.parts.length > 1 ? .5 : 0);
    scored.sort((a, b) => score(b) - score(a));
    const picks = [], usedMain = new Set();
    for (const x of scored) { if (usedMain.has(x.parts[0].name)) continue; usedMain.add(x.parts[0].name); picks.push(x); if (picks.length >= limit) break; }
    return {chain:c, ideas:picks, overBudget:over};
  }
  function parseRestaurantQuestion(text) {
    const q = norm(text);
    if (q.length > 120) return null;
    if (!/\b(order|get|eat|have|choose|pick)\b/.test(q) || !/\b(at|from)\b/.test(q)) return null;
    if (!/^(?:hey coach )?(what|whats|which|anything|something|help me)\b/.test(q)) return null;
    const chain = findChain(q);
    if (chain) return {chain:chain.id};
    const pending = pendingChain(q);
    return pending ? {pending} : null;
  }
  const api = {CHAINS, PENDING, search, findChain, orderIdeas, parseRestaurantQuestion, allowed, norm};
  if (typeof module === "object" && module.exports) module.exports = api; else root.RWRestaurants = api;
})(typeof window === "undefined" ? globalThis : window);
