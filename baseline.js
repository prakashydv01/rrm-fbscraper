import "dotenv/config";
import { getCol } from "./db.js";
import scrape from "./scrape.js";

const col = await getCol();
const r = await col.updateMany(
  { status: { $in: ["pending", "posting", "failed"] } },
  { $set: { status: "old" } }
);
console.log(`Marked ${r.modifiedCount} queued posts as old`);
await scrape({ baseline: true });
process.exit();