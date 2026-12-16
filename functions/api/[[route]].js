// ===== Utilities =====
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const err = (msg, status = 400) => json({ error: msg }, status);
const uuid = () => crypto.randomUUID();
const now = () => Math.floor(Date.now() / 1000);

const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
const b64d = (s) => decodeURIComponent(escape(atob(s)));
const b64url = (input) => {
  const str = typeof input === 'string' ? b64(input) : btoa(String.fromCharCode(...new Uint8Array(input)));
  return str.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlDecode = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return s;
};

// ===== Password =====
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return b64(String.fromCharCode(...salt)) + ':' + b64(String.fromCharCode(...new Uint8Array(bits)));
}

async function verifyPassword(password, stored) {
  const [saltB64, hashB64] = stored.split(':');
  const salt = Uint8Array.from(atob(saltB64), c => c.charCodeAt(0));
  const expected = atob(hashB64);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  const actual = String.fromCharCode(...new Uint8Array(bits));
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// ===== JWT =====
async function signJWT(payload, secret, ttlSec = 86400) {
  const h = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64url(JSON.stringify({ ...payload, exp: now() + ttlSec }));
  const data = `${h}.${p}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return `${data}.${b64url(sig)}`;
}

async function verifyJWT(token, secret) {
  try {
    const [h, p, s] = token.split('.');
    if (!h || !p || !s) return null;
    const data = `${h}.${p}`;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const sigBytes = Uint8Array.from(atob(b64urlDecode(s)), c => c.charCodeAt(0));
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(data));
    if (!valid) return null;
    const payload = JSON.parse(b64d(b64urlDecode(p)));
    if (payload.exp && payload.exp < now()) return null;
    return payload;
  } catch { return null; }
}

// ===== Auth middleware =====
async function requireTeacher(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return { error: err('Unauthorized', 401) };
  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload || payload.role !== 'teacher') return { error: err('Unauthorized', 401) };
  return { teacher: payload };
}

async function requireStudent(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return { error: err('Unauthorized', 401) };
  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload || payload.role !== 'student') return { error: err('Unauthorized', 401) };
  const attempt = await env.DB.prepare('SELECT * FROM attempts WHERE id = ?').bind(payload.attemptId).first();
  if (!attempt) return { error: err('Attempt not found', 404) };
  return { attempt };
}

// ===== Teacher handlers =====
async function teacherRegister(request, env) {
  const { email, password, name } = await request.json();
  if (!email || !password) return err('email and password required');
  const exists = await env.DB.prepare('SELECT id FROM teachers WHERE email = ?').bind(email).first();
  if (exists) return err('Email already registered');
  const id = uuid();
  const hash = await hashPassword(password);
  await env.DB.prepare('INSERT INTO teachers (id, email, password_hash, name, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, email, hash, name || '', now()).run();
  const token = await signJWT({ sub: id, role: 'teacher', email }, env.JWT_SECRET);
  return json({ token, teacher: { id, email, name } });
}

async function teacherLogin(request, env) {
  const { email, password } = await request.json();
  const t = await env.DB.prepare('SELECT * FROM teachers WHERE email = ?').bind(email).first();
  if (!t) return err('Invalid credentials', 401);
  const ok = await verifyPassword(password, t.password_hash);
  if (!ok) return err('Invalid credentials', 401);
  const token = await signJWT({ sub: t.id, role: 'teacher', email: t.email }, env.JWT_SECRET);
  return json({ token, teacher: { id: t.id, email: t.email, name: t.name } });
}

async function teacherMe(teacher, env) {
  return json({ teacher: { id: teacher.sub, email: teacher.email } });
}

// ===== Exam CRUD =====
async function listExams(teacher, env) {
  const rows = await env.DB.prepare('SELECT * FROM exams WHERE created_by = ? ORDER BY created_at DESC').bind(teacher.sub).all();
  const exams = [];
  for (const e of rows.results) {
    const stats = await env.DB.prepare(`SELECT COUNT(*) as total, SUM(CASE WHEN status='finished' THEN 1 ELSE 0 END) as finished, SUM(flagged_cheat) as cheats FROM attempts WHERE exam_id = ?`).bind(e.id).first();
    const qcount = await env.DB.prepare('SELECT COUNT(*) as c FROM questions WHERE exam_id = ?').bind(e.id).first();
    exams.push({ ...e, stats, question_count: qcount.c });
  }
  return json({ exams });
}

async function createExam(request, teacher, env) {
  const body = await request.json();
  const id = uuid();
  await env.DB.prepare('INSERT INTO exams (id, title, duration_min, selfie_times, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, body.title || 'آزمون جدید', body.duration_min || 60, JSON.stringify(body.selfie_times || [180, 600]), teacher.sub, now()).run();
  return json({ id });
}

async function getExam(examId, env) {
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(examId).first();
  if (!exam) return err('Not found', 404);
  const qs = await env.DB.prepare('SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index').bind(examId).all();
  const attempts = await env.DB.prepare('SELECT * FROM attempts WHERE exam_id = ?').bind(examId).all();
  return json({ exam, questions: qs.results, attempts: attempts.results });
}

async function updateExam(examId, request, env) {
  const body = await request.json();
  const fields = [];
  const values = [];
  if (body.title !== undefined) { fields.push('title = ?'); values.push(body.title); }
  if (body.duration_min !== undefined) { fields.push('duration_min = ?'); values.push(body.duration_min); }
  if (body.selfie_times !== undefined) { fields.push('selfie_times = ?'); values.push(JSON.stringify(body.selfie_times)); }
  if (!fields.length) return err('No fields');
  values.push(examId);
  await env.DB.prepare(`UPDATE exams SET ${fields.join(', ')} WHERE id = ?`).bind(...values).run();
  return json({ ok: true });
}

async function deleteExam(examId, env) {
  await env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(examId).run();
  await env.DB.prepare('DELETE FROM attempts WHERE exam_id = ?').bind(examId).run();
  await env.DB.prepare('DELETE FROM exams WHERE id = ?').bind(examId).run();
  return json({ ok: true });
}

// ===== Questions =====
async function addQuestion(examId, request, env) {
  const b = await request.json();
  if (!b.text || !b.type) return err('text and type required');
  const id = uuid();
  const cnt = await env.DB.prepare('SELECT COUNT(*) as c FROM questions WHERE exam_id = ?').bind(examId).first();
  const opts = b.options ? (typeof b.options === 'string' ? b.options : JSON.stringify(b.options)) : null;
  await env.DB.prepare('INSERT INTO questions (id, exam_id, order_index, type, text, options, correct_answer, points, auto_grade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, examId, cnt.c, b.type, b.text, opts, b.correct_answer || null, b.points || 1, b.type === 'essay' ? 0 : 1).run();
  return json({ id });
}

async function updateQuestion(qid, request, env) {
  const b = await request.json();
  const fields = [], values = [];
  for (const k of ['text', 'type', 'correct_answer', 'points']) {
    if (b[k] !== undefined) { fields.push(`${k} = ?`); values.push(b[k]); }
  }
  if (b.options !== undefined) { fields.push('options = ?'); values.push(typeof b.options === 'string' ? b.options : JSON.stringify(b.options)); }
  if (!fields.length) return err('No fields');
  values.push(qid);
  await env.DB.prepare(`UPDATE questions SET ${fields.join(', ')} WHERE id = ?`).bind(...values).run();
  return json({ ok: true });
}

async function deleteQuestion(qid, env) {
  await env.DB.prepare('DELETE FROM questions WHERE id = ?').bind(qid).run();
  return json({ ok: true });
}

// ===== Students =====
async function listStudents(env) {
  const rows = await env.DB.prepare('SELECT * FROM students ORDER BY full_name').all();
  return json({ students: rows.results });
}

async function createStudent(request, env) {
  const b = await request.json();
  if (!b.full_name) return err('full_name required');
  const id = uuid();
  await env.DB.prepare('INSERT INTO students (id, full_name, national_id, class_name, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, b.full_name, b.national_id || null, b.class_name || null, now()).run();
  return json({ id });
}

async function deleteStudent(sid, env) {
  await env.DB.prepare('DELETE FROM students WHERE id = ?').bind(sid).run();
  return json({ ok: true });
}

// ===== Activate exam (generate tokens) =====
async function activateExam(examId, request, env) {
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(examId).first();
  if (!exam) return err('Exam not found', 404);
  if (exam.status === 'active') return err('Already active');
  
  const body = await request.json();
  const studentIds = body.student_ids || [];
  if (!studentIds.length) return err('No students selected');
  
  const startAt = now();
  const endAt = startAt + exam.duration_min * 60;
  
  // Create attempts with unique tokens
  const tokens = [];
  for (const sid of studentIds) {
    const st = await env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(sid).first();
    if (!st) continue;
    const attemptId = uuid();
    const token = crypto.randomUUID().slice(0, 8).toUpperCase();
    await env.DB.prepare('INSERT INTO attempts (id, exam_id, student_id, student_name, token, status) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(attemptId, examId, sid, st.full_name, token, 'not_started').run();
    tokens.push({ student_id: sid, student_name: st.full_name, token });
  }
  
  await env.DB.prepare('UPDATE exams SET status = ?, start_at = ?, end_at = ? WHERE id = ?')
    .bind('active', startAt, endAt, examId).run();
  
  return json({ tokens, start_at: startAt, end_at: endAt });
}

// ===== Attempts (teacher view) =====
async function listAttempts(examId, env) {
  const rows = await env.DB.prepare('SELECT * FROM attempts WHERE exam_id = ? ORDER BY student_name').bind(examId).all();
  return json({ attempts: rows.results });
}

async function getAttempt(attemptId, env) {
  const attempt = await env.DB.prepare('SELECT * FROM attempts WHERE id = ?').bind(attemptId).first();
  if (!attempt) return err('Not found', 404);
  const answers = await env.DB.prepare('SELECT a.*, q.text as q_text, q.type as q_type, q.correct_answer, q.points as q_points, q.options as q_options FROM answers a JOIN questions q ON q.id = a.question_id WHERE a.attempt_id = ?').bind(attemptId).all();
  const events = await env.DB.prepare('SELECT * FROM events WHERE attempt_id = ? ORDER BY at').bind(attemptId).all();
  const selfies = await env.DB.prepare('SELECT * FROM selfies WHERE attempt_id = ? ORDER BY slot').bind(attemptId).all();
  return json({ attempt, answers: answers.results, events: events.results, selfies: selfies.results });
}

// ===== Student flow =====
async function studentLogin(request, env) {
  const { token } = await request.json();
  if (!token) return err('token required');
  const attempt = await env.DB.prepare('SELECT * FROM attempts WHERE token = ?').bind(token.trim().toUpperCase()).first();
  if (!attempt) return err('کد ورود نامعتبر است', 404);
  
  // Check duplicate IP against other active attempts
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const dup = await env.DB.prepare(`SELECT id, student_name FROM attempts WHERE exam_id = ? AND ip = ? AND id != ? AND status IN ('in_progress', 'not_started')`)
    .bind(attempt.exam_id, ip, attempt.id).first();
  if (dup) return err('این IP قبلاً برای دانش‌آموز دیگری استفاده شده', 403);
  
  // One-time entry: once started, cannot re-enter with same token
  if (attempt.status === 'in_progress' || attempt.status === 'finished') {
    // Allow resume only if same fingerprint (refresh within same browser)
    const fp = request.headers.get('X-Fingerprint') || '';
    if (attempt.fingerprint && attempt.fingerprint !== fp) {
      return err('شما قبلاً وارد این آزمون شده‌اید و امکان ورود مجدد نیست', 403);
    }
    if (!attempt.fingerprint && fp) {
      await env.DB.prepare('UPDATE attempts SET fingerprint = ?, ip = ? WHERE id = ?').bind(fp, ip, attempt.id).run();
    }
  } else {
    await env.DB.prepare('UPDATE attempts SET ip = ?, fingerprint = ? WHERE id = ?')
      .bind(ip, request.headers.get('X-Fingerprint') || '', attempt.id).run();
  }
  
  const jwt = await signJWT({ sub: attempt.student_id, role: 'student', attemptId: attempt.id }, env.JWT_SECRET, 24 * 3600);
  return json({ jwt, attempt_id: attempt.id });
}

async function examMe(attempt, env) {
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(attempt.exam_id).first();
  if (!exam) return err('Exam not found', 404);
  
  const data = {
    attempt: {
      id: attempt.id, status: attempt.status, started_at: attempt.started_at,
      finished_at: attempt.finished_at, score: attempt.score, max_score: attempt.max_score,
      flagged_cheat: attempt.flagged_cheat, cheat_reasons: JSON.parse(attempt.cheat_reasons || '[]')
    },
    exam: {
      id: exam.id, title: exam.title, duration_min: exam.duration_min,
      status: exam.status, start_at: exam.start_at, end_at: exam.end_at,
      selfie_times: JSON.parse(exam.selfie_times)
    },
    server_time: now()
  };
  
  if (attempt.status === 'in_progress' || attempt.status === 'finished') {
    const qs = await env.DB.prepare('SELECT id, order_index, type, text, options, points FROM questions WHERE exam_id = ? ORDER BY order_index').bind(exam.id).all();
    data.questions = qs.results.map(q => ({ ...q, options: q.options ? JSON.parse(q.options) : null }));
    const ans = await env.DB.prepare('SELECT question_id, answer FROM answers WHERE attempt_id = ?').bind(attempt.id).all();
    data.answers = ans.results;
  }
  
  return json(data);
}

async function examStart(attempt, env) {
  if (attempt.status !== 'not_started') return err('Already started');
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(attempt.exam_id).first();
  if (!exam || exam.status !== 'active') return err('Exam not active');
  
  const t = now();
  await env.DB.prepare('UPDATE attempts SET status = ?, started_at = ?, last_seen = ? WHERE id = ?')
    .bind('in_progress', t, t, attempt.id).run();
  return json({ ok: true, started_at: t });
}

async function examSaveAnswers(attempt, request, env) {
  if (attempt.status !== 'in_progress') return err('Not in progress');
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(attempt.exam_id).first();
  if (now() > exam.end_at) return err('زمان آزمون به پایان رسیده', 410);
  
  const { answers } = await request.json();
  if (!Array.isArray(answers)) return err('answers must be array');
  
  const stmts = [];
  for (const a of answers) {
    stmts.push(env.DB.prepare(
      `INSERT INTO answers (id, attempt_id, question_id, answer, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(attempt_id, question_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`
    ).bind(uuid(), attempt.id, a.question_id, String(a.answer ?? ''), now()));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await env.DB.prepare('UPDATE attempts SET last_seen = ? WHERE id = ?').bind(now(), attempt.id).run();
  return json({ ok: true });
}

async function examEvent(attempt, request, env) {
  const { type, meta } = await request.json();
  const reasons = JSON.parse(attempt.cheat_reasons || '[]');
  const flagTypes = ['blur', 'visibility_hidden', 'beforeunload', 'leave', 'tab_switch'];
  let flagged = attempt.flagged_cheat;
  
  if (flagTypes.includes(type)) {
    flagged = 1;
    if (!reasons.includes(type)) reasons.push(type);
  }
  
  await env.DB.prepare('INSERT INTO events (id, attempt_id, type, at, meta) VALUES (?, ?, ?, ?, ?)')
    .bind(uuid(), attempt.id, type, now(), JSON.stringify(meta || {})).run();
  await env.DB.prepare('UPDATE attempts SET flagged_cheat = ?, cheat_reasons = ?, last_seen = ? WHERE id = ?')
    .bind(flagged, JSON.stringify(reasons), now(), attempt.id).run();
  return json({ ok: true });
}

async function examSelfie(attempt, request, env) {
  if (attempt.status !== 'in_progress') return err('Not in progress');
  const fd = await request.formData();
  const file = fd.get('selfie');
  const slot = parseInt(fd.get('slot') || '0');
  if (!file || !slot) return err('selfie and slot required');
  
  const key = `selfies/${attempt.exam_id}/${attempt.id}/slot-${slot}.jpg`;
  const bytes = await file.arrayBuffer();
  await env.R2.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
  
  const existing = await env.DB.prepare('SELECT id FROM selfies WHERE attempt_id = ? AND slot = ?').bind(attempt.id, slot).first();
  if (existing) {
    await env.DB.prepare('UPDATE selfies SET r2_key = ?, taken_at = ? WHERE id = ?').bind(key, now(), existing.id).run();
  } else {
    await env.DB.prepare('INSERT INTO selfies (id, attempt_id, slot, r2_key, taken_at) VALUES (?, ?, ?, ?, ?)')
      .bind(uuid(), attempt.id, slot, key, now()).run();
  }
  return json({ ok: true });
}

async function examFinish(attempt, env) {
  if (attempt.status === 'finished') return json({ ok: true, score: attempt.score });
  
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?').bind(attempt.exam_id).first();
  const questions = (await env.DB.prepare('SELECT * FROM questions WHERE exam_id = ?').bind(exam.id).all()).results;
  const answers = (await env.DB.prepare('SELECT * FROM answers WHERE attempt_id = ?').bind(attempt.id).all()).results;
  
  let total = 0, maxTotal = 0;
  for (const q of questions) {
    maxTotal += q.points;
    const a = answers.find(x => x.question_id === q.id);
    if (!a) continue;
    if (q.type === 'mcq' || q.type === 'truefalse') {
      const correct = (q.correct_answer || '').trim().toLowerCase();
      const given = (a.answer || '').trim().toLowerCase();
      const isCorrect = correct === given ? 1 : 0;
      const pts = isCorrect ? q.points : 0;
      await env.DB.prepare('UPDATE answers SET is_correct = ?, awarded_points = ? WHERE id = ?').bind(isCorrect, pts, a.id).run();
      total += pts;
    }
  }
  
  await env.DB.prepare('UPDATE attempts SET score = ?, max_score = ?, status = ?, finished_at = ? WHERE id = ?')
    .bind(total, maxTotal, 'finished', now(), attempt.id).run();
  return json({ ok: true, score: total, max_score: maxTotal });
}

async function examHeartbeat(attempt, env) {
  await env.DB.prepare('UPDATE attempts SET last_seen = ? WHERE id = ?').bind(now(), attempt.id).run();
  return json({ ok: true, server_time: now() });
}

async function getSelfie(attemptId, slot, request, env) {
  const auth = await requireTeacher(request, env);
  if (auth.error) return auth.error;
  const s = await env.DB.prepare('SELECT r2_key FROM selfies WHERE attempt_id = ? AND slot = ?').bind(attemptId, slot).first();
  if (!s) return err('Not found', 404);
  const obj = await env.R2.get(s.r2_key);
  if (!obj) return err('Not found', 404);
  return new Response(obj.body, {
    headers: { 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, max-age=3600' }
  });
}

// ===== Router =====
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, '');
  const method = request.method;

  try {
    if (path === '/health') return json({ ok: true });

    // Public auth
    if (path === '/auth/teacher/register' && method === 'POST') return teacherRegister(request, env);
    if (path === '/auth/teacher/login' && method === 'POST') return teacherLogin(request, env);
    if (path === '/auth/student/login' && method === 'POST') return studentLogin(request, env);

    // Teacher routes
    if (path.startsWith('/admin/')) {
      const a = await requireTeacher(request, env);
      if (a.error) return a.error;
      const t = a.teacher;

      if (path === '/admin/exams' && method === 'GET') return listExams(t, env);
      if (path === '/admin/exams' && method === 'POST') return createExam(request, t, env);

      let m;
      if ((m = path.match(/^\/admin\/exams\/([^/]+)$/))) {
        if (method === 'GET') return getExam(m[1], env);
        if (method === 'PUT') return updateExam(m[1], request, env);
        if (method === 'DELETE') return deleteExam(m[1], env);
      }
      if ((m = path.match(/^\/admin\/exams\/([^/]+)\/questions$/)) && method === 'POST') return addQuestion(m[1], request, env);
      if ((m = path.match(/^\/admin\/questions\/([^/]+)$/))) {
        if (method === 'PUT') return updateQuestion(m[1], request, env);
        if (method === 'DELETE') return deleteQuestion(m[1], env);
      }
      if ((m = path.match(/^\/admin\/exams\/([^/]+)\/activate$/)) && method === 'POST') return activateExam(m[1], request, env);
      if ((m = path.match(/^\/admin\/exams\/([^/]+)\/attempts$/)) && method === 'GET') return listAttempts(m[1], env);
      if ((m = path.match(/^\/admin\/attempts\/([^/]+)$/)) && method === 'GET') return getAttempt(m[1], env);
      if ((m = path.match(/^\/admin\/attempts\/([^/]+)\/selfie\/(\d+)$/)) && method === 'GET') return getSelfie(m[1], parseInt(m[2]), request, env);

      if (path === '/admin/students' && method === 'GET') return listStudents(env);
      if (path === '/admin/students' && method === 'POST') return createStudent(request, env);
      if ((m = path.match(/^\/admin\/students\/([^/]+)$/)) && method === 'DELETE') return deleteStudent(m[1], env);
    }

    // Student routes
    if (path.startsWith('/exam/')) {
      const a = await requireStudent(request, env);
      if (a.error) return a.error;
      const at = a.attempt;

      if (path === '/exam/me' && method === 'GET') return examMe(at, env);
      if (path === '/exam/start' && method === 'POST') return examStart(at, env);
      if (path === '/exam/answers' && method === 'POST') return examSaveAnswers(at, request, env);
      if (path === '/exam/event' && method === 'POST') return examEvent(at, request, env);
      if (path === '/exam/selfie' && method === 'POST') return examSelfie(at, request, env);
      if (path === '/exam/finish' && method === 'POST') return examFinish(at, env);
      if (path === '/exam/heartbeat' && method === 'POST') return examHeartbeat(at, env);
    }

    return err('Not found', 404);
  } catch (e) {
    console.error(e);
    return err(e.message || 'Internal error', 500);
  }
}
