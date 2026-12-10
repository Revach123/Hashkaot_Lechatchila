// /api/admin/notes - הערות ותיקונים לחוברת (notes.html). מוגן כמו דף הניהול - ראה _auth.js, ומהלך הסוכן - ../_notes.js
//   GET                         - ההערות האחרונות והקבצים שלהן
//   GET ?file=ID                - תמונה מצורפת / PDF של טיוטה (&download=1 להורדה)
//   POST {text, target, base_id, images:[{name, data:"data:image/...;base64,..."}]} - הערה חדשה, נשלחת מיד לסוכן
//   POST ?action=publish&id=N   - אישור: מיזוג הטיוטה לאתר
//   POST ?action=discard&id=N   - ביטול הטיוטה
//   POST ?action=retry&id=N     - שליחה חוזרת לסוכן
//   POST ?action=rename&id=N {name} - שינוי שם הגרסה
import { json, getDb } from "../_lib.js";
import { adminAuth, nowIso } from "./_auth.js";
import { ensureNoteTables, saveFile, readFile, filesOf, dispatchNote, gh, agentConfigured, TARGETS } from "../_notes.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const MAX_IMAGES = 12, MAX_IMAGE = 4 * 1024 * 1024, MAX_TEXT = 20000;
const PDF_NAMES = {
  "hoveret.pdf": "חוברת - עיצוב רגיל",
  "hoveret-yokra.pdf": "חוברת - עיצוב מהודר",
  "hoveret-yokra-bayit.pdf": "חוברת - מהודר להדפסה ביתית",
};

