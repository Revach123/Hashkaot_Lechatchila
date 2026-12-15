// כניסה לדף הניהול עם קוד חד-פעמי במייל - ראה _auth.js.
//   POST { email }            - שליחת קוד למייל
//   POST { email, code }      - אימות הקוד: הדפדפן נזכר (cookie). מי שאינו מורשה - נשלחת בקשה למנהלים.
//                               מחזיר status: approved / pending / denied
//   POST ?logout=1            - יציאה: מחיקת החיבור מהמסד ומהדפדפן
import { json, validEmail, cleanEmail } from "../_lib.js";
import { createSession, deleteSession, clearCookie, sameOrigin, loginConfigured, userStatus } from "./_auth.js";
import { sendLoginCode, checkLoginCode, requestAccess } from "./_access.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const slow = () => new Promise((r) => setTimeout(r, 800));

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
  if (!sameOrigin(request)) return json({ ok: false, error: "bad_origin" }, 403, NO_STORE);

  if (url.searchParams.get("logout") === "1") {
    await deleteSession(env, request);
    return json({ ok: true }, 200, { ...NO_STORE, "Set-Cookie": clearCookie() });
  }
  if (!loginConfigured(env)) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);

  let d; try { d = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400, NO_STORE); }
  const email = cleanEmail(d.email).slice(0, 120);   // בלי תווים בלתי נראים (סימוני כיוון ממקלדת עברית)
  if (!validEmail(email)) return json({ ok: false, error: "invalid_email" }, 400, NO_STORE);

  try {
    if (d.code == null) {
      const r = await sendLoginCode(env, email, request.headers.get("CF-Connecting-IP") || "");
      return r.ok ? json({ ok: true }, 200, NO_STORE) : json({ ok: false, error: r.error }, 429, NO_STORE);
    }
    const code = String(d.code).replace(/\D/g, "");
    if (code.length !== 6 || !(await checkLoginCode(env, email, code))) { await slow(); return json({ ok: false, error: "bad_code" }, 403, NO_STORE); }

    let status = await userStatus(env, email);
    if (status === "none") status = await requestAccess(env, email, url.origin);
    if (status === "denied") return json({ ok: true, status }, 200, NO_STORE);
    const cookie = await createSession(env, email, request);
    return json({ ok: true, status, user: email }, 200, { ...NO_STORE, "Set-Cookie": cookie });
  } catch (e) {
    return json({ ok: false, error: "server_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}
