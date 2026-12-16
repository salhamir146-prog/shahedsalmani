let jwt = '', attemptId = '', examData = null, questions = [], answers = {};
let timerInterval = null, heartbeatInterval = null, saveInterval = null;
let selfieTimers = [];
let cameraStream = null;
let selfieSlotsTaken = new Set();
let finished = false;

// Load existing session
window.onload = async () => {
  const stored = sessionStorage.getItem('student_jwt');
  if (stored) {
    jwt = stored;
    API.setToken(jwt);
    try {
      const data = await API.get('/exam/me');
      attemptId = data.attempt.id;
      await startExamUI(data);
      return;
    } catch { sessionStorage.removeItem('student_jwt'); API.clearToken(); }
  }
  show('view-login');
};

async function enterExam() {
  const token = document.getElementById('token-input').value.trim();
  if (!token) return;
  const fp = await getFingerprint();
  try {
    const r = await fetch(`${API.base}/auth/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Fingerprint': fp },
      body: JSON.stringify({ token })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    jwt = data.jwt;
    attemptId = data.attempt_id;
    API.setToken(jwt);
    sessionStorage.setItem('student_jwt', jwt);
    sessionStorage.setItem('student_attempt', attemptId);
    
    const me = await API.get('/exam/me');
    await startExamUI(me);
  } catch (err) {
    const e = document.getElementById('login-err');
    e.textContent = err.message;
    e.classList.remove('hidden');
  }
}

async function startExamUI(data) {
  examData = data;
  attemptId = data.attempt.id;
  
  if (data.attempt.status === 'finished') {
    show('view-done');
    document.getElementById('final-score').textContent = `نمره شما: ${data.attempt.score} / ${data.attempt.max_score}`;
    return;
  }
  
  // Request camera permission at start
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: 640, height: 480 }
    });
  } catch {
    await logEvent('camera_denied');
    toast('دسترسی به دوربین داده نشد — به عنوان تقلب ثبت شد', 'error');
  }
  
  // If not started, start it
  if (data.attempt.status === 'not_started') {
    await API.post('/exam/start', {});
    const me = await API.get('/exam/me');
    examData = me;
  }
  
  questions = examData.questions || [];
  answers = {};
  (examData.answers || []).forEach(a => { answers[a.question_id] = a.answer; });
  
  renderExam();
  startTimer();
  startHeartbeat();
  startAutoSave();
  scheduleSelfies();
  setupAntiCheat();
  
  show('view-exam');
}

function renderExam() {
  document.getElementById('exam-header').innerHTML = `
    <h2>${examData.exam.title}</h2>
    <div style="font-size:.9rem;color:#6b7280;">مدت: ${examData.exam.duration_min} دقیقه</div>
    <div class="warning-box" style="margin-top:8px;">
      ⚠️ هرگونه خروج از صفحه (تغییر تب، بستن مرورگر) به عنوان تقلب ثبت می‌شود.
    </div>
  `;
  const area = document.getElementById('questions-area');
  area.innerHTML = '';
  questions.forEach((q, i) => {
    const opts = q.options ? (typeof q.options === 'string' ? JSON.parse(q.options) : q.options) : null;
    const item = el('div', { class: 'q-item' },
      el('div', { style: { display: 'flex', justifyContent: 'space-between' } },
        el('div', { class: 'q-text' }, `سوال ${i+1}: ${q.text}`),
        el('div', { class: 'q-pts' }, `${q.points} نمره`)
      )
    );
    if (q.type === 'mcq' && opts) {
      opts.forEach((o, idx) => {
        const input = el('input', {
          type: 'radio', name: `q_${q.id}`, value: o,
          onchange: () => { answers[q.id] = o; }
        });
        if (answers[q.id] === o) input.checked = true;
        item.appendChild(el('label', {}, input, o));
      });
    } else if (q.type === 'truefalse') {
      [['true','صحیح'], ['false','غلط']].forEach(([v, l]) => {
        const input = el('input', {
          type: 'radio', name: `q_${q.id}`, value: v,
          onchange: () => { answers[q.id] = v; }
        });
        if (answers[q.id] === v) input.checked = true;
        item.appendChild(el('label', {}, input, l));
      });
    } else {
      const ta = el('textarea', {
        oninput: (e) => { answers[q.id] = e.target.value; }
      });
      ta.value = answers[q.id] || '';
      item.appendChild(ta);
    }
    area.appendChild(item);
  });
}

function startTimer() {
  const endAt = examData.exam.end_at;
  const tick = () => {
    const now = Math.floor(Date.now() / 1000);
    const remaining
