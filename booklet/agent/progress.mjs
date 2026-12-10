// דיווח התקדמות של סוכן העריכה לאתר: קורא את agent-output/progress.json ושולח אותו (ראה PROMPT.md).
// משתני סביבה: NOTE_ID, SITE_URL, SITE_AGENT_TOKEN. כשל בדיווח לא עוצר את העבודה.
import fs from "node:fs";
import path from "node:path";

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
  const res = await fetch(`${site}/api/agent/notes?id=${process.env.NOTE_ID}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.SITE_AGENT_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "working", progress }),
  });
  console.log(res.ok ? `דווח: ${progress.stage}, ${progress.items.filter((i) => i.status === "done").length}/${progress.items.length} בוצעו` : `הדיווח נכשל (${res.status}) - ממשיכים`);
} catch (e) {
  console.log("הדיווח נכשל - ממשיכים: " + e.message);
}
