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
בדף הניהול, הכפתור **"השארת הערות ותיקונים"** פותח את `/notes` (`notes.html`): כותבים הערות לחוברת, מדביקים מלל וצילומי מסך (Ctrl+V), גוררים או מצרפים תמונות, ושולחים. ההערה מגיעה מיד לסוכן, שמבצע אותה ומכין גרסה חדשה של החוברת.

- **התקדמות בזמן אמת:** הסוכן מפרק את ההערה לרשימה ממוספרת של תיקונים. הדף מציג את שלבי העבודה ואת הסעיפים, עם ספינר ליד הסעיף שבעבודה.
- **סיום:** קופץ חלון "גרסה חדשה מוכנה", גם בדף הניהול, עם הורדת ה-PDF של כל הגרסאות.
- **החלטה על הטיוטה:**
  - **אישור ופרסום באתר:** ממזג ל-main, והאתר מתעדכן.
  - **תיקון נוסף לטיוטה זו:** הערה המשכית על אותה טיוטה.
  - **ביטול הטיוטה.**
- **כל הגרסאות:** כל טיוטה נשמרת לתמיד עם מספר רץ ושם. את השם נותן הסוכן, ואפשר לשנות אותו (✎). כל הגרסאות זמינות להורדה בטבלה "כל הגרסאות", גם אלה שבוטלו.

**איך זה עובד:**
1. ההערה והתמונות נשמרות ב-D1 (הטבלאות `booklet_notes`, `booklet_files`, `booklet_file_chunks`; נוצרות אוטומטית).
2. נשלח ל-GitHub אירוע `repository_dispatch` שמפעיל את `.github/workflows/booklet-agent.yml`.
3. שם Claude Code מקבל את ההוראות ב-`booklet/agent/PROMPT.md`:
   - עורך את `booklet/src`
   - בונה ובודק את ה-PDF
   - מדווח התקדמות דרך `booklet/agent/progress.mjs`
4. `booklet/agent/agent.mjs`:
   - שומר את השינוי בענף `booklet-note-N` ופותח PR
   - מעלה את ה-PDF לאתר
5. הצד של השרת: `functions/api/admin/notes.js` (לדף), `functions/api/agent/notes.js` (לסוכן) ו-`functions/api/_notes.js`.

**הגדרה (פעם אחת):**
1. **GitHub → Settings → Secrets and variables → Actions → New repository secret:**
   - `ANTHROPIC_API_KEY`: מפתח API מ-console.anthropic.com. אפשר במקומו `CLAUDE_CODE_OAUTH_TOKEN` (נוצר בפקודה `claude setup-token`, למנוי Claude).
   - `SITE_AGENT_TOKEN`: מחרוזת אקראית ארוכה (40 תווים ומעלה).
2. **GitHub → Settings → Developer settings → Fine-grained tokens:** טוקן למאגר הזה בלבד, עם הרשאות **Contents: Read and write** ו-**Pull requests: Read and write**.
3. **Cloudflare Pages → הפרויקט → Settings → Variables and Secrets** (שני הסודות מסוג Secret):
   - `GH_TOKEN`: הטוקן משלב 2.
   - `AGENT_TOKEN`: אותו ערך בדיוק כמו `SITE_AGENT_TOKEN`.

   אחר כך Deployments → Retry deployment.

עד שההגדרה הושלמה, הדף מציג הודעה וההערות נשמרות. אחרי ההגדרה אפשר לשלוח אותן בכפתור "שליחה לסוכן".
ריצה חוזרת ידנית: GitHub → Actions → "סוכן החוברת" → Run workflow, עם מספר ההערה.

**עלות ומקום:** כל טיפול בהערה הוא ריצה של Claude Code, בעלות של בערך דולר עד כמה דולרים, לפי היקף ההערה. כל גרסה שומרת ב-D1 שלושה קובצי PDF, בערך 3MB.

## צפייה ברישומים
ב-D1 ← Console: `SELECT * FROM registrations ORDER BY id DESC;`

## מייל הצטרפות
זרימה: מייל עם "הצטרפות" ל-info@lehathila.com (או ל-Gmail, שמעביר לשם במסנן) ← Email Worker ← `/api/join-request` ← CloudMailin ← המייל הדינמי לפונה.

סודות בפרויקט ה-Pages: `CLOUDMAILIN_USERNAME`, `CLOUDMAILIN_API_KEY`, `JOIN_SECRET`. אופציונלי: `CLOUDMAILIN_TEST_MODE=1`.
סוד ב-Email Worker: `JOIN_SECRET` (אותו ערך). אופציונלי: `FORWARD_TO`.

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
