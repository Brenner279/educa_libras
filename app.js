'use strict';

const STORAGE_KEY = 'professorGestor.v1';
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function uid(prefix = 'id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
function defaultState() {
  return {
    settings: { teacher: 'Professor(a)', school: 'Minha escola', target: 6, plannedAssessments: 3, apiKey: '', model: 'gemini-3.8-flash', proxyUrl: '' },
    classes: [], assessments: [], attendance: [], schedule: [], lessons: [], documents: [], privateStudents: [], reminders: []
  };
}
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved || typeof saved !== 'object') return defaultState();
    const base = defaultState();
    return { ...base, ...saved, settings: { ...base.settings, ...(saved.settings || {}) } };
  } catch { return defaultState(); }
}
let state = loadState();
let currentPage = 'today';
let activeClassId = null;
let classTab = 'overview';
let selectedBimester = '1';
let selectedAttendanceDate = todayISO();
let attendanceDraft = {};
let mobileMenuOpen = false;
let pendingAI = null;
let lastAIResult = '';
let toastTimer;

function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch { showToast('Armazenamento cheio. Exporte um backup e remova arquivos antigos.'); }
  updateIdentity();
}
function updateIdentity() {
  $('#teacherLabel').textContent = state.settings.teacher || 'Professor(a)';
  $('#schoolLabel').textContent = state.settings.school || 'Minha escola';
  $('#brandTitle').textContent = state.settings.teacher && state.settings.teacher !== 'Professor(a)' ? state.settings.teacher : 'Professor';
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function formatDate(dateString, options = { day: '2-digit', month: 'short' }) {
  if (!dateString) return '—';
  const date = new Date(`${dateString}T12:00:00`);
  return new Intl.DateTimeFormat('pt-BR', options).format(date);
}
function todayISO(date = new Date()) { const y=date.getFullYear(); const m=String(date.getMonth()+1).padStart(2,'0'); const d=String(date.getDate()).padStart(2,'0'); return `${y}-${m}-${d}`; }
function byTime(a, b) { return String(a.start || '').localeCompare(String(b.start || '')); }
function classById(id) { return state.classes.find(c => c.id === id); }
function studentCount() { return state.classes.reduce((sum, c) => sum + c.students.length, 0); }
function className(id) { return classById(id)?.name || 'Turma removida'; }
function showToast(message) {
  const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function pageTitle() {
  const titles = { today: 'Hoje', week: 'Semana', classes: 'Turmas', classDetail: classById(activeClassId)?.name || 'Turma', plans: 'Planos e provas', reports: 'Pareceres', private: 'Particulares', documents: 'Documentos', create: 'Criar uma aula', settings: 'Ajustes' };
  return titles[currentPage] || 'Hoje';
}
function navTo(page) {
  currentPage = page;
  mobileMenuOpen = false;
  $('#sidebar').classList.remove('open');
  $('#pageCrumb').textContent = pageTitle();
  render();
}
function pageHead(eyebrow, title, subtitle, actions = '') {
  return `<div class="page-head"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div>${actions ? `<div class="head-actions">${actions}</div>` : ''}</div>`;
}
function emptyState(icon, title, text, button = '') {
  return `<div class="empty"><div class="empty-icon">${icon}</div><h3>${title}</h3><p>${text}</p>${button}</div>`;
}
function statCard(label, value, sub, icon) {
  return `<div class="card stat-card"><div class="stat-label">${label}</div><div class="stat-number">${value}</div><div class="stat-sub">${sub}</div><div class="stat-icon">${icon}</div></div>`;
}
function getTodaySchedule() {
  const day = new Date().getDay();
  return state.schedule.filter(item => Number(item.weekday) === day).sort(byTime);
}

function renderToday() {
  const date = new Date();
  const dayName = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(date);
  const fullDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(date);
  const agenda = getTodaySchedule();
  const nextEvents = agenda.filter(a => !a.start || a.start >= date.toTimeString().slice(0, 5));
  const pendingAssessments = state.assessments.filter(a => !a.completed && (!a.date || a.date <= todayISO())).length;
  const absentToday = state.attendance.filter(a => a.date === todayISO()).reduce((n, a) => n + Object.values(a.marks || {}).filter(m => m === 'absent').length, 0);
  const actions = `<button class="btn btn-primary" data-action="new-class">＋ Nova turma</button><button class="btn" data-page="create">✦ Criar uma aula</button>`;
  let agendaHtml = agenda.length ? agenda.map(item => `<div class="agenda-item"><div class="agenda-time">${esc(item.start || '--:--')}</div><div class="agenda-dot"></div><div><div class="agenda-title">${esc(item.topic || className(item.classId))}</div><div class="agenda-meta">${esc(className(item.classId))} · ${esc(item.end || '')}${item.room ? ` · ${esc(item.room)}` : ''}</div></div><span class="tag">${esc(item.subject || classById(item.classId)?.subject || 'Aula')}</span></div>`).join('') : emptyState('▦', 'Agenda sem aulas cadastradas', 'Adicione seus horários para visualizar sua rotina diária e semanal.', '<button class="btn btn-primary" data-action="new-schedule">＋ Adicionar horário</button>');
  const tasks = [];
  if (pendingAssessments) tasks.push(`<div class="task-item"><div class="task-icon">▤</div><div class="task-main"><strong>${pendingAssessments} avaliação(ões) para revisar</strong><small>Consulte os lançamentos de notas pendentes.</small></div><button class="btn btn-small" data-page="plans">Abrir</button></div>`);
  if (absentToday) tasks.push(`<div class="task-item"><div class="task-icon">✓</div><div class="task-main"><strong>${absentToday} falta(s) registrada(s) hoje</strong><small>Confira as chamadas realizadas.</small></div><button class="btn btn-small" data-page="classes">Ver</button></div>`);
  const reminders = state.reminders.filter(r => !r.done).slice(0, 4);
  reminders.forEach(r => tasks.push(`<div class="task-item"><div class="task-icon">◷</div><div class="task-main"><strong>${esc(r.title)}</strong><small>${r.date ? formatDate(r.date) : 'Lembrete'}${r.note ? ` · ${esc(r.note)}` : ''}</small></div><button class="btn btn-small" data-action="done-reminder" data-id="${r.id}">Feito</button></div>`));
  if (!tasks.length) tasks.push(`<div class="notice green"><strong>Seu painel está em dia.</strong> Quando houver avaliações, chamadas ou lembretes pendentes, eles aparecerão aqui.</div>`);
  return `${pageHead('PAINEL DO PROFESSOR', `Bom dia, ${esc((state.settings.teacher || 'Professor(a)').split(' ')[0])}`, `${dayName}, ${fullDate}. Veja sua agenda e as próximas tarefas.`, actions)}
    <div class="grid grid-4">${statCard('Turmas cadastradas', state.classes.length, 'Organização pedagógica', '♧')}${statCard('Alunos cadastrados', studentCount(), 'Em todas as turmas', '♙')}${statCard('Aulas na agenda de hoje', agenda.length, 'Horários registrados', '▦')}${statCard('Avaliações pendentes', pendingAssessments, 'Para lançar ou revisar', '▤')}</div>
    <div class="split-main"><div class="card"><div class="card-head"><h3>O seu dia</h3><span class="tag tag-green">${WEEKDAYS[date.getDay()]}</span></div><div class="agenda-list">${agendaHtml}</div></div>
    <div class="card"><div class="card-head"><h3>Está pendente</h3><span class="tag">${tasks.length}</span></div><div class="task-list">${tasks.join('')}</div><div style="margin-top:14px"><button class="btn btn-small" data-action="new-reminder">＋ Novo lembrete</button></div></div></div>
    <div class="grid grid-2" style="margin-top:16px"><div class="card"><div class="card-head"><h3>Acesso rápido</h3><span class="muted small">Atalhos frequentes</span></div><div class="grid grid-2"><button class="btn" data-page="classes">♧ Abrir turmas</button><button class="btn" data-page="plans">▤ Notas e avaliações</button><button class="btn" data-page="reports">✎ Gerar parecer</button><button class="btn" data-page="documents">▧ Documentos</button></div></div><div class="card"><div class="card-head"><h3>Assistente pedagógico</h3><span class="ai-chip">✦ IA configurável</span></div><p class="muted small" style="line-height:1.6;margin:0 0 14px">Prepare planos, questões, gabaritos e pareceres. A integração com Gemini fica desligada até você cadastrar sua chave em Ajustes.</p><button class="btn btn-primary" data-page="settings">Configurar inteligência artificial</button></div></div>`;
}

function renderWeek() {
  const dayNames = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
  const dayNums = [1, 2, 3, 4, 5, 6, 0];
  const colors = ['','yellow','blue','pink'];
  const cols = dayNames.map((name, i) => {
    const items = state.schedule.filter(s => Number(s.weekday) === dayNums[i]).sort(byTime);
    return `<div class="day-col"><div class="day-head"><span>${name}</span><span class="muted">${items.length}</span></div>${items.length ? items.map((item, j) => `<div class="day-block ${colors[j % colors.length]}"><strong>${esc(item.start || '--:--')} · ${esc(item.end || '--:--')}</strong><small>${esc(item.topic || className(item.classId))}<br>${esc(className(item.classId))}${item.room ? ` · ${esc(item.room)}` : ''}</small><button class="btn btn-small btn-quiet" data-action="delete-schedule" data-id="${item.id}">Remover</button></div>`).join('') : '<div class="week-empty">Sem aulas neste dia</div>'}</div>`;
  }).join('');
  return `${pageHead('ORGANIZAÇÃO', 'Sua semana', 'Visualize seus horários, turmas e conteúdos previstos.', `<button class="btn btn-primary" data-action="new-schedule">＋ Adicionar horário</button>`)}
    <div class="card"><div class="card-head"><h3>Grade semanal</h3><span class="tag">${state.schedule.length} horário(s)</span></div><div class="week-grid">${cols}</div></div>
    <div class="footer-note">A grade semanal considera os horários de segunda a sexta-feira. Para cadastrar aulas aos sábados ou domingos, use a opção de adicionar horário.</div>`;
}

function renderClasses() {
  const actions = `<button class="btn btn-primary" data-action="new-class">＋ Nova turma</button>`;
  const cards = state.classes.map((c, i) => `<div class="card class-card"><div class="class-card-top"><div class="class-color">${String(c.name || 'T').slice(0, 1).toUpperCase()}</div><span class="tag">${esc(c.year || 'Ano letivo')}</span></div><div><h3>${esc(c.name)}</h3><div class="class-meta">${esc(c.subject || 'Disciplina não informada')}<br>${esc(c.school || state.settings.school)}</div></div><div class="class-card-foot"><span class="muted small">${c.students.length} aluno(s)</span><button class="btn btn-small btn-primary" data-action="open-class" data-id="${c.id}">Abrir turma →</button></div></div>`).join('');
  return `${pageHead('GESTÃO PEDAGÓGICA', 'Suas turmas', 'Cadastre turmas, organize estudantes, registre chamadas e acompanhe o desempenho.', actions)}
    ${state.classes.length ? `<div class="grid grid-3">${cards}</div>` : `<div class="card">${emptyState('♧', 'Nenhuma turma cadastrada', 'Comece criando uma turma. Depois, adicione estudantes, horários, avaliações e registros de presença.', '<button class="btn btn-primary" data-action="new-class">＋ Criar primeira turma</button>')}</div>`}`;
}

function renderClassDetail() {
  const c = classById(activeClassId);
  if (!c) { currentPage = 'classes'; return renderClasses(); }
  const tabs = [['overview','Visão geral'],['attendance','Chamada'],['grades','Notas'],['students','Alunos'],['schedule','Horários']].map(([id, label]) => `<button class="tab ${classTab === id ? 'active' : ''}" data-action="class-tab" data-tab="${id}">${label}</button>`).join('');
  let body = '';
  if (classTab === 'overview') {
    const assessments = state.assessments.filter(a => a.classId === c.id);
    const calls = state.attendance.filter(a => a.classId === c.id);
    const meanValues = c.students.map(s => getStudentAverage(c.id, s.id, selectedBimester)).filter(v => v !== null);
    const mean = meanValues.length ? meanValues.reduce((a,b)=>a+b,0)/meanValues.length : null;
    body = `<div class="grid grid-3">${statCard('Estudantes', c.students.length, 'Na turma', '♙')}${statCard('Avaliações', assessments.length, 'Criadas para esta turma', '▤')}${statCard('Chamadas registradas', calls.length, 'Histórico de presença', '✓')}</div><div class="grid grid-2" style="margin-top:16px"><div class="card"><h3>Resumo da turma</h3><p class="muted small">Disciplina: <strong>${esc(c.subject || '—')}</strong></p><p class="muted small">Ano/série: <strong>${esc(c.year || '—')}</strong></p><p class="muted small">Turno: <strong>${esc(c.period || '—')}</strong></p><p class="muted small">Média da turma no ${selectedBimester}º bimestre: <strong>${mean === null ? 'Sem notas' : mean.toFixed(1).replace('.', ',')}</strong></p><button class="btn btn-small" data-action="edit-class" data-id="${c.id}">Editar dados da turma</button></div><div class="card"><h3>Ações rápidas</h3><div class="task-list"><div class="task-item"><div class="task-icon">✓</div><div class="task-main"><strong>Registrar chamada</strong><small>Controle de frequência por data.</small></div><button class="btn btn-small" data-action="class-tab" data-tab="attendance">Abrir</button></div><div class="task-item"><div class="task-icon">▤</div><div class="task-main"><strong>Lançar notas</strong><small>Acompanhe médias e metas.</small></div><button class="btn btn-small" data-action="class-tab" data-tab="grades">Abrir</button></div><div class="task-item"><div class="task-icon">♙</div><div class="task-main"><strong>Adicionar estudante</strong><small>Atualize a lista da turma.</small></div><button class="btn btn-small" data-action="new-student" data-class="${c.id}">＋</button></div></div></div></div>`;
  } else if (classTab === 'attendance') body = renderAttendance(c);
  else if (classTab === 'grades') body = renderClassGrades(c);
  else if (classTab === 'students') body = renderClassStudents(c);
  else if (classTab === 'schedule') body = renderClassSchedule(c);
  const actions = `<button class="btn" data-action="edit-class" data-id="${c.id}">Editar turma</button><button class="btn" data-action="new-student" data-class="${c.id}">＋ Aluno</button><button class="btn btn-primary" data-action="new-assessment" data-class="${c.id}">＋ Avaliação</button><button class="btn btn-danger" data-action="delete-class" data-id="${c.id}">Excluir turma</button>`;
  return `${pageHead('TURMAS / DETALHES', esc(c.name), `${esc(c.subject || 'Disciplina')} · ${c.students.length} estudante(s)`, actions)}<div class="tabs">${tabs}</div>${body}`;
}

function getAttendanceRecord(classId, date) { return state.attendance.find(a => a.classId === classId && a.date === date); }
function renderAttendance(c) {
  const rec = getAttendanceRecord(c.id, selectedAttendanceDate);
  if (Object.keys(attendanceDraft).length === 0 || attendanceDraft._class !== c.id || attendanceDraft._date !== selectedAttendanceDate) {
    attendanceDraft = { ...(rec?.marks || {}) , _class: c.id, _date: selectedAttendanceDate };
    c.students.forEach(s => { if (!attendanceDraft[s.id]) attendanceDraft[s.id] = 'present'; });
  }
  const rows = c.students.map((s, i) => {
    const mark = attendanceDraft[s.id] || 'present';
    const marks = [['present','Presente'],['absent','Faltou'],['justified','Justificada']];
    return `<div class="attendance-row"><div><strong class="student-name">${String(i+1).padStart(2,'0')}. ${esc(s.name)}</strong><div class="muted small">Registro individual</div></div><div class="attendance-status">${marks.map(([key,label]) => `<button class="status-btn ${mark === key ? `active ${key}` : ''}" data-action="set-attendance" data-student="${s.id}" data-mark="${key}">${label}</button>`).join('')}</div></div>`;
  }).join('');
  const counts = { present: 0, absent: 0, justified: 0 };
  c.students.forEach(s => counts[attendanceDraft[s.id] || 'present']++);
  return `<div class="card"><div class="toolbar"><div class="toolbar-group"><div class="field" style="min-width:160px"><label for="attendanceDate">Data da chamada</label><input id="attendanceDate" type="date" value="${selectedAttendanceDate}" data-attendance-date></div></div><div class="toolbar-group"><span class="tag tag-green">${counts.present} presentes</span><span class="tag tag-red">${counts.absent} faltas</span><span class="tag">${counts.justified} justificadas</span></div></div>
  ${c.students.length ? `<div>${rows}</div><div class="toolbar" style="margin-top:16px;margin-bottom:0"><span class="muted small">A chamada pode ser editada posteriormente para esta data.</span><button class="btn btn-primary" data-action="save-attendance" data-class="${c.id}">Salvar chamada</button></div>` : emptyState('♙','Adicione estudantes antes da chamada','A lista de alunos da turma aparecerá nesta área.','<button class="btn btn-primary" data-action="new-student">＋ Adicionar estudante</button>')}</div>`;
}

function getStudentAverage(classId, studentId, bimester) {
  const values = state.assessments.filter(a => a.classId === classId && String(a.bimester) === String(bimester)).map(a => a.grades?.[studentId]).filter(v => v !== undefined && v !== null && v !== '').map(Number).filter(Number.isFinite);
  return values.length ? values.reduce((x,y)=>x+y,0)/values.length : null;
}
function renderClassGrades(c) {
  const assessments = state.assessments.filter(a => a.classId === c.id && String(a.bimester) === String(selectedBimester));
  const select = `<select class="pill-select" data-bimester><option value="1" ${selectedBimester==='1'?'selected':''}>1º bimestre</option><option value="2" ${selectedBimester==='2'?'selected':''}>2º bimestre</option><option value="3" ${selectedBimester==='3'?'selected':''}>3º bimestre</option><option value="4" ${selectedBimester==='4'?'selected':''}>4º bimestre</option></select>`;
  const headers = assessments.map(a => `<th>${esc(a.title)}<br><span class="muted">${a.maxScore || 10} pts</span></th>`).join('');
  const rows = c.students.map(s => {
    let sum = 0, count = 0;
    const cells = assessments.map(a => {
      const val = a.grades?.[s.id];
      if (val !== undefined && val !== null && val !== '') { sum += Number(val); count++; }
      return `<td><input class="inline-input mono" style="width:65px;padding:7px" type="number" min="0" max="${Number(a.maxScore)||10}" step="0.1" value="${val ?? ''}" placeholder="—" data-grade data-assessment="${a.id}" data-student="${s.id}"></td>`;
    }).join('');
    const planned = Math.max(Number(state.settings.plannedAssessments) || 3, assessments.length);
    const remaining = Math.max(0, planned - count);
    const need = remaining ? Math.max(0, ((Number(state.settings.target)||6)*planned - sum) / remaining) : null;
    const mean = count ? sum/count : null;
    const needText = need === null ? '—' : need > 10 ? 'Acima de 10' : `${need.toFixed(1).replace('.', ',')}`;
    return `<tr><td><span class="student-name">${esc(s.name)}</span></td>${cells}<td class="grade-value">${mean === null ? '—' : mean.toFixed(1).replace('.', ',')}</td><td class="${need !== null && need > 10 ? 'grade-low' : 'grade-value'}">${needText}</td></tr>`;
  }).join('');
  return `<div class="card"><div class="toolbar"><div class="toolbar-group">${select}<span class="muted small">Meta: ${Number(state.settings.target).toFixed(1).replace('.', ',')}</span></div><div class="toolbar-group"><button class="btn btn-small" data-action="new-assessment" data-class="${c.id}">＋ Nova avaliação</button><button class="btn btn-small" data-action="copy-grade-table" data-class="${c.id}">Copiar notas</button></div></div>
  ${assessments.length && c.students.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Aluno</th>${headers}<th>Média</th><th>Precisa nas<br>próximas</th></tr></thead><tbody>${rows}</tbody></table></div><div class="footer-note">Digite as notas diretamente na tabela. O cálculo considera ${state.settings.plannedAssessments} avaliação(ões) previstas no bimestre e a meta configurada em Ajustes. A coluna “Precisa nas próximas” mostra a média necessária nas avaliações restantes.</div>` : emptyState('▤','Notas ainda não cadastradas','Crie uma avaliação para começar a lançar notas.','<button class="btn btn-primary" data-action="new-assessment" data-class="'+c.id+'">＋ Criar avaliação</button>')}</div>`;
}

function renderClassStudents(c) {
  const rows = c.students.map((s, i) => `<tr><td>${i+1}</td><td><span class="student-name">${esc(s.name)}</span></td><td><span class="tag">${esc(s.code || '—')}</span></td><td><button class="btn btn-small" data-action="edit-student" data-class="${c.id}" data-id="${s.id}">Editar</button> <button class="btn btn-small btn-danger" data-action="delete-student" data-class="${c.id}" data-id="${s.id}">Excluir</button></td></tr>`).join('');
  return `<div class="card"><div class="toolbar"><h3 style="margin:0">Lista de estudantes</h3><button class="btn btn-primary btn-small" data-action="new-student" data-class="${c.id}">＋ Adicionar aluno</button></div>${c.students.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Nº</th><th>Nome</th><th>Código</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('♙','Lista vazia','Cadastre os estudantes desta turma.','<button class="btn btn-primary" data-action="new-student">＋ Adicionar aluno</button>')}<div class="footer-note">Os nomes permanecem armazenados localmente. Na integração com IA, o aplicativo usa códigos temporários quando precisa enviar dados de desempenho.</div></div>`;
}

function renderClassSchedule(c) {
  const items = state.schedule.filter(s => s.classId === c.id).sort((a,b) => Number(a.weekday)-Number(b.weekday) || byTime(a,b));
  return `<div class="card"><div class="toolbar"><h3 style="margin:0">Horários da turma</h3><button class="btn btn-primary btn-small" data-action="new-schedule" data-class="${c.id}">＋ Adicionar horário</button></div>${items.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Dia</th><th>Horário</th><th>Conteúdo</th><th>Sala</th><th></th></tr></thead><tbody>${items.map(s=>`<tr><td>${WEEKDAYS[Number(s.weekday)]}</td><td>${esc(s.start)}–${esc(s.end)}</td><td>${esc(s.topic || c.subject)}</td><td>${esc(s.room || '—')}</td><td><button class="btn btn-small btn-danger" data-action="delete-schedule" data-id="${s.id}">Remover</button></td></tr>`).join('')}</tbody></table></div>` : emptyState('▦','Sem horários cadastrados','Adicione os horários desta turma para alimentar a agenda.','<button class="btn btn-primary" data-action="new-schedule">＋ Adicionar horário</button>')}</div>`;
}

function renderPlans() {
  const actions = `<button class="btn btn-primary" data-action="new-assessment">＋ Nova avaliação</button><button class="btn" data-action="generate-exam">✦ Criar prova com IA</button>`;
  const rows = state.assessments.slice().sort((a,b)=>(a.date||'').localeCompare(b.date||'')).map(a => `<tr><td><span class="student-name">${esc(a.title)}</span></td><td>${esc(className(a.classId))}</td><td>${a.bimester}º</td><td>${a.date ? formatDate(a.date) : '—'}</td><td>${Object.keys(a.grades||{}).length}/${classById(a.classId)?.students.length || 0}</td><td><button class="btn btn-small" data-action="open-grade-assessment" data-class="${a.classId}">Lançar notas</button> <button class="btn btn-small btn-danger" data-action="delete-assessment" data-id="${a.id}">Excluir</button></td></tr>`).join('');
  const lessons = state.lessons.slice(-4).reverse().map(l => `<div class="task-item"><div class="task-icon">✦</div><div class="task-main"><strong>${esc(l.title)}</strong><small>${esc(l.subject || 'Aula')} · ${formatDate(l.createdAt?.slice(0,10))}</small></div><button class="btn btn-small" data-action="open-document" data-id="${l.id}">Ver</button></div>`).join('');
  return `${pageHead('PLANEJAMENTO', 'Planos e provas', 'Organize avaliações, registre notas e prepare materiais didáticos com apoio de IA.', actions)}
    <div class="grid grid-2"><div class="card"><div class="card-head"><h3>Avaliações cadastradas</h3><span class="tag">${state.assessments.length}</span></div>${state.assessments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Avaliação</th><th>Turma</th><th>Bim.</th><th>Data</th><th>Notas</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('▤','Nenhuma avaliação criada','Cadastre uma avaliação ou gere uma prova com apoio da IA.')}</div>
    <div class="card"><div class="card-head"><h3>Planos recentes</h3><button class="btn btn-small" data-page="create">Ver todos</button></div>${lessons ? `<div class="task-list">${lessons}</div>` : emptyState('✦','Nenhum plano salvo','Os planos de aula gerados e salvos aparecerão aqui.','<button class="btn btn-small btn-primary" data-page="create">Criar aula</button>')}</div></div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h3>Ferramentas de avaliação</h3><span class="ai-chip">✦ Assistente</span></div><div class="grid grid-3"><button class="btn" data-action="generate-exam">✦ Gerar prova</button><button class="btn" data-action="generate-answers">✦ Gerar gabarito</button><button class="btn" data-action="generate-variant">✦ Criar versão B</button></div><div class="footer-note">O conteúdo gerado deve ser revisado pelo professor antes de ser aplicado. A IA pode cometer erros em enunciados, respostas e cálculos.</div></div>`;
}

function renderReports() {
  const classes = state.classes.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
  const reports = state.documents.filter(d=>d.type==='parecer').slice().reverse();
  return `${pageHead('ACOMPANHAMENTO', 'Pareceres individuais', 'Produza registros descritivos do desenvolvimento dos estudantes e acompanhe os pontos que precisam de atenção.', `<button class="btn btn-primary" data-action="generate-reports">✦ Gerar pareceres com IA</button>`)}
  <div class="grid grid-2"><div class="card"><h3>Gerar parecer da turma</h3><div class="form-grid"><div class="field full"><label for="reportClass">Turma</label><select id="reportClass">${classes || '<option value="">Cadastre uma turma primeiro</option>'}</select></div><div class="field"><label for="reportBimester">Período</label><select id="reportBimester"><option value="1">1º bimestre</option><option value="2">2º bimestre</option><option value="3">3º bimestre</option><option value="4">4º bimestre</option></select></div><div class="field"><label for="reportStyle">Estilo</label><select id="reportStyle"><option value="descritivo">Descritivo e pedagógico</option><option value="objetivo">Objetivo e direto</option><option value="acolhedor">Acolhedor e construtivo</option></select></div></div><div class="notice green" style="margin-top:14px"><strong>Privacidade por padrão</strong>A IA recebe somente um pedido para criar modelos genéricos de texto. Nomes, notas, médias e frequência não são enviados. O navegador associa os modelos aos estudantes localmente.</div><button class="btn btn-primary" style="margin-top:14px" data-action="generate-reports">Gerar pareceres</button></div>
  <div class="card"><div class="card-head"><h3>Documentos gerados</h3><span class="tag">${reports.length}</span></div>${reports.length ? `<div class="task-list">${reports.map(d=>`<div class="task-item"><div class="task-icon">✎</div><div class="task-main"><strong>${esc(d.title)}</strong><small>${formatDate(d.createdAt.slice(0,10))}</small></div><button class="btn btn-small" data-action="open-document" data-id="${d.id}">Abrir</button></div>`).join('')}</div>` : emptyState('✎','Nenhum parecer salvo','Os pareceres que você gerar e salvar ficarão disponíveis aqui.')}</div></div>`;
}

function renderPrivate() {
  const rows = state.privateStudents.map(p=>`<div class="private-row"><div><strong>${esc(p.name)}</strong><div class="muted small">${esc(p.subject || 'Aula particular')} · ${esc(p.frequency || 'Semanal')}</div><div class="muted small">${p.dueDate ? `Vencimento: ${formatDate(p.dueDate)}` : 'Sem vencimento definido'}</div></div><div style="text-align:right"><div class="amount">R$ ${Number(p.amount||0).toFixed(2).replace('.',',')}</div><span class="tag ${p.paid ? 'tag-green' : 'tag-yellow'}">${p.paid ? 'Pago' : 'Pendente'}</span><div style="margin-top:7px"><button class="btn btn-small" data-action="toggle-payment" data-id="${p.id}">${p.paid ? 'Desfazer' : 'Marcar pago'}</button> <button class="btn btn-small btn-danger" data-action="delete-private" data-id="${p.id}">×</button></div></div></div>`).join('');
  const due = state.privateStudents.filter(p=>!p.paid).reduce((sum,p)=>sum+Number(p.amount||0),0);
  return `${pageHead('AULAS EXTRAS', 'Aulas particulares', 'Controle alunos, valores combinados e pagamentos das aulas particulares.', `<button class="btn btn-primary" data-action="new-private">＋ Novo aluno</button>`)}
    <div class="grid grid-3">${statCard('Alunos particulares', state.privateStudents.length, 'Cadastros ativos', '♙')}${statCard('Pagamentos pendentes', state.privateStudents.filter(p=>!p.paid).length, 'Aguardando confirmação', '◷')}${statCard('Total pendente', `R$ ${due.toFixed(2).replace('.',',')}`, 'Soma dos valores em aberto', '$')}</div>
    <div class="card" style="margin-top:16px"><div class="card-head"><h3>Controle de pagamentos</h3></div>${rows || emptyState('◷','Nenhum aluno particular cadastrado','Adicione um aluno, o valor combinado e a data de vencimento.','<button class="btn btn-primary" data-action="new-private">＋ Cadastrar aluno</button>')}</div>`;
}

function renderDocuments() {
  const docs = state.documents.slice().reverse();
  return `${pageHead('ARQUIVOS', 'Documentos', 'Consulte materiais salvos e faça cópias de segurança dos dados armazenados neste dispositivo.', `<button class="btn" data-action="export-backup">↓ Exportar backup</button><button class="btn btn-primary" data-action="import-backup">↑ Importar backup</button>`)}
    <div class="card"><div class="card-head"><h3>Meus documentos</h3><span class="tag">${docs.length}</span></div>${docs.length ? `<div class="task-list">${docs.map(d=>`<div class="task-item"><div class="task-icon">▧</div><div class="task-main"><strong>${esc(d.title)}</strong><small>${esc(d.typeLabel || d.type)} · ${formatDate((d.createdAt||'').slice(0,10))}</small></div><button class="btn btn-small" data-action="open-document" data-id="${d.id}">Abrir</button><button class="btn btn-small" data-action="download-document" data-id="${d.id}">Baixar</button></div>`).join('')}</div>` : emptyState('▧','Sua biblioteca está vazia','Planos, provas e pareceres salvos aparecerão nesta área.')}</div>
    <div class="notice" style="margin-top:16px"><strong>Armazenamento local</strong>As informações ficam no navegador e neste dispositivo. Limpar os dados do navegador pode apagar seus registros. Exporte um backup JSON regularmente para manter uma cópia.</div>`;
}

function renderCreate() {
  return `${pageHead('PLANEJAMENTO DIDÁTICO', 'Criar uma aula', 'Descreva o que pretende ensinar e receba uma proposta estruturada para revisar e adaptar.', `<span class="ai-chip">✦ Gemini configurável</span>`)}
    <div class="grid grid-2"><div class="card"><h3>Informações da aula</h3><form id="lessonForm" class="form-grid"><div class="field full"><label for="lessonTitle">Tema ou título</label><input id="lessonTitle" required placeholder="Ex.: Função afim e aplicações no cotidiano"></div><div class="field"><label for="lessonSubject">Disciplina</label><input id="lessonSubject" value="Matemática" required></div><div class="field"><label for="lessonYear">Turma / ano</label><input id="lessonYear" placeholder="Ex.: 1ª série do Ensino Médio"></div><div class="field"><label for="lessonDuration">Duração</label><select id="lessonDuration"><option>50 minutos</option><option>2 aulas de 50 minutos</option><option>100 minutos</option><option>150 minutos</option><option>200 minutos</option></select></div><div class="field"><label for="lessonLevel">Nível</label><select id="lessonLevel"><option>Regular</option><option>Reforço / recomposição</option><option>Avançado</option><option>Inclusivo com adaptações</option></select></div><div class="field full"><label for="lessonObjectives">Objetivos de aprendizagem</label><textarea id="lessonObjectives" placeholder="O que os estudantes deverão aprender?" required></textarea></div><div class="field full"><label for="lessonResources">Recursos e observações</label><textarea id="lessonResources" placeholder="Ex.: quadro, celular, atividade impressa, contexto local..."></textarea></div><div class="field full"><button class="btn btn-primary" type="submit">✦ Gerar plano de aula com IA</button></div></form></div>
    <div class="card"><div class="card-head"><h3>O que o plano pode incluir</h3><span class="ai-chip">Assistente pedagógico</span></div><div class="task-list"><div class="task-item"><div class="task-icon">◎</div><div class="task-main"><strong>Objetivos e habilidades</strong><small>Resultados de aprendizagem e conhecimentos prévios.</small></div></div><div class="task-item"><div class="task-icon">▦</div><div class="task-main"><strong>Etapas da aula</strong><small>Mobilização, desenvolvimento e sistematização.</small></div></div><div class="task-item"><div class="task-icon">✎</div><div class="task-main"><strong>Atividades e avaliação</strong><small>Estratégias, questões e evidências de aprendizagem.</small></div></div><div class="task-item"><div class="task-icon">♧</div><div class="task-main"><strong>Adaptações pedagógicas</strong><small>Sugestões de acessibilidade e diferenciação.</small></div></div></div><div class="notice" style="margin-top:14px">A IA gera uma proposta inicial. Revise habilidades curriculares, informações didáticas e adequação à realidade da turma antes de utilizar.</div></div></div>`;
}

function renderSettings() {
  const keyExists = !!state.settings.apiKey;
  return `${pageHead('PREFERÊNCIAS', 'Ajustes', 'Personalize a plataforma, configure a inteligência artificial e proteja seus dados.', `<button class="btn btn-primary" data-action="save-settings">Salvar configurações</button>`)}
    <div class="grid grid-2"><div class="card"><h3>Identificação</h3><div class="form-grid"><div class="field full"><label for="settingTeacher">Nome do professor</label><input id="settingTeacher" value="${esc(state.settings.teacher)}"></div><div class="field full"><label for="settingSchool">Escola</label><input id="settingSchool" value="${esc(state.settings.school)}"></div><div class="field"><label for="settingTarget">Média desejada</label><input id="settingTarget" type="number" min="0" max="10" step="0.1" value="${Number(state.settings.target)}"></div><div class="field"><label for="settingAssessments">Avaliações previstas por bimestre</label><input id="settingAssessments" type="number" min="1" max="12" value="${Number(state.settings.plannedAssessments)}"></div></div></div>
    <div class="card"><div class="card-head"><h3>Inteligência artificial</h3><span class="ai-chip">Gemini API</span></div><div class="notice green"><strong>Opção sem custo inicial</strong>O Google AI Studio oferece faixa gratuita para alguns modelos e contas elegíveis. Há limites de requisições e a disponibilidade pode variar. A cota gratuita pode não estar habilitada para todos os projetos.</div><div class="form-grid" style="margin-top:14px"><div class="field full"><label for="settingModel">Modelo Gemini</label><input id="settingModel" value="${esc(state.settings.model)}"><span class="hint">Modelo inicial sugerido: gemini-3.8-flash. Confira os modelos e limites disponíveis no seu AI Studio.</span></div><div class="field full"><label for="settingKey">Chave da API (API key)</label><input id="settingKey" type="password" autocomplete="off" placeholder="Cole aqui sua chave do Google AI Studio" value="${esc(state.settings.apiKey)}"><span class="hint">${keyExists ? 'Chave cadastrada neste navegador.' : 'Nenhuma chave cadastrada.'} A chave fica armazenada localmente no navegador e não é incluída no backup exportado.</span></div><div class="field full"><label for="settingProxy">URL do proxy seguro (opcional)</label><input id="settingProxy" value="${esc(state.settings.proxyUrl)}" placeholder="https://seu-worker.workers.dev/api/generate"><span class="hint">Use um proxy no Cloudflare Workers para não colocar a chave no navegador quando publicar para outras pessoas. O projeto inclui um exemplo de Worker.</span></div></div><div class="toolbar" style="margin:14px 0 0"><div class="toolbar-group"><a class="muted-link small" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Obter chave ↗</a><a class="muted-link small" href="https://aistudio.google.com/rate-limit" target="_blank" rel="noreferrer">Ver limites ↗</a><a class="muted-link small" href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">Preços ↗</a></div><button class="btn btn-small" data-action="test-ai">Testar conexão</button></div></div></div>
    <div class="grid grid-2" style="margin-top:16px"><div class="card"><h3>Privacidade e dados</h3><div class="notice red"><strong>Importante sobre a faixa gratuita</strong>O Google informa que conteúdos enviados aos serviços gratuitos podem ser usados para aprimorar produtos e ser analisados por revisores humanos. Não envie dados pessoais, sensíveis ou confidenciais. Nesta versão, pareceres usam apenas modelos genéricos: nomes, notas e frequência ficam no navegador. <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">Leia os termos oficiais ↗</a></div><p class="muted small" style="line-height:1.6">Os termos adicionais atuais da API Gemini restringem o uso em aplicações direcionadas a menores de 18 anos ou provavelmente acessadas por esse público. Esta versão com IA deve ser utilizada somente pelo professor adulto, não por estudantes. Turmas, chamadas, notas e arquivos são armazenados localmente neste navegador. O uso da IA é opcional.</p></div><div class="card"><h3>Backup e manutenção</h3><div class="task-list"><div class="task-item"><div class="task-icon">↓</div><div class="task-main"><strong>Exportar dados</strong><small>Baixe uma cópia JSON de seus registros.</small></div><button class="btn btn-small" data-action="export-backup">Exportar</button></div><div class="task-item"><div class="task-icon">↑</div><div class="task-main"><strong>Restaurar backup</strong><small>Importe um arquivo JSON criado anteriormente.</small></div><button class="btn btn-small" data-action="import-backup">Importar</button></div><div class="task-item"><div class="task-icon">!</div><div class="task-main"><strong>Apagar todos os dados</strong><small>Remove as informações salvas neste navegador.</small></div><button class="btn btn-small btn-danger" data-action="clear-data">Apagar</button></div></div></div></div>
    <div class="footer-note">Para publicar uma versão multiusuário, configure autenticação, controle de acesso, política de privacidade e backend seguro. Esta versão é um protótipo local, não um sistema institucional com controle de contas.</div>`;
}

function render() {
  updateIdentity();
  $('#pageCrumb').textContent = pageTitle();
  $$('.nav-link[data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === currentPage || (currentPage === 'classDetail' && button.dataset.page === 'classes')));
  $('#mainContent').innerHTML = ({ today: renderToday, week: renderWeek, classes: renderClasses, classDetail: renderClassDetail, plans: renderPlans, reports: renderReports, private: renderPrivate, documents: renderDocuments, create: renderCreate, settings: renderSettings }[currentPage] || renderToday)();
  $('#mobileMenu').setAttribute('aria-expanded', String(mobileMenuOpen));
}

function openModal(title, body, footer, eyebrow = 'GESTÃO DOCENTE') {
  $('#modalEyebrow').textContent = eyebrow;
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = body;
  $('#modalFooter').innerHTML = footer || '<button class="btn" type="button" data-close-modal>Fechar</button>';
  const modal = $('#appModal');
  if (!modal.open) modal.showModal();
}
function closeModal() { if ($('#appModal').open) $('#appModal').close(); }
function field(label, id, type = 'text', value = '', placeholder = '', extra = '') {
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${extra}></div>`;
}

function openClassForm(classId = null) {
  const c = classById(classId) || {};
  const body = `<div class="form-grid">${field('Nome da turma','className','text',c.name||'','Ex.: 1ª série A','required')}${field('Disciplina','classSubject','text',c.subject||'Matemática','Ex.: Matemática','required')}${field('Ano / série','classYear','text',c.year||'','Ex.: 1º ano do Ensino Médio')}${field('Turno','classPeriod','text',c.period||'','Manhã, tarde ou noite')}${field('Escola','classSchool','text',c.school||state.settings.school,'Nome da escola')}</div>`;
  openModal(classId ? 'Editar turma' : 'Nova turma', body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-class" data-id="${classId||''}">Salvar turma</button>`);
}
function openStudentForm(classId, studentId = null) {
  const c = classById(classId); if (!c) return;
  const student = c.students.find(s => s.id === studentId) || {};
  const body = `<div class="form-grid">${field('Nome do estudante','studentName','text',student.name||'','Nome completo','required')}${field('Código / matrícula (opcional)','studentCode','text',student.code||'','Código interno')}</div><div class="footer-note">Os dados ficam no navegador. Não compartilhe listas com nomes de estudantes com serviços de IA.</div>`;
  openModal(studentId ? 'Editar estudante' : `Novo estudante — ${c.name}`, body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-student" data-class="${classId}" data-id="${studentId||''}">Salvar estudante</button>`);
}
function openAssessmentForm(classId = null) {
  const options = state.classes.map(c=>`<option value="${c.id}" ${c.id===classId?'selected':''}>${esc(c.name)}</option>`).join('');
  const body = `<div class="form-grid"><div class="field full"><label for="assessmentClass">Turma</label><select id="assessmentClass" required>${options || '<option value="">Cadastre uma turma antes</option>'}</select></div>${field('Título da avaliação','assessmentTitle','text','','Ex.: Avaliação de função afim','required')}${field('Data','assessmentDate','date',todayISO())}<div class="field"><label for="assessmentBimester">Bimestre</label><select id="assessmentBimester"><option value="1">1º</option><option value="2">2º</option><option value="3">3º</option><option value="4">4º</option></select></div>${field('Nota máxima','assessmentMax','number','10','10','min="0.1" max="100" step="0.1"')}</div>`;
  openModal('Nova avaliação', body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-assessment">Criar avaliação</button>`);
}
function openScheduleForm(classId = null) {
  const options = state.classes.map(c=>`<option value="${c.id}" ${c.id===classId?'selected':''}>${esc(c.name)}</option>`).join('');
  const body = `<div class="form-grid"><div class="field full"><label for="scheduleClass">Turma</label><select id="scheduleClass">${options || '<option value="">Cadastre uma turma primeiro</option>'}</select></div><div class="field"><label for="scheduleDay">Dia da semana</label><select id="scheduleDay">${WEEKDAYS.map((d,i)=>`<option value="${i}">${d}</option>`).join('')}</select></div>${field('Início','scheduleStart','time','07:30')}${field('Término','scheduleEnd','time','08:20')}${field('Sala / local','scheduleRoom','text','','Sala ou local')}${field('Conteúdo / atividade','scheduleTopic','text','','Tema da aula')}</div>`;
  openModal('Adicionar horário', body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-schedule">Salvar horário</button>`);
}
function openPrivateForm() {
  const body = `<div class="form-grid">${field('Nome','privateName','text','','Nome do aluno','required')}${field('Disciplina / serviço','privateSubject','text','Aula particular','')}${field('Valor combinado (R$)','privateAmount','number','','Ex.: 150','min="0" step="0.01"')}${field('Vencimento','privateDue','date',todayISO())}<div class="field"><label for="privateFrequency">Frequência</label><select id="privateFrequency"><option>Semanal</option><option>Quinzenal</option><option>Mensal</option><option>Avulsa</option></select></div></div>`;
  openModal('Novo aluno particular', body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-private">Salvar</button>`);
}
function openReminderForm() {
  const body = `<div class="form-grid">${field('Lembrete','reminderTitle','text','','Ex.: Entregar planejamento','required')}${field('Data','reminderDate','date',todayISO())}<div class="field full"><label for="reminderNote">Observação</label><textarea id="reminderNote" class="inline-input" rows="3" placeholder="Detalhes opcionais"></textarea></div></div>`;
  openModal('Novo lembrete', body, `<button class="btn" type="button" data-close-modal>Cancelar</button><button class="btn btn-primary" type="button" data-action="save-reminder">Salvar lembrete</button>`);
}

function saveClass(classId) {
  const data = { name: $('#className').value.trim(), subject: $('#classSubject').value.trim(), year: $('#classYear').value.trim(), period: $('#classPeriod').value.trim(), school: $('#classSchool').value.trim() };
  if (!data.name || !data.subject) return showToast('Informe nome e disciplina da turma.');
  if (classId) Object.assign(classById(classId), data);
  else state.classes.push({ id: uid('class'), ...data, students: [] });
  persist(); closeModal(); render(); showToast('Turma salva.');
}
function saveStudent(classId, studentId) {
  const c = classById(classId); if (!c) return;
  const name = $('#studentName').value.trim(); if (!name) return showToast('Informe o nome do estudante.');
  const student = c.students.find(s=>s.id===studentId);
  if (student) { student.name = name; student.code = $('#studentCode').value.trim(); }
  else c.students.push({ id: uid('student'), name, code: $('#studentCode').value.trim() });
  persist(); closeModal(); render(); showToast('Estudante salvo.');
}
function saveAssessment() {
  const classId = $('#assessmentClass').value; const c = classById(classId);
  if (!c) return showToast('Selecione uma turma.');
  const title = $('#assessmentTitle').value.trim(); if (!title) return showToast('Informe o título da avaliação.');
  state.assessments.push({ id: uid('assessment'), classId, title, date: $('#assessmentDate').value, bimester: $('#assessmentBimester').value, maxScore: Number($('#assessmentMax').value)||10, grades: {}, completed: false });
  persist(); closeModal();
  activeClassId = classId; classTab = 'grades'; currentPage = 'classDetail'; render(); showToast('Avaliação criada.');
}
function saveSchedule() {
  const classId = $('#scheduleClass').value; if (!classById(classId)) return showToast('Selecione uma turma.');
  const start = $('#scheduleStart').value; const end = $('#scheduleEnd').value;
  if (start && end && end <= start) return showToast('O horário final deve ser posterior ao inicial.');
  state.schedule.push({ id: uid('schedule'), classId, weekday: Number($('#scheduleDay').value), start, end, room: $('#scheduleRoom').value.trim(), topic: $('#scheduleTopic').value.trim() });
  persist(); closeModal(); render(); showToast('Horário adicionado.');
}
function savePrivate() {
  const name = $('#privateName').value.trim(); if (!name) return showToast('Informe o nome.');
  state.privateStudents.push({ id: uid('private'), name, subject: $('#privateSubject').value.trim(), amount: Number($('#privateAmount').value)||0, dueDate: $('#privateDue').value, frequency: $('#privateFrequency').value, paid: false });
  persist(); closeModal(); render(); showToast('Aluno particular cadastrado.');
}
function saveReminder() {
  const title = $('#reminderTitle').value.trim(); if (!title) return showToast('Informe o lembrete.');
  state.reminders.push({ id: uid('reminder'), title, date: $('#reminderDate').value, note: $('#reminderNote').value.trim(), done: false });
  persist(); closeModal(); render(); showToast('Lembrete criado.');
}

function saveAttendance(classId) {
  const marks = {};
  const c = classById(classId); c?.students.forEach(s => marks[s.id] = attendanceDraft[s.id] || 'present');
  const existing = getAttendanceRecord(classId, selectedAttendanceDate);
  if (existing) existing.marks = marks;
  else state.attendance.push({ id: uid('attendance'), classId, date: selectedAttendanceDate, marks });
  persist(); render(); showToast('Chamada registrada.');
}
function updateGrade(input) {
  const assessment = state.assessments.find(a=>a.id===input.dataset.assessment); if (!assessment) return;
  const val = input.value.trim();
  if (val === '') delete assessment.grades[input.dataset.student];
  else {
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || n > Number(assessment.maxScore || 10)) { showToast(`A nota deve ficar entre 0 e ${assessment.maxScore || 10}.`); input.value = assessment.grades[input.dataset.student] ?? ''; return; }
    assessment.grades[input.dataset.student] = n;
  }
  persist();
  if (currentPage === 'classDetail' && classTab === 'grades') render();
}

function anonymizedClassSnapshot(c, bimester) {
  return c.students.map((s, index) => {
    const code = `Aluno ${String(index + 1).padStart(2, '0')}`;
    const grades = state.assessments.filter(a=>a.classId===c.id && String(a.bimester)===String(bimester)).map(a=>({ assessment: a.title, grade: a.grades?.[s.id] ?? null, max: a.maxScore || 10 }));
    const avg = getStudentAverage(c.id, s.id, bimester);
    const attendance = state.attendance.filter(a=>a.classId===c.id).reduce((acc,a)=>{ const mark=a.marks?.[s.id]; if(mark==='absent')acc.absent++; if(mark==='justified')acc.justified++; if(mark==='present')acc.present++; return acc; },{present:0,absent:0,justified:0});
    return { code, grades, average: avg === null ? null : Number(avg.toFixed(2)), attendance };
  });
}
function buildClassReportPrompt(c, bimester, style, observations) {
  // Importante: nenhum nome, nota, frequência, nome de turma ou outro dado de estudante sai do navegador.
  // A IA cria apenas modelos genéricos; a aplicação os associa localmente aos registros.
  return `Crie quatro MODELOS GENÉRICOS de parecer pedagógico em português do Brasil, sem dados de estudantes, sem nomes e sem notas individuais. Área: ${c.subject || 'contexto escolar'}. Etapa ampla: ${c.year || 'educação básica'}. Estilo: ${style}. Período de referência: bimestre ${bimester}.

Responda exclusivamente com um objeto JSON válido, sem bloco Markdown, com estas quatro chaves exatas: "acima_meta", "na_meta", "em_desenvolvimento", "sem_registros". Cada valor deve ser um parágrafo de 70 a 100 palavras, respeitoso, inclusivo, construtivo e sem diagnosticar, presumir gênero, contexto familiar ou características pessoais.

Critérios genéricos: acima_meta = aprendizagem consolidada e possibilidade de aprofundamento; na_meta = objetivos essenciais alcançados e continuidade; em_desenvolvimento = aprendizagens em construção e intervenções de apoio; sem_registros = modelo neutro que explica que ainda não há evidências suficientes para avaliar. Não crie nomes, exemplos identificáveis, dados ou fatos. Não inclua qualquer informação de estudante real.`;
}

function openAIComposer(title, prompt, options = {}) {
  pendingAI = { title, prompt, saveTitle: options.saveTitle || title, type: options.type || 'material', requirePrivacy: !!options.requirePrivacy, codeMap: options.codeMap || null, localReports: options.localReports || null };
  lastAIResult = '';
  const privacy = `<div class="notice ${options.localReports ? 'green' : ''}" style="margin-bottom:13px"><strong>${options.localReports ? 'Pareceres com dados locais' : 'Antes de gerar'}</strong>${options.localReports ? 'A IA recebe apenas quatro modelos genéricos. Nomes, notas, médias e frequência não são enviados; a associação de cada texto ao estudante é feita no navegador.' : 'Não envie nomes, notas de estudantes, contatos, matrículas, informações sensíveis ou conteúdo confidencial. O serviço gratuito pode processar prompts para aprimorar os produtos.'}</div><label class="checkline"><input type="checkbox" id="aiPrivacyConfirm"> Confirmo que revisei o pedido e que ele não contém dados pessoais, sensíveis ou confidenciais.</label>`;
  const body = `${privacy}<div class="field"><label for="aiPromptText">Instruções enviadas à IA</label><textarea id="aiPromptText" rows="8">${esc(prompt)}</textarea></div><div style="margin-top:15px"><div class="card-head"><h3>Resposta do assistente</h3><span class="ai-chip">Gemini</span></div><div id="aiResult" class="output-box">A resposta aparecerá aqui após a geração.</div></div>`;
  const footer = `<button class="btn" type="button" data-close-modal>Fechar</button><button class="btn" type="button" data-action="save-ai-result" disabled id="saveAIButton">Salvar documento</button><button class="btn btn-primary" type="button" data-action="run-ai">✦ Gerar com IA</button>`;
  openModal(title, body, footer, 'ASSISTENTE PEDAGÓGICO');
}

async function callGemini(prompt) {
  const { apiKey, model, proxyUrl } = state.settings;
  const modelName = (model || 'gemini-3.8-flash').trim();
  if (proxyUrl.trim()) {
    const response = await fetch(proxyUrl.trim(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, model: modelName }) });
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || `Falha no proxy (${response.status}).`);
    return data.text || data.response || data.result || JSON.stringify(data);
  }
  if (!apiKey.trim()) throw new Error('Cadastre sua chave Gemini em Ajustes antes de usar a IA.');
  // API Interactions é a interface padrão atual recomendada pelo Google.
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim() },
    body: JSON.stringify({ model: modelName, store: false, input: [{ type: 'user_input', content: prompt }] })
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) {
    const message = data?.error?.message || `Erro na API Gemini (${response.status}).`;
    if (response.status === 429) throw new Error('Limite gratuito atingido ou cota indisponível para este projeto. Confira os limites no AI Studio.');
    if (response.status === 400 || response.status === 404) throw new Error(`${message} Confira o nome do modelo nas configurações.`);
    throw new Error(message);
  }
  const outputSteps = (data.steps || data.interaction?.steps || []).filter(step => step.type === 'model_output');
  const output = outputSteps.flatMap(step => step.content || []).filter(part => part.type === 'text').map(part => part.text || '').join('\n').trim();
  const text = data.output_text || data.interaction?.output_text || output;
  if (!text) throw new Error('A IA não retornou texto. Tente novamente com um pedido mais curto.');
  return text;
}
async function runAI() {
  if (!pendingAI) return;
  const prompt = $('#aiPromptText').value.trim();
  if (!prompt) return showToast('O campo de instruções está vazio.');
  if (!$('#aiPrivacyConfirm')?.checked) return showToast('Confirme que o pedido não contém dados pessoais ou confidenciais.');
  const button = $('[data-action="run-ai"]'); button.disabled = true; button.textContent = 'Gerando…';
  $('#aiResult').textContent = 'Conectando ao serviço de IA…';
  try {
    let result = await callGemini(prompt);
    if (pendingAI.localReports) result = assembleLocalReports(result, pendingAI.localReports.classId, pendingAI.localReports.bimester);
    if (pendingAI.codeMap) {
      Object.entries(pendingAI.codeMap).forEach(([code, name]) => {
        result = result.split(code).join(name);
      });
    }
    lastAIResult = result;
    $('#aiResult').textContent = result;
    $('#saveAIButton').disabled = false;
    showToast('Conteúdo gerado. Revise antes de usar.');
  } catch (error) {
    $('#aiResult').textContent = `Não foi possível gerar a resposta.\n\n${error.message}\n\nVerifique a chave, o modelo e a cota gratuita em Google AI Studio.`;
  } finally { button.disabled = false; button.textContent = '✦ Gerar com IA'; }
}
function saveAIResult() {
  if (!lastAIResult || !pendingAI) return;
  const doc = { id: uid('doc'), title: pendingAI.saveTitle, type: pendingAI.type, typeLabel: pendingAI.type === 'parecer' ? 'Parecer pedagógico' : pendingAI.type === 'prova' ? 'Prova / avaliação' : 'Material pedagógico', content: lastAIResult, createdAt: new Date().toISOString() };
  state.documents.push(doc);
  if (pendingAI.type === 'aula') state.lessons.push({ id: doc.id, title: pendingAI.saveTitle, subject: 'Plano de aula', createdAt: doc.createdAt, content: doc.content });
  persist(); closeModal(); showToast('Documento salvo na biblioteca.');
}
function generateLessonFromForm(event) {
  event.preventDefault();
  const title = $('#lessonTitle').value.trim();
  const subject = $('#lessonSubject').value.trim();
  const year = $('#lessonYear').value.trim();
  const duration = $('#lessonDuration').value;
  const level = $('#lessonLevel').value;
  const objectives = $('#lessonObjectives').value.trim();
  const resources = $('#lessonResources').value.trim();
  const prompt = `Crie um plano de aula completo, claro e aplicável em contexto escolar brasileiro.\nTema: ${title}\nDisciplina: ${subject}\nEtapa: ${year || 'não especificada'}\nDuração: ${duration}\nNível: ${level}\nObjetivos indicados pelo professor: ${objectives}\nRecursos / observações: ${resources || 'Não especificados.'}\n\nOrganize em: identificação; objetivos de aprendizagem; conhecimentos prévios; materiais; desenvolvimento passo a passo com tempo estimado; atividade de aprendizagem; avaliação formativa com critérios; adaptação e acessibilidade; atividade de continuidade. Não invente códigos da BNCC. Se mencionar habilidade curricular, descreva-a sem criar códigos não verificados.`;
  openAIComposer(`Plano de aula — ${title}`, prompt, { saveTitle: title, type: 'aula' });
}
function generateExam(kind = 'prova') {
  const subject = prompt('Disciplina da avaliação:', 'Matemática'); if (subject === null) return;
  const year = prompt('Turma / etapa:', 'Ensino Médio'); if (year === null) return;
  const topic = prompt('Conteúdo que será avaliado:', 'Função afim'); if (topic === null || !topic.trim()) return;
  const questions = prompt('Quantidade de questões:', '8'); if (questions === null) return;
  const title = kind === 'gabarito' ? `Gabarito — ${topic}` : kind === 'variant' ? `Versão B — ${topic}` : `Prova — ${topic}`;
  let task = `Elabore uma avaliação de ${subject} para ${year}, sobre ${topic}, com ${Math.max(1,Math.min(30,Number(questions)||8))} questões. Inclua identificação do estudante, orientações, distribuição de pontos até totalizar 10 pontos, variedade de dificuldade e contextualização. Faça enunciados completos, objetivos e sem ambiguidades.`;
  if (kind === 'gabarito') task += ' Apresente o gabarito comentado, com resolução passo a passo, conferindo os cálculos.';
  if (kind === 'variant') task += ' Esta é uma versão B equivalente a outra avaliação: mantenha habilidades e dificuldade comparáveis, mas altere valores, contextos e alternativas. Inclua gabarito separado ao final.';
  if (kind === 'prova') task += ' Separe a prova do gabarito. Ao final, inclua respostas esperadas e resolução detalhada em uma seção separada.';
  task += ' Revise a consistência matemática e não invente dados de referências externas.';
  openAIComposer(title, task, { saveTitle: title, type: 'prova' });
}
function assembleLocalReports(raw, classId, bimester) {
  const c = classById(classId);
  if (!c) throw new Error('A turma selecionada não foi encontrada.');
  let jsonText = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const first = jsonText.indexOf('{'); const last = jsonText.lastIndexOf('}');
  if (first >= 0 && last > first) jsonText = jsonText.slice(first, last + 1);
  let templates;
  try { templates = JSON.parse(jsonText); }
  catch { throw new Error('A IA não retornou os quatro modelos em JSON. Gere novamente ou revise o pedido.'); }
  const required = ['acima_meta','na_meta','em_desenvolvimento','sem_registros'];
  if (!required.every(k => typeof templates[k] === 'string' && templates[k].trim())) throw new Error('A resposta da IA não contém todos os modelos esperados.');
  const target = Number(state.settings.target) || 6;
  const lines = [`PARECERES PEDAGÓGICOS — ${c.name}`, `${c.subject || 'Disciplina'} · ${bimester}º bimestre`, `Meta configurada: ${target.toFixed(1).replace('.', ',')}/10`, '', 'Modelos genéricos gerados pela IA e associados aos estudantes localmente neste dispositivo.', ''];
  c.students.forEach((student, index) => {
    const avg = getStudentAverage(classId, student.id, bimester);
    const key = avg === null ? 'sem_registros' : avg >= target + 1 ? 'acima_meta' : avg >= target ? 'na_meta' : 'em_desenvolvimento';
    const label = ({ acima_meta: 'Acima da meta', na_meta: 'Na meta', em_desenvolvimento: 'Em desenvolvimento', sem_registros: 'Sem registros suficientes' })[key];
    lines.push(`${index + 1}. ${student.name} — ${label}${avg === null ? '' : ` (média registrada: ${avg.toFixed(1).replace('.', ',')})`}`);
    lines.push(templates[key].trim());
    lines.push('');
  });
  return lines.join('\n');
}

