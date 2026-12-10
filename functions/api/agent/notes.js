// /api/agent/notes - הצד של הסוכן (GitHub Actions). אימות: Authorization: Bearer <AGENT_TOKEN>. ראה ../_notes.js
//   GET  ?pending=1             - עבודה ממתינה: { notes:[id], publish:[{id, pr}], discard:[{id, pr}] }
//   GET  ?id=N                  - ההערה, התמונות המצורפות, הענף להמשך (אם זו המשך לטיוטה) וההערות הקודמות בשרשרת
//   GET  ?file=ID               - תוכן תמונה מצורפת
//   POST ?id=N  {status, summary, branch, pr, run_url, progress, title}  - עדכון מצב (working / ready / no_change / error)
//               progress: { stage, items } - שלב העבודה ורשימת הסעיפים. מתמזג עם הקיים (שדה שלא נשלח נשמר)
//   PUT  ?id=N&name=hoveret.pdf - העלאת PDF של הטיוטה (גוף הבקשה = הקובץ)
import { json, getDb } from "../_lib.js";
import { ensureNoteTables, saveFile, readFile, filesOf, agentAuthorized, notifyReady, RESULT_FILES } from "../_notes.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const STATUSES = ["working", "ready", "no_change", "error", "published", "discarded"];
const now = () => new Date().toISOString();

