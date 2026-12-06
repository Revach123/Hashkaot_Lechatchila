// /api/admin/users - ניהול משתמשי דף הניהול. למנהלים בלבד (ADMIN_EMAILS).
//   GET                         - המנהלים והמשתמשים (מורשים, ממתינים, נדחו)
//   POST { email, action }      - action: add (הוספה מראש) / approve / deny / remove
import { json, getDb } from "../_lib.js";
import { adminAuth, ensureTables, ownerList } from "./_auth.js";
import { decide } from "./_access.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function onRequest({ request, env }) {
  const auth = await adminAuth(request, env);
  if (!auth.configured) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  if (!auth.ok) return json({ ok: false, error: "unauthorized" }, 401, NO_STORE);
  if (!auth.owner) return json({ ok: false, error: "owners_only" }, 403, NO_STORE);

  try {
    if (request.method === "GET") {
      await ensureTables(env);
      const { results } = await getDb(env).prepare(
        `SELECT u.email, u.status, u.created_at, u.decided_at, u.decided_by, MAX(s.last_seen) AS last_seen
         FROM admin_users u LEFT JOIN admin_sessions s ON s.email = u.email
         GROUP BY u.email ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, u.created_at DESC`).all();
      return json({ ok: true, owners: ownerList(env), users: results }, 200, NO_STORE);
    }
    if (request.method === "POST") {
      let d; try { d = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, NO_STORE); }
      const r = await decide(env, d.email, String(d.action || ""), auth.user, new URL(request.url).origin);
      return json(r.ok ? r : { ok: false, ...r }, r.ok ? 200 : 400, NO_STORE);
    }
  } catch (e) {
    return json({ ok: false, error: "db_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
  return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
}
