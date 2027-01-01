import { openDatabase } from "../server/core.js";
const db = openDatabase();
db.close();
console.log("SQLite payment database: READY");
