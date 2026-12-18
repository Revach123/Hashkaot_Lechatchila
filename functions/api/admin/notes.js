// /api/admin/notes - הערות ותיקונים לחוברת (notes.html). מוגן כמו דף הניהול - ראה _auth.js, ומהלך הסוכן - ../_notes.js
//   GET                         - ההערות האחרונות והקבצים שלהן
//   GET ?file=ID                - תמונה מצורפת / PDF של טיוטה (&download=1 להורדה)
//   POST {text, target ("site" = הערה לאתר, "poster" = למודעות; אחרת לחוברת), base_id, notify_email, vector, images:[{name, data:"data:image/...;base64,..."}]} - הערה חדשה, נשלחת לסוכן
//        notify_email: לאן לשלוח מייל כשהגרסה מוכנה (ריק = בלי מייל)
//   POST ?action=publish&id=N   - אישור: מיזוג הטיוטה לאתר (בלי GH_TOKEN - נרשם, והסוכן ממזג בריצה הבאה)
//   POST ?action=discard&id=N   - ביטול הטיוטה (כנ"ל)
//   POST ?action=retry&id=N     - שליחה חוזרת לסוכן
//   POST ?action=rename&id=N {name} - שינוי שם הגרסה
//   POST ?action=suggest&sid=S {decision: accept|reject|undo, comment} - החלטה על הצעת סוכן
//   POST ?action=suggest_send {notify_email} - שליחת כל ההצעות שהתקבלו לסוכן, כהערה אחת
//   POST ?action=email&id=N {to}  - שליחת הגרסה במייל (שוב), עם ה-PDF
//   POST ?action=review_request - בקשה לסבב בדיקת ניסוח ודקדוק בבדיקה הבאה של הסוכן
import { json, getDb } from "../_lib.js";
import { adminAuth, nowIso } from "./_auth.js";
import { ensureNoteTables, saveFile, readFile, filesOf, dispatchNote, gh, agentConfigured, agentMode, canUseGithub, TARGETS, DEFAULT_NOTIFY, SUGGESTION_KINDS, kvGet, kvSet, notifyReady, areaOf } from "../_notes.js";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
const MAX_IMAGES = 12, MAX_IMAGE = 4 * 1024 * 1024, MAX_TEXT = 20000;
const PDF_NAMES = {
  "hoveret.pdf": "חוברת - עיצוב רגיל",
  "hoveret-yokra.pdf": "חוברת - עיצוב מהודר",
  "hoveret-yokra-bayit.pdf": "השקעה לכתחילה - חוברת",
  "hoveret-yokra-bayit-vector.pdf": "השקעה לכתחילה - קובץ וקטורי לדפוס",
  "site-desktop.jpg": "האתר - מחשב",
  "site-mobile.jpg": "האתר - טלפון",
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
      // קובץ לפי מזהה לא משתנה לעולם (קובץ חדש = מזהה חדש) - הדפדפן שומר אותו, ולא מבקש שוב בכל רענון של דף ההערות
      // (בלי זה כל רענון אוטומטי טען מחדש את כל התמונות, וכל טעינה עלתה זמן מעבד - חריגה ממגבלת Cloudflare)
      const etag = `"f-${f.meta.id}"`;
      if ((request.headers.get("If-None-Match") || "") === etag) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, max-age=31536000, immutable" } });
      const headers = { "X-Robots-Tag": "noindex", "Content-Type": f.meta.mime || "application/octet-stream", "Cache-Control": "private, max-age=31536000, immutable", ETag: etag };
      if (f.meta.kind === "result") {
        const heb = `${PDF_NAMES[f.meta.name] || (/^poster-/.test(f.meta.name) ? "מודעה " + f.meta.name.replace(/^poster-|\.(pdf|jpg)$/g, "") : "חוברת")} - טיוטה ${f.meta.note_id}.${f.meta.name.split(".").pop()}`;
        const mode = url.searchParams.get("download") === "1" ? "attachment" : "inline";
        headers["Content-Disposition"] = `${mode}; filename="draft-${f.meta.note_id}-${f.meta.name}"; filename*=UTF-8''${encodeURIComponent(heb)}`;
      }
      return new Response(f.bytes, { headers });
    }

    // ---------- רשימה ----------
    if (request.method === "GET") {
      const { results } = await db.prepare(`SELECT * FROM booklet_notes ORDER BY id DESC LIMIT 60`).all();
      // כל הגרסאות שנוצרו אי פעם (גם ישנות מעבר ל-60 ההערות האחרונות)
      const vers = (await db.prepare(`SELECT id, created_at, created_by, updated_at, status, version_no, version_name, pr, target, progress
                                       FROM booklet_notes WHERE version_no IS NOT NULL ORDER BY version_no DESC`).all()).results;
      const ids = [...new Set([...results.map((n) => n.id), ...vers.map((v) => v.id)])];
      const files = await filesOf(env, ids);
      for (const n of [...results, ...vers]) n.files = files.filter((f) => f.note_id === n.id);
      const suggestions = (await db.prepare(`SELECT * FROM booklet_suggestions ORDER BY id DESC LIMIT 200`).all()).results;
      const review = { last_at: await kvGet(env, "last_review_at"), requested: await kvGet(env, "review_requested") };
      return json({ ok: true, notes: results, versions: vers, suggestions, review, kinds: SUGGESTION_KINDS, configured: agentConfigured(env), mode: agentMode(env), instant_publish: canUseGithub(env), owner: !!auth.owner, default_notify: DEFAULT_NOTIFY, targets: TARGETS, user: auth.user }, 200, NO_STORE);
    }

    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405, NO_STORE);
    const action = url.searchParams.get("action");

    // ---------- הצעות הסוכן ----------
    if (action === "suggest") {
      // קבלה / דחייה / ביטול ההחלטה, עם הסבר לא חובה
      const sid = Number(url.searchParams.get("sid"));
      const b = await request.json().catch(() => ({}));
      const s = Number.isInteger(sid) && sid > 0 ? await db.prepare(`SELECT * FROM booklet_suggestions WHERE id = ?`).bind(sid).first() : null;
      if (!s) return json({ ok: false, error: "not_found" }, 404, NO_STORE);
      if (s.status === "sent") return json({ ok: false, error: "already_sent" }, 400, NO_STORE);
      const decision = { accept: "accepted", reject: "rejected", undo: "open" }[b.decision];
      if (!decision) return json({ ok: false, error: "bad_decision" }, 400, NO_STORE);
      const comment = String(b.comment || "").trim().slice(0, 1500) || null;
      await db.prepare(`UPDATE booklet_suggestions SET status = ?, decided_by = ?, decided_at = ?, comment = ? WHERE id = ?`)
        .bind(decision, decision === "open" ? null : auth.user, decision === "open" ? null : nowIso(), decision === "open" ? null : comment, sid).run();
      return json({ ok: true }, 200, NO_STORE);
    }
    if (action === "suggest_send") {
      // כל ההצעות שהתקבלו -> הערה אחת לסוכן
      const b = await request.json().catch(() => ({}));
      const notify = String(b.notify_email || "").trim().toLowerCase().slice(0, 120);
      if (notify && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(notify)) return json({ ok: false, error: "bad_email" }, 400, NO_STORE);
      const acc = (await db.prepare(`SELECT * FROM booklet_suggestions WHERE status = 'accepted' ORDER BY id`).all()).results;
      if (!acc.length) return json({ ok: false, error: "nothing_accepted" }, 400, NO_STORE);
      const text = "הצעות הסוכן שהתקבלו - לבצע כפי שהן (ובהתאם להסבר המאשר, אם יש):\n\n" + acc.map((s) =>
        `ס-${s.id} · ${SUGGESTION_KINDS[s.kind] || ""}${s.page ? ` · עמוד ${s.page}` : ""}\n` +
        (s.quote ? `במקום: "${s.quote}"\nלכתוב: "${s.proposal}"` : `רעיון: ${s.proposal}`) +
        (s.comment ? `\nהסבר המאשר (${s.decided_by || ""}): ${s.comment}` : "")).join("\n\n");
      // ממשיך את הטיוטה הפתוחה האחרונה, אם יש - כך שהכול מצטבר לגרסה אחת
      const open = await db.prepare(`SELECT id FROM booklet_notes WHERE status IN ('ready','queued','working','received') AND COALESCE(target, '') NOT IN ('site', 'poster', 'tofes') ORDER BY id DESC LIMIT 1`).first();
      const res = await db.prepare(`INSERT INTO booklet_notes (created_at, created_by, text, target, base_id, status, updated_at, notify_email) VALUES (?,?,?,?,?,?,?,?)`)
        .bind(nowIso(), auth.user, text.slice(0, MAX_TEXT), "all", open ? open.id : null, "received", nowIso(), notify || null).run();
      const noteId = res.meta.last_row_id;
      await db.prepare(`UPDATE booklet_suggestions SET status = 'sent', note_id = ? WHERE status = 'accepted' AND id IN (${acc.map(() => "?").join(",")})`)
        .bind(noteId, ...acc.map((s) => s.id)).run();
      const d = await dispatchNote(env, noteId);
      if (d.ok) await db.prepare(`UPDATE booklet_notes SET status = 'queued', updated_at = ? WHERE id = ?`).bind(nowIso(), noteId).run();
      return json({ ok: true, id: noteId, count: acc.length, sent: !!d.ok }, 200, NO_STORE);
    }
    if (action === "review_request") {
      await kvSet(env, "review_requested", auth.user);
      return json({ ok: true }, 200, NO_STORE);
    }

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
      if (action === "email") {
        // שליחה (חוזרת) של הגרסה במייל, עם קובצי ה-PDF
        const b = await request.json().catch(() => ({}));
        const to = String(b.to || "").trim().toLowerCase().slice(0, 120);
        if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return json({ ok: false, error: "bad_email" }, 400, NO_STORE);
        if (!note.version_no) return json({ ok: false, error: "no_version" }, 400, NO_STORE);
        const r = await notifyReady(env, note, to);
        return json({ ok: r.ok, log: r.log, error: r.ok ? undefined : "mail_failed" }, r.ok ? 200 : 502, NO_STORE);
      }
      if (!note.pr) return json({ ok: false, error: "no_draft" }, 400, NO_STORE);
      // האתר עצמו משתנה רק באישור מנהל (דף הניהול, לשונית "גרסאות באתר")
      if (action === "publish" && areaOf(note.target) === "site" && !auth.owner) return json({ ok: false, error: "owner_only" }, 403, NO_STORE);
      if ((action === "publish" || action === "discard") && !canUseGithub(env)) {
        // בלי GH_TOKEN: הבקשה נרשמת, והסוכן מבצע אותה בריצה הבאה
        if (note.status !== "ready") return json({ ok: false, error: "not_ready" }, 400, NO_STORE);
        const st = action === "publish" ? "publish_requested" : "discard_requested";
        await db.prepare(`UPDATE booklet_notes SET status = ?, decided_by = ?, updated_at = ? WHERE id = ?`).bind(st, auth.user, nowIso(), id).run();
        return json({ ok: true, waiting: true }, 200, NO_STORE);
      }

      if (action === "publish") {
        const r = await gh(env, "PUT", `/pulls/${note.pr}/merge`, { merge_method: "squash", commit_title: `${{ site: "אתר", poster: "מודעות", tofes: "טופס ההחתמה" }[note.target] || "חוברת"}: תיקונים לפי הערה ${id}` });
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
    const notify = String(body.notify_email || "").trim().toLowerCase().slice(0, 120);
    if (notify && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(notify)) return json({ ok: false, error: "bad_email" }, 400, NO_STORE);

    // המשך להערה קודמת: טיוטה מוכנה, או הערה שעוד ממתינה / בעבודה (הסוכן מטפל לפי הסדר, כך שהיא תהיה מוכנה קודם)
    let baseId = null;
    if (body.base_id) {
      const base = await db.prepare(`SELECT id, status, target FROM booklet_notes WHERE id = ?`).bind(Number(body.base_id)).first();
      // המשך רק לטיוטה מאותו סוג (אתר / חוברת)
      if (base && ["ready", "queued", "working", "received"].includes(base.status) && areaOf(base.target) === areaOf(target)) baseId = base.id;
    }

    const decoded = [];
    for (const [i, img] of images.entries()) {
      const m = /^data:(image\/(png|jpeg|webp|gif)|application\/(pdf));base64,([A-Za-z0-9+/=]+)$/.exec(String(img && img.data || ""));
      if (!m) return json({ ok: false, error: "bad_image", index: i }, 400, NO_STORE);
      const bytes = Uint8Array.from(atob(m[4]), (c) => c.charCodeAt(0));
      if (bytes.length > MAX_IMAGE) return json({ ok: false, error: "image_too_large", index: i }, 413, NO_STORE);
      const ext = m[3] ? "pdf" : m[2] === "jpeg" ? "jpg" : m[2];
      decoded.push({ name: `image-${i + 1}.${ext}`, mime: m[1], bytes });
    }

    const res = await db.prepare(`INSERT INTO booklet_notes (created_at, created_by, text, target, base_id, status, updated_at, notify_email, vector) VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(nowIso(), auth.user, text, target, baseId, "received", nowIso(), notify || null, body.vector && areaOf(target) === "booklet" ? 1 : 0).run();
    const noteId = res.meta.last_row_id;
    for (const d of decoded) await saveFile(env, noteId, "image", d.name, d.mime, d.bytes);

    const d = await dispatchNote(env, noteId);
    if (d.ok) await db.prepare(`UPDATE booklet_notes SET status = 'queued', updated_at = ? WHERE id = ?`).bind(nowIso(), noteId).run();
    return json({ ok: true, id: noteId, sent: !!d.ok, error: d.error, detail: d.detail }, 200, NO_STORE);
  } catch (e) {
    return json({ ok: false, error: "server_error", detail: String(e.message || e).slice(0, 200) }, 500, NO_STORE);
  }
}
