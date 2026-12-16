let currentExam = null;
let currentAttempt = null;

// Tabs
document.querySelectorAll('#auth-tabs .tab').forEach(t => {
  t.onclick = () => {
    document.querySelectorAll('#auth-tabs .tab').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    const login = t.dataset.tab === 'login';
    document.getElementById('login-form').classList.toggle('hidden', !login);
    document.getElementById('register-form').classList.toggle('hidden', login);
  };
});

document.getElementById('login-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await API.post('/auth/teacher/login', {
      email: document.getElementById('login-email').value,
      password: document.getElementById('login-pass').value
    });
    API.setToken(r.token);
    show('view-dash');
    loadExams();
  } catch (err) { toast(err.message, 'error'); }
};

document.getElementById('register-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await API.post('/auth/teacher/register', {
      name: document.getElementById('reg-name').value,
      email: document.getElementById('reg-email').value,
      password: document.getElementById('reg-pass').value
    });
    API.setToken(r.token);
    show('view-dash');
    loadExams();
  } catch (err) { toast(err.message, 'error'); }
};

function logout() { API.clearToken(); show('view-auth'); }

// Tabs in dashboard
document.querySelectorAll('#view-dash .tab').forEach(t => {
  t.onclick = () => {
    document.querySelectorAll('#view-dash .tab').forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    document.getElementById('tab-exams').classList.toggle('hidden', t.dataset.tab !== 'exams');
    document.getElementById('tab-students').classList.toggle('hidden', t.dataset.tab !== 'students');
    if (t.dataset.tab === 'students') loadStudents();
  };
});

// ===== Exams =====
async function loadExams() {
  try {
    const { exams } = await API.get('/admin/exams');
    const box = document.getElementById('exams-list');
    box.innerHTML = '';
    if (!exams.length) { box.appendChild(el('div', { class: 'list-item' }, 'هنوز آزمونی نساخته‌اید.')); return; }
    exams.forEach(e => {
      const statusBadge = e.status === 'active' ? el('span', { class: 'badge success' }, 'فعال')
        : e.status === 'finished' ? el('span', { class: 'badge info' }, 'پایان‌یافته')
        : el('span', { class: 'badge warn' }, 'پیش‌نویس');
      const item = el('div', { class: 'list-item' },
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } },
          el('div', {}, el('strong', {}, e.title), ' ', statusBadge,
            el('div', { style: { fontSize: '.85rem', color: '#6b7280', marginTop: '4px' } },
              `${e.question_count} سوال • ${e.duration_min} دقیقه • ${e.stats?.total || 0} دانش‌آموز`)),
          el('div', { class: 'row', style: { flex: '0 0 auto' } },
            el('button', { class: 'btn', onclick: () => openExam(e.id) }, 'ویرایش'),
            e.status === 'active' ? el('button', { class: 'btn primary', onclick: () => loadResults(e.id) }, 'نتایج') : null,
            el('button', { class: 'btn danger', onclick: () => delExam(e.id) }, 'حذف')
          )
        )
      );
      box.appendChild(item);
    });
  } catch (err) { toast(err.message, 'error'); }
}

async function openCreateExam() {
  const title = prompt('عنوان آزمون:');
  if (!title) return;
  try {
    const r = await API.post('/admin/exams', { title, duration_min: 60, selfie_times: [180, 600] });
    openExam(r.id);
  } catch (err) { toast(err.message, 'error'); }
}

async function delExam(id) {
  if (!confirm('حذف آزمون و تمام داده‌های آن؟')) return;
  try { await API.del(`/admin/exams/${id}`); loadExams(); toast('حذف شد'); }
  catch (err) { toast(err.message, 'error'); }
}

async function openExam(id) {
  currentExam = id;
  const data = await API.get(`/admin/exams/${id}`);
  document.getElementById('exam-title-h').textContent = `ویرایش: ${data.exam.title}`;
  document.getElementById('ex-title').value = data.exam.title;
  document.getElementById('ex-duration').value = data.exam.duration_min;
  document.getElementById('ex-selfie-times').value = JSON.parse(data.exam.selfie_times).join(',');
  renderQuestions(data.questions);
  show('view-exam');
}

