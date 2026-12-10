// Fear Tomorrow — shared comments API (Cloudflare Workers + KV)
// GET  /api/c?k=KEY&k=KEY...  -> { KEY: [records...] }
// POST /api/c  {k, n, t, to?, d?} -> { ok:true, list:[records...] }
// Everything else is served from ./public by the assets binding.

const MAX_KEYS = 60;      // keys per GET
const MAX_LIST = 500;     // records kept per key
const MAX_NAME = 40;
const MAX_TEXT = 1000;
const LETTER_TO = ["Thies", "Robin", "Zen", "Fioco", "Jett", "Everyone"];
const KEY_RE = /^(lj_c_[A-Za-z0-9 .,:]{1,40}|lj_letters|lr_gb)$/;
const DATE_RE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{2} 2003$/;

// light per-isolate flood guard (no KV cost)
const lastPost = new Map();
const GAP_MS = 8000;

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function readList(env, k) {
  const v = await env.COMMENTS.get(k);
  if (!v) return [];
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/c") {
      if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
      return env.ASSETS.fetch(request);
    }
    if (!env.COMMENTS) return json({ error: "KV not bound" }, 500);

    if (request.method === "GET") {
      const keys = [...new Set(url.searchParams.getAll("k"))].filter((k) => KEY_RE.test(k)).slice(0, MAX_KEYS);
      const out = {};
      await Promise.all(keys.map(async (k) => { out[k] = await readList(env, k); }));
      return json(out);
    }

    if (request.method === "POST") {
      const ip = request.headers.get("cf-connecting-ip") || "?";
      const now = Date.now();
      if (now - (lastPost.get(ip) || 0) < GAP_MS) return json({ error: "slow" }, 429);

      const raw = await request.text();
      if (raw.length > 8000) return json({ error: "too long" }, 413);
      let b;
      try { b = JSON.parse(raw); } catch { return json({ error: "bad json" }, 400); }

      const k = String(b.k || "");
      if (!KEY_RE.test(k)) return json({ error: "bad key" }, 400);
      const n = String(b.n || "").trim().slice(0, MAX_NAME) || "anonymous";
      const t = String(b.t || "").trim();
      if (!t) return json({ error: "empty" }, 400);
      if (t.length > MAX_TEXT) return json({ error: "too long" }, 413);

      let rec;
      if (k === "lj_letters") {
        const to = String(b.to || "");
        if (!LETTER_TO.includes(to)) return json({ error: "bad to" }, 400);
        rec = [esc(n), "To: " + to + " — " + esc(t)];
      } else if (k === "lr_gb") {
        const d = DATE_RE.test(String(b.d || "")) ? String(b.d) : "Dec 08 2003";
        rec = [esc(n), d, esc(t), ""];
      } else {
        rec = [esc(n), esc(t)];
      }

      lastPost.set(ip, now);
      if (lastPost.size > 5000) lastPost.clear();

      let list = await readList(env, k);
      if (k === "lr_gb") { list.unshift(rec); list = list.slice(0, MAX_LIST); } // newest first
      else { list.push(rec); list = list.slice(-MAX_LIST); }                    // oldest first
      await env.COMMENTS.put(k, JSON.stringify(list));
      return json({ ok: true, list });
    }

    return json({ error: "method" }, 405);
  },
};
