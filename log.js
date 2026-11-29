const t = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kathmandu" });

export const log = {
  info: (...a) => console.log(`[${t()}] ℹ️ `, ...a),
  ok: (...a) => console.log(`[${t()}] ✅`, ...a),
  warn: (...a) => console.warn(`[${t()}] ⚠️ `, ...a),
  err: (...a) => console.error(`[${t()}] ❌`, ...a),
  step: (...a) => console.log(`[${t()}] ➡️ `, ...a),
};