function renderQuestions(qs) {
  const box = document.getElementById('questions-list');
  box.innerHTML = '';
  if (!qs.length) { box.appendChild(el('div', { class: 'list-item' }, 'هنوز سوالی اضافه نشده.')); return; }
  qs.forEach((q, i) => {
    const opts = q.options ? JSON.parse(q.options) : null;
    const typeLabel = { mcq: 'چندگزینه‌ای', truefalse: 'صحیح/غلط', essay: 'تشریحی' }[q.type] || q.type;
    box.appendChild(el('div', { class: 'q-item' },
      el('div', { style: { display: 'flex', justifyContent: 'space-between' } },
        el('div', {}, el('strong', {}, `سوال ${i+1} (${typeLabel})`), ' ', el('span', { class: 'badge info' }, `${q.points} نمره`)),
        el('button', { class: 'btn danger', onclick: () => delQuestion(q.id) }, 'حذف')
      ),
      el('div', { class: 'q-text', style: { marginTop: '8px' } }, q.text),
      opts ? el('div', { style: { fontSize: '.9rem', color: '#475467' } },
        opts.map((o, idx) => el('div', {}, `${String.fromCharCode(65+idx)}. ${o} ${o === q.correct_answer ? '✅' : ''}`))
      ) : null
    ));
  });
}

async function delQuestion(qid) {
  if (!confirm('حذف سوال؟')) return;
  await API.del(`/admin/questions/${qid}`);
  openExam(currentExam);
}

function openQuestionEditor() {
  const modal = document.getElementById('modal');
  const content = document.getElementById('modal-content');
  content.innerHTML = '';
  const typeSelect = el('select', { id: 'q-type' },
    el('option', { value: 'mcq' }, 'چندگزینه‌ای'),
    el('option', { value: 'truefalse' }, 'صحیح/غلط'),
    el('option', { value: 'essay' }, 'تشریحی')
  );
  const optionsBox = el('div', { id: 'q-options-box' });
  const correctBox = el('div', { id: 'q-correct-box' });

  function renderOptions() {
    const type = typeSelect.value;
    optionsBox.innerHTML = '';
    correctBox.innerHTML = '';
    if (type === 'mcq') {
      for (let i = 0; i < 4; i++) {
        optionsBox.appendChild(el('input', { class: 'q-opt', placeholder: `گزینه ${String.fromCharCode(65+i)}` }));
      }
      correctBox.appendChild(el('div', {},
        el('label', {}, 'جواب درست:'),
        el('select', { id: 'q-correct' },
          [0,1,2,3].map(i => el('option', { value: String.fromCharCode(65+i) }, String.fromCharCode(65+i)))
        )
      ));
    } else if (type === 'truefalse') {
      correctBox.appendChild(el('div', {},
        el('label', {}, 'جواب درست:'),
        el('select', { id: 'q-correct' },
          el('option', { value: 'true' }, 'صحیح'),
          el('option', { value: 'false' }, 'غلط')
        )
      ));
    } else {
      correctBox.appendChild(el('div', { class: 'warning-box' }, 'سوال تشریحی نیاز به تصحیح دستی دارد.'));
    }
  }
  typeSelect.onchange = renderOptions;

  content.append(
    el('h2', {}, 'سوال جدید'),
    el('label', {}, 'نوع سوال'), typeSelect,
    el('label', {}, 'متن سوال'), el('textarea', { id: 'q-text' }),
    optionsBox, correctBox,
    el('label', {}, 'نمره'), el('input', { id: 'q-points', type: 'number', value: '1', min: '0', step: '0.5' }),
    el('div', { class: 'row', style: { marginTop: '16px' } },
      el('button', { class: 'btn primary', onclick: async () => {
        try {
          const type = typeSelect.value;
          let options = null, correct = null;
          if (type === 'mcq') {
            options = [...content.querySelectorAll('.q-opt')].map(i => i.value.trim()).filter(Boolean);
            correct = content.querySelector('#q-correct')?.value;
            if (options.length < 2) throw new Error('حداقل ۲ گزینه لازم است');
            // Map letter to text
            const idx = correct.charCodeAt(0) - 65;
            correct = options[idx];
          } else if (type === 'truefalse') {
            correct = content.querySelector('#q-correct')?.value;
          }
          const body = {
            type, text: content.querySelector('#q-text').value.trim(),
            options, correct_answer: correct,
            points: parseFloat(content.querySelector('#q-points').value) || 1
          };
          if (!body.text) throw new Error('متن سوال خالی است');
          await API.post(`/admin/exams/${currentExam}/questions`, body);
          closeModal();
          openExam(currentExam);
        } catch (err) { toast(err.message, 'error'); }
      }}, 'ذخیره'),
      el('button', { class: 'btn', onclick: closeModal }, 'انصراف')
    )
  );
  renderOptions();
  modal.classList.remove('hidden');
}

function closeModal() { document.getElementById('modal').classList.add('hidden'); }

async function saveExam() {
  try {
    await API.put(`/admin/exams/${currentExam}`, {
      title: document.getElementById('ex-title').value,
      duration_min: parseInt(document.getElementById('ex-duration').value),
      selfie_times: document.getElementById('ex-selfie-times').value.split(',').map(s => parseInt(s.trim())).filter(n => n > 0)
    });
    toast('ذخیره شد');
  } catch (err) { toast(err.message, 'error'); }
}

