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
`https://lehathila.com/admin` - רשימת הנרשמים, סטטיסטיקה, סינון, ייצוא CSV, מחיקה, ויומן מיילי ההצטרפות.

**כניסה:** עם חשבון Google, לפי רשימת מיילים מורשים. אימות חד-פעמי, ואחר כך הדפדפן נזכר (cookie מאובטח; החיבורים בטבלה `admin_sessions`, שנוצרת לבד). כל כניסה מאריכה את התוקף בשנה, כך שדפדפן שבשימוש לא יתבקש לאמת שוב.
"יציאה" מנתקת את הדפדפן; הסרת מייל מ-`ADMIN_EMAILS` מנתקת מיד את כל הדפדפנים שלו.

הגדרה (פעם אחת):
1. ב-[Google Cloud Console](https://console.cloud.google.com/apis/credentials): Create credentials ← OAuth client ID ← Web application.
   ב-Authorized JavaScript origins: `https://lehathila.com` (ואם צריך גם `https://www.lehathila.com`). אין צורך ב-Redirect URI ולא ב-Client secret.
   (אם מתבקשים קודם להגדיר OAuth consent screen - External, שם האפליקציה ומייל, בלי scopes נוספים.)
2. ב-Pages ← Settings ← Variables (Text): `GOOGLE_CLIENT_ID` = ה-Client ID, `ADMIN_EMAILS` = המיילים המורשים, מופרדים בפסיק. אחר כך Deployments ← Retry deployment.

אופציונלי: Cloudflare Access (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) עדיין נתמך.
ה-API: `functions/api/admin/data.js`, הכניסה: `functions/api/admin/login.js`, האימות: `functions/api/admin/_auth.js`.
