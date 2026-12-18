// סוכן העריכה של החוברת - משותף ל-/api/admin/notes (דף "השארת הערות ותיקונים") ול-/api/agent/notes (הסוכן).
//
// המהלך:
//  1. משתמש מורשה בדף הניהול כותב הערה ומצרף תמונות (notes.html). ההערה נשמרת ב-D1 וממתינה לסוכן.
//  2. הסוכן - Claude Code - קורא את ההערה והתמונות, מתקן את מקור החוברת (booklet/src), בונה את ה-PDF ובודק את התוצאה.
//     שני מצבים (המשתנה AGENT_MODE):
//       cloud (ברירת מחדל) - משימה מתוזמנת ב-Claude Code בענן בודקת הערות ממתינות ומטפלת בהן (על המנוי, בלי API).
//                            ראה booklet/agent/SCHEDULED.md
//       actions            - מיד עם השליחה נשלח ל-GitHub אירוע repository_dispatch, ו-.github/workflows/booklet-agent.yml
//                            מריץ את הסוכן (דורש מפתח API או CLAUDE_CODE_OAUTH_TOKEN ב-GitHub).
//  3. השינוי נדחף לענף booklet-note-N עם בקשת מיזוג (PR), וקובצי ה-PDF החדשים נשלחים חזרה לאתר
//     כ"טיוטה" שאפשר להוריד מדף ההערות.
//  4. "אישור ופרסום" בדף ההערות ממזג את ה-PR ל-main (והאתר מתעדכן), "ביטול" סוגר אותו - מיד, אם הוגדר GH_TOKEN,
//     ואחרת הבקשה ממתינה והסוכן מבצע אותה בריצה הבאה.
//  5. כשגרסה מוכנה נשלח מייל לכתובת שנבחרה בטופס ("שלח לי מייל...", ברירת מחדל DEFAULT_NOTIFY)
//     ולכתובות ב-NOTES_NOTIFY, מ-ADMIN_MAIL_FROM דרך CloudMailin.
//  כל טיוטה מקבלת מספר גרסה ושם, וכל הגרסאות (כולל שבוטלו) נשארות זמינות להורדה בדף ההערות.
//  6. כשהתור ריק והחוברת באתר השתנתה מאז הבדיקה הקודמת (או כשמישהו ביקש), הסוכן עובר על החוברת ומציע תיקוני
//     ניסוח, דקדוק ורעיונות לשיפור (booklet_suggestions, booklet/agent/REVIEW.md). בדף ההערות מקבלים או דוחים כל הצעה,
//     עם הסבר לא חובה, וההצעות שהתקבלו נשלחות לסוכן יחד כהערה אחת.
//
// משתנים ב-Cloudflare Pages (Settings -> Variables and Secrets):
//   AGENT_TOKEN_2 (Secret, לא חובה) - אסימון סוכן נוסף, תקף במקביל ל-AGENT_TOKEN
//   AGENT_TOKEN  (Secret) - מחרוזת אקראית ארוכה. אותו ערך בסוד של הסוכן (בענן: סוד רשת לאתר; ב-actions: SITE_AGENT_TOKEN)
//   GH_TOKEN     (Secret, לא חובה ב-cloud) - GitHub fine-grained token למאגר: Contents + Pull requests = Read and write.
//                בלעדיו "אישור ופרסום" מתבצע בריצה הבאה של הסוכן ולא מיד.
//   AGENT_MODE   (Text, לא חובה) - cloud / actions
//   NOTES_NOTIFY (Text, לא חובה) - כתובות נוספות למייל "גרסה חדשה מוכנה", מופרדות בפסיק
//   GH_REPO      (Text, לא חובה) - ברירת מחדל Revach123/Hashkaot_Lechatchila

import { getDb } from "./_lib.js";
import { buildSimpleMail, sendRaw, adminFrom, SITE } from "./_mail.js";

