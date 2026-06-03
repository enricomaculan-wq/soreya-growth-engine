import { initDb } from "../lib/db";

const filePath = initDb();
console.log(`Database pronto: ${filePath}`);
