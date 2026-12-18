// סוכן העריכה של החוברת - הפקודות שמסביב לעבודת העריכה עצמה (ראה functions/api/_notes.js).
// עובד בשני המצבים: משימה מתוזמנת ב-Claude Code בענן (booklet/agent/SCHEDULED.md) או GitHub Actions.
//
//   node booklet/agent/agent.mjs next           - מה ממתין: הערות לטיפול, פרסומים וביטולים (JSON)
//   node booklet/agent/agent.mjs fetch <id>     - מוריד את ההערה והתמונות ל-agent-input/, כותב agent-input/prompt.md,
//                                                 מכין את הענף (חדש, או המשך של טיוטה קיימת) ומדווח "בטיפול"
//   node booklet/agent/agent.mjs finish         - שומר את השינויים בענף, פותח בקשת מיזוג, מעלה את ה-PDF לאתר ומדווח "מוכן"
//                                                 (הערה לאתר: ענף site-note-N, צילומי מסך של האתר במקום PDF)
//   node booklet/agent/agent.mjs fail [סיבה]    - מדווח לאתר על שגיאה בהערה הנוכחית
//   node booklet/agent/agent.mjs publish <id>   - ממזג את הטיוטה ל-main (אחרי אישור באתר) ומדווח "פורסם"
//   node booklet/agent/agent.mjs discard <id>   - סוגר את בקשת המיזוג ומדווח "בוטל"
//   node booklet/agent/agent.mjs review-check   - האם צריך סבב הצעות (ניסוח, דקדוק, רעיונות)? אם כן - עובר ל-main המעודכן
//                                                 וכותב agent-input/review.md. מדפיס JSON: { due, ref }
//   node booklet/agent/agent.mjs review-submit  - שולח את agent-output/review.json לאתר ומחזיר את התיקייה למצבה
//
// ההערה הנוכחית נשמרת ב-agent-input/meta.json, כך ש-finish / fail / progress.mjs לא צריכים את המספר.
// משתני סביבה (כולם לא חובה בענן):
//   SITE_URL          - ברירת מחדל https://lehathila.com
//   SITE_AGENT_TOKEN  - אסימון הסוכן. בענן הוא לא נדרש: סוד הרשת של הסביבה מוסיף אותו לבקשות לאתר
//   GITHUB_TOKEN, GITHUB_REPOSITORY - ב-Actions. בלעדיהם משתמשים ב-gh (בענן)
//   NOTE_ID, BRANCH, BASE_PR, RUN_URL, GITHUB_OUTPUT - ב-Actions
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// בענן (Claude Code) היציאה לרשת עוברת דרך proxy שמוסיף את אסימון הסוכן. ה-fetch של Node לא משתמש בו
// מעצמו - לכן מריצים את הסקריפט מחדש עם NODE_USE_ENV_PROXY=1 (Node 22.21 ומעלה). ב-GitHub Actions אין proxy.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["--no-warnings", ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } });
  process.exit(r.status ?? 1);
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const IN = path.join(ROOT, "agent-input");
const META = path.join(IN, "meta.json");
const SITE = String(process.env.SITE_URL || "https://lehathila.com").replace(/\/+$/, "");
const TOKEN = process.env.SITE_AGENT_TOKEN || "";
const REPO = process.env.GITHUB_REPOSITORY || "Revach123/Hashkaot_Lechatchila";
const PDFS = ["hoveret-yokra-bayit.pdf"];
const VECTOR = "hoveret-yokra-bayit-vector.pdf";   // קובץ וקטורי לדפוס (booklet/vector.js) - לא נשמר בענף, רק נשלח לאתר   // מעתה רק הגרסה להדפסה ביתית (הקודמות נשמרות כגרסאות קודמות)
const TARGETS = { all: "החוברת - הגרסה להדפסה ביתית (booklet/src/yokra.html עם body.home)", regular: "החוברת - הגרסה להדפסה ביתית", yokra: "החוברת - הגרסה להדפסה ביתית", site: "האתר (index.html)", poster: "המודעות לתלייה (booklet/poster/*.html)", tofes: "טופס ההחתמה בלבד (booklet/poster/tofes.html) - לא לשנות את שאר המודעות" };
// הערה לאתר: הקבצים שהסוכן רשאי לשנות, וצילומי המסך שנשלחים לבדיקה (booklet/agent/site-shot.mjs)
const SITE_PATHS = ["index.html", "privacy.html", "letters", "logo.svg", "logo.png", "fonts"];
const SITE_SHOTS = ["site-desktop.jpg", "site-mobile.jpg"];
const BRANCH_RE = /^(booklet|site|poster)-note-\d+$/;
// הערה למודעות: כל booklet/poster/<שם>.html הוא מודעה (גרסה). נבנות ב-booklet/poster/build.js
const POSTER_DIR = "booklet/poster";

