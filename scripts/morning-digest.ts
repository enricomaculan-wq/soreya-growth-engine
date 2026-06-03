import { loadLocalEnv } from "../lib/env";
import { initDb } from "../lib/db";
import { writeMorningDigest } from "../lib/digest/morning-digest";

loadLocalEnv();
initDb();

const notify = process.argv.includes("--notify");

const result = writeMorningDigest({ notify });

console.log(result.markdown);
console.log(`\nSalvato: ${result.path}`);
