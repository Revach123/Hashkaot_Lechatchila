// Email Worker של lehathila.com - מקבל את כל המיילים ל-info@lehathila.com (Cloudflare Email Routing).
//
//   * מייל שיש בו "הצטרפות" בנושא, או שכל תוכנו הודעה קצרה עם "הצטרפות" (בלי שאלה) - שולח לפונה את טופס ההצטרפות (דרך https://lehathila.com/api/join-request).
//     המייל הזה לא מועבר ל-Gmail, כדי שלא ייווצר מעגל (Gmail מעביר "הצטרפות" לכאן).
//     כולל מייל שהועבר (Fwd / הועבר) - הטופס נשלח למי שהעביר אותו. תשובה (Re) עוברת ל-Gmail.
//   * מייל מהמנהל עצמו (הכתובת FORWARD_TO, או כתובת ב-NO_JOIN), גם אם העביר מייל של פונה - לא מקבל את הטופס.
//   * כל מייל אחר - מועבר כמו שהוא ל-FORWARD_TO (Gmail).
//
// הגדרות ב-Worker (Settings ← Variables and Secrets):
//   JOIN_SECRET  (Secret)  - אותו ערך כמו JOIN_SECRET בפרויקט ה-Pages
//   FORWARD_TO   (Text)    - אופציונלי, ברירת מחדל a033065323@gmail.com (חייבת להיות כתובת מאומתת ב-Email Routing)
//   NO_JOIN      (Text)    - אופציונלי: כתובות נוספות (מופרדות בפסיק) שלא יקבלו את הטופס

const DEFAULT_FORWARD = "a033065323@gmail.com";
const JOIN_URL = "https://lehathila.com/api/join-request";
const KEYWORD = /הצטרפ|הצטרף/;                         // הצטרפות / להצטרף / הצטרפתי
// "הצטרפות" בגוף המייל מפעילה את הטופס רק בהודעה קצרה (עד כאן תווים, בלי סימן שאלה). הודעה ארוכה / שאלה עוברת ל-Gmail למענה אישי
const SHORT_BODY = 80;
// קוראים רק את תחילת המייל: הכותרות (נושא, שולח) ותחילת הטקסט - בלי הקבצים המצורפים.
// כך גם מייל כבד (עם PDF / תמונות) מטופל באותה דרך ובאותו זמן מעבד קטן: "הצטרפות" ← טופס, אחרת ← Gmail (המייל המלא).
const READ_LIMIT = 150_000;

export default {
  async email(message, env, ctx) {
    const forwardTo = env.FORWARD_TO || DEFAULT_FORWARD;
    // כל תקלה בפענוח - מעבירים ל-Gmail כמו שהוא, כדי שהמייל לא ייתקע
    // (שגיאה ב-Worker גורמת ל-Gmail של השולח להודיע "המסירה לא הושלמה" ולנסות שוב במשך ימים)
    let mail;
    try {
      mail = parseMail(await readStart(message.raw, READ_LIMIT));
    } catch (e) {
      console.log("parse failed - forwarding", String(e));
      return message.forward(forwardTo);
    }
    const h = mail.headers;
    const sender = firstAddress(h["reply-to"]) || firstAddress(h["from"]) || String(message.from || "").toLowerCase();
    // בודקים גם את ה-From: הודעות "התקבל טופס חדש" של נדרים פלוס מגיעות מ-noreply עם Reply-To אחר, והפעילו את הטופס בטעות
    const autoMail = /^(auto-|yes)/i.test(h["auto-submitted"] || "") || /bulk|junk|list|auto_reply/i.test(h["precedence"] || "")
      || /mailer-daemon|postmaster|noreply|no-reply/i.test(sender + " " + firstAddress(h["from"])) || sender.endsWith("@lehathila.com");
    // מייל שהועבר (Forward) עם "הצטרפות" - גם השולח שהעביר אותו מקבל את הטופס
    // נושא שמתחיל ב-Re הוא תמיד תשובה - גם אם בציטוט שלמטה מופיע "Forwarded message" (תשובה למייל שהועבר)
    const reSubject = /^\s*(re|השב|תגובה)\s*:/i.test(mail.subject);
    const isForward = !reSubject && (/^\s*(fw|fwd|הועבר|העבר|הועברה)\s*:/i.test(mail.subject)
      || /-{3,}\s*(forwarded message|הודעה שהועברה|הודעה מועברת)/i.test(mail.text));
    // תשובה למייל ששלחנו (בנושא שלו יש "הצטרפות") היא פנייה רגילה - עוברת ל-Gmail
    const isReply = !isForward && (reSubject || !!h["in-reply-to"]);
    const isJoin = !autoMail && !isReply && (KEYWORD.test(mail.subject) || isShortJoin(mail.own));

    // המנהל עצמו לא מקבל טופס. אם המייל כבר עבר ב-Gmail (המסנן שם העביר אותו לכאן) - לא מחזירים אותו, כדי שלא ייווצר מעגל
    const noJoin = [forwardTo, ...String(env.NO_JOIN || "").split(",")].map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (isJoin && noJoin.includes(sender)) {
      console.log("admin mail - no join form", sender);
      if (h["x-forwarded-for"] || h["x-forwarded-to"]) return;
      return message.forward(forwardTo);
    }

    if (!isJoin) return message.forward(forwardTo);

    try {
      const res = await fetch(JOIN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Join-Secret": env.JOIN_SECRET || "" },
        body: JSON.stringify({ email: sender }),
      });
      console.log("join-request", sender, res.status, await res.text());
      if (res.ok) return;
    } catch (e) {
      console.log("join-request failed", sender, String(e));
    }
    // השליחה נכשלה: מעבירים ל-Gmail כדי שהבקשה לא תאבד - רק אם המייל לא הגיע מ-Gmail עצמו (מניעת מעגל)
    if (!h["x-forwarded-for"] && !h["x-forwarded-to"]) return message.forward(forwardTo);
  },
};