async function openActivate() {
  const { students } = await API.get('/admin/students');
  if (!students.length) { toast('ابتدا دانش‌آموز اضافه کنید', 'error'); return; }
  const content = document.getElementById('modal-content');
  content.innerHTML = '';
  const selected = new Set();
  const listBox = el('div', { style: { maxHeight: '300px', overflowY: 'auto', margin: '12px 0' } });
  students.forEach(s => {
    listBox.appendChild(el('label', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px' } },
      el('input', { type: 'checkbox', onchange: (e) => { if (e.target.checked) selected.add(s.id); else selected.delete(s.id); } }),
      s.full_name, s.class_name ? ` (${s.class_name})` : ''
    ));
  });
  content.append(
    el('h2', {}, 'فعال‌سازی آزمون'),
    el('div', { class: 'warning-box' }, '⚠️ پس از فعال‌سازی، زمان شروع آزمون ثبت می‌شود و کد ورود یک‌بارمصرف برای هر دانش‌آموز تولید می‌شود.'),
    el('div', {}, el('button', { class: 'btn', onclick: () => {
      [...listBox.querySelectorAll('input[type="checkbox"]')].forEach(c => c.checked = true);
      selected.clear(); students.forEach(s => selected.add(s.id));
    }}, 'انتخاب همه')),
    listBox,
    el('div', { class: 'row', style: { marginTop: '12px' } },
      el('button', { class: 'btn success', onclick: async () => {
        if (!selected.size) return toast('حداقل یک دانش‌آموز انتخاب کنید', 'error');
        try {
          const r = await API.post(`/admin/exams/${currentExam}/activate`, { student_ids: [...selected] });
          closeModal();
          showTokensModal(r.tokens);
        } catch (err) { toast(err.message, 'error'); }
      }}, 'فعال‌سازی'),
      el('button', { class: 'btn', onclick: closeModal }, 'انصراف')
    )
  );
  document.getElementById('modal').classList.remove('hidden');
}

function showTokensModal(tokens) {
  const content = document.getElementById('modal-content');
  content.innerHTML = '';
  const lines = tokens.map(t => `${t.student_name}: ${t.token}`).join('\n');
  content.append(
    el('h2', {}, '✅ آزمون فعال شد'),
    el('div', { class: 'warning-box' }, 'این کدها را کپی کنید و به هر دانش‌آموز بدهید. هر کد یک‌بارمصرف است.'),
    el('textarea', { style: { minHeight: '300px' }, readonly: 'readonly' }, lines),
    el('button', { class: 'btn primary', onclick: () => { navigator.clipboard.writeText(lines); toast('کپی شد'); } }, 'کپی همه'),
    el('button', { class: 'btn', onclick: () => { closeModal(); loadExams(); } }, 'بستن')
  );
}

// ===== Students =====
async function loadStudents() {
  try {
    const { students } = await API.get('/admin/students');
    const box = document.getElementById('students-list');
    box.innerHTML = '';
    if (!students.length) { box.appendChild(el('div', { class: 'list-item' }, 'هنوز دانش‌آموزی اضافه نشده.')); return; }
    students.forEach(s => {
      box.appendChild(el('div', { class: 'list-item' },
        el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
          el('div', {}, el('strong', {}, s.full_name), s.class_name ? ` - ${s.class_name}` : ''),
          el('button', { class: 'btn danger', onclick: async () => {
            if (!confirm('حذف؟')) return;
            await API.del(`/admin/students/${s.id}`);
            loadStudents();
          }}, 'حذف')
        )
      ));
    });
  } catch (err) { toast(err.message, 'error'); }
}

function openCreateStudent() {
  const content = document.getElementById('modal-content');
  content.innerHTML = '';
  content.append(
    el('h2', {}, 'دانش‌آموز جدید'),
    el('label', {}, 'نام کامل'), el('input', { id: 's-name' }),
    el('label', {}, 'کلاس'), el('input', { id: 's-class' }),
    el('label', {}, 'کد ملی (اختیاری)'), el('input', { id: 's-nid' }),
    el('div', { class: 'row', style: { marginTop: '16px' } },
      el('button', { class: 'btn primary', onclick: async () => {
        try {
          await API.post('/admin/students', {
            full_name: content.querySelector('#s-name').value,
            class_name: content.querySelector('#s-class').value,
            national_id: content.querySelector('#s-nid').value || null
          });
          closeModal();
          loadStudents();
        } catch (err) { toast(err.message, 'error'); }
      }}, 'ذخیره'),
      el('button', { class: 'btn', onclick: closeModal }, 'انصراف')
    )
  );
  document.getElementById('modal').classList.remove('hidden');
}

