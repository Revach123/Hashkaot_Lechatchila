// /api/signer - דף המחתימים (signers.html). ראה _signers.js.
//   GET  ?k=<קישור אישי>                        - הפרטים שלי, המספרים שלי, הדיווחים שלי, והסך הכולל של כל המחתימים. קובע cookie לגישה למסמכים.
//   POST {action:"join", name, email, phone}   - הרשמה. מחזיר קישור אישי ושולח אותו במייל.
//                                                 מייל שכבר רשום: לא מוצג קישור - הקישור הקיים נשלח שוב למייל (פעם ב-10 דקות לכל היותר).
//   POST {action:"report", k, joiners, pension, child, hishtalmut, gemel, sal, mortgage, note} - דיווח: מתווסף למספרים הקיימים
//   POST {action:"undo", k, id}                 - ביטול דיווח שלי (עד 7 ימים אחרי הדיווח)
//   POST {action:"rename", k, name, phone}      - עדכון השם / הטלפון
//   POST {action:"logout"}                      - מחיקת ה-cookie (יציאה מהמכשיר)
import { json, getDb, cleanEmail, validEmail } from "./_lib.js";
import { buildSimpleMail, sendRaw, adminFrom, SITE } from "./_mail.js";
import { randomToken } from "./admin/_auth.js";
import { SIGNER_COOKIE, ensureSignerTables, signerByToken, signerCookie, cleanReport, SUM_SQL, FIELDS, readSignerCookie } from "./_signers.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const str = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);
const now = () => new Date().toISOString();
const linkOf = (token) => `${SITE}/signers?k=${token}`;

