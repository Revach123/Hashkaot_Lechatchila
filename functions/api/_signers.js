// דף המחתימים (/signers): מי שמחתים אנשים בכוללים / בקהילה מדווח כמה הצטרפו דרכו.
//  - כל אחד יכול להיכנס. בפעם הראשונה מקליד שם ומייל, ומקבל קישור אישי (/signers?k=...) - גם במייל.
//  - כל דיווח מתווסף למספרים הקיימים (טבלת signer_reports). כל מחתים רואה רק את המספרים שלו ואת הסך הכולל של כולם.
//  - דף הניהול (לשונית "מחתימים") מציג את המספרים לפי שם של כל מחתים.
//  - קישור אישי תקף נותן גם גישה למסמכים להחתמה (מודעות, טופס הרישום) - cookie (ראה functions/booklet/_middleware.js).
import { getDb } from "./_lib.js";

export const SIGNER_COOKIE = "__Host-lh_signer";
export const SIGNER_DAYS = 365;

/** השדות שמדווחים (כמו עמודות טופס הרישום) - מפתח: [כותרת, מקסימום לדיווח אחד] */
export const FIELDS = {
  joiners: ["מצטרפים", 2000],
  pension: ["קרן פנסיה", 2000],
  child: ["חיסכון לכל ילד", 20000],
  hishtalmut: ["קרן השתלמות", 2000],
  gemel: ["קופת גמל להשקעה", 2000],
  sal: ["קרנות סל (₪)", 1e9],
  mortgage: ["משכנתה", 2000],
};
const KEYS = Object.keys(FIELDS);
export const SUM_SQL = KEYS.map((k) => `COALESCE(SUM(${k}), 0) AS ${k}`).join(", ");

const TABLES = [
  `CREATE TABLE IF NOT EXISTS signers (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
     phone TEXT, token TEXT NOT NULL UNIQUE, ip TEXT, last_mail_at TEXT, last_seen TEXT, disabled INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS signer_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, signer_id INTEGER NOT NULL, created_at TEXT NOT NULL,
     ${KEYS.map((k) => `${k} INTEGER DEFAULT 0`).join(", ")}, note TEXT, deleted INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS idx_signer_reports_signer ON signer_reports(signer_id)`,
];
let ready = false;
export async function ensureSignerTables(env) {
  if (ready) return;
  const db = getDb(env);
  await db.batch(TABLES.map((s) => db.prepare(s)));
  ready = true;
}

/** מספר שלם בטווח (0 אם ריק / שלילי) */
export const num = (v, max) => { const n = Math.floor(Number(String(v ?? "").replace(/[^\d.]/g, "")) || 0); return n < 0 ? 0 : Math.min(n, max); };
export const cleanReport = (d) => Object.fromEntries(KEYS.map((k) => [k, num(d[k], FIELDS[k][1])]));
export const validToken = (k) => /^[A-Za-z0-9_-]{30,60}$/.test(String(k || ""));

export function readSignerCookie(request) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + SIGNER_COOKIE + "=([A-Za-z0-9_-]{30,60})"));
  return m ? m[1] : "";
}
export const signerCookie = (token) => `${SIGNER_COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SIGNER_DAYS * 86400}`;

/** המחתים לפי קישור אישי (או null) */
export async function signerByToken(env, token) {
  if (!validToken(token)) return null;
  await ensureSignerTables(env);
  return getDb(env).prepare(`SELECT * FROM signers WHERE token = ? AND COALESCE(disabled, 0) = 0`).bind(token).first();
}
