const JUNK =
  /^(like|comment|share|send|follow|reply|see more|see translation|all reactions:?|top fan|most relevant|write a comment.*|·|\d+\s?[smhdwy]|just now|yesterday|\d+(\.\d+)?\s?[km]?|\d+\s+(comments?|shares?|views?|likes?))$/i;

const STOP = /^(all reactions|like|comment|share|\d+(\.\d+)?\s?[km]?\s+(comments?|shares?|likes?|views?)|write a comment.*)$/i;

export function cleanText(raw = "", pageName = "") {
  const lines = String(raw)
    .split("\n")
    .map((l) => l.trim());

  const kept = [];
  for (const l of lines) {
    if (STOP.test(l)) break; // everything after reactions/actions is dropped
    if (!l || l === pageName || JUNK.test(l) || /^source:\s*https?:/i.test(l)) continue;
    kept.push(l);
  }

  let text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  // Optional: keep only the first paragraph as the "title"
  if (process.env.TITLE_ONLY === "true") text = text.split("\n\n")[0].split("\n")[0];

  const max = Number(process.env.MAX_CAPTION || 1000);
  return text.length > max ? text.slice(0, max).trim() + "…" : text;
}

// "2h", "35m", "1d", "Yesterday", "Nov 20" → hours old (null if unknown)
export function ageHours(s = "") {
  const t = s.trim().toLowerCase();
  if (!t) return null;
  if (t.includes("just now")) return 0;
  if (t.includes("yesterday")) return 24;
  const m = t.match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d|w|y)\b/);
  if (m) {
    const n = Number(m[1]);
    return { m: n / 60, min: n / 60, mins: n / 60, h: n, hr: n, hrs: n, d: n * 24, w: n * 168, y: n * 8760 }[m[2]];
  }
  const d = new Date(s);
  if (!isNaN(d)) return (Date.now() - d.getTime()) / 36e5;
  return null;
}