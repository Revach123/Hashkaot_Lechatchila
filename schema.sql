-- טבלת הרישום של lehathila.com (להריץ פעם אחת בקונסולה של מסד ה-D1)
CREATE TABLE IF NOT EXISTS registrations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at       TEXT NOT NULL,
  first_name       TEXT NOT NULL,
  last_name        TEXT NOT NULL,
  id_number        TEXT NOT NULL,     -- ת.ז., או דרכון עם הקידומת P:
  phone            TEXT NOT NULL,
  email            TEXT,
  pension          TEXT,              -- one = לאחד מבני הזוג, both = לשני בני הזוג, ריק = לא סומן
  child_count      INTEGER DEFAULT 0, -- 0 = לא סומן
  hishtalmut_count INTEGER DEFAULT 0,
  gemel_count      INTEGER DEFAULT 0,
  invest           INTEGER DEFAULT 0,
  invest_amount    INTEGER DEFAULT 0,
  mortgage         INTEGER DEFAULT 0,
  notes            TEXT,
  source           TEXT               -- web / email (בהמשך: טופס מהמייל הדינמי)
);
CREATE INDEX IF NOT EXISTS idx_registrations_id_number ON registrations(id_number);

-- יומן בקשות ההצטרפות במייל (מי ביקש, מתי, האם נשלח). משמש גם להגבלת שליחות חוזרות.
CREATE TABLE IF NOT EXISTS join_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  email      TEXT NOT NULL,
  status     TEXT NOT NULL,   -- sent / test / limited / error
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS idx_join_requests_email ON join_requests(email, created_at);

-- דף הניהול (נוצרות גם אוטומטית בכניסה הראשונה).
-- חיבורים: דפדפנים שאומתו בקוד במייל.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,   -- SHA-256 של ה-cookie (ה-cookie עצמו לא נשמר)
  email      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,      -- מתארך בשנה בכל כניסה
  last_seen  TEXT,
  user_agent TEXT
);
-- משתמשים (מלבד המנהלים שב-ADMIN_EMAILS).
CREATE TABLE IF NOT EXISTS admin_users (
  email        TEXT PRIMARY KEY,
  status       TEXT NOT NULL,    -- pending / approved / denied
  created_at   TEXT NOT NULL,
  decided_at   TEXT,
  decided_by   TEXT,
  approve_hash TEXT,             -- SHA-256 של האסימון בקישור האישור שנשלח למנהלים
  notified_at  TEXT
);
-- קודי כניסה חד-פעמיים.
CREATE TABLE IF NOT EXISTS admin_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER DEFAULT 0,
  used       INTEGER DEFAULT 0,
  ip         TEXT
);

-- סוכן העריכה של החוברת (נוצרות גם אוטומטית - ראה functions/api/_notes.js)
CREATE TABLE IF NOT EXISTS booklet_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, created_by TEXT, text TEXT NOT NULL,
  target TEXT, base_id INTEGER, status TEXT NOT NULL, summary TEXT, branch TEXT, pr INTEGER,
  run_url TEXT, updated_at TEXT, decided_by TEXT,
  progress TEXT,                 -- JSON: שלב העבודה ורשימת הסעיפים
  version_no INTEGER,            -- מספר הגרסה (רץ)
  version_name TEXT,             -- שם הגרסה (ניתן לשינוי)
  notify_email TEXT, mail_log TEXT              -- לאן לשלוח מייל "גרסה חדשה מוכנה"
);
CREATE TABLE IF NOT EXISTS booklet_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER NOT NULL, kind TEXT NOT NULL,  -- image / result
  name TEXT NOT NULL, mime TEXT, size INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS booklet_file_chunks (file_id INTEGER NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (file_id, seq));
CREATE INDEX IF NOT EXISTS idx_booklet_files_note ON booklet_files(note_id, kind);
CREATE TABLE IF NOT EXISTS booklet_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, review_ref TEXT, kind TEXT, target TEXT, page INTEGER,
  quote TEXT, proposal TEXT, reason TEXT, status TEXT NOT NULL, decided_by TEXT, decided_at TEXT, comment TEXT, note_id INTEGER);
CREATE TABLE IF NOT EXISTS booklet_kv (k TEXT PRIMARY KEY, v TEXT);

-- דף המחתימים (/signers) - נוצרות אוטומטית גם ב-functions/api/_signers.js
CREATE TABLE IF NOT EXISTS signers (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  phone TEXT, token TEXT NOT NULL UNIQUE, ip TEXT, last_mail_at TEXT, last_seen TEXT, disabled INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS signer_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, signer_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  joiners INTEGER DEFAULT 0, pension INTEGER DEFAULT 0, child INTEGER DEFAULT 0, hishtalmut INTEGER DEFAULT 0, gemel INTEGER DEFAULT 0,
  sal INTEGER DEFAULT 0, mortgage INTEGER DEFAULT 0, note TEXT, deleted INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_signer_reports_signer ON signer_reports(signer_id);
