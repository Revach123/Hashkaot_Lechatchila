// בניית המודעות לתלייה: כל קובץ HTML בתיקייה הזו הוא מודעה (גרסה) נפרדת, בגודל A4.
//   booklet/poster/<שם>.html -> booklet/poster/<שם>.pdf  +  booklet/poster/preview/<שם>.jpg (תצוגה)
//   node booklet/poster/build.js            - כל המודעות
//   node booklet/poster/build.js modaa      - מודעה אחת
// שם הקובץ: אותיות אנגליות קטנות, ספרות ומקף בלבד (למשל modaa, modaa-zahav). הכותרת (<title>) היא השם שמוצג באתר.
// בודק שהמודעה נכנסת בעמוד אחד (אזהרה על גלישה).
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

const DIR = __dirname;
const PREVIEW = path.join(DIR, "preview");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));

(async () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5))
    .filter((n) => !only.length || only.includes(n));
  const bad = files.filter((n) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(n));
  if (bad.length) throw new Error("שם קובץ לא תקין (רק a-z, 0-9, מקף): " + bad.join(", "));
  if (!files.length) throw new Error("אין מודעות לבנייה");
  fs.mkdirSync(PREVIEW, { recursive: true });
  const browser = await chromium.launch();
  const index = [];
  for (const name of files) {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.5 });
    await page.goto("file://" + path.join(DIR, name + ".html"), { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const info = await page.evaluate(() => {
      const el = document.querySelector(".page") || document.body;
      return { title: document.title, over: el.scrollHeight - el.clientHeight, overW: el.scrollWidth - el.clientWidth };
    });
    if (info.over > 1 || info.overW > 1) console.warn(`אזהרה (${name}): התוכן גולש מהעמוד (${info.over}px לגובה, ${info.overW}px לרוחב)`);
    await page.pdf({ path: path.join(DIR, name + ".pdf"), width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
    await page.screenshot({ path: path.join(PREVIEW, name + ".jpg"), type: "jpeg", quality: 82 });
    index.push({ name, title: info.title });
    console.log("נוצר", path.relative(process.cwd(), path.join(DIR, name + ".pdf")), "-", info.title);
    await page.close();
  }
  await browser.close();
  // רשימת המודעות ושמותיהן - נשלחת לאתר עם הקבצים
  fs.writeFileSync(path.join(PREVIEW, "index.json"), JSON.stringify(index));
})().catch((e) => { console.error(e.message || e); process.exit(1); });
