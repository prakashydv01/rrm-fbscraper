import "dotenv/config";
import { getCol } from "./db.js";
import publishOne from "./publish.js";
import { log } from "./log.js";

const col = await getCol();

// Already waiting in the queue? Publish that one.
let pending = await col.findOne({ status: "pending" }, { sort: { scrapedAt: -1 } });

if (!pending) {
  // Otherwise take the newest saved post that was not posted yet (old / failed / expired)
  const candidate = await col.findOne(
    { status: { $in: ["old", "failed", "expired"] } },
    { sort: { scrapedAt: -1 } }
  );
  if (!candidate) {
    log.warn("No saved posts in Atlas. Run: node scrape.js --baseline");
    process.exit();
  }
  await col.updateOne({ _id: candidate._id }, { $set: { status: "pending" }, $unset: { error: "" } });
  log.info("Queued for test:", candidate.url);
}

await publishOne(); // posts exactly one, same code path as the real schedule
process.exit();