function generateReports() {
  const classId = $('#reportClass')?.value || state.classes[0]?.id;
  const c = classById(classId); if (!c) return showToast('Cadastre uma turma para gerar pareceres.');
  const bimester = $('#reportBimester')?.value || '1';
  const style = $('#reportStyle')?.selectedOptions?.[0]?.textContent || 'Descritivo e pedagógico';
  const prompt = buildClassReportPrompt(c, bimester, style, '');
  openAIComposer(`Pareceres — ${c.name} / ${bimester}º bimestre`, prompt, { saveTitle: `Pareceres — ${c.name} — ${bimester}º bimestre`, type: 'parecer', localReports: { classId, bimester } });
}
function testAI() {
  openAIComposer('Teste de conexão com Gemini', 'Responda somente: “Conexão com o assistente pedagógico funcionando.”', { saveTitle: 'Teste de conexão', type: 'material' });
}

function documentAsHtml(doc) {
  const content = esc(doc.content || '').replace(/\n/g, '<br>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>body{font-family:Arial,sans-serif;max-width:850px;margin:40px auto;line-height:1.6;color:#202820}h1{font-size:22px;border-bottom:2px solid #234b36;padding-bottom:10px}p{margin:0 0 10px}.meta{color:#777;font-size:12px;margin-bottom:24px}</style></head><body><h1>${esc(doc.title)}</h1><div class="meta">${esc(state.settings.teacher)} · ${esc(state.settings.school)} · ${formatDate((doc.createdAt||'').slice(0,10),{day:'2-digit',month:'long',year:'numeric'})}</div><div>${content}</div></body></html>`;
}
function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function downloadDoc(doc) {
  const html = documentAsHtml(doc);
  downloadBlob(`${(doc.title||'documento').replace(/[^a-z0-9-_ ]/gi,'').replace(/\s+/g,'_')}.doc`, new Blob(['\ufeff',html], {type:'application/msword;charset=utf-8'}));
}
function openDocument(docId) {
  const doc = state.documents.find(d=>d.id===docId) || state.lessons.find(d=>d.id===docId); if (!doc) return;
  openModal(doc.title || 'Documento', `<div class="output-box">${esc(doc.content || '')}</div>`, `<button class="btn" type="button" data-close-modal>Fechar</button><button class="btn btn-primary" type="button" data-action="download-document" data-id="${doc.id}">Baixar para Word</button>`, 'DOCUMENTO SALVO');
}
function exportBackup() {
  const copy = JSON.parse(JSON.stringify(state));
  copy.settings.apiKey = '';
  const payload = { app: 'Professor — Gestão Docente', version: 1, exportedAt: new Date().toISOString(), data: copy };
  downloadBlob(`backup_gestao_docente_${todayISO()}.json`, new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
  showToast('Backup exportado sem a chave da API.');
}
function importBackup() {
  const input = document.createElement('input'); input.type='file'; input.accept='.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0]; if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()); const incoming = parsed.data || parsed;
      if (!incoming || !Array.isArray(incoming.classes) || !incoming.settings) throw new Error('Formato de backup não reconhecido.');
      if (!confirm('Importar este backup substituirá os dados atuais neste navegador. Deseja continuar?')) return;
      const apiKey = state.settings.apiKey;
      state = { ...defaultState(), ...incoming, settings: { ...defaultState().settings, ...(incoming.settings||{}), apiKey: apiKey || '' } };
      persist(); render(); showToast('Backup importado com sucesso.');
    } catch (e) { showToast(e.message || 'Não foi possível importar o arquivo.'); }
  };
  input.click();
}
function clearData() {
  if (!confirm('Apagar turmas, estudantes, notas, chamadas, documentos e configurações deste navegador? Esta ação não pode ser desfeita.')) return;
  state = defaultState(); persist(); currentPage='today'; activeClassId=null; render(); showToast('Dados removidos deste navegador.');
}
function copyGrades(classId) {
  const c = classById(classId); if (!c) return;
  const assessments = state.assessments.filter(a=>a.classId===classId && String(a.bimester)===String(selectedBimester));
  const lines = [['Aluno', ...assessments.map(a=>a.title), 'Média'].join('\t')];
  c.students.forEach(s=>{
    const vals = assessments.map(a=>a.grades?.[s.id] ?? ''); const nums=vals.filter(v=>v!=='' ).map(Number);
    lines.push([s.name,...vals,nums.length?(nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(1):''].join('\t'));
  });
  const text = lines.join('\n');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(()=>showToast('Tabela copiada.')).catch(()=>showToast('Não foi possível copiar automaticamente.'));
  else showToast('Seu navegador não permite copiar automaticamente.');
}

// Delegação de eventos para todos os controles dinâmicos.
document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-page]');
  if (nav) { navTo(nav.dataset.page); return; }
  const actionEl = event.target.closest('[data-action]'); if (!actionEl) {
    if (event.target.closest('[data-close-modal]')) closeModal();
    return;
  }
  const { action, id, class: classId, tab, student, mark } = actionEl.dataset;
  switch (action) {
    case 'new-class': openClassForm(); break;
    case 'edit-class': openClassForm(id); break;
    case 'delete-class': { const c=classById(id); if(c && confirm(`Excluir a turma ${c.name} e todos os registros associados?`)) { state.classes=state.classes.filter(x=>x.id!==id); state.assessments=state.assessments.filter(x=>x.classId!==id); state.attendance=state.attendance.filter(x=>x.classId!==id); state.schedule=state.schedule.filter(x=>x.classId!==id); activeClassId=null; currentPage='classes'; persist(); render(); showToast('Turma e registros associados excluídos.'); } break; }
    case 'save-class': saveClass(id || null); break;
    case 'open-class': activeClassId=id; classTab='overview'; currentPage='classDetail'; render(); break;
    case 'class-tab': classTab=tab; attendanceDraft={}; render(); break;
    case 'new-student': openStudentForm(classId || activeClassId); break;
    case 'save-student': saveStudent(classId, id || null); break;
    case 'edit-student': openStudentForm(classId, id); break;
    case 'delete-student': {
      const c=classById(classId); const s=c?.students.find(x=>x.id===id); if(c && s && confirm(`Excluir ${s.name} desta turma? As notas e chamadas relacionadas também serão removidas.`)) {
        c.students=c.students.filter(x=>x.id!==id); state.assessments.forEach(a=>{delete a.grades[id]}); state.attendance.forEach(a=>{delete a.marks[id]}); persist(); render(); showToast('Estudante excluído.');
      } break;
    }
    case 'new-assessment': openAssessmentForm(classId || activeClassId); break;
    case 'save-assessment': saveAssessment(); break;
    case 'delete-assessment': if(confirm('Excluir esta avaliação e as notas lançadas?')) { state.assessments=state.assessments.filter(a=>a.id!==id); persist(); render(); showToast('Avaliação excluída.'); } break;
    case 'open-grade-assessment': activeClassId=classId; classTab='grades'; currentPage='classDetail'; render(); break;
    case 'save-attendance': saveAttendance(classId); break;
    case 'set-attendance': attendanceDraft[student]=mark; render(); break;
    case 'new-schedule': openScheduleForm(classId || activeClassId); break;
    case 'save-schedule': saveSchedule(); break;
    case 'delete-schedule': if(confirm('Remover este horário?')) { state.schedule=state.schedule.filter(s=>s.id!==id); persist(); render(); } break;
    case 'new-private': openPrivateForm(); break;
    case 'save-private': savePrivate(); break;
    case 'toggle-payment': { const p=state.privateStudents.find(p=>p.id===id); if(p){p.paid=!p.paid;persist();render();} break; }
    case 'delete-private': if(confirm('Excluir este cadastro de aula particular?')) {state.privateStudents=state.privateStudents.filter(p=>p.id!==id);persist();render();} break;
    case 'new-reminder': openReminderForm(); break;
    case 'save-reminder': saveReminder(); break;
    case 'done-reminder': {const r=state.reminders.find(r=>r.id===id);if(r){r.done=true;persist();render();showToast('Lembrete concluído.');}break;}
    case 'generate-exam': generateExam('prova'); break;
    case 'generate-answers': generateExam('gabarito'); break;
    case 'generate-variant': generateExam('variant'); break;
    case 'generate-reports': generateReports(); break;
    case 'run-ai': await runAI(); break;
    case 'save-ai-result': saveAIResult(); break;
    case 'test-ai': saveSettings(); testAI(); break;
    case 'open-document': openDocument(id); break;
    case 'download-document': {const d=state.documents.find(x=>x.id===id)||state.lessons.find(x=>x.id===id);if(d)downloadDoc(d);break;}
    case 'export-backup': exportBackup(); break;
    case 'import-backup': importBackup(); break;
    case 'clear-data': clearData(); break;
    case 'save-settings': saveSettings(); break;
    case 'copy-grade-table': copyGrades(classId); break;
    case 'teacher-mode': document.body.classList.toggle('teacher-mode'); showToast('Modo de exibição alternado.'); break;
  }
});

