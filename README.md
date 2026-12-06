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
- `fonts/` - גופני Heebo ו-Frank Ruhl Libre

## הקמה ב-Cloudflare (פעם אחת)
1. **D1:** Storage & Databases ← D1 ← Create, בשם `lehathila_db`. בלשונית Console מריצים את תוכן `schema.sql`.
2. **Pages:** Workers & Pages ← Create ← Pages ← Connect to Git ← הריפו הזה.
   Framework preset: None, Build command: ריק, Build output directory: `/`.
3. **Binding:** בפרויקט ← Settings ← Bindings ← Add ← D1 database: שם המשתנה `Lechatchila`, המסד `lehathila_db`. אחר כך Deployments ← Retry deployment.
4. **דומיין:** בפרויקט ← Custom domains ← `lehathila.com` (ואם רוצים גם `www.lehathila.com`).

## קבצים שחסרים
- **לוגו:** לשמור כ-`logo.png` ולהחליף את ההערה בראש הדף ב-`<img src="logo.png" alt="השקעה לכתחילה">`.
- **קריאת גדולי ההוראה:** לשמור כ-`kria.pdf` ולהסיר את `hidden` מהקישור `letter-link`.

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
