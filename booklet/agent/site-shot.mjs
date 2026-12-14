// צילומי מסך של האתר מהענף הנוכחי - לבדיקת טיוטה של הערה לאתר.
//   node booklet/agent/site-shot.mjs [page=index.html]
// יוצר agent-output/site-desktop.jpg (1280px) ו-agent-output/site-mobile.jpg (390px) - עמוד מלא.
// השרת המקומי מגיש את קבצי המאגר כמו האתר (/privacy -> privacy.html). פונקציות השרת (/api) לא פעילות כאן.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const OUT = path.join(ROOT, "agent-output");
const page = process.argv[2] || "index.html";
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".pdf": "application/pdf", ".ico": "image/x-icon" };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  let file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) && fs.existsSync(file + ".html")) file += ".html";
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/${page}`;

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const browser = await chromium.launch();
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
for (const [name, vp] of [["site-desktop.jpg", { width: 1280, height: 900 }], ["site-mobile.jpg", { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await p.goto(url, { waitUntil: "networkidle" });
  // אנימציות הכניסה (reveal) - מוצגות מיד, כדי שכל העמוד ייראה בצילום
  await p.addStyleTag({ content: ".reveal{opacity:1!important;transform:none!important;transition:none!important}*{animation:none!important}" });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, name), fullPage: true, type: "jpeg", quality: 72 });
  await ctx.close();
}
await browser.close();
server.close();
if (errors.length) console.warn("שגיאות JavaScript בדף:\n" + errors.join("\n"));
console.log("צילומי מסך:", path.relative(ROOT, path.join(OUT, "site-desktop.jpg")), path.relative(ROOT, path.join(OUT, "site-mobile.jpg")));
