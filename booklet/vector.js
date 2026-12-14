// קובץ וקטורי של החוברת - לבית דפוס:
//   booklet/hoveret-yokra-bayit.pdf -> booklet/hoveret-yokra-bayit-vector.pdf
// הטקסט הופך לקווים (outlines): הקובץ לא תלוי בגופנים ומודפס זהה בכל מקום. הצורות, המסגרות והלוגו נשארים וקטוריים;
// התמונות (מכתבי גדולי ההוראה) נשארות כפי שהן.
//   node booklet/vector.js        (אחרי node booklet/build.js)
// דורש pdftocairo (poppler-utils) ו-Playwright עם Chromium.
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const SRC = path.join(__dirname, "hoveret-yokra-bayit.pdf");
const OUT = path.join(__dirname, "hoveret-yokra-bayit-vector.pdf");

(async () => {
  if (!fs.existsSync(SRC)) throw new Error("חסר " + SRC + " - הרץ קודם node booklet/build.js");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vec-"));
  // מספר העמודים
  const info = execFileSync("pdfinfo", [SRC], { encoding: "utf8" });
  const pages = Number((/Pages:\s+(\d+)/.exec(info) || [])[1]);
  if (!pages) throw new Error("לא נמצא מספר העמודים");
  // כל עמוד ל-SVG: cairo כותב כל אות כצורה (path), בלי גופנים
  for (let i = 1; i <= pages; i++)
    execFileSync("pdftocairo", ["-svg", "-f", String(i), "-l", String(i), SRC, path.join(tmp, `p${i}.svg`)]);
  const html = `<!doctype html><html><head><style>@page{size:210mm 297mm;margin:0}html,body{margin:0}
    img{display:block;width:210mm;height:297mm;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>` +
    Array.from({ length: pages }, (_, k) => `<img src="p${k + 1}.svg">`).join("") + `</body></html>`;
  fs.writeFileSync(path.join(tmp, "v.html"), html);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("file://" + path.join(tmp, "v.html"), { waitUntil: "networkidle" });
  await page.pdf({ path: OUT, width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  // בדיקה: אין גופנים בקובץ
  const fonts = execFileSync("pdffonts", [OUT], { encoding: "utf8" }).trim().split("\n").slice(2);
  if (fonts.length) console.warn("אזהרה: נשארו גופנים בקובץ הווקטורי:", fonts.length);
  console.log("נוצר", path.relative(process.cwd(), OUT), Math.round(fs.statSync(OUT).size / 1024) + "KB,", pages, "עמודים, טקסט כקווים");
})().catch((e) => { console.error(e.message || e); process.exit(1); });
