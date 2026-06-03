import { dedupeDatabase } from "../lib/dedupe";

const result = dedupeDatabase();

console.log("Deduplica DB completata.");
console.log(JSON.stringify(result, null, 2));
