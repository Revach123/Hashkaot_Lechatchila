# סוכן העריכה - הרצה כמשימה מתוזמנת ב-Claude Code בענן

זה הקובץ שהמשימה המתוזמנת קוראת בכל הפעלה (מצב `cloud`, ברירת המחדל - ראה `functions/api/_notes.js`).
כל הפעלה פותחת סשן חדש בסביבה "Hashkaot_Lechatchila", עם המאגר. הבקשות לאתר מקבלות את אסימון הסוכן
אוטומטית (סוד רשת של הסביבה ל-lehathila.com), כך שאין צורך באסימון בפקודות.

## מה עושים בכל הפעלה
1. `node booklet/agent/agent.mjs next` - מחזיר JSON: `notes` (הערות בתור), `publish`, `discard`.
   אם שלושתם ריקים - עוברים ישר לשלב 5 (סבב הצעות), בלי שום שינוי, commit או דחיפה.
2. לכל פריט ב-`publish`: `node booklet/agent/agent.mjs publish <id>` (המשתמש אישר באתר - ממזג את בקשת המיזוג).
   לכל פריט ב-`discard`: `node booklet/agent/agent.mjs discard <id>`.
3. לכל הערה ב-`notes`, **לפי הסדר** (מהמספר הנמוך לגבוה):
   1. `node booklet/agent/agent.mjs fetch <id>`
   2. קרא את `agent-input/prompt.md` ובצע אותו במלואו: פירוק לרשימה, דיווח התקדמות (`node booklet/agent/progress.mjs`),
      תיקונים ב-`booklet/src`, `node booklet/build.js --preview` ובדיקת העמודים, כתיבת `agent-output/title.txt` ו-`agent-output/summary.md`.
      **הערה לאתר** (fetch כותב "ענף site-note-N", וה-prompt מתחיל ב"הערה לאתר"): התיקונים בקובצי האתר (`index.html` וכו'),
      הבדיקה ב-`node booklet/agent/site-shot.mjs` - הכול לפי ה-prompt.
      **הערה למודעות או לטופס ההחתמה** (ענף poster-note-N): עריכה / יצירה של מודעות ב-`booklet/poster/*.html` (כל קובץ = גרסה),
      בנייה ובדיקה ב-`node booklet/poster/build.js` - לפי ה-prompt.
   3. `node booklet/build.js` (רק בהערה לחוברת; במודעות finish בונה לבד)
   4. `node booklet/agent/agent.mjs finish`
   5. אם משהו נכשל ואי אפשר להשלים: `node booklet/agent/agent.mjs fail "<סיבה קצרה>"`, ועבור להערה הבאה.
4. אחרי שסיימת את הרשימה - הרץ שוב `next`: ייתכן שנוספו הערות בזמן העבודה. חזור עד שאין עוד.
5. **סבב הצעות** - כשהתור ריק: `node booklet/agent/agent.mjs review-check`.
   - `"due": false` - סיים.
   - `"due": true` (החוברת באתר השתנתה מאז הסבב הקודם, או שמישהו ביקש סבב) - קרא את `agent-input/review.md` ובצע אותו:
     עבור על החוברת, כתוב `agent-output/review.json`, והרץ `node booklet/agent/agent.mjs review-submit`.
     בסבב הזה **לא משנים קבצים**, לא עושים commit ולא דוחפים. אחר כך הרץ שוב `next` (ייתכן שנוספו הערות) - ואם ריק, סיים.

(בשלב 1: אם `next` ריק - עדיין בצע את שלב 5 לפני שמסיימים.)

## הרשאות
- מותר לדחוף רק לענפים `booklet-note-<מספר>`, `site-note-<מספר>` ו-`poster-note-<מספר>` (agent.mjs עושה זאת), לפתוח בקשות מיזוג ל-main,
  ולמזג / לסגור בקשת מיזוג **רק** דרך `agent.mjs publish` / `discard` - כלומר רק אחרי אישור או ביטול באתר.
- אין לשנות קבצים מחוץ ל-`booklet/src` (בהערה לחוברת) או מחוץ לקובצי האתר שמפורטים ב-`booklet/agent/SITE_PROMPT.md`
  (בהערה לאתר: `index.html`, `privacy.html`, `letters/`, `logo.svg`, `logo.png`, `fonts/`) או מחוץ ל-`booklet/poster/` (בהערה למודעות),
  ואין לדחוף לענף אחר.
