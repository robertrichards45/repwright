import {writeFile} from "node:fs/promises";

const revision = "1932bd844ae839ec2d9bcdc95be43f49636ee0d4";
const source = `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${revision}/dist/exercises.json`;
const response = await fetch(source, {signal:AbortSignal.timeout(30000)});
if (!response.ok) throw new Error(`Exercise source returned ${response.status}`);
const rows = (await response.json()).filter(row => row.name && row.id && row.instructions?.length)
  .map(row => [row.id,row.name,row.primaryMuscles || [],row.secondaryMuscles || [],row.equipment,row.level,row.category,row.instructions]);
if (rows.length < 800) throw new Error("Unexpected exercise source size");
await writeFile(new URL("../public/exercise-reference.js", import.meta.url),
  `/* Free Exercise DB, Unlicense. Revision ${revision}. https://github.com/yuhonas/free-exercise-db */\nwindow.RW_EXERCISE_REFERENCE = ${JSON.stringify(rows)};\n`);
console.log(`Imported ${rows.length} reference movements`);
