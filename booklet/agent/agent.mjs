// סוכן העריכה של החוברת - שלבי ה-workflow שמסביב ל-Claude Code (.github/workflows/booklet-agent.yml).
//   node booklet/agent/agent.mjs fetch    - מוריד את ההערה והתמונות ל-agent-input/, כותב agent-input/prompt.md,
//                                           מדווח לאתר "בטיפול" ומכין את הענף (חדש, או המשך של טיוטה קיימת)
//   node booklet/agent/agent.mjs finish   - שומר את השינויים בענף, פותח בקשת מיזוג, מעלה את ה-PDF לאתר ומדווח "מוכן"
//   node booklet/agent/agent.mjs fail     - מדווח לאתר על שגיאה
// משתני סביבה: NOTE_ID, SITE_URL, SITE_AGENT_TOKEN, RUN_URL, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const IN = path.join(ROOT, "agent-input");
const NOTE_ID = String(process.env.NOTE_ID || "").trim();
const SITE = String(process.env.SITE_URL || "https://lehathila.com").replace(/\/+$/, "");
const TOKEN = process.env.SITE_AGENT_TOKEN || "";
const PDFS = ["hoveret.pdf", "hoveret-yokra.pdf", "hoveret-yokra-bayit.pdf"];
const TARGETS = { all: "כל הגרסאות", regular: "העיצוב הרגיל (booklet/src/index.html)", yokra: "העיצוב המהודר (booklet/src/yokra.html - משמש גם לגרסה הביתית)" };

if (!/^\d+$/.test(NOTE_ID)) die("NOTE_ID חסר");
if (!TOKEN) die("הסוד SITE_AGENT_TOKEN לא הוגדר ב-GitHub");

function die(msg) { console.error(msg); process.exit(1); }
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const output = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);

async function site(method, query, body, raw) {
  const res = await fetch(`${SITE}/api/agent/notes?${query}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, ...(body && !raw ? { "Content-Type": "application/json" } : {}), ...(raw ? { "Content-Type": "application/pdf" } : {}) },
    body: raw ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${query}: ${res.status} ${await res.text().catch(() => "")}`);
  return res;
}
const report = (status, extra = {}) => site("POST", `id=${NOTE_ID}`, { status, run_url: process.env.RUN_URL, ...extra });

async function githubApi(method, p, body) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${p}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "booklet-agent", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`GitHub ${method} ${p}: ${res.status} ${data && data.message}`);
  return data;
}

// ---------- fetch ----------
async function fetchNote() {
  const data = await (await site("GET", `id=${NOTE_ID}`)).json();
  fs.rmSync(IN, { recursive: true, force: true });
  fs.mkdirSync(IN, { recursive: true });

  const imgs = [];
  for (const img of data.images) {
    const res = await site("GET", `file=${img.id}`);
    const file = path.join(IN, img.name.replace(/[^\w.-]/g, "_"));
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    imgs.push(path.relative(ROOT, file));
  }

  // ענף: המשך לטיוטה קיימת, או ענף חדש מ-main
  const base = data.base_branch && /^booklet-note-\d+$/.test(data.base_branch) ? data.base_branch : "";
  const branch = base || `booklet-note-${NOTE_ID}`;
  if (base) { git("fetch", "origin", base); git("checkout", "-B", base, `origin/${base}`); }
  else git("checkout", "-B", branch);
  output("branch", branch);
  output("base_pr", data.base_pr || "");

  const n = data.note;
  const chain = data.chain.length
    ? "\n## הערות קודמות שכבר טופלו בטיוטה הזו (להקשר בלבד - כבר בוצעו)\n" +
      data.chain.map((c) => `### הערה ${c.id}\n${c.text}\n${c.summary ? `\nמה בוצע: ${c.summary}\n` : ""}`).join("\n")
    : "";
  const prompt = fs.readFileSync(path.join(ROOT, "booklet", "agent", "PROMPT.md"), "utf8") + `
---

# ההערה לטיפול (מספר ${n.id})
נכתבה ע"י: ${n.created_by || "-"}, ב-${n.created_at}
חלה על: ${TARGETS[n.target] || TARGETS.all}

<הערה>
${n.text || "(ללא מלל - ראה התמונות המצורפות)"}
</הערה>

${imgs.length ? "## תמונות מצורפות (קרא כל אחת עם כלי Read)\n" + imgs.map((f) => `- ${f}`).join("\n") : "אין תמונות מצורפות."}
${chain}`;
  fs.writeFileSync(path.join(IN, "prompt.md"), prompt);
  await report("working", { progress: { stage: "reading" } });
  console.log(`הערה ${NOTE_ID}: ${imgs.length} תמונות, ענף ${branch}`);
}

// ---------- finish ----------
async function finish() {
  const branch = process.env.BRANCH;
  const basePr = Number(process.env.BASE_PR) || null;
  let summary = "";
  for (const f of [path.join(ROOT, "agent-output", "summary.md"), path.join(IN, "claude-output.txt")])
    if (!summary && fs.existsSync(f)) summary = fs.readFileSync(f, "utf8").trim();
  summary = summary.slice(0, 7000);

  // רק מקור החוברת נשמר. כל שינוי אחר מחוץ ל-booklet/src מבוטל.
  const changed = git("status", "--porcelain", "--", "booklet/src");
  await report("working", { progress: { stage: "publishing" } }).catch(() => {});
  if (!changed) {
    await report("no_change", { summary: summary || "לא בוצעו שינויים בחוברת." });
    console.log("אין שינויים");
    return;
  }
  git("add", "booklet/src", ...PDFS.map((f) => "booklet/" + f));
  git("commit", "-m", `חוברת: תיקונים לפי הערה ${NOTE_ID}\n\n${summary.slice(0, 2000)}`);
  git("push", "origin", `HEAD:refs/heads/${branch}`);

  let pr = basePr;
  if (!pr) {
    const created = await githubApi("POST", "/pulls", {
      title: `חוברת: תיקונים לפי הערה ${NOTE_ID}`,
      head: branch, base: "main",
      body: `טיוטה שהכין סוכן העריכה לפי הערה ${NOTE_ID} מדף "השארת הערות ותיקונים".\nאישור ופרסום - מדף ההערות באתר.\n\n${summary}`,
    });
    pr = created.number;
  } else {
    await githubApi("POST", `/issues/${pr}/comments`, { body: `עדכון לפי הערה ${NOTE_ID}:\n\n${summary}` }).catch(() => {});
  }

  for (const f of PDFS) {
    const file = path.join(ROOT, "booklet", f);
    if (fs.existsSync(file)) await site("PUT", `id=${NOTE_ID}&name=${f}`, fs.readFileSync(file), true);
  }
  let title = "";
  const tf = path.join(ROOT, "agent-output", "title.txt");
  if (fs.existsSync(tf)) title = fs.readFileSync(tf, "utf8").split("\n")[0].trim().slice(0, 80);
  await report("ready", { summary, branch, pr, title });
  console.log(`טיוטה מוכנה: PR ${pr}`);
}

// ---------- fail ----------
async function fail() {
  let summary = "הסוכן נתקל בשגיאה ולא השלים את הטיפול. אפשר לנסות שוב מדף ההערות.";
  if (process.env.FAIL_REASON) summary += "\n" + process.env.FAIL_REASON;
  await report("error", { summary });
}

const cmd = process.argv[2];
({ fetch: fetchNote, finish, fail }[cmd] || (() => die("פקודה לא מוכרת: " + cmd)))().catch((e) => die(String(e.stack || e)));