export const DEFAULT_REPO = "Revach123/Hashkaot_Lechatchila";
export const repo = (env) => String(env.GH_REPO || DEFAULT_REPO).trim();
export const agentMode = (env) => (String(env.AGENT_MODE || "").trim() === "actions" ? "actions" : "cloud");
/** אסימוני סוכן תקפים: AGENT_TOKEN ו-AGENT_TOKEN_2 (לא חובה) */
export const agentTokens = (env) => [env.AGENT_TOKEN, env.AGENT_TOKEN_2].map((t) => String(t || "")).filter((t) => t.length >= 20);
export const agentConfigured = (env) => agentTokens(env).length > 0 && (agentMode(env) === "cloud" || !!env.GH_TOKEN);
export const canUseGithub = (env) => !!env.GH_TOKEN;

export const TARGETS = { all: "החוברת", regular: "החוברת", yokra: "החוברת", site: "האתר", poster: "המודעות", tofes: "טופס ההחתמה" };
// הערה לאתר (target = site) - הסוכן משנה את דף האתר (index.html ועוד) בענף site-note-N, ושולח צילומי מסך לבדיקה
// הערה למודעות (target = poster) - הסוכן משנה / יוצר מודעות לתלייה (booklet/poster/*.html, כל קובץ = גרסה) בענף poster-note-N
export const isSiteNote = (n) => !!n && n.target === "site";
// הערה לטופס ההחתמה (target = tofes) - כמו הערה למודעות (ענף poster-note-N), אבל רק booklet/poster/tofes.html; מספור גרסאות משלה
export const isPosterNote = (n) => !!n && (n.target === "poster" || n.target === "tofes");
/** סוג ההערה: booklet / site / poster - לכל סוג מספור גרסאות משלו, וטיוטה ממשיכה רק טיוטה מאותו סוג */
export const areaOf = (t) => (t === "site" || t === "poster" || t === "tofes" ? t : "booklet");
export const AREA_SQL = `CASE WHEN target IN ('site','poster','tofes') THEN target ELSE 'booklet' END`;
export const DEFAULT_NOTIFY = "a033065323@gmail.com";
export const MAIN_PDF = "hoveret-yokra-bayit.pdf";            // הגרסה היחידה של החוברת
// החוברת שמוצגת באתר לציבור: נבחרת ע"י מנהל בדף הניהול (לשונית "גרסאות באתר"), ולא משתנה מעצמה כשמאשרים טיוטה.
// booklet_kv[LIVE_BOOKLET] = מזהה הקובץ (booklet_files) שמוגש ב-/booklet/hoveret-yokra-bayit.pdf.
// בפעם הראשונה נשמר עותק של הקובץ שהיה באתר (note_id = 0, kind = 'live'), כדי שהגרסה שבאתר לא תשתנה בלי אישור.
export const LIVE_BOOKLET = "live_booklet_file";
export const VECTOR_PDF = "hoveret-yokra-bayit-vector.pdf";   // קובץ וקטורי לבית דפוס (טקסט כקווים) - לפי בקשה
export const SITE_SHOTS = ["site-desktop.jpg", "site-mobile.jpg"];   // צילומי מסך של האתר בטיוטה (מחשב / טלפון)
export const RESULT_FILES = [MAIN_PDF, VECTOR_PDF, ...SITE_SHOTS];
// מודעות: poster-<שם>.pdf והתצוגה poster-<שם>.jpg (כמה גרסאות בהערה אחת)
export const POSTER_RE = /^poster-[a-z0-9][a-z0-9-]{0,39}\.(pdf|jpg)$/;
export const isResultFile = (name) => RESULT_FILES.includes(name) || POSTER_RE.test(String(name || ""));
export const mimeOf = (name) => (/\.jpe?g$/i.test(name) ? "image/jpeg" : /\.png$/i.test(name) ? "image/png" : "application/pdf");

