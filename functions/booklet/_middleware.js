// /booklet/* - החוברת (hoveret.pdf) והמקור שלה. זמינים רק למשתמשים מחוברים לדף הניהול (ראה api/admin/_auth.js).
//   /booklet/hoveret.pdf             - צפייה
//   /booklet/hoveret.pdf?download=1  - הורדה (כפתור "הורדת החוברת" בדף הניהול)
//   /booklet/hoveret-yokra.pdf       - הגרסה המהודרת (אותו דבר)
//   /booklet/hoveret-yokra-bayit.pdf - המהודרת ברקע בהיר, להדפסה ביתית
import { adminAuth } from "../api/admin/_auth.js";

const FILE_NAMES = {
  "hoveret.pdf": ["hoveret-lehathila.pdf", "השקעה לכתחילה - חוברת מידע.pdf"],
  "hoveret-yokra.pdf": ["hoveret-lehathila-yokra.pdf", "השקעה לכתחילה - חוברת מידע (מהדורה מהודרת).pdf"],
  "hoveret-yokra-bayit.pdf": ["hoveret-lehathila-yokra-bayit.pdf", "השקעה לכתחילה - חוברת מידע (מהודרת, להדפסה ביתית).pdf"],
};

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
    const [ascii, heb] = FILE_NAMES[url.pathname.split("/").pop()] || FILE_NAMES["hoveret.pdf"];
    headers.set("Content-Disposition", `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(heb)}`);
  }
  if (auth.cookie) headers.append("Set-Cookie", auth.cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