export async function onRequest({ request, env }) {
  if (!agentAuthorized(request, env)) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ ok: false, error: "unauthorized" }, 401, NO_STORE);
  }
  const db = getDb(env);
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  try {
    await ensureNoteTables(env);

    if (request.method === "GET" && url.searchParams.get("file")) {
      const f = await readFile(env, Number(url.searchParams.get("file")));
      if (!f || f.meta.kind !== "image") return new Response("not found", { status: 404 });
      return new Response(f.bytes, { headers: { "Content-Type": f.meta.mime || "application/octet-stream", ...NO_STORE } });
    }

    if (request.method === "GET" && url.searchParams.get("pending")) {
      const q = (st) => db.prepare(`SELECT id, pr FROM booklet_notes WHERE status = ? ORDER BY id`).bind(st).all().then((r) => r.results);
      const [queued, publish, discard] = await Promise.all([q("queued"), q("publish_requested"), q("discard_requested")]);
      return json({ ok: true, notes: queued.map((n) => n.id), publish, discard }, 200, NO_STORE);
    }

    const note = Number.isInteger(id) && id > 0 ? await db.prepare(`SELECT * FROM booklet_notes WHERE id = ?`).bind(id).first() : null;
    if (!note) return json({ ok: false, error: "not_found" }, 404, NO_STORE);

    if (request.method === "GET") {
      // השרשרת: הערות קודמות שהטיוטה הזו ממשיכה (מהישנה לחדשה)
      const chain = [];
      let base = note.base_id ? await db.prepare(`SELECT * FROM booklet_notes WHERE id = ?`).bind(note.base_id).first() : null;
      const baseBranch = base ? base.branch : null;
      while (base && chain.length < 20) {
        chain.unshift({ id: base.id, text: base.text, summary: base.summary });
        base = base.base_id ? await db.prepare(`SELECT * FROM booklet_notes WHERE id = ?`).bind(base.base_id).first() : null;
      }
      const images = (await filesOf(env, [id])).filter((f) => f.kind === "image").map((f) => ({ id: f.id, name: f.name, mime: f.mime }));
      // הערות קודמות - כדי שהסוכן יבין הפניות כמו "הערה 12" או "סעיף 12.3"
      const hist = (await db.prepare(`SELECT id, text, status, progress FROM booklet_notes WHERE id < ? ORDER BY id DESC LIMIT 40`).bind(id).all()).results;
      const history = hist.reverse().map((h) => {
        let items = [];
        try { items = (JSON.parse(h.progress || "{}").items || []).map((it) => ({ text: it.text, status: it.status })); } catch { /* ריק */ }
        return { id: h.id, status: h.status, text: String(h.text || "").slice(0, 1500), items };
      });
      return json({
        ok: true,
        note: { id: note.id, text: note.text, target: note.target, created_by: note.created_by, created_at: note.created_at, status: note.status },
        base_branch: baseBranch, base_pr: note.base_id ? (await db.prepare(`SELECT pr FROM booklet_notes WHERE id = ?`).bind(note.base_id).first() || {}).pr || null : null,
        chain, images, history,
      }, 200, NO_STORE);
    }

    if (request.method === "PUT") {
      const name = url.searchParams.get("name");
      if (!RESULT_FILES.includes(name)) return json({ ok: false, error: "bad_name" }, 400, NO_STORE);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length < 1000 || bytes.length > 8 * 1024 * 1024) return json({ ok: false, error: "bad_size" }, 400, NO_STORE);
      await saveFile(env, id, "result", name, "application/pdf", bytes);
      return json({ ok: true }, 200, NO_STORE);
    }

    if (request.method === "POST") {
      const b = await request.json().catch(() => ({}));
      if (!STATUSES.includes(b.status)) return json({ ok: false, error: "bad_status" }, 400, NO_STORE);
      const str = (v, n) => (v == null ? null : String(v).slice(0, n));
      let progress = null;
      if (b.progress && typeof b.progress === "object") {
        let old = {};
        try { old = JSON.parse(note.progress || "{}"); } catch { /* ריק */ }
        const merged = { ...old };
        if (typeof b.progress.stage === "string") merged.stage = b.progress.stage.slice(0, 20);
        if (Array.isArray(b.progress.items)) merged.items = b.progress.items.slice(0, 60);
        progress = JSON.stringify(merged).slice(0, 30000);
      }
      await db.prepare(`UPDATE booklet_notes SET status = ?, summary = COALESCE(?, summary), branch = COALESCE(?, branch),
                        pr = COALESCE(?, pr), run_url = COALESCE(?, run_url), progress = COALESCE(?, progress), updated_at = ? WHERE id = ?`)
        .bind(b.status, str(b.summary, 8000), str(b.branch, 100), b.pr ? Number(b.pr) : null, str(b.run_url, 300), progress, now(), id).run();
      // גרסה חדשה: מספר רץ, ושם - מהסוכן או מהשורה הראשונה של ההערה (אפשר לשנות בדף ההערות)
      if (b.status === "ready" && !note.version_no) {
        const max = await db.prepare(`SELECT COALESCE(MAX(version_no), 0) AS m FROM booklet_notes`).first();
        const first = String(note.text || "").replace(/^בהתייחס ל[^:\n]*:\s*/, "").split("\n").map((l) => l.trim()).filter(Boolean)[0] || `הערה ${id}`;
        const name = String(b.title || "").trim().slice(0, 80) || (first.length > 60 ? first.slice(0, 57) + "..." : first);
        await db.prepare(`UPDATE booklet_notes SET version_no = ?, version_name = COALESCE(version_name, ?) WHERE id = ?`).bind(max.m + 1, name, id).run();
      }
      // פרסום / ביטול שבוצעו ע"י הסוכן - חל על כל ההערות של אותה בקשת מיזוג
      if ((b.status === "published" || b.status === "discarded") && note.pr)
        await db.prepare(`UPDATE booklet_notes SET status = ?, updated_at = ? WHERE pr = ?`).bind(b.status, now(), note.pr).run();
      // מייל "גרסה חדשה מוכנה"
      if (b.status === "ready" && note.status !== "ready")
        await notifyReady(env, await db.prepare(`SELECT * FROM booklet_notes WHERE id = ?`).bind(id).first());
      // טיוטה שהמשיכו אותה - הטיוטה הקודמת מוחלפת בחדשה
      if (b.status === "ready" && note.base_id)
        await db.prepare(`UPDATE booklet_notes SET status = 'continued', updated_at = ? WHERE id = ? AND status = 'ready'`).bind(now(), note.base_id).run();
      return json({ ok: true }, 200, NO_STORE);
    }
  } catch (e) {
    return json({ ok: false, error: "server_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
  return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
}