/** הודעה קצרה שמבקשת להצטרף */
function isShortJoin(own) { return own.length <= SHORT_BODY && !own.includes("?") && KEYWORD.test(own); }

/** מה שהשולח עצמו כתב: בלי ציטוט, בלי מייל שהועבר ובלי חתימה, ברווחים אחידים */
function ownText(text) {
  const lines = text.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g, "").split(/\r?\n/).map((x) => x.trim());
  const end = lines.findIndex((x) => /^>|^--$|^[-_]{3,}|^(בתאריך|ב-?יום)\s.*\d{4}|^On\s.*\d{4}/i.test(x));
  return (end < 0 ? lines : lines.slice(0, end)).join(" ").replace(/\s+/g, " ").trim();
}

/** הבתים הראשונים של המייל בלבד (עד limit) - לא קוראים את שאר הקבצים המצורפים */
async function readStart(stream, limit) {
  const reader = stream.getReader();
  const parts = [];
  let n = 0;
  while (n < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
  }
  reader.cancel().catch(() => {});
  const out = new Uint8Array(Math.min(n, limit));
  let o = 0;
  for (const p of parts) { const take = Math.min(p.length, out.length - o); out.set(p.subarray(0, take), o); o += take; if (o >= out.length) break; }
  return out;
}

// ---------- פענוח מייל (מינימלי: כותרות, נושא, וכל חלקי הטקסט) ----------

const latin1 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };
const toBytes = (bin) => { const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255; return out; };

function decodeCharset(bytes, charset) {
  const cs = String(charset || "utf-8").toLowerCase();
  for (const c of [cs, "utf-8"]) { try { return new TextDecoder(c).decode(bytes); } catch { /* charset לא נתמך */ } }
  return latin1(bytes);
}
function b64ToBin(s) { try { return atob(s.replace(/[^A-Za-z0-9+/=]/g, "")); } catch { return ""; } }
function qpToBin(s) { return s.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16))); }

function decodeWords(v) {                              // =?UTF-8?B?...?= / =?windows-1255?Q?...?=
  v = String(v || "");
  if (/[\x80-\xff]/.test(v)) v = decodeCharset(toBytes(v), "utf-8");   // כותרת בעברית בלי קידוד (8bit)
  return v.replace(/\?=\s+=\?/g, "?==?").replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
    const bin = /b/i.test(enc) ? b64ToBin(txt) : qpToBin(txt.replace(/_/g, " "));
    return decodeCharset(toBytes(bin), cs);
  });
}

function splitHeaders(bin) {
  const m = bin.match(/\r?\n\r?\n/);
  const head = m ? bin.slice(0, m.index) : bin;
  const body = m ? bin.slice(m.index + m[0].length) : "";
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) { const k = line.slice(0, i).trim().toLowerCase(); if (!(k in headers)) headers[k] = line.slice(i + 1).trim(); }
  }
  return { headers, body };
}
const param = (v, name) => { const m = String(v || "").match(new RegExp(name + '\\s*=\\s*"?([^";]+)"?', "i")); return m ? m[1].trim() : ""; };

function collectText(bin, depth, out) {
  const { headers, body } = splitHeaders(bin);
  const type = (headers["content-type"] || "text/plain").toLowerCase();
  if (type.startsWith("multipart/") && depth < 6) {
    const b = param(headers["content-type"], "boundary");
    if (!b) return;
    for (const p of body.split("--" + b).slice(1)) { if (p.startsWith("--")) break; collectText(p.replace(/^\r?\n/, ""), depth + 1, out); }
    return;
  }
  if (!type.startsWith("text/")) return;
  const enc = (headers["content-transfer-encoding"] || "").toLowerCase();
  const data = enc === "base64" ? b64ToBin(body) : enc === "quoted-printable" ? qpToBin(body) : body;
  let text = decodeCharset(toBytes(data), param(headers["content-type"], "charset"));
  if (type.startsWith("text/html")) {
    text = text.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/\r?\n/g, " ")
      .replace(/<(br|\/?(div|p|tr|blockquote))\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ");
  }
  out.push(text.slice(0, 20000));
}

function parseMail(bytes) {
  const bin = latin1(bytes);
  const { headers } = splitHeaders(bin);
  for (const k of ["subject", "from", "reply-to"]) if (headers[k]) headers[k] = decodeWords(headers[k]);
  const parts = [];
  collectText(bin, 0, parts);
  return { headers, subject: headers.subject || "", text: parts.join("\n"), own: ownText(parts.find((x) => x.trim()) || "") };
}

function firstAddress(v) {
  if (!v) return "";
  const m = String(v).match(/<([^<>\s]+@[^<>\s]+)>/) || String(v).match(/([^\s<>,;"]+@[^\s<>,;"]+)/);
  // בלי תווים בלתי נראים (סימוני כיוון וכו') - אחרת שליחת הטופס נדחית
  return m ? m[1].replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g, "").toLowerCase() : "";
}