export async function onRequest({ request, env }) {
  const db = getDb(env);
  if (!db) return json({ ok: false, error: "no_db" }, 500, NO_STORE);
  try {
    await ensureSignerTables(env);
    const url = new URL(request.url);
    if (request.method === "GET") {
      const k = url.searchParams.get("k") || readSignerCookie(request);
      const me = await signerByToken(env, k);
      if (!me) return json({ ok: false, error: "bad_link" }, 404, NO_STORE);
      await db.prepare(`UPDATE signers SET last_seen = ? WHERE id = ?`).bind(now(), me.id).run();
      return json({ ok: true, ...(await view(db, me)) }, 200, { ...NO_STORE, "Set-Cookie": signerCookie(me.token) });
    }
    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
    const origin = request.headers.get("Origin");
    if (origin && new URL(origin).host !== url.host) return json({ ok: false, error: "bad_origin" }, 403, NO_STORE);
    let d; try { d = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, NO_STORE); }

    if (d.action === "join") return join(env, db, request, d);
    if (d.action === "logout") return json({ ok: true }, 200, { ...NO_STORE, "Set-Cookie": `${SIGNER_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0` });

    const me = await signerByToken(env, d.k);
    if (!me) return json({ ok: false, error: "bad_link" }, 404, NO_STORE);

    if (d.action === "report") {
      const r = cleanReport(d);
      if (!Object.values(r).some((v) => v > 0)) return json({ ok: false, error: "empty" }, 400, NO_STORE);
      // הגנה מדיווח כפול בלחיצה כפולה: אותו דיווח בדיוק בתוך דקה
      const keys = Object.keys(FIELDS);
      const dup = await db.prepare(`SELECT id FROM signer_reports WHERE signer_id = ? AND deleted = 0 AND created_at > ? AND ${keys.map((x) => `${x} = ?`).join(" AND ")}`)
        .bind(me.id, new Date(Date.now() - 60e3).toISOString(), ...keys.map((x) => r[x])).first();
      if (!dup) {
        await db.prepare(`INSERT INTO signer_reports (signer_id, created_at, ${keys.join(", ")}, note) VALUES (?, ?, ${keys.map(() => "?").join(", ")}, ?)`)
          .bind(me.id, now(), ...keys.map((x) => r[x]), str(d.note, 300)).run();
      }
      return json({ ok: true, duplicate: !!dup, ...(await view(db, me)) }, 200, NO_STORE);
    }
    if (d.action === "undo") {
      const res = await db.prepare(`UPDATE signer_reports SET deleted = 1 WHERE id = ? AND signer_id = ? AND deleted = 0 AND created_at > ?`)
        .bind(Number(d.id) || 0, me.id, new Date(Date.now() - 7 * 864e5).toISOString()).run();
      if (!res.meta.changes) return json({ ok: false, error: "cannot_undo" }, 400, NO_STORE);
      return json({ ok: true, ...(await view(db, me)) }, 200, NO_STORE);
    }
    if (d.action === "rename") {
      const name = str(d.name, 60), phone = str(d.phone, 20).replace(/[\s\-()]/g, "");
      if (name.length < 2) return json({ ok: false, error: "bad_name" }, 400, NO_STORE);
      await db.prepare(`UPDATE signers SET name = ?, phone = ? WHERE id = ?`).bind(name, phone, me.id).run();
      return json({ ok: true, ...(await view(db, { ...me, name, phone })) }, 200, NO_STORE);
    }
    return json({ ok: false, error: "bad_action" }, 400, NO_STORE);
  } catch (e) {
    return json({ ok: false, error: "db_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}

async function view(db, me) {
  const mine = await db.prepare(`SELECT ${SUM_SQL}, COUNT(*) AS reports FROM signer_reports WHERE signer_id = ? AND deleted = 0`).bind(me.id).first();
  const all = await db.prepare(`SELECT ${SUM_SQL} FROM signer_reports r JOIN signers s ON s.id = r.signer_id WHERE r.deleted = 0 AND COALESCE(s.disabled, 0) = 0`).first();
  const signers = await db.prepare(`SELECT COUNT(DISTINCT r.signer_id) AS n FROM signer_reports r JOIN signers s ON s.id = r.signer_id WHERE r.deleted = 0 AND COALESCE(s.disabled, 0) = 0`).first();
  const { results } = await db.prepare(`SELECT * FROM signer_reports WHERE signer_id = ? AND deleted = 0 ORDER BY id DESC LIMIT 100`).bind(me.id).all();
  return {
    me: { name: me.name, email: me.email, phone: me.phone || "", link: linkOf(me.token) },
    mine, total: { ...all, signers: signers ? signers.n : 0 }, reports: results, fields: FIELDS,
  };
}

async function join(env, db, request, d) {
  const name = str(d.name, 60), email = cleanEmail(d.email), phone = str(d.phone, 20).replace(/[\s\-()]/g, "");
  const bad = [];
  if (name.length < 2) bad.push("name");
  if (!validEmail(email) || email.length > 120) bad.push("email");
  if (bad.length) return json({ ok: false, error: "invalid", fields: bad }, 400, NO_STORE);
  const ip = request.headers.get("CF-Connecting-IP") || "";

  const old = await db.prepare(`SELECT * FROM signers WHERE email = ?`).bind(email).first();
  if (old) {
    // לא חושפים קישור של כתובת קיימת - שולחים אותו שוב למייל
    if (old.disabled) return json({ ok: false, error: "disabled" }, 403, NO_STORE);
    const recent = old.last_mail_at && Date.parse(old.last_mail_at) > Date.now() - 10 * 60e3;
    if (!recent) { await mailLink(env, old.email, old.name, old.token, true); await db.prepare(`UPDATE signers SET last_mail_at = ? WHERE id = ?`).bind(now(), old.id).run(); }
    return json({ ok: true, existing: true, mailed: !recent }, 200, NO_STORE);
  }
  // הגבלה: עד 20 הרשמות חדשות מאותה כתובת IP ביממה
  if (ip) {
    const c = await db.prepare(`SELECT COUNT(*) AS n FROM signers WHERE ip = ? AND created_at > ?`).bind(ip, new Date(Date.now() - 864e5).toISOString()).first();
    if (c && c.n >= 20) return json({ ok: false, error: "rate_limited" }, 429, NO_STORE);
  }
  const token = randomToken();
  await db.prepare(`INSERT INTO signers (created_at, name, email, phone, token, ip, last_mail_at, last_seen) VALUES (?,?,?,?,?,?,?,?)`)
    .bind(now(), name, email, phone, token, ip, now(), now()).run();
  const mailed = await mailLink(env, email, name, token, false);
  return json({ ok: true, k: token, link: linkOf(token), mailed }, 200, { ...NO_STORE, "Set-Cookie": signerCookie(token) });
}

async function mailLink(env, email, name, token, again) {
  const link = linkOf(token);
  const subject = again ? "הקישור האישי שלך לדף המחתימים" : "ברוך הבא לדף המחתימים - הקישור האישי שלך";
  const text = `שלום ${name},\n\n${again ? "ביקשת שוב את הקישור לדף המחתימים." : "נרשמת לדף המחתימים של השקעה לכתחילה."}\n` +
    `זה הקישור האישי שלך - בו מדווחים כמה הצטרפו דרכך, ורואים את המספרים שלך ואת הסך הכולל:\n${link}\n\n` +
    `שמרו את המייל הזה. אל תעבירו את הקישור לאחרים - הוא אישי.\n\nהשקעה לכתחילה`;
  const html = `<p>שלום ${esc(name)},</p><p>${again ? "ביקשת שוב את הקישור לדף המחתימים." : "נרשמת לדף המחתימים של השקעה לכתחילה."}</p>
<p>זה הקישור האישי שלך - בו מדווחים כמה הצטרפו דרכך, ורואים את המספרים שלך ואת הסך הכולל, וגם מורידים את המסמכים להחתמה:</p>
<p style="text-align:center;margin:22px 0"><a href="${link}" style="background:#346d0c;color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:999px;display:inline-block">כניסה לדף המחתימים</a></p>
<p style="color:#5a6476;font-size:13px">שמרו את המייל הזה. אל תעבירו את הקישור לאחרים - הוא אישי.</p>`;
  try { await sendRaw(env, email, buildSimpleMail(env, email, subject, text, html), { from: adminFrom(env), tag: "signer" }); return true; }
  catch { return false; }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