// ---------- טבלאות ----------
const TABLES = [
  `CREATE TABLE IF NOT EXISTS booklet_notes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, created_by TEXT, text TEXT NOT NULL,
     target TEXT, base_id INTEGER, status TEXT NOT NULL, summary TEXT, branch TEXT, pr INTEGER,
     run_url TEXT, updated_at TEXT, decided_by TEXT,
     progress TEXT, version_no INTEGER, version_name TEXT, notify_email TEXT)`,
  // progress: JSON { stage, items:[{text, status, note}] } - שלבי העבודה ורשימת הסעיפים
  // notify_email: לאן לשלוח מייל "גרסה חדשה מוכנה" (נבחר בטופס; ריק = בלי מייל)
  // version_no / version_name: כל טיוטה שהסוכן מסיים היא גרסה - מספר רץ ושם (ניתן לשינוי). הגרסאות וקובצי ה-PDF שלהן נשמרים לתמיד.
  `CREATE TABLE IF NOT EXISTS booklet_files (
     id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
     mime TEXT, size INTEGER, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS booklet_file_chunks (file_id INTEGER NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (file_id, seq))`,
  `CREATE INDEX IF NOT EXISTS idx_booklet_files_note ON booklet_files(note_id, kind)`,
  // הצעות הסוכן: אחרי שהתור מתרוקן הסוכן עובר על החוברת (ניסוח, דקדוק, רעיונות לשיפור) ומציע - והמשתמשים מקבלים או דוחים.
  // status: open / accepted (התקבלה, ממתינה לשליחה) / sent (נשלחה לסוכן כהערה note_id) / rejected / superseded (כבר לא רלוונטית)
  `CREATE TABLE IF NOT EXISTS booklet_suggestions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, review_ref TEXT, kind TEXT, target TEXT, page INTEGER,
     quote TEXT, proposal TEXT, reason TEXT, status TEXT NOT NULL, decided_by TEXT, decided_at TEXT, comment TEXT, note_id INTEGER)`,
  `CREATE TABLE IF NOT EXISTS booklet_kv (k TEXT PRIMARY KEY, v TEXT)`,
];
export const SUGGESTION_KINDS = { grammar: "דקדוק וכתיב", wording: "ניסוח", idea: "רעיון לשיפור" };

