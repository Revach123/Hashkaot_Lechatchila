// אימות לדף הניהול.
//  כניסה עם קוד חד-פעמי במייל: מקלידים כתובת, מקבלים קוד (נשלח מ-ADMIN_MAIL_FROM דרך CloudMailin), ומקלידים אותו.
//  אחרי אימות אחד הדפדפן נזכר: cookie מאובטח, שכל כניסה מאריכה בשנה (טבלה admin_sessions).
//
//  מי מורשה:
//   - מנהלים: הכתובות במשתנה ADMIN_EMAILS (Text ב-Pages, מופרדות בפסיק). תמיד מורשים, מקבלים את בקשות הגישה
//     ומנהלים את המשתמשים (לשונית "משתמשים" בדף הניהול).
//   - משתמשים: בטבלה admin_users. מי שאינו ברשימה ומאמת את המייל שלו - נשלחת בקשה למנהלים עם קישור אישור.
//     מנהל יכול גם להוסיף משתמש מראש בלשונית "משתמשים". הסרה / דחייה מנתקת מיד.
//
//  Cloudflare Access (אופציונלי): ACCESS_TEAM_DOMAIN, ACCESS_AUD.
//  כל הטבלאות נוצרות אוטומטית (גם ב-schema.sql).

import { getDb } from "../_lib.js";

const COOKIE = "__Host-lh_admin";
export const SESSION_DAYS = 365;
export const CODE_MINUTES = 10;

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
export const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
export const nowIso = () => new Date().toISOString();

// ---------- טבלאות ----------
const TABLES = [
  `CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen TEXT, user_agent TEXT)`,
  `CREATE TABLE IF NOT EXISTS admin_users (email TEXT PRIMARY KEY, status TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT, decided_by TEXT, approve_hash TEXT, notified_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS admin_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, code_hash TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, attempts INTEGER DEFAULT 0, used INTEGER DEFAULT 0, ip TEXT)`,
];
let tablesReady = false;
export async function ensureTables(env) {
  if (tablesReady) return;
  const db = getDb(env);
  await db.batch(TABLES.map((s) => db.prepare(s)));
  tablesReady = true;
}

// ---------- מי מורשה ----------
const owners = (env) => String(env.ADMIN_EMAILS || "").split(/[,;\s]+/).map((s) => s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").trim().toLowerCase()).filter(Boolean);
export const ownerList = owners;
export const isOwner = (env, email) => !!email && owners(env).includes(String(email).toLowerCase());
const mailOn = (env) => !!(env.CLOUDMAILIN_USERNAME && env.CLOUDMAILIN_API_KEY);
export const loginConfigured = (env) => owners(env).length > 0 && mailOn(env);

/** approved / pending / denied / none */
export async function userStatus(env, email) {
  if (isOwner(env, email)) return "approved";
  await ensureTables(env);
  const row = await getDb(env).prepare(`SELECT status FROM admin_users WHERE email = ?`).bind(String(email).toLowerCase()).first();
  return row ? row.status : "none";
}

// ---------- חיבורים שמורים (זכירת הדפדפן) ----------
const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
export const clearCookie = () => `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;
function readCookie(request) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([A-Za-z0-9_-]{20,100})"));
  return m ? m[1] : "";
}

/** יוצר חיבור חדש ומחזיר את כותרת ה-Set-Cookie */
export async function createSession(env, email, request) {
  await ensureTables(env);
  const db = getDb(env);
  const token = randomToken();
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 864e5);
  await db.batch([
    db.prepare(`DELETE FROM admin_sessions WHERE expires_at < ?`).bind(now.toISOString()),
    db.prepare(`INSERT INTO admin_sessions (token_hash, email, created_at, expires_at, last_seen, user_agent) VALUES (?,?,?,?,?,?)`)
      .bind(await sha256(token), email, now.toISOString(), exp.toISOString(), now.toISOString(), (request.headers.get("User-Agent") || "").slice(0, 200)),
  ]);
  return sessionCookie(token);
}

export async function deleteSession(env, request) {
  const token = readCookie(request);
  if (!token) return;
  try { await getDb(env).prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).bind(await sha256(token)).run(); } catch { /* אין טבלה */ }
}

/** { email, cookie } - cookie מוחזר כשהתוקף הוארך (פעם ביום לכל היותר) */
async function sessionEmail(request, env) {
  const token = readCookie(request);
  if (!token) return {};
  try {
    const db = getDb(env);
    const hash = await sha256(token);
    const row = await db.prepare(`SELECT email, expires_at, last_seen FROM admin_sessions WHERE token_hash = ?`).bind(hash).first();
    const now = new Date();
    if (!row || row.expires_at < now.toISOString()) return {};
    if (row.last_seen && now - Date.parse(row.last_seen) < 864e5) return { email: row.email };
    const exp = new Date(now.getTime() + SESSION_DAYS * 864e5).toISOString();
    await db.prepare(`UPDATE admin_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?`).bind(now.toISOString(), exp, hash).run();
    return { email: row.email, cookie: sessionCookie(token) };
  } catch {
    return {};
  }
}

// ---------- Cloudflare Access (אופציונלי) ----------
let certCache = { url: "", at: 0, keys: [] };
async function accessUser(request, env) {
  const team = String(env.ACCESS_TEAM_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const auds = String(env.ACCESS_AUD || "").split(",").map((s) => s.trim()).filter(Boolean);
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || "";
  if (!team || !auds.length || !token) return "";
  try {
    const url = `https://${team}/cdn-cgi/access/certs`;
    if (certCache.url !== url || Date.now() - certCache.at > 3600e3) {
      const res = await fetch(url);
      if (!res.ok) return "";
      certCache = { url, at: Date.now(), keys: (await res.json()).keys || [] };
    }
    const [h, p, sig] = token.split(".");
    const header = JSON.parse(new TextDecoder().decode(b64url(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64url(p)));
    const jwk = certCache.keys.find((k) => k.kid === header.kid);
    if (header.alg !== "RS256" || !jwk) return "";
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(sig), new TextEncoder().encode(h + "." + p)))) return "";
    const now = Date.now() / 1000;
    if (!payload.exp || payload.exp < now || payload.iss !== `https://${team}`) return "";
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.some((a) => auds.includes(a))) return "";
    return String(payload.email || "").toLowerCase();
  } catch {
    return "";
  }
}

/** בקשה ששולחת cookie חייבת להגיע מהאתר עצמו (הגנה נוספת מעבר ל-SameSite) */
export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return request.method === "GET";
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/** { ok, configured, user, owner, status, cookie }
 *  ok=false עם status pending/denied: הדפדפן אומת, אבל הגישה ממתינה לאישור / נדחתה */
export async function adminAuth(request, env) {
  const accessOn = !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
  if (!accessOn && !loginConfigured(env)) return { ok: false, configured: false };
  if (!sameOrigin(request)) return { ok: false, configured: true };
  let { email, cookie } = await sessionEmail(request, env);
  if (!email && accessOn) email = await accessUser(request, env);
  if (!email) return { ok: false, configured: true };
  let status;
  try { status = await userStatus(env, email); } catch { status = "none"; }
  return { ok: status === "approved", configured: true, user: email, owner: isOwner(env, email), status, cookie };
}
