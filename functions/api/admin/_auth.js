// אימות לדף הניהול.
//  1. כניסה עם חשבון Google (ברירת המחדל): הדפדפן מקבל מ-Google אסימון (ID token), השרת מאמת אותו
//     ובודק שהמייל ברשימת המורשים. אחרי אימות אחד הדפדפן נזכר - נשמר בו cookie לשנה, והחיבור נרשם
//     בטבלה admin_sessions ב-D1 (נוצרת אוטומטית). כל כניסה לדף מאריכה את התוקף בשנה נוספת, כך שדפדפן
//     שנכנסים ממנו לפחות פעם בשנה לא יתבקש לאמת שוב.
//     משתנים ב-Pages (Text): GOOGLE_CLIENT_ID (ה-Client ID מ-Google Cloud), ADMIN_EMAILS (מיילים מורשים, מופרדים בפסיק).
//     הסרת מייל מ-ADMIN_EMAILS מנתקת מיד את כל הדפדפנים שלו.
//  2. Cloudflare Access (אופציונלי): בקשה שעברה את Access מגיעה עם הכותרת Cf-Access-Jwt-Assertion.
//     משתנים: ACCESS_TEAM_DOMAIN, ACCESS_AUD.

import { getDb } from "../_lib.js";

const COOKIE = "__Host-lh_admin";
export const SESSION_DAYS = 365;

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const toB64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// ---------- אימות JWT בחתימת RS256 מול מפתחות JWKS ----------
const certCache = {};
async function jwks(url) {
  const c = certCache[url];
  if (c && Date.now() - c.at < 3600e3) return c.keys;
  const res = await fetch(url);
  if (!res.ok) throw new Error("certs " + res.status);
  const { keys = [] } = await res.json();
  certCache[url] = { at: Date.now(), keys };
  return keys;
}

/** מחזיר את ה-payload אם החתימה, התוקף, ה-iss וה-aud תקינים; אחרת null */
async function verifyJwt(token, { certsUrl, issuers, audiences }) {
  try {
    const [h, p, sig] = String(token || "").split(".");
    if (!h || !p || !sig) return null;
    const header = JSON.parse(new TextDecoder().decode(b64url(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64url(p)));
    if (header.alg !== "RS256") return null;
    let jwk = (await jwks(certsUrl)).find((k) => k.kid === header.kid);
    if (!jwk) { delete certCache[certsUrl]; jwk = (await jwks(certsUrl)).find((k) => k.kid === header.kid); }  // החלפת מפתחות
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(sig), new TextEncoder().encode(h + "." + p));
    if (!ok) return null;
    const now = Date.now() / 1000;
    if (!payload.exp || payload.exp < now) return null;
    if (payload.nbf && payload.nbf > now + 60) return null;
    if (!issuers.includes(payload.iss)) return null;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.some((a) => audiences.includes(a))) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---------- Google ----------
export const googleClientId = (env) => String(env.GOOGLE_CLIENT_ID || "").trim();
const adminEmails = (env) => String(env.ADMIN_EMAILS || "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
export const isAdminEmail = (env, email) => !!email && adminEmails(env).includes(String(email).toLowerCase());
const googleOn = (env) => !!(googleClientId(env) && adminEmails(env).length);

/** מאמת אסימון כניסה של Google. מחזיר { email } או { error } */
export async function verifyGoogle(credential, env) {
  const p = await verifyJwt(credential, {
    certsUrl: "https://www.googleapis.com/oauth2/v3/certs",
    issuers: ["accounts.google.com", "https://accounts.google.com"],
    audiences: [googleClientId(env)],
  });
  if (!p) return { error: "bad_token" };
  const email = String(p.email || "").toLowerCase();
  if (!email || p.email_verified !== true) return { error: "email_not_verified" };
  if (!isAdminEmail(env, email)) return { error: "not_allowed", email };
  return { email };
}

// ---------- חיבורים שמורים (זכירת הדפדפן) ----------
const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
const SESSIONS_SQL = `CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL, last_seen TEXT, user_agent TEXT)`;
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

function readCookie(request) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([A-Za-z0-9_-]{20,100})"));
  return m ? m[1] : "";
}
export const clearCookie = () => `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;

/** יוצר חיבור חדש ומחזיר את כותרת ה-Set-Cookie */
export async function createSession(env, email, request) {
  const db = getDb(env);
  await db.prepare(SESSIONS_SQL).run();
  const token = toB64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = new Date();
  const exp = new Date(now.getTime() + SESSION_DAYS * 864e5);
  await db.prepare(`DELETE FROM admin_sessions WHERE expires_at < ?`).bind(now.toISOString()).run();
  await db.prepare(`INSERT INTO admin_sessions (token_hash, email, created_at, expires_at, last_seen, user_agent) VALUES (?,?,?,?,?,?)`)
    .bind(await sha256(token), email, now.toISOString(), exp.toISOString(), now.toISOString(), (request.headers.get("User-Agent") || "").slice(0, 200)).run();
  return sessionCookie(token);
}

export async function deleteSession(env, request) {
  const token = readCookie(request);
  if (!token) return;
  try { await getDb(env).prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).bind(await sha256(token)).run(); } catch { /* אין טבלה */ }
}

/** { user, cookie } - cookie מוחזר כשהתוקף הוארך (פעם ביום לכל היותר), ויש לשלוח אותו ב-Set-Cookie */
async function sessionUser(request, env) {
  const token = readCookie(request);
  if (!token) return {};
  try {
    const db = getDb(env);
    const hash = await sha256(token);
    const row = await db.prepare(`SELECT email, expires_at, last_seen FROM admin_sessions WHERE token_hash = ?`).bind(hash).first();
    const now = new Date();
    if (!row || row.expires_at < now.toISOString() || !isAdminEmail(env, row.email)) return {};
    if (row.last_seen && now - Date.parse(row.last_seen) < 864e5) return { user: row.email };
    const exp = new Date(now.getTime() + SESSION_DAYS * 864e5).toISOString();
    await db.prepare(`UPDATE admin_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?`).bind(now.toISOString(), exp, hash).run();
    return { user: row.email, cookie: sessionCookie(token) };
  } catch {
    return {};
  }
}

// ---------- Cloudflare Access ----------
async function accessUser(request, env) {
  const team = String(env.ACCESS_TEAM_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const auds = String(env.ACCESS_AUD || "").split(",").map((s) => s.trim()).filter(Boolean);
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || "";
  if (!team || !auds.length || !token) return "";
  const p = await verifyJwt(token, { certsUrl: `https://${team}/cdn-cgi/access/certs`, issuers: [`https://${team}`], audiences: auds });
  return p ? String(p.email || p.sub || "access") : "";
}

/** בקשה ששולחת cookie חייבת להגיע מהאתר עצמו (הגנה נוספת מעבר ל-SameSite) */
export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return request.method === "GET";
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/** { ok, user, configured, cookie } */
export async function adminAuth(request, env) {
  const accessOn = !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
  if (!accessOn && !googleOn(env)) return { ok: false, configured: false };
  if (!sameOrigin(request)) return { ok: false, configured: true };
  if (googleOn(env)) { const s = await sessionUser(request, env); if (s.user) return { ok: true, user: s.user, cookie: s.cookie, configured: true }; }
  if (accessOn) { const u = await accessUser(request, env); if (u) return { ok: true, user: u, configured: true }; }
  return { ok: false, configured: true };
}
