import { writeDailyReport } from "../lib/report";

const filePath = writeDailyReport();
console.log(`Report creato: ${filePath}`);