export async function kvGet(env, k) {
  const r = await getDb(env).prepare(`SELECT v FROM booklet_kv WHERE k = ?`).bind(k).first();
  return r ? r.v : null;
}
export async function kvSet(env, k, v) {
  await getDb(env).prepare(`INSERT INTO booklet_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).bind(k, v == null ? null : String(v)).run();
}
let ready = false;
export async function ensureNoteTables(env) {
  if (ready) return;
  const db = getDb(env);
  await db.batch(TABLES.map((s) => db.prepare(s)));
  // עמודות שנוספו אחרי שהטבלה כבר נוצרה באתר (נכשל בשקט אם כבר קיימות)
  for (const col of ["notify_email TEXT", "mail_log TEXT", "vector INTEGER"]) {
    try { await db.prepare(`ALTER TABLE booklet_notes ADD COLUMN ${col}`).run(); } catch { /* קיימת */ }
  }
  ready = true;
}

// ---------- קבצים (נשמרים ב-D1 כ-base64 במקטעים - מגבלת שורה ב-D1 היא 2MB) ----------
const CHUNK = 600000;
// חסכוני ב-CPU (מגבלת זמן מעבד של Cloudflare - שגיאה 1102): פונקציות מובנות אם יש, אחרת לולאה פשוטה
const toB64 = (bytes) => {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(b64);
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** bytes: Uint8Array. מחליף קובץ קיים באותו שם ובאותו סוג להערה */
export async function saveFile(env, noteId, kind, name, mime, bytes) {
  const db = getDb(env);
  const old = await db.prepare(`SELECT id FROM booklet_files WHERE note_id = ? AND kind = ? AND name = ?`).bind(noteId, kind, name).all();
  for (const r of old.results || []) await deleteFile(env, r.id);
  const res = await db.prepare(`INSERT INTO booklet_files (note_id, kind, name, mime, size, created_at) VALUES (?,?,?,?,?,?)`)
    .bind(noteId, kind, name, mime, bytes.length, new Date().toISOString()).run();
  const fileId = res.meta.last_row_id;
  const b64 = toB64(bytes);
  const stmts = [];
  for (let i = 0, seq = 0; i < b64.length; i += CHUNK, seq++)
    stmts.push(db.prepare(`INSERT INTO booklet_file_chunks (file_id, seq, data) VALUES (?,?,?)`).bind(fileId, seq, b64.slice(i, i + CHUNK)));
  for (const s of stmts) await s.run();          // אחד-אחד: batch אחד גדול עלול לחרוג ממגבלת הבקשה
  return fileId;
}

export async function deleteFile(env, fileId) {
  const db = getDb(env);
  await db.batch([
    db.prepare(`DELETE FROM booklet_file_chunks WHERE file_id = ?`).bind(fileId),
    db.prepare(`DELETE FROM booklet_files WHERE id = ?`).bind(fileId),
  ]);
}

/** { meta, bytes } או null */
export async function readFile(env, fileId) {
  const db = getDb(env);
  const meta = await db.prepare(`SELECT * FROM booklet_files WHERE id = ?`).bind(fileId).first();
  if (!meta) return null;
  const { results } = await db.prepare(`SELECT data FROM booklet_file_chunks WHERE file_id = ? ORDER BY seq`).bind(fileId).all();
  const parts = results.map((r) => fromB64(r.data));
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { bytes.set(p, o); o += p.length; }
  return { meta, bytes };
}

export async function filesOf(env, noteIds) {
  if (!noteIds.length) return [];
  const q = `SELECT id, note_id, kind, name, mime, size, created_at FROM booklet_files WHERE note_id IN (${noteIds.map(() => "?").join(",")}) ORDER BY id`;
  return (await getDb(env).prepare(q).bind(...noteIds).all()).results || [];
}

// ---------- GitHub ----------
export async function gh(env, method, path, body) {
  const res = await fetch(`https://api.github.com/repos/${repo(env)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "lehathila-booklet-agent",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* 204 */ }
  return { ok: res.ok, status: res.status, data };
}

/** שולח את ההערה לסוכן. מחזיר { ok } או { error }. במצב cloud - ההערה פשוט ממתינה למשימה המתוזמנת */
export async function dispatchNote(env, noteId) {
  if (!agentConfigured(env)) return { error: "agent_not_configured" };
  if (agentMode(env) === "cloud") return { ok: true, waiting: true };
  const r = await gh(env, "POST", "/dispatches", { event_type: "booklet-note", client_payload: { id: noteId } });
  return r.ok ? { ok: true } : { error: "github_" + r.status, detail: r.data && r.data.message };
}

/** השוואה בזמן קבוע של אסימון הסוכן */
export function agentAuthorized(request, env) {
  const got = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  let ok = false;
  for (const expected of agentTokens(env)) {
    if (got.length !== expected.length) continue;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
    if (diff === 0) ok = true;
  }
  return ok;
}

// ---------- מייל "גרסה חדשה מוכנה" ----------
const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** note: שורת booklet_notes אחרי העדכון. onlyTo: שליחה חוזרת לכתובת אחת (מדף ההערות).
 *  לא זורק - כשל במייל לא עוצר את הסוכן. התוצאה נרשמת ב-mail_log של ההערה ומוחזרת: { ok, log } */
export async function notifyReady(env, note, onlyTo) {
  const results = [];
  const finish = async (ok, log) => {
    const line = `${new Date().toISOString()} ${log}`;
    try { await getDb(env).prepare(`UPDATE booklet_notes SET mail_log = ? WHERE id = ?`).bind(line.slice(0, 1000), note.id).run(); } catch { /* לא עוצר */ }
    return { ok, log: line };
  };
  try {
    if (!env.CLOUDMAILIN_USERNAME || !env.CLOUDMAILIN_API_KEY) return finish(false, "לא נשלח: מערכת המייל לא מוגדרת באתר");
    const to = [...new Set((onlyTo ? [onlyTo] : [note.notify_email, ...String(env.NOTES_NOTIFY || "").split(/[,;\s]+/)])
      .map((s) => String(s || "").trim().toLowerCase()).filter((s) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s)))];
    if (!to.length) return finish(false, "לא נשלח: לא נבחרה כתובת מייל בהערה");
    let items = [];
    try { items = (JSON.parse(note.progress || "{}").items || []); } catch { /* ריק */ }
    const done = items.filter((i) => i.status === "done"), skipped = items.filter((i) => i.status === "skipped");
    const link = `${SITE}/notes#n${note.id}`;
    const site = isSiteNote(note), poster = isPosterNote(note);
    const tofes = note.target === "tofes", what = site ? "האתר" : tofes ? "טופס ההחתמה" : poster ? "המודעות" : "החוברת";
    const vtag = note.version_no ? `גרסה ${note.version_no}` : `הערה ${note.id}`;
    const title = note.version_no ? `${site ? "אתר - " : tofes ? "טופס ההחתמה - " : poster ? "מודעות - " : ""}גרסה ${note.version_no} מוכנה - ${note.version_name || what}` : `קובצי ${what} מוכנים (הערה ${note.id})`;
    const text = `הסוכן סיים לטפל בהערה ${note.id}, והגרסה החדשה של ${what} מוכנה לבדיקה.\n` +
      (note.version_no ? `גרסה ${note.version_no}: ${note.version_name || ""}\n\n` : "\n") +
      (done.length ? "בוצע:\n" + done.map((i) => "- " + i.text).join("\n") + "\n\n" : "") +
      (skipped.length ? "לא בוצע:\n" + skipped.map((i) => "- " + i.text + (i.note ? " (" + i.note + ")" : "")).join("\n") + "\n\n" : "") +
      `לצפייה, הורדה ואישור: ${link}`;
    const li = (arr, color) => arr.map((i) => `<li style="margin:3px 0;color:${color}">${escHtml(i.text)}${i.note ? ` <span style="color:#a15c00">(${escHtml(i.note)})</span>` : ""}</li>`).join("");
    const html = `<p style="margin:0 0 4px;color:#346d0c;font-weight:bold">גרסה חדשה של ${what} מוכנה</p>
<h2 style="margin:0 0 14px;color:#002160;font-size:22px">${note.version_no ? `גרסה ${note.version_no}: ${escHtml(note.version_name || "")}` : `קובצי ${what} מוכנים`}</h2>
<p>הסוכן סיים לטפל בהערה ${note.id}.</p>
${done.length ? `<p style="margin:14px 0 4px;font-weight:bold">בוצע:</p><ul style="margin:0;padding-right:20px">${li(done, "#18202e")}</ul>` : ""}
${skipped.length ? `<p style="margin:14px 0 4px;font-weight:bold">לא בוצע:</p><ul style="margin:0;padding-right:20px">${li(skipped, "#5a6476")}</ul>` : ""}
<p style="margin:24px 0 8px"><a href="${link}" style="display:inline-block;background:#346d0c;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:bold">לצפייה, הורדה ואישור</a></p>
<p style="color:#5a6476;font-size:13px">${site ? "האתר לא משתנה עד האישור. מצורפים צילומי מסך של הטיוטה." : poster ? "מצורפות המודעות (PDF להדפסה)." : "החוברת באתר לא משתנה עד האישור."}</p>`;
    // קובצי ה-PDF של הגרסה מצורפים למייל
    // מודעות: רק קובצי ה-PDF (התצוגות מיותרות במייל)
    const files = (await filesOf(env, [note.id])).filter((f) => f.kind === "result" && isResultFile(f.name) && !(poster && f.name.endsWith(".jpg")));
    let labels = {};
    try { labels = JSON.parse(note.progress || "{}").labels || {}; } catch { /* ריק */ }
    const attachments = [];
    for (const f of files) {
      const r = await readFile(env, f.id);
      const pn = f.name.replace(/^poster-|\.(pdf|jpg)$/g, "");
      const label = PDF_TITLES[f.name] || (POSTER_RE.test(f.name) ? `מודעה - ${labels[pn] || pn}` : "חוברת");
      if (r) attachments.push({ name: `${label.replace(/[\\/:*?"<>|]/g, "")} - ${vtag}.${f.name.split(".").pop()}`, ascii: `${note.version_no ? "v" + note.version_no : "n" + note.id}-${f.name}`, mime: mimeOf(f.name), bytes: r.bytes });
    }
    await Promise.all(to.map(async (addr) => {
      const opts = { from: adminFrom(env), tag: "booklet" };
      try { await sendRaw(env, addr, mailWithAttachments(env, addr, title, text, buildSimpleMail(env, addr, title, text, html), attachments), opts); results.push(`נשלח ל-${addr}` + (attachments.length ? (site ? " עם צילומי המסך" : poster ? ` עם ${attachments.length} מודעות` : " עם ה-PDF") : "")); }
      catch (e1) {
        try { await sendRaw(env, addr, buildSimpleMail(env, addr, title, text, html), opts); results.push(`נשלח ל-${addr} בלי ה-PDF (${String(e1.message || e1).slice(0, 120)})`); }   // בלי הצירופים, אם נכשל
        catch (e2) { results.push(`שגיאה בשליחה ל-${addr}: ${String(e2.message || e2).slice(0, 160)}`); }
      }
    }));
    return finish(results.some((r) => r.startsWith("נשלח")), results.join("; "));
  } catch (e) { return finish(false, "שגיאה: " + String(e.message || e).slice(0, 200)); }
}

