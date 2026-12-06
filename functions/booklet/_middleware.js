// /booklet/* - החוברת (hoveret.pdf) והמקור שלה. זמינים רק למשתמשים מחוברים לדף הניהול (ראה api/admin/_auth.js).
//   /booklet/hoveret.pdf             - צפייה
//   /booklet/hoveret.pdf?download=1  - הורדה (כפתור "הורדת החוברת" בדף הניהול)
import { adminAuth } from "../api/admin/_auth.js";

const FILE_NAME = "השקעה לכתחילה - חוברת מידע.pdf";

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });

  const auth = await adminAuth(request, env);
  if (!auth.ok) {
    return new Response(null, { status: 302, headers: { Location: "/admin", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }

  const res = await context.next();
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  const url = new URL(request.url);
  if (res.ok && url.pathname.endsWith(".pdf")) {
    const mode = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    headers.set("Content-Disposition", `${mode}; filename="hoveret-lehathila.pdf"; filename*=UTF-8''${encodeURIComponent(FILE_NAME)}`);
  }
  if (auth.cookie) headers.append("Set-Cookie", auth.cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
