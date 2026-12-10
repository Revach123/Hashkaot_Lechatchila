// דיווח התקדמות של סוכן העריכה לאתר: קורא את agent-output/progress.json ושולח אותו (ראה PROMPT.md).
// מספר ההערה: NOTE_ID או agent-input/meta.json (נכתב ע"י agent.mjs fetch). SITE_URL, SITE_AGENT_TOKEN - לא חובה בענן.
// כשל בדיווח לא עוצר את העבודה.
import fs from "node:fs";
import path from "node:path";

// בענן (Claude Code) היציאה לרשת עוברת דרך proxy שמוסיף את אסימון הסוכן. ה-fetch של Node לא משתמש בו
// מעצמו - לכן מריצים את הסקריפט מחדש עם NODE_USE_ENV_PROXY=1 (Node 22.21 ומעלה). ב-GitHub Actions אין proxy.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["--no-warnings", ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } });
  process.exit(r.status ?? 1);
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const file = path.join(ROOT, "agent-output", "progress.json");
const STAGES = ["planning", "editing", "building"];
const ITEM = ["pending", "working", "done", "skipped"];

try {
  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  const progress = {
    stage: STAGES.includes(p.stage) ? p.stage : "editing",
    items: (Array.isArray(p.items) ? p.items : []).slice(0, 60).map((it) => ({
      text: String(it.text || "").slice(0, 400),
      status: ITEM.includes(it.status) ? it.status : "pending",
      ...(it.note ? { note: String(it.note).slice(0, 300) } : {}),
    })),
  };
  const site = String(process.env.SITE_URL || "https://lehathila.com").replace(/\/+$/, "");
  let id = process.env.NOTE_ID;
  if (!id) id = JSON.parse(fs.readFileSync(path.join(ROOT, "agent-input", "meta.json"), "utf8")).id;
  const headers = { "Content-Type": "application/json" };
  if (process.env.SITE_AGENT_TOKEN) headers.Authorization = `Bearer ${process.env.SITE_AGENT_TOKEN}`;
  const res = await fetch(`${site}/api/agent/notes?id=${id}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ status: "working", progress }),
  });
  console.log(res.ok ? `דווח: ${progress.stage}, ${progress.items.filter((i) => i.status === "done").length}/${progress.items.length} בוצעו` : `הדיווח נכשל (${res.status}) - ממשיכים`);
} catch (e) {
  console.log("הדיווח נכשל - ממשיכים: " + e.message);
}