const PDF_TITLES = { "hoveret.pdf": "השקעה לכתחילה - חוברת", "hoveret-yokra.pdf": "השקעה לכתחילה - חוברת מהודרת", "hoveret-yokra-bayit.pdf": "השקעה לכתחילה - חוברת", "hoveret-yokra-bayit-vector.pdf": "השקעה לכתחילה - קובץ וקטורי לדפוס", "site-desktop.jpg": "האתר - מחשב", "site-mobile.jpg": "האתר - טלפון" };

/** עוטף מייל פשוט (multipart/alternative מ-buildSimpleMail) ב-multipart/mixed עם קבצים מצורפים */
function mailWithAttachments(env, to, subject, text, simple, attachments) {
  if (!attachments.length) return simple;
  const cut = simple.indexOf("\r\n\r\n");
  const head = simple.slice(0, cut).split("\r\n");
  const altType = head.find((h) => h.startsWith("Content-Type:"));
  const top = head.filter((h) => !h.startsWith("Content-Type:"));
  const mixed = "lhm_" + crypto.randomUUID().replace(/-/g, "");
  const wrap = (b64) => b64.replace(/.{1,76}/g, "$&\r\n");
  let out = top.join("\r\n") + `\r\nContent-Type: multipart/mixed; boundary="${mixed}"\r\n\r\n` +
    `--${mixed}\r\n${altType}\r\n\r\n${simple.slice(cut + 4)}`;
  for (const a of attachments) {
    const enc = encodeURIComponent(a.name);
    out += `--${mixed}\r\nContent-Type: ${a.mime || "application/pdf"}; name="${a.ascii}"\r\n` +
      `Content-Disposition: attachment; filename="${a.ascii}"; filename*=UTF-8''${enc}\r\n` +
      `Content-Transfer-Encoding: base64\r\n\r\n` + wrap(toB64(a.bytes));
  }
  return out + `--${mixed}--\r\n`;
}