function die(msg) { console.error(msg); process.exit(1); }
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const output = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
const readMeta = () => { try { return JSON.parse(fs.readFileSync(META, "utf8")); } catch { return {}; } };
const noteId = () => String(process.argv[3] || process.env.NOTE_ID || readMeta().id || "").trim();

async function site(method, query, body, raw) {
  const headers = {};
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  if (body) headers["Content-Type"] = raw ? (/\.jpe?g(&|$)/.test(query) ? "image/jpeg" : "application/pdf") : "application/json";
  const res = await fetch(`${SITE}/api/agent/notes?${query}`, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  if (res.status === 401) throw new Error("האתר דחה את הסוכן (401): אסימון הסוכן לא הוגדר או לא תואם ל-AGENT_TOKEN ב-Cloudflare");
  if (!res.ok) throw new Error(`${method} ${query}: ${res.status} ${await res.text().catch(() => "")}`);
  return res;
}
const report = (id, status, extra = {}) => site("POST", `id=${id}`, { status, ...(process.env.RUN_URL ? { run_url: process.env.RUN_URL } : {}), ...extra });

/** GitHub REST: עם GITHUB_TOKEN (Actions) או דרך gh (בענן) */
async function githubApi(method, p, body) {
  if (process.env.GITHUB_TOKEN) {
    const res = await fetch(`https://api.github.com/repos/${REPO}${p}`, {
      method,
      headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "booklet-agent", "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`GitHub ${method} ${p}: ${res.status} ${data && data.message}`);
    return data;
  }
  const out = execFileSync("gh", ["api", "-X", method, `repos/${REPO}${p}`, ...(body ? ["--input", "-"] : [])],
    { cwd: ROOT, encoding: "utf8", input: body ? JSON.stringify(body) : undefined });
  return out.trim() ? JSON.parse(out) : null;
}

// ---------- next ----------
async function next() {
  const data = await (await site("GET", "pending=1")).json();
  console.log(JSON.stringify({ notes: data.notes, publish: data.publish, discard: data.discard }));
}

// ---------- fetch ----------
async function fetchNote() {
  const id = noteId();
  if (!/^\d+$/.test(id)) die("חסר מספר הערה: node booklet/agent/agent.mjs fetch <id>");
  const data = await (await site("GET", `id=${id}`)).json();
  fs.rmSync(IN, { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, "agent-output"), { recursive: true, force: true });
  fs.mkdirSync(IN, { recursive: true });
  fs.mkdirSync(path.join(ROOT, "agent-output"), { recursive: true });

  const imgs = [];
  for (const img of data.images) {
    const res = await site("GET", `file=${img.id}`);
    const file = path.join(IN, img.name.replace(/[^\w.-]/g, "_"));
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    imgs.push(path.relative(ROOT, file));
  }

  // ענף: המשך לטיוטה קיימת, או ענף חדש מ-main המעודכן
  // טופס ההחתמה (tofes) עובר באותו מסלול של המודעות: ענף poster-note-N, POSTER_PROMPT.md, build.js
  const area = data.note.target === "site" || data.note.target === "poster" ? data.note.target : data.note.target === "tofes" ? "poster" : "booklet";
  const isSite = area !== "booklet";    // אתר / מודעות: בלי קובץ וקטורי ובלי היסטוריית החוברת
  const base = data.base_branch && BRANCH_RE.test(data.base_branch) ? data.base_branch : "";
  const branch = base || `${area}-note-${id}`;
  try { git("fetch", "origin", "main"); } catch { /* בלי רשת */ }
  if (base) {
    git("fetch", "origin", base); git("checkout", "-f", "-B", base, `origin/${base}`);
    // טיוטה שנפתחה לפני עדכון: הכלים וההוראות (build.js, agent/) תמיד מ-main - כדי שתיבנה רק הגרסה הביתית
    try { git("checkout", "origin/main", "--", "booklet/build.js", "booklet/vector.js", "booklet/trace.py", "booklet/agent"); } catch { /* אין main */ }
  }
  else { try { git("checkout", "-f", "-B", branch, "origin/main"); } catch { git("checkout", "-f", "-B", branch); } }
  fs.rmSync(path.join(ROOT, "booklet", VECTOR), { force: true });
  fs.writeFileSync(META, JSON.stringify({ id: Number(id), branch, base_pr: data.base_pr || null, vector: !isSite && !!data.note.vector, site: area === "site", poster: area === "poster" }));
  output("branch", branch);
  output("base_pr", data.base_pr || "");

  const n = data.note;
  const chain = data.chain.length
    ? "\n## הערות קודמות שכבר טופלו בטיוטה הזו (להקשר בלבד - כבר בוצעו)\n" +
      data.chain.map((c) => `### הערה ${c.id}\n${c.text}\n${c.summary ? `\nמה בוצע: ${c.summary}\n` : ""}`).join("\n")
    : "";
  const prompt = fs.readFileSync(path.join(ROOT, "booklet", "agent", { site: "SITE_PROMPT.md", poster: "POSTER_PROMPT.md" }[area] || "PROMPT.md"), "utf8") + `
---

# ההערה לטיפול (מספר ${n.id})
נכתבה ע"י: ${n.created_by || "-"}, ב-${n.created_at}
חלה על: ${TARGETS[n.target] || TARGETS.all}

<הערה>
${n.text || "(ללא מלל - ראה התמונות המצורפות)"}
</הערה>

${n.vector && !isSite ? "\n**בהערה הזו התבקש גם קובץ וקטורי לבית דפוס** - finish יכין אותו אוטומטית (booklet/vector.js) מהחוברת הסופית. אין צורך לעשות דבר מעבר לכך.\n" : ""}
${imgs.length ? "## קבצים מצורפים (קרא כל אחד עם כלי Read)\n" + imgs.map((f) => `- ${f}`).join("\n") +
   (imgs.some((f) => f.endsWith(".pdf")) ? "\n\nקובץ PDF מצורף (למשל מכתב) שצריך להיכנס לחוברת כתמונה: `python3 booklet/agent/pdf2png.py agent-input/<file>.pdf booklet/src/img/<שם-באנגלית>.png` - ממיר ב-300dpi וחותך שוליים לבנים. אל תשתמש בצילום מסך כשיש PDF." : "") : "אין קבצים מצורפים."}
${chain}`;
  const STAT = { done: "בוצע", skipped: "לא בוצע", pending: "-", working: "-" };
  const history = (data.history || []).length && !isSite
    ? "\n## הערות קודמות - לעיון בלבד, כדי להבין הפניות כמו \"הערה 12\" או \"סעיף 12.3\"\n" +
      data.history.map((h) => `- הערה ${h.id} (${h.status}): ${h.text.replace(/\s+/g, " ").slice(0, 300)}` +
        h.items.map((it, k) => `\n  - ${h.id}.${k + 1} ${it.text} [${STAT[it.status] || it.status}]`).join("")).join("\n")
    : "";
  fs.writeFileSync(path.join(IN, "prompt.md"), prompt + history);
  await report(id, "working", { progress: { stage: "reading" } });
  console.log(`הערה ${id}: ${imgs.length} תמונות, ענף ${branch}. ההוראות: agent-input/prompt.md`);
}

// ---------- finish ----------
async function finish() {
  const meta = readMeta();
  const id = noteId();
  const branch = process.env.BRANCH || meta.branch;
  const basePr = Number(process.env.BASE_PR || meta.base_pr) || null;
  if (!/^\d+$/.test(id) || !branch) die("אין הערה פתוחה (הרץ קודם fetch)");
  let summary = "";
  for (const f of [path.join(ROOT, "agent-output", "summary.md"), path.join(IN, "claude-output.txt")])
    if (!summary && fs.existsSync(f)) summary = fs.readFileSync(f, "utf8").trim();
  summary = summary.slice(0, 7000);

  if (meta.site) return finishSite(id, branch, basePr, summary);
  if (meta.poster) return finishPoster(id, branch, basePr, summary);

  // קובץ וקטורי: אם התבקש בטופס, או שהסוכן כבר הכין אותו (כשההערה ביקשה במלל)
  const vecFile = path.join(ROOT, "booklet", VECTOR);
  const mainPdf = path.join(ROOT, "booklet", PDFS[0]);
  const stale = fs.existsSync(vecFile) && fs.existsSync(mainPdf) && fs.statSync(vecFile).mtimeMs < fs.statSync(mainPdf).mtimeMs;
  if ((meta.vector && !fs.existsSync(vecFile)) || stale) {
    if (!fs.existsSync(path.join(ROOT, "booklet", PDFS[0]))) execFileSync("node", [path.join(ROOT, "booklet", "build.js")], { cwd: ROOT, stdio: "inherit" });
    execFileSync("node", [path.join(ROOT, "booklet", "vector.js")], { cwd: ROOT, stdio: "inherit" });
  }
  const uploadVector = async () => { if (fs.existsSync(vecFile)) await site("PUT", `id=${id}&name=${VECTOR}`, fs.readFileSync(vecFile), true); };

  // רק מקור החוברת ו-PDF נשמרים בענף
  const changed = git("status", "--porcelain", "--", "booklet/src");
  if (!changed) {
    if (fs.existsSync(vecFile)) {
      // בלי שינוי בחוברת, אבל התבקש קובץ וקטורי - שולחים את החוברת ואת הקובץ הווקטורי
      for (const f of PDFS) { const p = path.join(ROOT, "booklet", f); if (fs.existsSync(p)) await site("PUT", `id=${id}&name=${f}`, fs.readFileSync(p), true); }
      await uploadVector();
      await report(id, "no_change", { summary: summary || "לא בוצעו שינויים בחוברת. הוכן קובץ וקטורי לבית דפוס של החוברת הנוכחית." });
      console.log("אין שינויים - נשלח קובץ וקטורי");
      return;
    }
    await report(id, "no_change", { summary: summary || "לא בוצעו שינויים בחוברת." });
    console.log("אין שינויים");
    return;
  }
  await report(id, "working", { progress: { stage: "publishing" } }).catch(() => {});
  git("add", "booklet/src", ...PDFS.map((f) => "booklet/" + f).filter((f) => fs.existsSync(path.join(ROOT, f))));
  git("commit", "-m", `חוברת: תיקונים לפי הערה ${id}\n\n${summary.slice(0, 2000)}`);
  git("push", "origin", `HEAD:refs/heads/${branch}`);

  let pr = basePr;
  if (!pr) {
    const created = await githubApi("POST", "/pulls", {
      title: `חוברת: תיקונים לפי הערה ${id}`,
      head: branch, base: "main",
      body: `טיוטה שהכין סוכן העריכה לפי הערה ${id} מדף "השארת הערות ותיקונים".\nאישור ופרסום - מדף ההערות באתר.\n\n${summary}`,
    });
    pr = created.number;
  } else {
    await githubApi("POST", `/issues/${pr}/comments`, { body: `עדכון לפי הערה ${id}:\n\n${summary}` }).catch(() => {});
  }

  for (const f of PDFS) {
    const file = path.join(ROOT, "booklet", f);
    if (fs.existsSync(file)) await site("PUT", `id=${id}&name=${f}`, fs.readFileSync(file), true);
  }
  await uploadVector();
  let title = "";
  const tf = path.join(ROOT, "agent-output", "title.txt");
  if (fs.existsSync(tf)) title = fs.readFileSync(tf, "utf8").split("\n")[0].trim().slice(0, 80);
  await report(id, "ready", { summary, branch, pr, title });
  console.log(`טיוטה מוכנה: הערה ${id}, PR ${pr}`);
}

// ---------- finish - הערה לאתר ----------
async function finishSite(id, branch, basePr, summary) {
  const changed = git("status", "--porcelain", "--", ...SITE_PATHS);
  if (!changed) { await report(id, "no_change", { summary: summary || "לא בוצעו שינויים באתר." }); console.log("אין שינויים באתר"); return; }
  await report(id, "working", { progress: { stage: "publishing" } }).catch(() => {});
  // צילומי מסך של הטיוטה - מחשב וטלפון
  execFileSync("node", [path.join(ROOT, "booklet", "agent", "site-shot.mjs")], { cwd: ROOT, stdio: "inherit" });
  git("add", "-A", "--", ...SITE_PATHS);
  git("commit", "-m", `אתר: תיקונים לפי הערה ${id}\n\n${summary.slice(0, 2000)}`);
  git("push", "origin", `HEAD:refs/heads/${branch}`);
  let pr = basePr;
  if (!pr) {
    pr = (await githubApi("POST", "/pulls", {
      title: `אתר: תיקונים לפי הערה ${id}`, head: branch, base: "main",
      body: `טיוטה לאתר שהכין הסוכן לפי הערה ${id} מדף "השארת הערות ותיקונים".\nאישור ופרסום - מדף ההערות באתר.\n\n${summary}`,
    })).number;
  } else await githubApi("POST", `/issues/${pr}/comments`, { body: `עדכון לפי הערה ${id}:\n\n${summary}` }).catch(() => {});
  for (const f of SITE_SHOTS) {
    const p = path.join(ROOT, "agent-output", f);
    if (fs.existsSync(p)) await site("PUT", `id=${id}&name=${f}`, fs.readFileSync(p), true);
  }
  let title = "";
  const tf = path.join(ROOT, "agent-output", "title.txt");
  if (fs.existsSync(tf)) title = fs.readFileSync(tf, "utf8").split("\n")[0].trim().slice(0, 80);
  await report(id, "ready", { summary, branch, pr, title });
  console.log(`טיוטת אתר מוכנה: הערה ${id}, PR ${pr}`);
}

// ---------- finish - הערה למודעות ----------
async function finishPoster(id, branch, basePr, summary) {
  const changed = git("status", "--porcelain", "--", POSTER_DIR);
  if (!changed) { await report(id, "no_change", { summary: summary || "לא בוצעו שינויים במודעות." }); console.log("אין שינויים במודעות"); return; }
  await report(id, "working", { progress: { stage: "publishing" } }).catch(() => {});
  // בונים את כל המודעות (PDF + תצוגה), ושולחים רק את אלו שהשתנו / נוספו בטיוטה הזו
  execFileSync("node", [path.join(ROOT, POSTER_DIR, "build.js")], { cwd: ROOT, stdio: "inherit" });
  const dir = path.join(ROOT, POSTER_DIR);
  const names = fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5));
  let touched = [];
  try {
    const base = git("merge-base", "HEAD", "origin/main");
    const diff = git("diff", "--name-only", base, "--", POSTER_DIR).split("\n").concat(git("status", "--porcelain", "--", POSTER_DIR).split("\n").map((l) => l.slice(3)));
    // שינוי בקובץ משותף (תמונה, גופן) - כל המודעות
    touched = diff.some((f) => f && !/\.(html|pdf)$/.test(f) && !/preview\//.test(f)) ? names : names.filter((n) => diff.some((f) => f.endsWith("/" + n + ".html")));
  } catch { touched = names; }
  if (!touched.length) touched = names;
  git("add", "-A", "--", POSTER_DIR);
  git("commit", "-m", `מודעות: תיקונים לפי הערה ${id}\n\n${summary.slice(0, 2000)}`);
  git("push", "origin", `HEAD:refs/heads/${branch}`);
  let pr = basePr;
  if (!pr) {
    pr = (await githubApi("POST", "/pulls", {
      title: `מודעות: תיקונים לפי הערה ${id}`, head: branch, base: "main",
      body: `טיוטת מודעות שהכין הסוכן לפי הערה ${id} מדף "השארת הערות ותיקונים".\nאישור - מדף ההערות באתר.\n\n${summary}`,
    })).number;
  } else await githubApi("POST", `/issues/${pr}/comments`, { body: `עדכון לפי הערה ${id}:\n\n${summary}` }).catch(() => {});
  let index = [];
  try { index = JSON.parse(fs.readFileSync(path.join(dir, "preview", "index.json"), "utf8")); } catch { /* ריק */ }
  // מודעה אחת יכולה לצאת בכמה גדלים (<שם>.pdf, <שם>-a3.pdf) - שולחים את כולם
  const outs = index.filter((x) => touched.includes(x.src || x.name));
  if (outs.length) touched = outs.map((x) => x.name);
  const labels = Object.fromEntries(outs.map((x) => [x.name, x.title]));
  for (const n of touched) {
    await site("PUT", `id=${id}&name=poster-${n}.pdf`, fs.readFileSync(path.join(dir, n + ".pdf")), true);
    const jpg = path.join(dir, "preview", n + ".jpg");
    if (fs.existsSync(jpg)) await site("PUT", `id=${id}&name=poster-${n}.jpg`, fs.readFileSync(jpg), true);
  }
  let title = "";
  const tf = path.join(ROOT, "agent-output", "title.txt");
  if (fs.existsSync(tf)) title = fs.readFileSync(tf, "utf8").split("\n")[0].trim().slice(0, 80);
  await report(id, "ready", { summary, branch, pr, title, progress: { labels } });
  console.log(`טיוטת מודעות מוכנה: הערה ${id}, PR ${pr}, ${touched.length} מודעות`);
}

// ---------- fail ----------
async function fail() {
  const id = String(process.env.NOTE_ID || readMeta().id || "");
  if (!/^\d+$/.test(id)) die("אין הערה פתוחה");
  let summary = "הסוכן נתקל בשגיאה ולא השלים את הטיפול. אפשר לנסות שוב מדף ההערות.";
  const reason = process.argv.slice(3).join(" ") || process.env.FAIL_REASON;
  if (reason) summary += "\n" + reason;
  await report(id, "error", { summary });
}

// ---------- publish / discard ----------
async function decide(action) {
  const id = noteId();
  if (!/^\d+$/.test(id)) die(`חסר מספר הערה: node booklet/agent/agent.mjs ${action} <id>`);
  const pending = await (await site("GET", "pending=1")).json();
  const item = (pending[action] || []).find((x) => String(x.id) === id);
  if (!item || !item.pr) die(`הערה ${id} לא ממתינה ל-${action}`);
  if (action === "publish") await githubApi("PUT", `/pulls/${item.pr}/merge`, { merge_method: "squash", commit_title: `${{ site: "אתר", poster: "מודעות", tofes: "טופס ההחתמה" }[item.target] || "חוברת"}: תיקונים לפי הערה ${id}` });
  else await githubApi("PATCH", `/pulls/${item.pr}`, { state: "closed" });
  await report(id, action === "publish" ? "published" : "discarded");
  console.log(`${action === "publish" ? "פורסם" : "בוטל"}: הערה ${id}, PR ${item.pr}`);
}

// ---------- סבב הצעות ----------
async function reviewCheck() {
  const data = await (await site("GET", "suggestions=1")).json();
  git("fetch", "origin", "main");
  const ref = git("log", "-1", "--format=%H", "origin/main", "--", "booklet/src");
  const due = !!data.requested || data.last_review !== ref;
  if (!due) { console.log(JSON.stringify({ due: false, ref })); return; }
  git("checkout", "--detach", "origin/main");
  fs.rmSync(IN, { recursive: true, force: true });
  fs.rmSync(path.join(ROOT, "agent-output"), { recursive: true, force: true });
  fs.mkdirSync(IN, { recursive: true });
  fs.mkdirSync(path.join(ROOT, "agent-output"), { recursive: true });
  fs.writeFileSync(path.join(IN, "review-meta.json"), JSON.stringify({ ref }));
  const ST = { open: "פתוחה - ממתינה להחלטה", accepted: "התקבלה", sent: "התקבלה ונשלחה לביצוע", rejected: "נדחתה", superseded: "לא רלוונטית" };
  const prev = (data.suggestions || []).map((x) =>
    `- ס-${x.id} [${ST[x.status] || x.status}]${x.page ? ` עמוד ${x.page}` : ""}: ` +
    (x.quote ? `"${x.quote}" -> "${x.proposal}"` : x.proposal) + (x.comment ? `\n  הסבר: ${x.comment}` : "")).join("\n");
  fs.writeFileSync(path.join(IN, "review.md"), fs.readFileSync(path.join(ROOT, "booklet", "agent", "REVIEW.md"), "utf8") +
    `\n---\n\n# הצעות קודמות (${(data.suggestions || []).length})\n` + (prev || "אין עדיין.") + "\n");
  console.log(JSON.stringify({ due: true, ref, requested_by: data.requested || null }));
}

async function reviewSubmit() {
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(IN, "review-meta.json"), "utf8")); } catch { die("אין סבב פתוח (הרץ קודם review-check)"); }
  const f = path.join(ROOT, "agent-output", "review.json");
  if (!fs.existsSync(f)) die("חסר agent-output/review.json");
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  const res = await (await site("POST", "review=1", { ref: meta.ref, suggestions: r.suggestions || [], superseded: r.superseded || [] })).json();
  try { git("checkout", "--", "booklet"); } catch { /* אין שינויים */ }
  fs.rmSync(path.join(IN, "review-meta.json"), { force: true });
  console.log(`נשלחו ${res.added} הצעות`);
}

const cmd = process.argv[2];
const cmds = { next, fetch: fetchNote, finish, fail, publish: () => decide("publish"), discard: () => decide("discard"), "review-check": reviewCheck, "review-submit": reviewSubmit };
(cmds[cmd] || (() => die("פקודה לא מוכרת: " + cmd)))().catch((e) => die(String(e.stack || e)));
