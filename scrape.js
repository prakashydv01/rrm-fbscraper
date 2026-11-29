import "dotenv/config";
import crypto from "crypto";
import { chromium } from "playwright";
import { fileURLToPath } from "url";
import { getCol } from "./db.js";
import { log } from "./log.js";
import { cleanText, ageHours } from "./util.js";

const cleanUrl = (u) => (u.includes("story_fbid") ? u : u.split("?")[0]);

const makeKey = (text, image) => {
  const base = text
    ? text.toLowerCase().replace(/\s+/g, " ").slice(0, 200)
    : (image || "").split("?")[0];
  return crypto.createHash("sha1").update(base).digest("hex");
};

// baseline = true → save what is on the page now as "old" (never posted)
export default async function scrape({ baseline = false } = {}) {
  const url = process.env.SOURCE_PAGE_URL;
  const maxAge = Number(process.env.MAX_POST_AGE_HOURS || 48);
  const headful = process.env.DEBUG_HEADFUL === "true";

  log.step(`SCRAPE started${baseline ? " (BASELINE mode)" : ""}. Source:`, url);
  if (!url) return log.err("SOURCE_PAGE_URL is missing in .env");

  let browser;
  try {
    browser = await chromium.launch({
      headless: !headful,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });
    log.info("Browser launched", headful ? "(visible window)" : "");

    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: "en-US",
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    });
    const page = await context.newPage();

    log.step("Opening page...");
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    log.info("Page loaded | HTTP", resp?.status(), "|", page.url());
    await page.waitForTimeout(5000);

    const title = await page.title();
    const pageName = title.split("|")[0].trim();

    // Close popups
    for (const sel of ['div[aria-label="Close"]', "text=Not now", "text=Decline optional cookies"]) {
      const el = page.locator(sel).first();
      if (await el.isVisible().catch(() => false)) {
        await el.click().catch(() => {});
        log.info("Closed popup:", sel);
      }
    }

    // Diagnostics: what is this page really?
    const loginWall =
      page.url().includes("/login") ||
      (await page.locator('input[name="email"], input[name="pass"]').count()) > 0;
    const bodyText = (await page.evaluate(() => document.body.innerText))
      .slice(0, 200)
      .replace(/\n/g, " | ");
    log.info("Title:", title);
    log.info("Login wall:", loginWall ? "YES (Facebook may be limiting results)" : "no");
    log.info("Page text starts with:", bodyText);

    log.step("Scrolling...");
    for (let i = 0; i < 2; i++) {
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(1500);
    }
    log.info("Scrolled, reading posts...");

    const raw = await page.$$eval('div[role="article"]', (els) =>
      els
        .filter((el) => !el.parentElement?.closest('div[role="article"]')) // posts only, not comments
        .slice(0, 8)
        .map((el) => {
          const link = el.querySelector(
            'a[href*="/posts/"], a[href*="/videos/"], a[href*="/photo"], a[href*="/permalink"], a[href*="story_fbid"], a[href*="/reel/"]'
          );
          const msg = el.querySelector(
            'div[data-ad-preview="message"], div[data-ad-comet-preview="message"]'
          );
          const imgs = [...el.querySelectorAll("img")]
            .filter((i) => i.src.includes("scontent") && i.naturalWidth >= 300)
            .sort((a, b) => b.naturalWidth - a.naturalWidth);
          const when = link ? (link.getAttribute("aria-label") || link.innerText || "").trim() : "";
          return {
            text: msg ? msg.innerText : el.innerText,
            url: link ? link.href : null,
            image: imgs[0]?.src || null,
            when,
            pinned: /pinned|featured/i.test(el.innerText.slice(0, 250)),
          };
        })
    );
    log.info(`Found ${raw.length} top-level posts`);

    // Filter
    const posts = [];
    raw.forEach((p, i) => {
      const n = `#${i + 1}`;
      if (!p.url) return log.warn(`${n} dropped: no post link`);
      if (p.pinned) return log.warn(`${n} dropped: pinned/featured post`);
      const age = ageHours(p.when);
      if (age !== null && age > maxAge)
        return log.warn(`${n} dropped: too old ("${p.when}" ≈ ${Math.round(age)}h)`);
      const item = { url: cleanUrl(p.url), image: p.image, text: cleanText(p.text, pageName) };
      if (!item.image && item.text.length < 15) return log.warn(`${n} dropped: too little content`);
      log.info(
        `${n} ok | age=${p.when || "unknown"} | text=${item.text.length} chars | image=${item.image ? "yes" : "no"}`
      );
      posts.push(item);
    });

    if (posts.length === 0) {
      await page.screenshot({ path: "debug-scrape.png" });
      log.warn("No usable posts. Screenshot saved: debug-scrape.png");
    }

    // Save
    log.step("Saving to Atlas...");
    const col = await getCol();
    let saved = 0,
      known = 0;
    for (const p of posts.reverse()) {
      const key = makeKey(p.text, p.image);
      const exists = await col.findOne({ $or: [{ url: p.url }, { key }] }, { projection: { _id: 1 } });
      if (exists) {
        known++;
        log.info("KNOWN, skipped:", p.url);
        continue;
      }
      try {
        await col.insertOne({ ...p, key, status: baseline ? "old" : "pending", scrapedAt: new Date() });
        saved++;
        log.ok(baseline ? "BASELINE saved (won't be posted):" : "NEW post queued:", p.url);
      } catch (e) {
        if (e.code === 11000) known++;
        else log.err("DB error:", e.message);
      }
    }
    log.ok(`SCRAPE done | new=${saved} known=${known}`);
  } catch (e) {
    log.err("SCRAPE failed:", e.stack || e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    log.info("Browser closed");
  }
}

// Run directly: node scrape.js   or   node scrape.js --baseline
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await scrape({ baseline: process.argv.includes("--baseline") });
  } catch (e) {
    log.err("Fatal:", e.stack || e.message);
  }
  await new Promise((r) => setTimeout(r, 300));
  process.exit(0);
}