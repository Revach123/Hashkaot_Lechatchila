// בקשות גישה לדף הניהול: שליחת קוד כניסה, בקשה למנהלים, אישור / דחייה / הסרה - ראה _auth.js.
import { getDb } from "../_lib.js";
import { buildSimpleMail, sendRaw, adminFrom } from "../_mail.js";
import { ensureTables, ownerList, isOwner, userStatus, sha256, randomToken, nowIso, CODE_MINUTES } from "./_auth.js";

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const send = (env, to, subject, text, html) => sendRaw(env, to, buildSimpleMail(env, to, subject, text, html), { from: adminFrom(env), tag: "admin" });
const btn = (href, label, color = "#002160") =>
  `<a href="${escHtml(href)}" style="display:inline-block;background:${color};color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:bold">${label}</a>`;

// ---------- קוד כניסה ----------
const LIMIT_EMAIL = 5, LIMIT_IP = 20, MAX_ATTEMPTS = 5;

/** שולח קוד בן 6 ספרות. מחזיר { ok } או { error: "rate_limited" } */
export async function sendLoginCode(env, email, ip) {
  await ensureTables(env);
  const db = getDb(env);
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const [byEmail, byIp] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM admin_codes WHERE email = ? AND created_at > ?`).bind(email, hourAgo).first(),
    db.prepare(`SELECT COUNT(*) AS n FROM admin_codes WHERE ip = ? AND created_at > ?`).bind(ip, hourAgo).first(),
  ]);
  if (byEmail.n >= LIMIT_EMAIL || byIp.n >= LIMIT_IP) return { error: "rate_limited" };

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, "0");
  const now = new Date();
  await db.batch([
    db.prepare(`DELETE FROM admin_codes WHERE created_at < ?`).bind(new Date(now - 864e5).toISOString()),
    db.prepare(`UPDATE admin_codes SET used = 1 WHERE email = ? AND used = 0`).bind(email),   // רק הקוד האחרון תקף
    db.prepare(`INSERT INTO admin_codes (email, code_hash, created_at, expires_at, ip) VALUES (?,?,?,?,?)`)
      .bind(email, await sha256(email + ":" + code), now.toISOString(), new Date(now.getTime() + CODE_MINUTES * 60e3).toISOString(), ip),
  ]);
  await send(env, email, `קוד כניסה: ${code}`,
    `קוד הכניסה לדף הניהול של השקעה לכתחילה: ${code}\nהקוד בתוקף ${CODE_MINUTES} דקות. אם לא ביקשת להיכנס - אפשר להתעלם מהמייל.`,
    `<p>קוד הכניסה לדף הניהול:</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px;direction:ltr;text-align:center;color:#002160;margin:18px 0">${code}</p>
<p style="color:#5a6476;font-size:14px">הקוד בתוקף ${CODE_MINUTES} דקות. אם לא ביקשת להיכנס - אפשר להתעלם מהמייל.</p>`);
  return { ok: true };
}

/** בודק קוד. מחזיר true / false */
export async function checkLoginCode(env, email, code) {
  await ensureTables(env);
  const db = getDb(env);
  const row = await db.prepare(`SELECT id, code_hash, attempts FROM admin_codes WHERE email = ? AND used = 0 AND expires_at > ? ORDER BY id DESC LIMIT 1`)
    .bind(email, nowIso()).first();
  if (!row || row.attempts >= MAX_ATTEMPTS) return false;
  if (row.code_hash !== (await sha256(email + ":" + code))) {
    await db.prepare(`UPDATE admin_codes SET attempts = attempts + 1 WHERE id = ?`).bind(row.id).run();
    return false;
  }
  await db.prepare(`UPDATE admin_codes SET used = 1 WHERE id = ?`).bind(row.id).run();
  return true;
}

// ---------- בקשת גישה ----------
/** אחרי אימות מייל של מי שאינו מורשה: רושם בקשה ושולח למנהלים קישור אישור (שוב רק אחרי 24 שעות) */
export async function requestAccess(env, email, site) {
  await ensureTables(env);
  const db = getDb(env);
  const row = await db.prepare(`SELECT status, notified_at FROM admin_users WHERE email = ?`).bind(email).first();
  if (row && row.status !== "pending") return row.status;
  if (row && row.notified_at && Date.now() - Date.parse(row.notified_at) < 864e5) return "pending";

  const token = randomToken();
  const hash = await sha256(token);
  if (row) await db.prepare(`UPDATE admin_users SET approve_hash = ?, notified_at = ? WHERE email = ?`).bind(hash, nowIso(), email).run();
  else await db.prepare(`INSERT INTO admin_users (email, status, created_at, approve_hash, notified_at) VALUES (?, 'pending', ?, ?, ?)`).bind(email, nowIso(), hash, nowIso()).run();

  const link = `${site}/api/admin/approve?t=${token}`;
  await Promise.all(ownerList(env).map((o) => send(env, o, `בקשת גישה לדף הניהול: ${email}`,
    `${email} אימת את כתובת המייל ומבקש גישה לדף הניהול (רשימת הנרשמים).\nלאישור או דחייה: ${link}\nאפשר גם בלשונית "משתמשים" בדף הניהול: ${site}/admin`,
    `<p><b dir="ltr">${escHtml(email)}</b> אימת את כתובת המייל ומבקש גישה לדף הניהול (רשימת הנרשמים).</p>
<p style="margin:22px 0">${btn(link, "לאישור או דחייה")}</p>
<p style="color:#5a6476;font-size:14px">אם אינך מכיר את הכתובת - דחה את הבקשה. אפשר לנהל את המשתמשים גם בלשונית "משתמשים" ב<a href="${site}/admin">דף הניהול</a>.</p>`)
    .catch(() => {})));
  return "pending";
}

/** פרטי בקשה לפי האסימון מהקישור במייל, או null */
export async function requestByToken(env, token) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token || "")) return null;
  await ensureTables(env);
  return getDb(env).prepare(`SELECT email, status, created_at FROM admin_users WHERE approve_hash = ?`).bind(await sha256(token)).first();
}

/** action: approve / deny / remove / add. by: מי ביצע. מחזיר { ok, status } או { error } */
export async function decide(env, email, action, by, site) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return { error: "invalid_email" };
  if (isOwner(env, email)) return { error: "is_owner" };
  await ensureTables(env);
  const db = getDb(env);
  const before = await userStatus(env, email);
  if (action === "remove") {
    await db.prepare(`DELETE FROM admin_users WHERE email = ?`).bind(email).run();
    await db.prepare(`DELETE FROM admin_sessions WHERE email = ?`).bind(email).run();
    return { ok: true, status: "none" };
  }
  const status = action === "deny" ? "denied" : action === "approve" || action === "add" ? "approved" : "";
  if (!status) return { error: "bad_action" };
  await db.prepare(`INSERT INTO admin_users (email, status, created_at, decided_at, decided_by) VALUES (?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET status = excluded.status, decided_at = excluded.decided_at, decided_by = excluded.decided_by, approve_hash = NULL`)
    .bind(email, status, nowIso(), nowIso(), by).run();
  if (status === "denied") await db.prepare(`DELETE FROM admin_sessions WHERE email = ?`).bind(email).run();
  if (status === "approved" && before !== "approved")
    await send(env, email, "הגישה לדף הניהול אושרה",
      `הגישה שלך לדף הניהול של השקעה לכתחילה אושרה.\nכניסה: ${site}/admin`,
      `<p>הגישה שלך לדף הניהול של השקעה לכתחילה אושרה.</p><p style="margin:22px 0">${btn(site + "/admin", "כניסה לדף הניהול", "#346d0c")}</p>
<p style="color:#5a6476;font-size:14px">אם כבר אימתת את המייל בדפדפן הזה - פשוט רענן את הדף.</p>`).catch(() => {});
  return { ok: true, status };
}
