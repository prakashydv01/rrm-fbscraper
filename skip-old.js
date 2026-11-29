import "dotenv/config";
import { getCol } from "./db.js";

const col = await getCol();
const r = await col.updateMany(
  { status: { $in: ["pending", "failed", "posting"] } },
  { $set: { status: "old" } }
);
console.log(`Marked ${r.modifiedCount} existing posts as old`);
process.exit();