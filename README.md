# השקעה לכתחילה - lehathila.com

דף נחיתה לרישום מקדים לחיסכון והשקעות למהדרין ללא צורך בהיתר עיסקא.

## מבנה
- `index.html` - דף הנחיתה והטופס
- `functions/api/register.js` - קבלת הטופס מהאתר ושמירה ב-D1 (`POST /api/register`)
- `functions/api/register-amp.js` - קבלת הטופס מתוך המייל הדינמי (`POST /api/register-amp`)
- `functions/api/join-request.js` - שליחת מייל ההצטרפות דרך CloudMailin (נקרא ע"י ה-Email Worker)
- `functions/api/_mail.js` - תוכן המייל (טקסט / AMP / HTML) והשליחה; `_lib.js` - בדיקת שדות ושמירה
- `email-worker/worker.js` - Worker שמקבל מיילים ל-info@lehathila.com: "הצטרפות" ← שליחת הטופס, כל השאר ← Gmail
- `schema.sql` - טבלת `registrations`
- `logo.svg` - הלוגו בווקטור (חד בכל גודל), בשימוש באתר, בדף הניהול ובחוברת; `logo.png` - אותו לוגו ברזולוציה גבוהה (1563x648), למיילים
- `fonts/` - גופני Heebo ו-Frank Ruhl Libre
- `letters/` - מכתבי גדולי ההוראה (PDF ותמונות לאתר)
- `booklet/` - חוברת המידע בשתי גרסאות: `hoveret.pdf` (מקור `src/index.html`) ו-`hoveret-yokra.pdf` - מהודרת (מקור `src/yokra.html`), וסקריפט הבנייה `build.js` (גישה רק מדף הניהול)
- `functions/booklet/_middleware.js` - מגביל את `/booklet/*` למשתמשי דף הניהול

## הקמה ב-Cloudflare (פעם אחת)
1. **D1:** Storage & Databases ← D1 ← Create, בשם `lehathila_db`. בלשונית Console מריצים את תוכן `schema.sql`.
2. **Pages:** Workers & Pages ← Create ← Pages ← Connect to Git ← הריפו הזה.
   Framework preset: None, Build command: ריק, Build output directory: `/`.
3. **Binding:** בפרויקט ← Settings ← Bindings ← Add ← D1 database: שם המשתנה `Lechatchila`, המסד `lehathila_db`. אחר כך Deployments ← Retry deployment.
4. **דומיין:** בפרויקט ← Custom domains ← `lehathila.com` (ואם רוצים גם `www.lehathila.com`).

## מכתבי גדולי ההוראה
`letters/kria-1.pdf`, `letters/kria-2.pdf` - המכתבים המקוריים, ו-`kria-1.webp`, `kria-2.webp` - התמונות שמוצגות באתר (בקטע "קריאת גדולי ההוראה").

## חוברת המידע
- `booklet/hoveret.pdf` - החוברת המוכנה (8 עמודי A4: שער, שני מכתבי גדולי ההוראה, הצורך והפיתרון, קריאת גדולי ההוראה ודרכי ההרשמה, שאלות ותשובות, כריכה אחורית).
- `booklet/hoveret-yokra.pdf` - אותו תוכן בעיצוב מהודר (כחול וזהב, מסגרות דקות). מיועדת לבית דפוס (מומלץ קרומו מט).
- `booklet/hoveret-yokra-bayit.pdf` - העיצוב המהודר ברקע בהיר, להדפסה ביתית/משרדית (אותו מקור, `body.home`).
- כפתור "הורדת החוברת" בדף הניהול פותח רשימה לבחירת הגרסה.
- **הורדה:** בדף הניהול, כפתור "הורדת החוברת" בראש הדף.
- כל התיקייה `/booklet/` זמינה **רק** למי שמחובר לדף הניהול (`functions/booklet/_middleware.js`); מי שאינו מחובר מועבר ל-`/admin`.
- **עריכה:** הטקסט והעיצוב ב-`booklet/src/index.html` (תמונות וגופנים ב-`booklet/src/`). אחרי שינוי בונים מחדש את ה-PDF:
  `node booklet/build.js` - בונה את שתי הגרסאות (דורש Playwright עם Chromium; `--preview` שומר גם תמונה של כל עמוד ב-`booklet/preview/`). הסקריפט מזהיר אם טקסט גולש מעמוד.

## סוכן העריכה של החוברת ("השארת הערות ותיקונים")
בדף הניהול, הכפתור **"השארת הערות ותיקונים"** פותח את `/notes` (`notes.html`).

**כתיבת הערה:**
- כותבים הערות לחוברת ומצרפים מלל ותמונות: הדבקה (Ctrl+V), גרירה או צירוף.
- בוחרים **"על איזו גרסה"**: החוברת שבאתר, או המשך להערה פתוחה (ברירת המחדל היא ההערה הפתוחה האחרונה).
- אפשר להוסיף הערות גם כשהסוכן עובד על הקודמת. הן נכנסות לתור ומטופלות לפי הסדר.
- **מספור:** כל הערה מקבלת מספר (#12), וכל סעיף בה מספר משנה (12.1, 12.2...).
  - הכפתור "↩ הערה על הערה זו" ליד כל הערה, וה-"↩" ליד כל סעיף, פותחים הערה חדשה שמפנה אליהם.
  - הסוכן מקבל את ההערות הקודמות, כדי להבין את ההפניות.
- ליד כל הערה מופיע מי כתב אותה, ומי אישר או ביטל אותה.
- **מייל:** ברירת המחדל היא "שלח לי מייל כשהגרסה החדשה מוכנה", לכתובת a033065323@gmail.com (אפשר לשנות). המייל נשלח עם קובצי ה-PDF של הגרסה מצורפים, מ-`admin@lehathila.com` דרך CloudMailin.

**מעקב בזמן אמת:** הדף מציג את שלבי העבודה ואת רשימת התיקונים, עם ספינר ליד מה שבעבודה. בסיום קופץ חלון "גרסה חדשה מוכנה", גם בדף הניהול.

**החלטה על כל טיוטה:**
- **אישור ופרסום באתר:** ממזג ל-main, והאתר מתעדכן.
- **ביטול.**

**כל הגרסאות** נשמרות לתמיד, עם מספר ושם שאפשר לשנות (✎), וזמינות להורדה.

**טיפול בחוברת / טיפול באתר:** בראש הדף בוחרים על מה ההערה. הערה לאתר: הסוכן משנה את קובצי האתר (`index.html`, `privacy.html`, `letters/`, לוגו, גופנים - לא את `functions/` ודפי הניהול) בענף `site-note-N`, לפי `booklet/agent/SITE_PROMPT.md`, ושולח צילומי מסך של הטיוטה (מחשב וטלפון, `booklet/agent/site-shot.mjs`) לדף ולמייל. אישור ופרסום - כמו בחוברת. לכל אחד מספור גרסאות משלו.

**מודעות לתלייה:** לשונית שלישית בדף ההערות. המודעות ב-`booklet/poster/` - כל `<שם>.html` היא מודעה (גרסה) נפרדת בגודל A4, ו-`node booklet/poster/build.js` בונה ל-`<שם>.pdf` ולתצוגה. הסוכן (לפי `booklet/agent/POSTER_PROMPT.md`, ענף `poster-note-N`) משנה מודעות או יוצר כמה גרסאות בבת אחת, ושולח לדף ולמייל את ה-PDF והתצוגה של כל מודעה שהשתנתה.

### איך הסוכן רץ
יש שני מצבים, לפי המשתנה `AGENT_MODE` ב-Cloudflare.

**`cloud` (ברירת המחדל), בלי חשבון API:**
- משימה מתוזמנת ב-Claude Code בענן (על המנוי) בודקת את התור כל שעה, ומטפלת בהערות לפי `booklet/agent/SCHEDULED.md`.
- ההערה מחכה לבדיקה הבאה, כלומר עד כשעה.
- "אישור ופרסום" מתבצע:
  - מיד, אם מוגדר `GH_TOKEN`.
  - בבדיקה הבאה של הסוכן, אם לא מוגדר.

**`actions`:**
- GitHub Actions מריץ את `.github/workflows/booklet-agent.yml` מיד עם השליחה.
- דורש בסודות של GitHub `ANTHROPIC_API_KEY` (או `CLAUDE_CODE_OAUTH_TOKEN`) ו-`SITE_AGENT_TOKEN`, וב-Cloudflare `GH_TOKEN`.

**הקבצים:**
- `booklet/agent/PROMPT.md`: ההוראות לסוכן.
- `booklet/agent/agent.mjs`: הפקודות `next`, `fetch`, `finish`, `fail`, `publish`, `discard`.
- `booklet/agent/progress.mjs`: דיווח התקדמות.
- צד השרת: `functions/api/admin/notes.js` (לדף), `functions/api/agent/notes.js` (לסוכן), ו-`functions/api/_notes.js` (משותף, כולל המייל).
- הנתונים נשמרים ב-D1, בטבלאות `booklet_notes`, `booklet_files`, `booklet_file_chunks`, `booklet_suggestions` ו-`booklet_kv` (נוצרות אוטומטית).
- **גרסה אחת:** מעתה עובדים רק על העיצוב המהודר להדפסה ביתית (`hoveret-yokra-bayit.pdf`). `hoveret.pdf` ו-`hoveret-yokra.pdf` נשמרות כגרסאות קודמות ולא נבנות (`node booklet/build.js --all` לבנייה חד-פעמית).
- **הצעות הסוכן:** כשהתור ריק והחוברת באתר השתנתה (או כשמבקשים בדף), הסוכן עובר על החוברת ומציע תיקוני ניסוח, דקדוק ורעיונות (`booklet/agent/REVIEW.md`). בדף ההערות מקבלים / דוחים עם הסבר, וההצעות שהתקבלו נשלחות לסוכן כהערה אחת.
- **קובץ וקטורי:** בטופס ההערה יש אפשרות "להכין גם קובץ וקטורי לבית דפוס" (או לבקש במלל). `node booklet/vector.js` יוצר את `booklet/hoveret-yokra-bayit-vector.pdf` - וקטורי 100%: הטקסט כקווים, וכל תמונה (המכתבים, הלוגו, נדרים פלוס) עוברת מעקב קווים לציור וקטורי ב-`booklet/trace.py`; בסוף בדיקה שאין בקובץ אף גופן ואף תמונה (דורש pdftocairo, potrace). הקובץ נשלח לאתר ולמייל, ולא נשמר במאגר.
- כל שליחת מייל נרשמת ליד ההערה, ואפשר לשלוח גרסה שוב במייל מהכפתור "שליחת הגרסה במייל".

### הגדרה (מצב cloud)
1. **Cloudflare Pages → Settings → Variables and Secrets:**
   - חובה: `AGENT_TOKEN` (Secret), מחרוזת אקראית ארוכה, 40 תווים ומעלה. אחר כך Retry deployment.
   - רשות: `GH_TOKEN` (Secret), לפרסום מיידי. זה fine-grained token של GitHub למאגר הזה בלבד, עם הרשאות Contents ו-Pull requests ברמת Read and write.
2. **סוד רשת בסביבת הענן "Hashkaot_Lechatchila":** לאתר `lehathila.com`, Bearer, עם אותו ערך כמו `AGENT_TOKEN`. הסוכן מקבל אותו אוטומטית, והערך לא נחשף בקוד.
3. **המשימה המתוזמנת ב-Claude Code:** מפעילה סשן חדש בסביבה הזו, שמבצע את `booklet/agent/SCHEDULED.md`.

**עלות ומקום:**
- הסוכן רץ על מכסת המנוי, בלי חיוב נוסף.
- כל גרסה שומרת ב-D1 בערך 3MB.

## צפייה ברישומים
ב-D1 ← Console: `SELECT * FROM registrations ORDER BY id DESC;`

## מייל הצטרפות
זרימה: מייל עם "הצטרפות" (בנושא, או בהודעה קצרה בלי שאלה) ל-info@lehathila.com (או ל-Gmail, שמעביר לשם במסנן) ← Email Worker ← `/api/join-request` ← CloudMailin ← המייל הדינמי לפונה.

סודות בפרויקט ה-Pages: `CLOUDMAILIN_USERNAME`, `CLOUDMAILIN_API_KEY`, `JOIN_SECRET`. אופציונלי: `CLOUDMAILIN_TEST_MODE=1`.
סוד ב-Email Worker: `JOIN_SECRET` (אותו ערך). אופציונלי: `FORWARD_TO`, `NO_JOIN` (כתובות נוספות, מופרדות בפסיק, שלא יקבלו את הטופס; כתובת ה-`FORWARD_TO` מוחרגת תמיד).

יומן השליחות: `SELECT * FROM join_requests ORDER BY id DESC;`

## דף ניהול
`https://lehathila.com/admin` - רשימת הנרשמים, סטטיסטיקה, סינון, ייצוא CSV, מחיקה, יומן מיילי ההצטרפות, וניהול משתמשים.

**כניסה:** מקלידים כתובת מייל, מקבלים קוד חד-פעמי (6 ספרות, 10 דקות) ומקלידים אותו. מאותו רגע הדפדפן נזכר, וכל כניסה מאריכה את התוקף בשנה.
המיילים של דף הניהול נשלחים דרך CloudMailin מכתובת נפרדת: `admin@lehathila.com` (אפשר לשנות במשתנה `ADMIN_MAIL_FROM`).

**מי מורשה:**
- **מנהלים** - הכתובות במשתנה `ADMIN_EMAILS`. תמיד מורשים, מקבלים את בקשות הגישה, ורואים את לשונית "משתמשים".
- **משתמש חדש** שמנסה להיכנס: מאמת את המייל בקוד, ונשלחת למנהלים בקשה עם קישור "לאישור או דחייה". אחרי האישור הוא מקבל מייל, ונכנס ברענון הדף בלי קוד נוסף.
- בלשונית **"משתמשים"** המנהל רואה את כולם, מאשר / דוחה בקשות, מוסיף משתמש מראש (ייכנס בלי אישור), ומסיר גישה (מנתק מיד).

**הגדרה ב-Pages ← Settings ← Variables:**
- `ADMIN_EMAILS` (Text) - כתובת המנהל, או כמה מופרדות בפסיק.
- `CLOUDMAILIN_USERNAME`, `CLOUDMAILIN_API_KEY` - כבר קיימים (משמשים גם למייל ההצטרפות).
- אופציונלי: `ADMIN_MAIL_FROM` - כתובת השולח (ברירת מחדל `admin@lehathila.com`).

הטבלאות `admin_users`, `admin_codes`, `admin_sessions` נוצרות אוטומטית (וגם ב-`schema.sql`).
אופציונלי: Cloudflare Access (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) עדיין נתמך, למשתמשים מורשים בלבד.
הקוד: `functions/api/admin/` - `_auth.js` (אימות וזכירת הדפדפן), `_access.js` (קודים ובקשות גישה), `login.js`, `users.js`, `approve.js`, `data.js`.