export async function onRequest({ request, env }) {
  const auth = await adminAuth(request, env);
  if (!auth.configured) return json({ ok: false, error: "not_configured" }, 503, NO_STORE);
  if (!auth.ok && (auth.status === "pending" || auth.status === "denied")) return json({ ok: false, error: auth.status }, 403, NO_STORE);
  if (!auth.ok) return json({ ok: false, error: "unauthorized" }, 401, NO_STORE);

  const db = getDb(env);
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  try {
    await ensureNoteTables(env);

    // ---------- קובץ ----------
    if (request.method === "GET" && url.searchParams.get("file")) {
      const f = await readFile(env, Number(url.searchParams.get("file")));
      if (!f) return new Response("not found", { status: 404, headers: NO_STORE });
      const headers = { ...NO_STORE, "Content-Type": f.meta.mime || "application/octet-stream", "Cache-Control": "private, no-store" };
      if (f.meta.kind === "result") {
        const heb = `${PDF_NAMES[f.meta.name] || "חוברת"} - טיוטה ${f.meta.note_id}.pdf`;
        const mode = url.searchParams.get("download") === "1" ? "attachment" : "inline";
        headers["Content-Disposition"] = `${mode}; filename="draft-${f.meta.note_id}-${f.meta.name}"; filename*=UTF-8''${encodeURIComponent(heb)}`;
      }
      return new Response(f.bytes, { headers });
    }

    // ---------- רשימה ----------
    if (request.method === "GET") {
      const { results } = await db.prepare(`SELECT * FROM booklet_notes ORDER BY id DESC LIMIT 60`).all();
      // כל הגרסאות שנוצרו אי פעם (גם ישנות מעבר ל-60 ההערות האחרונות)
      const vers = (await db.prepare(`SELECT id, created_at, created_by, updated_at, status, version_no, version_name, pr
                                       FROM booklet_notes WHERE version_no IS NOT NULL ORDER BY version_no DESC`).all()).results;
      const ids = [...new Set([...results.map((n) => n.id), ...vers.map((v) => v.id)])];
      const files = await filesOf(env, ids);
      for (const n of [...results, ...vers]) n.files = files.filter((f) => f.note_id === n.id);
      return json({ ok: true, notes: results, versions: vers, configured: agentConfigured(env), targets: TARGETS, user: auth.user }, 200, NO_STORE);
    }

    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
    const action = url.searchParams.get("action");

    // ---------- פעולות על טיוטה ----------
    if (action) {
      const note = Number.isInteger(id) && id > 0 ? await db.prepare(`SELECT * FROM booklet_notes WHERE id = ?`).bind(id).first() : null;
      if (!note) return json({ ok: false, error: "not_found" }, 404, NO_STORE);

      if (action === "retry") {
        const d = await dispatchNote(env, id);
        await db.prepare(`UPDATE booklet_notes SET status = ?, updated_at = ? WHERE id = ?`).bind(d.ok ? "queued" : "received", nowIso(), id).run();
        return json(d.ok ? { ok: true } : { ok: false, ...d }, d.ok ? 200 : 502, NO_STORE);
      }
      if (action === "rename") {
        const b = await request.json().catch(() => ({}));
        const name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
        if (!name) return json({ ok: false, error: "empty_name" }, 400, NO_STORE);
        await db.prepare(`UPDATE booklet_notes SET version_name = ?, updated_at = ? WHERE id = ?`).bind(name, nowIso(), id).run();
        return json({ ok: true, name }, 200, NO_STORE);
      }
      if (!note.pr) return json({ ok: false, error: "no_draft" }, 400, NO_STORE);
      if (!agentConfigured(env)) return json({ ok: false, error: "agent_not_configured" }, 503, NO_STORE);

      if (action === "publish") {
        const r = await gh(env, "PUT", `/pulls/${note.pr}/merge`, { merge_method: "squash", commit_title: `חוברת: תיקונים לפי הערה ${id}` });
        if (!r.ok) return json({ ok: false, error: "merge_failed", detail: r.data && r.data.message }, 502, NO_STORE);
        await db.prepare(`UPDATE booklet_notes SET status = 'published', decided_by = ?, updated_at = ? WHERE pr = ?`).bind(auth.user, nowIso(), note.pr).run();
        return json({ ok: true }, 200, NO_STORE);
      }
      if (action === "discard") {
        const r = await gh(env, "PATCH", `/pulls/${note.pr}`, { state: "closed" });
        if (!r.ok) return json({ ok: false, error: "close_failed", detail: r.data && r.data.message }, 502, NO_STORE);
        await db.prepare(`UPDATE booklet_notes SET status = 'discarded', decided_by = ?, updated_at = ? WHERE pr = ?`).bind(auth.user, nowIso(), note.pr).run();
        return json({ ok: true }, 200, NO_STORE);
      }
      return json({ ok: false, error: "bad_action" }, 400, NO_STORE);
    }

    // ---------- הערה חדשה ----------
    const body = await request.json().catch(() => null);
    if (!body) return json({ ok: false, error: "bad_json" }, 400, NO_STORE);
    const text = String(body.text || "").trim().slice(0, MAX_TEXT);
    const images = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
    if (!text && !images.length) return json({ ok: false, error: "empty" }, 400, NO_STORE);
    const target = TARGETS[body.target] ? body.target : "all";

    // המשך לטיוטה קיימת (שעוד לא פורסמה / בוטלה)
    let baseId = null;
    if (body.base_id) {
      const base = await db.prepare(`SELECT id, status, branch FROM booklet_notes WHERE id = ?`).bind(Number(body.base_id)).first();
      if (base && base.branch && base.status === "ready") baseId = base.id;
    }

    const decoded = [];
    for (const [i, img] of images.entries()) {
      const m = /^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(img && img.data || ""));
      if (!m) return json({ ok: false, error: "bad_image", index: i }, 400, NO_STORE);
      const bytes = Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0));
      if (bytes.length > MAX_IMAGE) return json({ ok: false, error: "image_too_large", index: i }, 413, NO_STORE);
      const ext = m[2] === "jpeg" ? "jpg" : m[2];
      decoded.push({ name: `image-${i + 1}.${ext}`, mime: m[1], bytes });
    }

    const res = await db.prepare(`INSERT INTO booklet_notes (created_at, created_by, text, target, base_id, status, updated_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(nowIso(), auth.user, text, target, baseId, "received", nowIso()).run();
    const noteId = res.meta.last_row_id;
    for (const d of decoded) await saveFile(env, noteId, "image", d.name, d.mime, d.bytes);

    const d = await dispatchNote(env, noteId);
    if (d.ok) await db.prepare(`UPDATE booklet_notes SET status = 'queued', updated_at = ? WHERE id = ?`).bind(nowIso(), noteId).run();
    return json({ ok: true, id: noteId, sent: !!d.ok, error: d.error, detail: d.detail }, 200, NO_STORE);
  } catch (e) {
    return json({ ok: false, error: "server_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}
