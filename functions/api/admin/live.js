// /api/admin/live - "גרסאות באתר": מה מוצג כעת לציבור, והחלפה - באישור מנהל בלבד (ADMIN_EMAILS).
//   GET                              - { owner, booklet:{ live, by, versions }, site:{ live, versions } }
//   POST ?action=booklet {file}      - החלפת החוברת שמוצגת באתר (מזהה קובץ ה-PDF של הגרסה). מיידי.
//   POST ?action=site_restore {id}   - חזרה לגרסה קודמת של האתר: נשלחת הערה לסוכן, שמכין טיוטה לאישור כאן.
// פרסום טיוטה של האתר (ready) - דרך /api/admin/notes?action=publish (גם שם רק למנהל).
import { json, getDb } from "../_lib.js";
import { adminAuth, nowIso } from "./_auth.js";
import { ensureNoteTables, kvGet, kvSet, dispatchNote, LIVE_BOOKLET, MAIN_PDF, AREA_SQL } from "../_notes.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function onRequest({ request, env }) {
  const auth = await adminAuth(request, env);
  if (!auth.configured) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  if (!auth.ok) return json({ ok: false, error: "unauthorized" }, 401, NO_STORE);
  const db = getDb(env);
  const url = new URL(request.url);
  try {
    await ensureNoteTables(env);

    if (request.method === "GET") {
      const booklet = (await db.prepare(
        `SELECT n.id, n.version_no, n.version_name, n.status, n.updated_at, n.created_by, f.id AS file, f.size, f.created_at AS file_at
           FROM booklet_notes n JOIN booklet_files f ON f.note_id = n.id AND f.kind = 'result' AND f.name = ?
          WHERE n.version_no IS NOT NULL AND ${AREA_SQL.replace(/target/g, "n.target")} = 'booklet'
          ORDER BY n.version_no DESC`).bind(MAIN_PDF).all()).results;
      const live = Number(await kvGet(env, LIVE_BOOKLET)) || null;
      let by = null;
      try { by = JSON.parse(await kvGet(env, LIVE_BOOKLET + "_by") || "null"); } catch { by = null; }
      // העותק של מה שהיה באתר לפני שהבחירה עברה לדף הניהול
      const snaps = (await db.prepare(`SELECT id, size, created_at FROM booklet_files WHERE note_id = 0 AND kind = 'live' ORDER BY id DESC`).all()).results
        .map((f) => ({ id: 0, version_no: null, version_name: "הגרסה שהייתה באתר עד שהבחירה עברה לדף הניהול", status: "snapshot", file: f.id, size: f.size, file_at: f.created_at }));

      const site = (await db.prepare(
        `SELECT id, version_no, version_name, status, updated_at, created_by, decided_by, pr FROM booklet_notes
          WHERE version_no IS NOT NULL AND ${AREA_SQL} = 'site' ORDER BY version_no DESC`).all()).results;
      const pub = site.filter((v) => v.status === "published").sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0];
      return json({ ok: true, owner: !!auth.owner, booklet: { live, by, versions: booklet.concat(snaps) }, site: { live: pub ? pub.id : null, versions: site } }, 200, NO_STORE);
    }

    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405, NO_STORE);
    if (!auth.owner) return json({ ok: false, error: "owner_only" }, 403, NO_STORE);
    const action = url.searchParams.get("action");
    const body = await request.json().catch(() => ({}));

    if (action === "booklet") {
      const f = await db.prepare(`SELECT id, note_id, kind, name FROM booklet_files WHERE id = ?`).bind(Number(body.file)).first();
      if (!f || f.name !== MAIN_PDF || !(f.kind === "result" || f.kind === "live")) return json({ ok: false, error: "bad_file" }, 400, NO_STORE);
      await kvSet(env, LIVE_BOOKLET, f.id);
      await kvSet(env, LIVE_BOOKLET + "_by", JSON.stringify({ by: auth.user, at: nowIso(), note: f.note_id }));
      return json({ ok: true }, 200, NO_STORE);
    }

    if (action === "site_restore") {
      const v = await db.prepare(`SELECT id, version_no, version_name, status FROM booklet_notes WHERE id = ? AND target = 'site'`).bind(Number(body.id)).first();
      if (!v || v.status !== "published") return json({ ok: false, error: "bad_version" }, 400, NO_STORE);
      const text = `חזרה לגרסה ${v.version_no} של האתר${v.version_name ? ` ("${v.version_name}")` : ""} - לבקשת מנהל.\n` +
        `יש להחזיר את קבצי האתר (index.html, privacy.html, letters/ ועוד קבצי האתר בלבד) בדיוק למצב שהיה מיד אחרי שגרסה זו פורסמה ` +
        `(הקומיט ב-main שכותרתו "אתר: תיקונים לפי הערה ${v.id}"), בלי שום שינוי נוסף. אם אין הבדל - לדווח שאין שינוי.`;
      const res = await db.prepare(`INSERT INTO booklet_notes (created_at, created_by, text, target, status, updated_at) VALUES (?,?,?,?,?,?)`)
        .bind(nowIso(), auth.user, text, "site", "received", nowIso()).run();
      const noteId = res.meta.last_row_id;
      const d = await dispatchNote(env, noteId);
      if (d.ok) await db.prepare(`UPDATE booklet_notes SET status = 'queued', updated_at = ? WHERE id = ?`).bind(nowIso(), noteId).run();
      return json({ ok: true, id: noteId }, 200, NO_STORE);
    }
    return json({ ok: false, error: "bad_action" }, 400, NO_STORE);
  } catch (e) {
    return json({ ok: false, error: "server_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}
