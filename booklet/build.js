// בניית החוברת: booklet/src/index.html -> booklet/hoveret.pdf
//   node booklet/build.js            - בונה את ה-PDF
//   node booklet/build.js --preview  - גם תמונות PNG של כל עמוד (לתיקייה שניתנת כפרמטר נוסף, ברירת מחדל booklet/preview)
// דורש Playwright עם Chromium.
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

(async () => {
  const src = path.join(__dirname, "src", "index.html");
  const out = path.join(__dirname, "hoveret.pdf");
  const preview = process.argv.includes("--preview");
  const previewDir = process.argv.find((a, i) => i > 1 && !a.startsWith("--")) || path.join(__dirname, "preview");

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
  await page.goto("file://" + src, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);

  // בדיקה שאין טקסט שגולש מהעמוד
  // רצועות ‎.bleed‎ יוצאות בכוונה עד קצה הדף - מנטרלים אותן זמנית בבדיקת הרוחב
  const overflow = await page.evaluate(() => {
    const bleeds = [...document.querySelectorAll(".bleed")];
    bleeds.forEach((el) => (el.style.marginLeft = el.style.marginRight = "0"));
    const res = [...document.querySelectorAll(".page")].map((p, i) => {
      const bad = [...p.querySelectorAll(".body, .qa")].filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
      return bad.length ? i + 1 : 0;
    }).filter(Boolean);
    bleeds.forEach((el) => (el.style.marginLeft = el.style.marginRight = ""));
    return res;
  });
  if (overflow.length) console.warn("אזהרה: גלישת תוכן בעמודים", overflow.join(", "));

  await page.pdf({ path: out, width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
  console.log("נוצר", path.relative(process.cwd(), out), Math.round(fs.statSync(out).size / 1024) + "KB");

  if (preview) {
    fs.mkdirSync(previewDir, { recursive: true });
    const pages = await page.$$(".page");
    for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: path.join(previewDir, `page-${i + 1}.png`) });
    console.log("תמונות:", previewDir);
  }
  await browser.close();
})();