// ===== Results =====
async function loadResults(examId) {
  currentExam = examId;
  const { attempts } = await API.get(`/admin/exams/${examId}/attempts`);
  const box = document.getElementById('results-list');
  box.innerHTML = '';
  attempts.forEach(a => {
    const cheatBadge = a.flagged_cheat ? el('span', { class: 'badge danger' }, '🚨 تقلب') : null;
    const statusBadge = a.status === 'finished' ? el('span', { class: 'badge success' }, 'تمام‌شده')
      : a.status === 'in_progress' ? el('span', { class: 'badge warn' }, 'در حال آزمون')
      : el('span', { class: 'badge info' }, 'شروع‌نشده');
    box.appendChild(el('div', { class: 'list-item' },
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' } },
        el('div', {},
          el('strong', {}, a.student_name), ' ', statusBadge, ' ', cheatBadge,
          a.status === 'finished' ? el('div', { style: { marginTop: '4px' } }, `نمره: ${a.score} / ${a.max_score}`) : null
        ),
        el('button', { class: 'btn primary', onclick: () => openAttempt(a.id) }, 'جزئیات')
      )
    ));
  });
  show('view-results');
}

async function openAttempt(attemptId) {
  const data = await API.get(`/admin/attempts/${attemptId}`);
  const box = document.getElementById('attempt-detail');
  box.innerHTML = '';
  const a = data.attempt;
  const reasons = JSON.parse(a.cheat_reasons || '[]');
  
  box.append(el('div', { class: 'card' },
    el('h2', {}, a.student_name),
    el('div', { class: 'stat' }, `نمره: ${a.score} / ${a.max_score}`),
    el('div', { class: 'stat' }, `وضعیت: ${a.status}`),
    a.flagged_cheat ? el('div', { class: 'danger-box' }, `🚨 تقلب شناسایی شد — دلایل: ${reasons.join(', ') || 'نامشخص'}`) : null,
    el('div', { style: { fontSize: '.85rem', color: '#6b7280', marginTop: '8px' } },
      a.started_at ? `شروع: ${new Date(a.started_at * 1000).toLocaleString('fa-IR')}` : '',
      a.finished_at ? ` | پایان: ${new Date(a.finished_at * 1000).toLocaleString('fa-IR')}` : ''
    )
  ));
  
  // Selfies
  if (data.selfies.length) {
    const sbox = el('div', { class: 'card' }, el('h2', {}, '📸 سلفی‌ها'));
    data.selfies.forEach(s => {
      const img = el('img', { class: 'selfie-preview', src: '' });
      img.src = `${API.base}/admin/attempts/${attemptId}/selfie/${s.slot}?token=${encodeURIComponent(API.token)}`;
      // Load with auth header
      fetch(`${API.base}/admin/attempts/${attemptId}/selfie/${s.slot}`, { headers: { Authorization: `Bearer ${API.token}` } })
        .then(r => r.blob()).then(b => { img.src = URL.createObjectURL(b); });
      sbox.appendChild(el('div', {}, el('h3', {}, `سلفی ${s.slot} — ${new Date(s.taken_at * 1000).toLocaleTimeString('fa-IR')}`), img));
    });
    box.appendChild(sbox);
  }
  
  // Events
  if (data.events.length) {
    const ebox = el('div', { class: 'card' }, el('h2', {}, '📋 رویدادها'));
    data.events.forEach(ev => {
      ebox.appendChild(el('div', { style: { fontSize: '.85rem', padding: '4px 0' } },
        `${new Date(ev.at * 1000).toLocaleTimeString('fa-IR')} — ${ev.type}`));
    });
    box.appendChild(ebox);
  }
  
  // Answers
  const ansBox = el('div', { class: 'card' }, el('h2', {}, '✍️ پاسخ‌ها'));
  data.answers.forEach(ans => {
    const correct = ans.is_correct === 1;
    ansBox.appendChild(el('div', { class: 'q-item' },
      el('div', { class: 'q-text' }, ans.q_text),
      el('div', {}, `پاسخ دانش‌آموز: ${ans.answer || '(خالی)'}`),
      ans.q_type !== 'essay' ? el('div', { style: { color: correct ? '#16a34a' : '#dc2626', fontSize: '.9rem' } },
        correct ? '✅ صحیح' : `❌ نادرست — پاسخ درست: ${ans.correct_answer}`) : el('div', { class: 'warning-box' }, 'نیاز به تصحیح دستی'),
      el('div', { style: { fontSize: '.85rem', color: '#6b7280' } }, `نمره: ${ans.awarded_points} / ${ans.q_points}`)
    ));
  });
  box.appendChild(ansBox);
  
  show('view-attempt');
}

// Init
window.onload = async () => {
  if (API.token) {
    try {
      await API.get('/admin/exams');
      show('view-dash');
      loadExams();
    } catch {
      API.clearToken();
      show('view-auth');
    }
  } else {
    show('view-auth');
  }
};
