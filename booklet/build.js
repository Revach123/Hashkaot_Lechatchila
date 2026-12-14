// בניית החוברות:
//   booklet/src/index.html -> booklet/hoveret.pdf        (הגרסה הרגילה)
//   booklet/src/yokra.html -> booklet/hoveret-yokra.pdf  (הגרסה המהודרת - לבית דפוס)
//   booklet/src/yokra.html -> booklet/hoveret-yokra-bayit.pdf (המהודרת ברקע בהיר - להדפסה ביתית; body.home)
//   node booklet/build.js            - בונה את קובצי ה-PDF
//   node booklet/build.js --preview  - גם תמונות PNG של כל עמוד (לתיקייה שניתנת כפרמטר נוסף, ברירת מחדל booklet/preview)
// דורש Playwright עם Chromium.
const path = require("path");
const fs = require("fs");
const { chromium } = require("playwright");

// מעתה עובדים רק על גרסה אחת: העיצוב המהודר להדפסה ביתית (yokra.html עם body.home).
// הגרסאות האחרות (hoveret.pdf, hoveret-yokra.pdf) נשמרות כמו שהן כגרסאות קודמות ולא נבנות עוד.
// לבנייה חד-פעמית שלהן: node booklet/build.js --all
const ALL = [
  ["index.html", "hoveret.pdf", "regular"],
  ["yokra.html", "hoveret-yokra.pdf", "yokra"],
  ["yokra.html", "hoveret-yokra-bayit.pdf", "yokra-bayit", "home"],
];
const BOOKLETS = process.argv.includes("--all") ? ALL : ALL.slice(2);

(async () => {
  const preview = process.argv.includes("--preview");
  const previewDir = process.argv.find((a, i) => i > 1 && !a.startsWith("--")) || path.join(__dirname, "preview");
  const browser = await chromium.launch();

  for (const [srcName, outName, key, bodyClass] of BOOKLETS) {
    const src = path.join(__dirname, "src", srcName);
    const out = path.join(__dirname, outName);
    const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
    await page.goto("file://" + src, { waitUntil: "networkidle" });
    if (bodyClass) await page.evaluate((c) => document.body.classList.add(c), bodyClass);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle");

    // בדיקה שאין טקסט שגולש מהעמוד.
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
    if (overflow.length) console.warn(`אזהרה (${outName}): גלישת תוכן בעמודים`, overflow.join(", "));

    await page.pdf({ path: out, width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
    console.log("נוצר", path.relative(process.cwd(), out), Math.round(fs.statSync(out).size / 1024) + "KB");

    if (preview) {
      const dir = path.join(previewDir, key);
      fs.mkdirSync(dir, { recursive: true });
      const pages = await page.$$(".page");
      for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: path.join(dir, `page-${i + 1}.png`) });
      console.log("תמונות:", dir);
    }
    await page.close();
  }
  await browser.close();
})();
