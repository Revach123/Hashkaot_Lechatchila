// קובץ וקטורי מלא (100%) של החוברת - לבית דפוס:
//   booklet/src/yokra.html (body.home) -> booklet/hoveret-yokra-bayit-vector.pdf
// 1. כל תמונה רסטרית (PNG/JPG/WEBP - המכתבים, הלוגו, נדרים פלוס) עוברת מעקב קווים לציור וקטורי (booklet/trace.py)
//    ומוחלפת בו לפני ההדפסה.
// 2. הטקסט הופך לקווים (outlines) דרך pdftocairo -svg: אין בקובץ גופנים.
// 3. בדיקה בסוף: אסור שיישארו בקובץ תמונות (pdfimages) או גופנים (pdffonts) - אחרת שגיאה.
//   node booklet/vector.js
// דורש potrace (apt-get install -y potrace), poppler-utils, Pillow ו-Playwright עם Chromium.
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const SRC_HTML = path.join(__dirname, "src", "yokra.html");
const OUT = path.join(__dirname, "hoveret-yokra-bayit-vector.pdf");
const CACHE = path.join(os.tmpdir(), "booklet-trace-cache");

function have(cmd) {
  try { execFileSync("which", [cmd], { stdio: "ignore" }); return true; } catch { return false; }
}
function ensurePotrace() {
  if (have("potrace")) return;
  console.log("מתקין potrace...");
  try { execFileSync("sh", ["-c", "(apt-get install -y potrace || (apt-get update && apt-get install -y potrace)) >/dev/null 2>&1"]); } catch {}
  if (!have("potrace")) throw new Error("חסר potrace - הרץ: apt-get install -y potrace");
}
// תמונה -> SVG וקטורי (עם מטמון לפי תוכן הקובץ - הרצה חוזרת מהירה)
function trace(file) {
  const buf = fs.readFileSync(file);
  const h = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16);
  fs.mkdirSync(CACHE, { recursive: true });
  const out = path.join(CACHE, h + ".svg");
  if (!fs.existsSync(out)) execFileSync("python3", [path.join(__dirname, "trace.py"), file, out], { stdio: "inherit" });
  return out;
}

(async () => {
  ensurePotrace();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vec-"));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
  await page.goto("file://" + SRC_HTML, { waitUntil: "networkidle" });
  await page.evaluate(() => document.body.classList.add("home"));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");

  // איסוף כל התמונות הרסטריות: <img>, content:url(...) ו-background-image
  const RASTER = /\.(png|jpe?g|webp|gif)(\?|#|$)/i;
  const found = await page.evaluate((rs) => {
    const re = new RegExp(rs, "i");
    const urls = (v) => [...(v || "").matchAll(/url\("?([^")]+)"?\)/g)].map((m) => m[1]);
    const res = [];
    document.querySelectorAll("*").forEach((el, i) => {
      const cs = getComputedStyle(el);
      const item = { i, img: null, content: [], bg: [] };
      if (el.tagName === "IMG" && re.test(el.currentSrc || el.src)) item.img = el.currentSrc || el.src;
      item.content = urls(cs.content).filter((u) => re.test(u));
      item.bg = urls(cs.backgroundImage).filter((u) => re.test(u));
      if (item.img || item.content.length || item.bg.length) { el.setAttribute("data-vec", i); res.push(item); }
    });
    return res;
  }, RASTER.source);

  const map = {};
  for (const it of found) for (const u of [it.img, ...it.content, ...it.bg].filter(Boolean)) {
    if (map[u]) continue;
    if (!u.startsWith("file://")) throw new Error("תמונה לא מקומית: " + u);
    map[u] = "file://" + trace(decodeURIComponent(new URL(u).pathname));
  }
  await page.evaluate(({ found, map }) => {
    for (const it of found) {
      const el = document.querySelector(`[data-vec="${it.i}"]`);
      if (it.img) el.src = map[it.img];
      if (it.content.length) el.style.content = getComputedStyle(el).content.replace(/url\("?([^")]+)"?\)/g, (m, u) => map[u] ? `url("${map[u]}")` : m);
      if (it.bg.length) el.style.backgroundImage = getComputedStyle(el).backgroundImage.replace(/url\("?([^")]+)"?\)/g, (m, u) => map[u] ? `url("${map[u]}")` : m);
    }
  }, { found, map });
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => Promise.all([...document.images].map((im) => im.decode().catch(() => {}))));
  const mid = path.join(tmp, "mid.pdf");
  await page.pdf({ path: mid, width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
  console.log("תמונות שהומרו לווקטור:", Object.keys(map).map((u) => path.basename(new URL(u).pathname)).join(", ") || "אין");

  // כל עמוד ל-SVG: cairo כותב כל אות כצורה (path), בלי גופנים; ואז הדפסה חזרה ל-PDF
  const info = execFileSync("pdfinfo", [mid], { encoding: "utf8" });
  const pages = Number((/Pages:\s+(\d+)/.exec(info) || [])[1]);
  if (!pages) throw new Error("לא נמצא מספר העמודים");
  for (let i = 1; i <= pages; i++)
    execFileSync("pdftocairo", ["-svg", "-f", String(i), "-l", String(i), mid, path.join(tmp, `p${i}.svg`)]);
  const html = `<!doctype html><html><head><style>@page{size:210mm 297mm;margin:0}html,body{margin:0}
    img{display:block;width:210mm;height:297mm;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>` +
    Array.from({ length: pages }, (_, k) => `<img src="p${k + 1}.svg">`).join("") + `</body></html>`;
  fs.writeFileSync(path.join(tmp, "v.html"), html);
  const p2 = await browser.newPage();
  await p2.goto("file://" + path.join(tmp, "v.html"), { waitUntil: "networkidle" });
  await p2.pdf({ path: OUT, width: "210mm", height: "297mm", printBackground: true, preferCSSPageSize: true });
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });

  // בדיקה: אין גופנים ואין תמונות
  const fonts = execFileSync("pdffonts", [OUT], { encoding: "utf8" }).trim().split("\n").slice(2);
  const images = execFileSync("pdfimages", ["-list", OUT], { encoding: "utf8" }).trim().split("\n").slice(2);
  if (fonts.length || images.length) {
    console.error(`שגיאה: הקובץ אינו וקטורי מלא - ${fonts.length} גופנים, ${images.length} תמונות`);
    console.error(images.join("\n"));
    process.exit(2);
  }
  console.log("נוצר", path.relative(process.cwd(), OUT), Math.round(fs.statSync(OUT).size / 1024) + "KB,", pages, "עמודים - וקטורי 100%: 0 גופנים, 0 תמונות");
})().catch((e) => { console.error(e.message || e); process.exit(1); });
