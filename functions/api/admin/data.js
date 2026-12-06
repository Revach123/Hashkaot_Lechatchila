// /api/admin/data - נתוני דף הניהול (admin.html). מוגן בכניסה עם קוד במייל - ראה _auth.js.
//   403 { error: pending / denied } - הדפדפן אומת, אבל הגישה ממתינה לאישור מנהל / נדחתה
//   GET                - כל הרישומים (מהחדש לישן)
//   GET ?log=1         - יומן בקשות ההצטרפות במייל (500 אחרונות)
//   DELETE ?id=123     - מחיקת רישום
import { json, getDb } from "../_lib.js";
import { adminAuth } from "./_auth.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function onRequest({ request, env }) {
  const auth = await adminAuth(request, env);
  if (!auth.configured) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  if (!auth.ok && (auth.status === "pending" || auth.status === "denied"))
    return json({ ok: false, error: auth.status, user: auth.user }, 403, NO_STORE);
  if (!auth.ok) {
    await new Promise((r) => setTimeout(r, 800));                 // האטה לניסיונות ניחוש
    return json({ ok: false, error: "unauthorized" }, 401, NO_STORE);
  }

  const db = getDb(env);
  const url = new URL(request.url);
  try {
    if (request.method === "GET" && url.searchParams.get("log") === "1") {
      const { results } = await db.prepare(`SELECT id, created_at, email, status, detail FROM join_requests ORDER BY id DESC LIMIT 500`).all();
      return json({ ok: true, log: results }, 200, NO_STORE);
    }
    if (request.method === "GET") {
      const { results } = await db.prepare(`SELECT * FROM registrations ORDER BY id DESC`).all();
      return json({ ok: true, rows: results, user: auth.user, owner: auth.owner }, 200, auth.cookie ? { ...NO_STORE, "Set-Cookie": auth.cookie } : NO_STORE);
    }
    if (request.method === "DELETE") {
      const id = Number(url.searchParams.get("id"));
      if (!Number.isInteger(id) || id <= 0) return json({ ok: false, error: "bad_id" }, 400, NO_STORE);
      const r = await db.prepare(`DELETE FROM registrations WHERE id = ?`).bind(id).run();
      return json({ ok: true, deleted: r.meta ? r.meta.changes : 0 }, 200, NO_STORE);
    }
  } catch (e) {
    return json({ ok: false, error: "db_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
  return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
}
