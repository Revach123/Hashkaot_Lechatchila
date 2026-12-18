// בניית המודעות לתלייה: כל קובץ HTML בתיקייה הזו הוא מודעה (גרסה) נפרדת, בגודל A4.
//   booklet/poster/<שם>.html -> booklet/poster/<שם>.pdf  +  booklet/poster/preview/<שם>.jpg (תצוגה)
//   node booklet/poster/build.js            - כל המודעות
//   node booklet/poster/build.js modaa      - מודעה אחת
// שם הקובץ: אותיות אנגליות קטנות, ספרות ומקף בלבד (למשל modaa, modaa-zahav). הכותרת (<title>) היא השם שמוצג באתר.
// בודק שהמודעה נכנסת בעמוד אחד (אזהרה על גלישה).
// גדלים: המודעה מעוצבת ב-A4. כדי לקבל ממנה גם גרסת A3 (אותו עיצוב מוגדל פי 1.414) מוסיפים ב-<head>:
//   <meta name="poster-sizes" content="A4 A3">
// ונוצרים גם <שם>-a3.pdf + preview/<שם>-a3.jpg.
// מודעה בגודל אחר (למשל B5 לעלונים, 176x250 מ"מ) מעוצבת בגודל הזה ומסומנת ב-<head>:
//   <meta name="poster-page" content="B5">   (או A4L - A4 לרוחב, 297x210 מ"מ, למשל טופס הרישום tofes.html)
// (וגם @page, html/body ו-.page בגודל הזה). אז <שם>.pdf נוצר בגודל B5.
// גם למודעה כזו אפשר להוסיף גדלים נוספים: <meta name="poster-sizes" content="B5 A4 A3"> - אותו עיצוב מוגדל לכל גודל
// (<שם>-a4.pdf, <שם>-a3.pdf). כשיחס הגובה-רוחב שונה מעט, העמוד מתרחב מעט בכיוון אחד והתוכן ממלא אותו.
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
  const SIZES = { A4: { w: 210, h: 297, zoom: 1 }, A3: { w: 297, h: 420, zoom: Math.SQRT2 }, B5: { w: 176, h: 250, zoom: 1 }, A4L: { w: 297, h: 210, zoom: 1 } };
  const mm = (v) => Math.round((v / 25.4) * 96);
  for (const name of files) {
    const html = fs.readFileSync(path.join(DIR, name + ".html"), "utf8");
    const pm = html.match(/<meta\s+name="poster-page"\s+content="([^"]+)"/i);
    const base = pm && SIZES[pm[1].trim().toUpperCase()] ? pm[1].trim().toUpperCase() : "A4";
    let sizes = [base];
    for (const size of [base].concat(["A4", "A3", "B5"].filter((x) => x !== base))) {
      if (size !== base && !sizes.includes(size)) continue;
      if (size !== base && index.some((x) => x.name === name + "-" + size.toLowerCase())) continue;
      const S = SIZES[size], B = SIZES[base];
      const out = size === base ? name : name + "-" + size.toLowerCase();
      const page = await browser.newPage({ viewport: { width: mm(S.w), height: mm(S.h) }, deviceScaleFactor: 1.5 });
      await page.goto("file://" + path.join(DIR, name + ".html"), { waitUntil: "networkidle" });
      if (size !== base) {
        // הגדלה (או הקטנה) מהגודל שבו המודעה מעוצבת. A4->A3: פי 1.414 בדיוק
        const z = Math.min(S.w / B.w, S.h / B.h);
        await page.addStyleTag({ content: `@page{size:${S.w}mm ${S.h}mm;margin:0} html,body{width:${S.w}mm!important;height:${S.h}mm!important} .page{zoom:${z};width:${(S.w / z).toFixed(3)}mm!important;height:${(S.h / z).toFixed(3)}mm!important}` });
      }
      await page.evaluate(() => document.fonts.ready);
      const info = await page.evaluate(() => {
        const el = document.querySelector(".page") || document.body;
        const m = document.querySelector('meta[name="poster-sizes"]');
        return { title: document.title, sizes: m ? m.content.toUpperCase().split(/[\s,]+/) : [], over: el.scrollHeight - el.clientHeight, overW: el.scrollWidth - el.clientWidth };
      });
      if (size === base) sizes = sizes.concat(info.sizes);
      if (info.over > 1 || info.overW > 1) console.warn(`אזהרה (${out}): התוכן גולש מהעמוד (${info.over}px לגובה, ${info.overW}px לרוחב)`);
      await page.pdf({ path: path.join(DIR, out + ".pdf"), width: S.w + "mm", height: S.h + "mm", printBackground: true, preferCSSPageSize: true });
      await page.screenshot({ path: path.join(PREVIEW, out + ".jpg"), type: "jpeg", quality: 82, scale: "css" });
      const title = size === base ? info.title + (base !== "A4" && sizes.length > 1 ? ` - ${base}` : "") : `${info.title} - ${size}`;
      index.push({ name: out, title, src: name });
      console.log("נוצר", path.relative(process.cwd(), path.join(DIR, out + ".pdf")), "-", title);
      await page.close();
    }
  }
  await browser.close();
  // רשימת המודעות ושמותיהן - נשלחת לאתר עם הקבצים
  fs.writeFileSync(path.join(PREVIEW, "index.json"), JSON.stringify(index));
})().catch((e) => { console.error(e.message || e); process.exit(1); });
