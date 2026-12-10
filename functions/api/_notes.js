// סוכן העריכה של החוברת - משותף ל-/api/admin/notes (דף "השארת הערות ותיקונים") ול-/api/agent/notes (הסוכן).
//
// המהלך:
//  1. משתמש מורשה בדף הניהול כותב הערה ומצרף תמונות (notes.html). ההערה נשמרת ב-D1,
//     ומיד נשלח ל-GitHub אירוע repository_dispatch בשם booklet-note.
//  2. ה-workflow (.github/workflows/booklet-agent.yml) מפעיל את Claude Code על המאגר: הוא קורא את ההערה
//     והתמונות, מתקן את מקור החוברת (booklet/src), בונה את ה-PDF ובודק את התוצאה.
//  3. השינוי נדחף לענף booklet-note-N עם בקשת מיזוג (PR), וקובצי ה-PDF החדשים נשלחים חזרה לאתר
//     כ"טיוטה" שאפשר להוריד מדף ההערות.
//  4. "אישור ופרסום" בדף ההערות ממזג את ה-PR ל-main (והאתר מתעדכן), "ביטול" סוגר אותו.
//  כל טיוטה מקבלת מספר גרסה ושם, וכל הגרסאות (כולל שבוטלו) נשארות זמינות להורדה בדף ההערות.
//
// משתנים ב-Cloudflare Pages (Settings -> Variables and Secrets):
//   GH_TOKEN     (Secret) - GitHub fine-grained token למאגר: Contents + Pull requests = Read and write
//   AGENT_TOKEN  (Secret) - מחרוזת אקראית ארוכה. אותו ערך בדיוק בסוד SITE_AGENT_TOKEN ב-GitHub
//   GH_REPO      (Text, לא חובה) - ברירת מחדל Revach123/Hashkaot_Lechatchila

import { getDb } from "./_lib.js";

export const DEFAULT_REPO = "Revach123/Hashkaot_Lechatchila";
export const repo = (env) => String(env.GH_REPO || DEFAULT_REPO).trim();
export const agentConfigured = (env) => !!(env.GH_TOKEN && env.AGENT_TOKEN);

export const TARGETS = { all: "כל הגרסאות", regular: "העיצוב הרגיל", yokra: "העיצוב המהודר (שתי הגרסאות שלו)" };
export const RESULT_FILES = ["hoveret.pdf", "hoveret-yokra.pdf", "hoveret-yokra-bayit.pdf"];

// ---------- טבלאות ----------
const TABLES = [
  `CREATE TABLE IF NOT EXISTS booklet_notes (
     id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, created_by TEXT, text TEXT NOT NULL,
     target TEXT, base_id INTEGER, status TEXT NOT NULL, summary TEXT, branch TEXT, pr INTEGER,
     run_url TEXT, updated_at TEXT, decided_by TEXT,
     progress TEXT, version_no INTEGER, version_name TEXT)`,
  // progress: JSON { stage, items:[{text, status, note}] } - שלבי העבודה ורשימת הסעיפים
  // version_no / version_name: כל טיוטה שהסוכן מסיים היא גרסה - מספר רץ ושם (ניתן לשינוי). הגרסאות וקובצי ה-PDF שלהן נשמרים לתמיד.
  `CREATE TABLE IF NOT EXISTS booklet_files (
     id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
     mime TEXT, size INTEGER, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS booklet_file_chunks (file_id INTEGER NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (file_id, seq))`,
  `CREATE INDEX IF NOT EXISTS idx_booklet_files_note ON booklet_files(note_id, kind)`,
];
let ready = false;
export async function ensureNoteTables(env) {
  if (ready) return;
  const db = getDb(env);
  await db.batch(TABLES.map((s) => db.prepare(s)));
  ready = true;
}

// ---------- קבצים (נשמרים ב-D1 כ-base64 במקטעים - מגבלת שורה ב-D1 היא 2MB) ----------
const CHUNK = 600000;
const toB64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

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
  return { meta, bytes: fromB64(results.map((r) => r.data).join("")) };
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

/** שולח את ההערה לסוכן. מחזיר { ok } או { error } */
export async function dispatchNote(env, noteId) {
  if (!agentConfigured(env)) return { error: "agent_not_configured" };
  const r = await gh(env, "POST", "/dispatches", { event_type: "booklet-note", client_payload: { id: noteId } });
  return r.ok ? { ok: true } : { error: "github_" + r.status, detail: r.data && r.data.message };
}

/** השוואה בזמן קבוע של אסימון הסוכן */
export function agentAuthorized(request, env) {
  const expected = String(env.AGENT_TOKEN || "");
  const got = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (expected.length < 20 || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