document.addEventListener('change', event => {
  const t=event.target;
  if (t.matches('[data-grade]')) { updateGrade(t); return; }
  if (t.matches('[data-bimester]')) { selectedBimester=t.value; render(); return; }
  if (t.matches('[data-attendance-date]')) { selectedAttendanceDate=t.value || todayISO(); attendanceDraft={}; render(); return; }
});
document.addEventListener('submit', event => {
  if (event.target.id === 'lessonForm') generateLessonFromForm(event);
});
$('#mobileMenu').addEventListener('click', () => { mobileMenuOpen=!mobileMenuOpen; $('#sidebar').classList.toggle('open',mobileMenuOpen); });
$('#teacherMode').addEventListener('click', () => { document.body.classList.toggle('teacher-mode'); showToast('Modo de exibição alternado.'); });

function saveSettings() {
  state.settings.teacher = $('#settingTeacher')?.value.trim() || 'Professor(a)';
  state.settings.school = $('#settingSchool')?.value.trim() || 'Minha escola';
  state.settings.target = Math.min(10,Math.max(0,Number($('#settingTarget')?.value)||6));
  state.settings.plannedAssessments = Math.min(12,Math.max(1,Number($('#settingAssessments')?.value)||3));
  state.settings.model = $('#settingModel')?.value.trim() || 'gemini-3.8-flash';
  state.settings.apiKey = $('#settingKey')?.value.trim() || '';
  state.settings.proxyUrl = $('#settingProxy')?.value.trim() || '';
  persist(); render(); showToast('Configurações salvas neste navegador.');
}

updateIdentity();
render();
