// /api/admin/signers - לשונית "מחתימים" בדף הניהול: המספרים לפי שם של כל מחתים (ראה api/_signers.js)
//   GET                    - כל המחתימים עם הסכומים שלהם, והסך הכולל
//   GET ?id=<מחתים>        - הדיווחים של מחתים אחד
//   POST {id, action}      - action: disable (חסימת הקישור) / enable / resend (שליחת הקישור שוב למייל) - למנהלים בלבד
import { json, getDb } from "../_lib.js";
import { adminAuth } from "./_auth.js";
import { ensureSignerTables, SUM_SQL, FIELDS } from "../_signers.js";
import { buildSimpleMail, sendRaw, adminFrom, SITE } from "../_mail.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const SUMS = SUM_SQL.replace(/SUM\((\w+)\)/g, "SUM(r.$1)");

export async function onRequest({ request, env }) {
  const auth = await adminAuth(request, env);
  if (!auth.configured) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  if (!auth.ok) { await new Promise((r) => setTimeout(r, 800)); return json({ ok: false, error: auth.status === "pending" || auth.status === "denied" ? auth.status : "unauthorized", user: auth.user }, 401, NO_STORE); }
  const db = getDb(env);
  try {
    await ensureSignerTables(env);
    const url = new URL(request.url);
    if (request.method === "GET") {
      const id = Number(url.searchParams.get("id"));
      if (id) {
        const { results } = await db.prepare(`SELECT * FROM signer_reports WHERE signer_id = ? ORDER BY id DESC LIMIT 500`).bind(id).all();
        return json({ ok: true, reports: results }, 200, NO_STORE);
      }
      const { results } = await db.prepare(
        `SELECT s.id, s.created_at, s.name, s.email, s.phone, s.last_seen, COALESCE(s.disabled, 0) AS disabled, ${SUMS},
                COUNT(r.id) AS reports, MAX(r.created_at) AS last_report
           FROM signers s LEFT JOIN signer_reports r ON r.signer_id = s.id AND r.deleted = 0
          GROUP BY s.id ORDER BY joiners DESC, s.created_at DESC`).all();
      const total = await db.prepare(`SELECT ${SUMS} FROM signer_reports r JOIN signers s ON s.id = r.signer_id WHERE r.deleted = 0 AND COALESCE(s.disabled, 0) = 0`).first();
      return json({ ok: true, owner: !!auth.owner, signers: results, total, fields: FIELDS }, 200, { ...NO_STORE, ...(auth.cookie ? { "Set-Cookie": auth.cookie } : {}) });
    }
    if (request.method === "POST") {
      if (!auth.owner) return json({ ok: false, error: "owners_only" }, 403, NO_STORE);
      let d; try { d = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, NO_STORE); }
      const s = await db.prepare(`SELECT * FROM signers WHERE id = ?`).bind(Number(d.id) || 0).first();
      if (!s) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
      if (d.action === "disable" || d.action === "enable") {
        await db.prepare(`UPDATE signers SET disabled = ? WHERE id = ?`).bind(d.action === "disable" ? 1 : 0, s.id).run();
        return json({ ok: true }, 200, NO_STORE);
      }
      if (d.action === "resend") {
        const link = `${SITE}/signers?k=${s.token}`;
        const text = `שלום ${s.name},\n\nהקישור האישי שלך לדף המחתימים של השקעה לכתחילה:\n${link}\n\nהשקעה לכתחילה`;
        const html = `<p>שלום ${s.name.replace(/[<>&"]/g, "")},</p><p>הקישור האישי שלך לדף המחתימים של השקעה לכתחילה:</p><p style="text-align:center;margin:22px 0"><a href="${link}" style="background:#346d0c;color:#fff;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:999px;display:inline-block">כניסה לדף המחתימים</a></p>`;
        await sendRaw(env, s.email, buildSimpleMail(env, s.email, "הקישור האישי שלך לדף המחתימים", text, html), { from: adminFrom(env), tag: "signer" });
        return json({ ok: true }, 200, NO_STORE);
      }
      return json({ ok: false, error: "bad_action" }, 400, NO_STORE);
    }
  } catch (e) {
    return json({ ok: false, error: "db_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
  return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
}
