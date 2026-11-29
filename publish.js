import "dotenv/config";
import { fileURLToPath } from "url";
import { getCol } from "./db.js";
import { log } from "./log.js";
import { cleanText } from "./util.js";

const G = "https://graph.facebook.com/v21.0";

async function fb(path, { method = "GET", params = {}, body } = {}) {
  const url = new URL(`${G}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { method, body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error;
    throw new Error(e ? `${e.message} (code ${e.code}${e.error_subcode ? `, subcode ${e.error_subcode}` : ""})` : `HTTP ${res.status}`);
  }
  return json;
}

let auth = null;

export async function resolveAuth() {
  if (auth) return auth;
  const { TARGET_PAGE_ID, TARGET_TOKEN } = process.env;
  if (!TARGET_TOKEN) throw new Error("TARGET_TOKEN is missing in .env");

  // A user token can list pages; a page token can't
  let accounts = null;
  try {
    const r = await fb("me/accounts", {
      params: { fields: "id,name,access_token", limit: 100, access_token: TARGET_TOKEN },
    });
    accounts = r.data;
  } catch {}

  if (accounts) {
    log.warn("TARGET_TOKEN is a USER token. Finding the page token automatically...");
    let page = accounts.find((p) => p.id === TARGET_PAGE_ID);
    if (!page && !TARGET_PAGE_ID && accounts.length === 1) page = accounts[0];
    if (!page) {
      const list = accounts.map((p) => `${p.name} (${p.id})`).join(", ") || "none";
      throw new Error(
        `Page "${TARGET_PAGE_ID || "(not set)"}" not found for this token. Pages available: ${list}. ` +
          `Set TARGET_PAGE_ID to one of these ids. If the list is empty, regenerate the token and tick your page in the permissions popup.`
      );
    }
    log.ok(`Using page "${page.name}" (${page.id})`);
    return (auth = { pageId: page.id, token: page.access_token, name: page.name });
  }

  const me = await fb("me", { params: { fields: "id,name", access_token: TARGET_TOKEN } });
  if (TARGET_PAGE_ID && me.id !== TARGET_PAGE_ID)
    throw new Error(`Token belongs to "${me.name}" (${me.id}) but TARGET_PAGE_ID is ${TARGET_PAGE_ID}`);
  log.ok(`Page token OK: "${me.name}" (${me.id})`);
  return (auth = { pageId: me.id, token: TARGET_TOKEN, name: me.name });
}

async function postPhoto(a, imageUrl, caption) {
  const r = await fetch(imageUrl, { headers: { "user-agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error(`image download failed (HTTP ${r.status})`);
  const blob = new Blob([await r.arrayBuffer()], { type: r.headers.get("content-type") || "image/jpeg" });
  const form = new FormData();
  form.append("source", blob, "photo.jpg");
  form.append("caption", caption);
  form.append("access_token", a.token);
  return fb(`${a.pageId}/photos`, { method: "POST", body: form });
}

const postText = (a, message) =>
  fb(`${a.pageId}/feed`, {
    method: "POST",
    body: new URLSearchParams({ message, access_token: a.token }),
  });

export default async function publishOne() {
  log.step("PUBLISH started");

  let a;
  try {
    a = await resolveAuth();
  } catch (e) {
    return log.err("AUTH problem (queue untouched):", e.message);
  }

  const col = await getCol();

  const exp = await col.updateMany(
    { status: "pending", scrapedAt: { $lt: new Date(Date.now() - 3 * 864e5) } },
    { $set: { status: "expired" } }
  );
  if (exp.modifiedCount) log.info(`Expired ${exp.modifiedCount} posts older than 3 days`);

  const post = await col.findOneAndUpdate(
    { status: "pending" },
    { $set: { status: "posting" } },
    { sort: { scrapedAt: -1 }, returnDocument: "after" }
  );
  if (!post) return log.warn("NOTHING to publish (no new posts in queue)");

  log.info("Picked:", post.url, `| ${post.image ? "PHOTO" : "TEXT"}`);
  const caption = cleanText(post.text);
if (!post.image && !caption) {
  await col.updateOne({ _id: post._id }, { $set: { status: "failed", error: "empty post" } });
  return log.warn("Skipped: post has no text and no image");
}
log.info("Caption:", caption ? caption.slice(0, 80).replace(/\n/g, " ") + "…" : "(image only)");

  try {
    let res;
    if (post.image) {
      try {
        res = await postPhoto(a, post.image, caption);
      } catch (e) {
        log.warn("Photo upload failed, posting as text instead:", e.message);
        res = await postText(a, caption);
      }
    } else {
      res = await postText(a, caption);
    }
    await col.updateOne(
      { _id: post._id },
      { $set: { status: "posted", fbPostId: res.post_id || res.id, postedAt: new Date() } }
    );
    log.ok(`POSTED to "${a.name}". Facebook id:`, res.post_id || res.id);
  } catch (e) {
    auth = null; // re-check the token next time
    await col.updateOne({ _id: post._id }, { $set: { status: "failed", error: e.message } });
    log.err("POST FAILED:", e.message);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = process.argv.includes("--check")
    ? resolveAuth().then((a) => log.ok(`Ready to post as "${a.name}" (${a.pageId})`))
    : publishOne();
  run.catch((e) => log.err(e.message)).finally(() => process.exit());
}