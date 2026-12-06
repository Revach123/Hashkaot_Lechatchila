// /api/admin/approve?t=... - הקישור שבמייל בקשת הגישה שנשלח למנהלים.
//   GET  - עמוד עם כפתורי "אישור" / "דחייה" (לא משנה כלום: סורקי קישורים במייל פותחים קישורים אוטומטית)
//   POST - ביצוע ההחלטה. האסימון בקישור הוא ההרשאה (נשלח רק למנהלים), ותקף עד ההחלטה.
import { requestByToken, decide } from "./_access.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const page = (body, status = 200) => new Response(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>בקשת גישה - השקעה לכתחילה</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f6f2;font:16px/1.6 Arial,sans-serif;color:#18202e;padding:20px;box-sizing:border-box}
.c{background:#fff;border-radius:16px;padding:28px 24px;max-width:420px;width:100%;text-align:center;box-shadow:0 20px 50px -30px rgba(0,0,0,.4)}
h1{color:#002160;font-size:22px;margin:0 0 12px}.e{direction:ltr;font-weight:bold;font-size:18px;margin:6px 0 20px;word-break:break-all}
button,a.b{border:0;border-radius:10px;padding:12px 22px;font:bold 16px Arial,sans-serif;cursor:pointer;margin:4px;color:#fff;text-decoration:none;display:inline-block}
.ok{background:#346d0c}.no{background:#b3261e}a.b{background:#002160}.m{color:#5a6476;font-size:14px}</style></head>
<body><div class="c">${body}</div></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } });

const gone = () => page(`<h1>הקישור אינו בתוקף</h1><p class="m">ייתכן שהבקשה כבר טופלה. אפשר לראות את המצב בלשונית "משתמשים" בדף הניהול.</p><a class="b" href="/admin">לדף הניהול</a>`, 404);

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const t = url.searchParams.get("t") || "";
    const r = await requestByToken(env, t).catch(() => null);
    if (!r || r.status !== "pending") return gone();
    return page(`<h1>בקשת גישה לדף הניהול</h1><p class="m">הכתובת אומתה בקוד שנשלח אליה. מבקש/ת גישה:</p><div class="e">${esc(r.email)}</div>
<form method="post"><input type="hidden" name="t" value="${esc(t)}">
<button class="ok" name="action" value="approve">אישור גישה</button><button class="no" name="action" value="deny">דחייה</button></form>`);
  }
  if (request.method === "POST") {
    const f = await request.formData().catch(() => null);
    const t = String(f?.get("t") || ""), action = String(f?.get("action") || "");
    const r = await requestByToken(env, t).catch(() => null);
    if (!r || r.status !== "pending" || !["approve", "deny"].includes(action)) return gone();
    const res = await decide(env, r.email, action, "קישור במייל", url.origin);
    if (!res.ok) return page(`<h1>שגיאה</h1><p class="m">${esc(res.error)}</p>`, 500);
    return page(action === "approve"
      ? `<h1>הגישה אושרה</h1><div class="e">${esc(r.email)}</div><p class="m">נשלח אליו/ה מייל שהגישה אושרה.</p><a class="b" href="/admin">לדף הניהול</a>`
      : `<h1>הבקשה נדחתה</h1><div class="e">${esc(r.email)}</div><a class="b" href="/admin">לדף הניהול</a>`);
  }
  return new Response("Method not allowed", { status: 405 });
}
