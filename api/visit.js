// Counts visits to essaywiz.app for the owner's /stats page (sent by /visit.js on every public page).
// Stored as rows in the "events" table with tool = "visit": the page path and an anonymous visitor ID.
// The ID is a one-way hash of the connection and browser that changes every day, so it can't be traced
// back to a person or followed from day to day. No IP address, name or email is stored.
// Only visits to the live site count (not previews), and obvious bots are skipped.
import { dbEnabled, insert, sha } from "./_db.js";

const env = k => String(process.env[k] || "").trim();
const BOTS = /bot|crawl|spider|slurp|preview|fetch|scan|monitor|headless|lighthouse|pingdom|curl|wget|python|axios|node-fetch|go-http|java\/|facebookexternalhit|whatsapp|telegram|discord|embedly|vercel/i;
const hosts = () => (env("VISIT_HOSTS") || "essaywiz.app,www.essaywiz.app").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);

// Best-effort per-connection limit, so one browser or script can't flood the count.
const recent = new Map();
function tooMany(ip) {
  const now = Date.now(), list = (recent.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now); recent.set(ip, list);
  if (recent.size > 5000) recent.clear();
  return list.length > 30;
}

function bodyOf(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try { return JSON.parse(req.body || "{}"); } catch { return {}; }
}

export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ code: "method_not_allowed" });
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase().split(":")[0];
  const ua = String(req.headers["user-agent"] || "");
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (!hosts().includes(host) || !ua || BOTS.test(ua) || tooMany(ip) || !dbEnabled()) return res.status(204).end();

  const b = bodyOf(req);
  let path = String(b.p || "/").split(/[?#]/)[0].slice(0, 80);
  if (!path.startsWith("/")) path = "/";
  if (path.startsWith("/stats") || path.startsWith("/api")) return res.status(204).end();
  const day = new Date().toISOString().slice(0, 10);
  const visitor = sha(["visit", day, ip, ua, env("SUPABASE_URL")].join("|")).slice(0, 32);
  await insert("events", { tool: "visit", mode: path, status: 200, user_hash: visitor, plan: "visitor" });
  return res.status(204).end();
}
