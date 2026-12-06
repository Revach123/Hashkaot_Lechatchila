// כניסה לדף הניהול עם חשבון Google - ראה _auth.js.
//   GET                       - ה-Client ID של Google (ציבורי) לכפתור הכניסה
//   POST { credential }       - אימות האסימון מ-Google, ואם המייל מורשה: cookie שזוכר את הדפדפן לשנה
//   POST ?logout=1            - יציאה: מחיקת החיבור מהמסד ומהדפדפן
import { json } from "../_lib.js";
import { googleClientId, verifyGoogle, createSession, deleteSession, clearCookie, sameOrigin } from "./_auth.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.method === "GET") return json({ ok: true, client_id: googleClientId(env) }, 200, NO_STORE);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
  if (!sameOrigin(request)) return json({ ok: false, error: "bad_origin" }, 403, NO_STORE);

  if (url.searchParams.get("logout") === "1") {
    await deleteSession(env, request);
    return json({ ok: true }, 200, { ...NO_STORE, "Set-Cookie": clearCookie() });
  }

  if (!googleClientId(env)) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  let d; try { d = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, NO_STORE); }
  const r = await verifyGoogle(String(d.credential || ""), env);
  if (r.error) {
    await new Promise((res) => setTimeout(res, 800));
    return json({ ok: false, error: r.error, email: r.email }, 403, NO_STORE);
  }
  try {
    const cookie = await createSession(env, r.email, request);
    return json({ ok: true, user: r.email }, 200, { ...NO_STORE, "Set-Cookie": cookie });
  } catch (e) {
    return json({ ok: false, error: "db_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}
