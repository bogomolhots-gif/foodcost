// Input: the public food-bowls.json exported by the shared bowl catalog.
import { readFile, writeFile } from "node:fs/promises";
import { readBowls } from "../src/station-catalog.js";

const path = process.argv[2];
if (!path) throw new Error("Usage: node scripts/update-bowls.mjs /path/to/food-bowls.json");

const raw = JSON.parse(await readFile(path, "utf8"));
const rows = readBowls(raw);
if (rows.length !== raw.length) throw new Error("Duplicate or invalid bowl in catalog");
const snapshot = rows.map(({ id, brand, model, shape, min, max, material, source, official }) =>
  JSON.stringify({ id, brand, model, shape, min, max, material, source, official }));
await writeFile(new URL("../src/bowl-snapshot.json", import.meta.url), "[\n" + snapshot.join(",\n") + "\n]\n");
console.log(rows.length, "bowls");
