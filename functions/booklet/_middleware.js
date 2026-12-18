// /booklet/* - החוברת (hoveret.pdf) והמקור שלה. זמינים רק למשתמשים מחוברים לדף הניהול (ראה api/admin/_auth.js).
//   /booklet/hoveret.pdf             - צפייה
//   /booklet/hoveret.pdf?download=1  - הורדה (כפתור "הורדת החוברת" בדף הניהול)
//   /booklet/hoveret-yokra.pdf       - הגרסה המהודרת (אותו דבר)
//   /booklet/hoveret-yokra-bayit.pdf - המהודרת ברקע בהיר, להדפסה ביתית - **החוברת היחידה שפתוחה לציבור** (כפתור "הורדת החוברת" באתר).
//                                      הגרסה שמוצגת נבחרת ע"י מנהל בדף הניהול (לשונית "גרסאות באתר") ונשמרת ב-D1 -
//                                      ראה LIVE_BOOKLET ב-api/_notes.js. אישור טיוטה בדף ההערות לא מחליף אותה.
//   /booklet/poster/tofes.pdf        - טופס הרישום הידני להחתמה (booklet/poster/tofes.html) - רק בדף הניהול (תפריט "הורדת החוברת").
//   /booklet/poster/*.pdf, *.jpg     - המודעות והטופס: גם למחתימים עם קישור אישי תקף (cookie מדף המחתימים - api/_signers.js).
//   כל שאר הקבצים כאן - רק למחוברים לדף הניהול.
import { adminAuth } from "../api/admin/_auth.js";
import { readSignerCookie, signerByToken } from "../api/_signers.js";
import { ensureNoteTables, kvGet, kvSet, readFile, saveFile, LIVE_BOOKLET, MAIN_PDF } from "../api/_notes.js";

const FILE_NAMES = {
  "hoveret.pdf": ["hoveret-lehathila.pdf", "השקעה לכתחילה - חוברת מידע.pdf"],
  "hoveret-yokra.pdf": ["hoveret-lehathila-yokra.pdf", "השקעה לכתחילה - חוברת מידע (מהדורה מהודרת).pdf"],
  "hoveret-yokra-bayit.pdf": ["hoveret-lehathila.pdf", "השקעה לכתחילה - חוברת מידע.pdf"],
  "tofes.pdf": ["tofes-rishum-lehathila.pdf", "השקעה לכתחילה - טופס רישום.pdf"],
  "modaa.pdf": ["modaa-lehathila.pdf", "השקעה לכתחילה - מודעה.pdf"],
  "modaa-a3.pdf": ["modaa-lehathila-a3.pdf", "השקעה לכתחילה - מודעה A3.pdf"],
  "modaa-alon.pdf": ["alon-lehathila.pdf", "השקעה לכתחילה - עלון.pdf"],
  "modaa-alon-a4.pdf": ["alon-lehathila-a4.pdf", "השקעה לכתחילה - עלון A4.pdf"],
  "modaa-alon-a3.pdf": ["alon-lehathila-a3.pdf", "השקעה לכתחילה - עלון A3.pdf"],
};
const SIGNER_FILES = /^\/booklet\/poster\/(?:preview\/)?[a-z0-9-]+\.(?:pdf|jpg)$/;
const PUBLIC = "/booklet/hoveret-yokra-bayit.pdf";

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });

  const url = new URL(request.url);
  // החוברת המפורסמת - פתוחה לכולם
  if (url.pathname === PUBLIC) {
    const mode = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    const [ascii, heb] = FILE_NAMES["hoveret-yokra-bayit.pdf"];
    const disp = `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(heb)}`;
    // הגרסה שבחר המנהל
    // קודם המטמון של Cloudflare (לפי מזהה הקובץ) - כדי לא לפענח את הקובץ מ-D1 בכל בקשה
    let fid = 0;
    try { await ensureNoteTables(env); fid = Number(await kvGet(env, LIVE_BOOKLET)) || 0; } catch { fid = 0; }
    const cache = typeof caches !== "undefined" ? caches.default : null;
    const ckey = fid ? new Request(`${url.origin}/__live-booklet/${fid}`) : null;
    const headersFor = (id, len) => {
      const h = { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=300", "Content-Disposition": disp, ETag: `"lh-${id}"` };
      if (len != null) h["Content-Length"] = String(len);
      return h;
    };
    if (fid && (request.headers.get("If-None-Match") || "") === `"lh-${fid}"`) return new Response(null, { status: 304, headers: headersFor(fid) });
    if (cache && ckey) {
      const hit = await cache.match(ckey).catch(() => null);
      if (hit) return new Response(request.method === "HEAD" ? null : hit.body, { headers: headersFor(fid, hit.headers.get("Content-Length")) });
    }
    let live = null;
    try { live = await liveBooklet(context, fid); } catch { live = null; }
    if (live) {
      if (cache) {
        const put = cache.put(new Request(`${url.origin}/__live-booklet/${live.id}`), new Response(live.bytes, { headers: { "Content-Type": "application/pdf", "Cache-Control": "public, max-age=2592000", "Content-Length": String(live.bytes.length) } })).catch(() => {});
        if (context.waitUntil) context.waitUntil(put);
      }
      return new Response(request.method === "HEAD" ? null : live.bytes, { headers: headersFor(live.id, live.bytes.length) });
    }
    // גיבוי: הקובץ שבמאגר
    const res = await context.next();
    const headers = new Headers(res.headers);
    headers.set("Cache-Control", "public, max-age=300");
    if (res.ok) headers.set("Content-Disposition", disp);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }

  let auth = await adminAuth(request, env);
  // מחתים עם קישור אישי תקף - רק המודעות והטופס
  if (!auth.ok && SIGNER_FILES.test(url.pathname)) {
    let signer = null;
    try { signer = await signerByToken(env, readSignerCookie(request)); } catch { signer = null; }
    if (signer) auth = { ok: true };
  }
  if (!auth.ok) {
    return new Response(null, { status: 302, headers: { Location: SIGNER_FILES.test(url.pathname) ? "/signers" : "/admin", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  }

  const res = await context.next();
  const headers = new Headers(res.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  if (res.ok && url.pathname.endsWith(".pdf")) {
    const mode = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    const file = url.pathname.split("/").pop();
    // קובץ שאין לו שם מוגדר: מודעה - בשם הקובץ עצמו (לא "חוברת מידע")
    const [ascii, heb] = FILE_NAMES[file] || (url.pathname.startsWith("/booklet/poster/") ? [`lehathila-${file}`, `השקעה לכתחילה - ${file}`] : FILE_NAMES["hoveret.pdf"]);
    headers.set("Content-Disposition", `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(heb)}`);
  }
  if (auth.cookie) headers.append("Set-Cookie", auth.cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** { id, bytes } של החוברת שמוצגת באתר. בפעם הראשונה - שומר עותק של הקובץ שבמאגר ומקבע אותו */
async function liveBooklet(context, fid) {
  const { env } = context;
  if (fid) {
    const f = await readFile(env, fid);
    return f ? { id: fid, bytes: f.bytes } : null;
  }
  const res = await context.next();
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  const id = await saveFile(env, 0, "live", MAIN_PDF, "application/pdf", bytes);
  await kvSet(env, LIVE_BOOKLET, id);
  await kvSet(env, LIVE_BOOKLET + "_by", JSON.stringify({ by: "", at: new Date().toISOString(), first: true }));
  return { id, bytes };
}
