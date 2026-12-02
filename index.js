import "dotenv/config";
import express from "express";
import cron from "node-cron";
import scrape from "./scrape.js";
import publishOne from "./publish.js";
import { log } from "./log.js";

const app = express();
const tz = { timezone: "Asia/Kathmandu" };
const running = { scrape: false, publish: false };

async function run(name, fn) {
  if (running[name]) return log.warn(`${name} already running, skipped`);
  running[name] = true;
  try {
    await fn();
  } catch (e) {
    log.err(`${name} crashed:`, e.message);
  } finally {
    running[name] = false;
  }
}

// ---------- Internal schedule (Nepal time) ----------
if (process.env.INTERNAL_CRON !== "false") {
  cron.schedule("0 8,16 * * *", () => run("scrape", scrape), tz);
  cron.schedule("0 11,19 * * *", () => run("publish", publishOne), tz);
  log.info("Internal schedule ON (Asia/Kathmandu): scrape 08:00 & 16:00 | post 11:00 & 19:00");
} else {
  log.info("Internal schedule OFF");
}

// ---------- Routes ----------
const guard = (req, res, next) =>
  req.query.key === process.env.CRON_KEY ? next() : res.sendStatus(401);

app.get("/", (req, res) => res.send("ok")); // keep-alive target (not logged, to avoid noise)
app.get("/health", (req, res) => res.sendStatus(204)); // empty body
app.use((req, res, next) => {
  log.info(`${req.method} ${req.path}`);
  next();
});

app.get("/scrape", guard, (req, res) => { res.send("started"); run("scrape", scrape); });
app.get("/publish", guard, (req, res) => { res.send("started"); run("publish", publishOne); });

// ---------- Start ----------
app.listen(process.env.PORT || 3000, async () => {
  log.ok("Server running on port", process.env.PORT || 3000);
  if (process.env.RUN_ON_START === "true") {
    log.step("RUN_ON_START is true: running scrape + publish once...");
    await run("scrape", scrape);
    await run("publish", publishOne);
  }
});