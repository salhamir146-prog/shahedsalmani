CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  national_id TEXT UNIQUE,
  class_name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 60,
  start_at INTEGER,
  end_at INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  selfie_times TEXT NOT NULL DEFAULT '[180,600]',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  options TEXT,
  correct_answer TEXT,
  points REAL NOT NULL DEFAULT 1,
  auto_grade INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL,
  student_id TEXT,
  student_name TEXT,
  token TEXT UNIQUE NOT NULL,
  ip TEXT,
  fingerprint TEXT,
  started_at INTEGER,
  finished_at INTEGER,
  last_seen INTEGER,
  status TEXT NOT NULL DEFAULT 'not_started',
  score REAL DEFAULT 0,
  max_score REAL DEFAULT 0,
  flagged_cheat INTEGER NOT NULL DEFAULT 0,
  cheat_reasons TEXT DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS answers (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  answer TEXT,
  is_correct INTEGER,
  awarded_points REAL DEFAULT 0,
  updated_at INTEGER,
  UNIQUE(attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  type TEXT NOT NULL,
  at INTEGER NOT NULL,
  meta TEXT
);

CREATE TABLE IF NOT EXISTS selfies (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  taken_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions(exam_id, order_index);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id);
CREATE INDEX IF NOT EXISTS idx_events_attempt ON events(attempt_id);
CREATE INDEX IF NOT EXISTS idx_selfies_attempt ON selfies(attempt_id);
