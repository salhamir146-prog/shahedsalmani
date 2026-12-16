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
    const remaining = endAt - now;
    const t = document.getElementById('timer');
    t.textContent = fmtTime(remaining);
    t.classList.toggle('warn', remaining < 300);
    if (remaining <= 0 && !finished) {
      submitExam(true);
    }
  };
  tick();
  timerInterval = setInterval(tick, 1000);
}

function startHeartbeat() {
  heartbeatInterval = setInterval(async () => {
    try { await API.post('/exam/heartbeat', {}); } catch {}
  }, 15000);
}

function startAutoSave() {
  saveInterval = setInterval(async () => {
    if (finished) return;
    const arr = Object.entries(answers).map(([question_id, answer]) => ({ question_id, answer }));
    if (!arr.length) return;
    try { await API.post('/exam/answers', { answers: arr }); } catch {}
  }, 3000);
}

function scheduleSelfies() {
  const times = examData.exam.selfie_times || [];
  const startAt = examData.attempt.started_at;
  const nowSec = Math.floor(Date.now() / 1000);
  times.forEach((sec, i) => {
    const slot = i + 1;
    const delay = (startAt + sec - nowSec) * 1000;
    if (delay > 0) {
      selfieTimers.push(setTimeout(() => takeSelfie(slot), delay));
    } else if (nowSec - (startAt + sec) < 60 && !selfieSlotsTaken.has(slot)) {
      // Overdue slightly, take now
      takeSelfie(slot);
    }
  });
}

async function takeSelfie(slot) {
  if (!cameraStream || finished) return;
  try {
    const video = document.createElement('video');
    video.srcObject = cameraStream;
    await video.play();
    await new Promise(r => setTimeout(r, 300));
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 480;
    canvas.getContext('2d').drawImage(video, 0, 0, 640, 480);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.7));
    video.remove();
    
    const fd = new FormData();
    fd.append('selfie', blob, `selfie-${slot}.jpg`);
    fd.append('slot', String(slot));
    
    const res = await fetch(`${API.base}/exam/selfie`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${jwt}` },
      body: fd
    });
    if (res.ok) {
      selfieSlotsTaken.add(slot);
      toast(`📸 سلفی ${slot} ثبت شد`);
    } else {
      await logEvent('selfie_failed', { slot });
    }
  } catch (err) {
    console.error('selfie error', err);
    await logEvent('selfie_error', { slot, msg: err.message });
  }
}

async function logEvent(type, meta = {}) {
  try {
    await API.post('/exam/event', { type, meta });
  } catch {}
}

function setupAntiCheat() {
  // Visibility change
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !finished) {
      logEvent('visibility_hidden');
    }
  });
  // Blur
  window.addEventListener('blur', () => {
    if (!finished) logEvent('blur');
  });
  // Before unload
  window.addEventListener('beforeunload', (e) => {
    if (!finished) {
      const data = JSON.stringify({ type: 'beforeunload', meta: {} });
      navigator.sendBeacon(`${API.base}/exam/event`, new Blob([data], { type: 'application/json' }));
    }
  });
  // Context menu & copy block
  document.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('copy', e => e.preventDefault());
}

async function submitExam(auto = false) {
  if (finished) return;
  if (!auto && !confirm('آیا از ارسال آزمون مطمئن هستید؟')) return;
  finished = true;
  
  clearInterval(timerInterval);
  clearInterval(heartbeatInterval);
  clearInterval(saveInterval);
  selfieTimers.forEach(clearTimeout);
  
  try {
    // Save final answers
    const arr = Object.entries(answers).map(([question_id, answer]) => ({ question_id, answer }));
    if (arr.length) await API.post('/exam/answers', { answers: arr });
    const r = await API.post('/exam/finish', {});
    document.getElementById('final-score').textContent = `نمره شما: ${r.score} / ${r.max_score}`;
    show('view-done');
  } catch (err) {
    toast('خطا در ارسال: ' + err.message, 'error');
    finished = false;
  }
  
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop());
    cameraStream = null;
  }
}
