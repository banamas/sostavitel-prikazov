'use strict';
/* =====================================================================
   КУАМ · Составитель приказов — интерфейс: агент, форма, лист, журнал.
   ===================================================================== */

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- Иконки ---------- */
const svgI = p => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = {
  plus: svgI('<path d="M12 5v14M5 12h14"/>'),
  x: svgI('<path d="M18 6 6 18M6 6l12 12"/>'),
  download: svgI('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'),
  print: svgI('<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>'),
  copy: svgI('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  spark: svgI('<path d="M11 3l1.8 4.9L17.5 9.5l-4.7 1.7L11 16l-1.8-4.8L4.5 9.5l4.7-1.6z"/><path d="M18.5 14l.9 2.3 2.1.8-2.1.8-.9 2.3-.9-2.3-2.1-.8 2.1-.8z"/>'),
  clip: svgI('<path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>'),
  search: svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  trash: svgI('<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>'),
  gear: svgI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  check: svgI('<path d="M20 6 9 17l-5-5"/>'),
  alert: svgI('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  info: svgI('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>'),
  book: svgI('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  file: svgI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>'),
  send: svgI('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  list: svgI('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  globe: svgI('<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>')
};

let cur = null;                 // текущий приказ
let showCatalog = false, moreOpen = false, aiRemarks = null, pending = [], pendingText = '';
let drawT = 0, busyT = 0, view = 'journal';

/* ---------- Мелочи интерфейса ---------- */
function toast(msg, ms){
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  $('#toasts').appendChild(t);
  while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
  setTimeout(() => t.remove(), ms || 2800);
}
function confirmDlg(o){
  return new Promise(res => {
    const d = $('#dlgConfirm'), ok = $('#cfOk');
    $('#cfTitle').textContent = o.title; $('#cfText').textContent = o.text;
    ok.textContent = o.ok || 'Да'; ok.className = 'btn ' + (o.danger ? 'danger' : 'pri');
    d.returnValue = '';
    d.onclose = () => res(d.returnValue === 'ok');
    d.showModal();
  });
}
function setPath(o, seg, v){
  let x = o;
  for (let i = 0; i < seg.length - 1; i++) {
    if (x[seg[i]] == null) x[seg[i]] = /^\d+$/.test(seg[i + 1]) ? [] : {};
    x = x[seg[i]];
  }
  x[seg[seg.length - 1]] = v;
}

/* ---------- Приказ: создание, сохранение ---------- */
function defControl(t){ return t.control === 'stud' ? S.controlStud : t.control === 'self' ? 'оставляю за собой' : ''; }
function applyType(o, type){
  const prev = T[o.type], t = T[type];
  o.type = type;
  for (const f of t.fields) if ((o.fields[f.k] == null || o.fields[f.k] === '') && f.def != null) o.fields[f.k] = f.def;
  if (t.person) {
    if (!o.people.length) o.people.push({ fio: '' });
    for (const c of COLS[t.person]) if (c.def != null) o.people.forEach(p => { if (p[c.k] == null) p[c.k] = c.def; });
    o.people.forEach(p => { delete p.over; delete p.posOver; });
  }
  if (!prev || !o.basis.some(b => b.date || b.num)) o.basis = (t.basis || []).map(d => ({ doc: d, num: '', date: '' }));
  if (!prev || o.control === defControl(prev)) o.control = defControl(t);
  o.opts = {}; o.preamble = null; o.manual = null;
  if (t.derive) t.derive(o, '*');
}

/* ---------- Форма ---------- */
function fieldHtml(f, path, value){
  const id = 'f_' + path.replace(/\W/g, '_');
  const a = `id="${id}" data-b="${path}"${f.rr ? ' data-rr="1"' : ''}${f.derived ? ' data-derived="1"' : ''}`;
  const ph = f.ph ? ` placeholder="${esc(f.ph)}"` : '';
  value = value == null ? '' : String(value);
  let c;
  if (f.type === 'date') c = `<input type="date" ${a} value="${esc(value)}">`;
  else if (f.type === 'select') c = `<select ${a}>${f.def && f.req ? '' : '<option value=""></option>'}${f.options.map(x => `<option${x === value ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  else if (f.type === 'combo') c = `<input type="text" ${a} list="${id}_l" value="${esc(value)}"${ph}><datalist id="${id}_l">${f.options.map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>`;
  else if (f.type === 'textarea') c = `<textarea ${a} rows="2"${ph}>${esc(value)}</textarea>`;
  else if (f.type === 'number') c = `<input type="number" min="0" ${a} value="${esc(value)}"${ph}>`;
  else c = `<input type="text" ${a} value="${esc(value)}"${ph}${/program$/i.test(f.k) ? ' list="dlProg"' : /group$/i.test(f.k) ? ' list="dlGrp"' : ''}>`;
  return `<label class="fld" style="grid-column:span ${f.w || 6}"><span>${esc(f.label)}${f.req ? ' <i class="req">*</i>' : ''}</span>${c}</label>`;
}
function personHtml(o, i){
  const t = T[o.type], p = o.people[i], cols = COLS[t.person] || [], c = caseOf(o), pc = posCaseOf(o);
  const g = p.g || genderOf(p.fio);
  let h = `<div class="person" data-i="${i}"><div class="p-row">`;
  if (t.multi) h += `<span class="p-n">${i + 1}</span>`;
  h += `<label class="fld ac-wrap"><span>Фамилия, имя, отчество <i class="req">*</i>${regMark(p)}</span><input type="text" autocomplete="off"${t.cat === 'stud' && t.id !== 'enroll' ? ' data-ac="1"' : ''} data-b="people.${i}.fio" value="${esc(p.fio || '')}" placeholder="${t.cat === 'stud' && t.id !== 'enroll' ? 'начните вводить фамилию' : 'Иванов Иван Иванович'}"></label>`;
  if (c !== 'nom') h += `<div class="seg" title="Пол — нужен для склонения ФИО">` +
    `<button type="button" data-act="gender" data-i="${i}" data-g="m" class="${g === 'm' ? 'on' : ''}${p.g ? '' : ' auto'}">М</button>` +
    `<button type="button" data-act="gender" data-i="${i}" data-g="f" class="${g === 'f' ? 'on' : ''}${p.g ? '' : ' auto'}">Ж</button></div>`;
  if (t.multi && o.people.length > 1) h += `<button type="button" class="icon-btn" data-act="del-person" data-i="${i}" title="Убрать">${IC.x}</button>`;
  h += '</div>' + (p.sid ? '' : suggestHtml(p, i));
  if (c !== 'nom') {
    const ov = p.over && p.over[c];
    h += `<div class="hint-row"><span>в приказе:</span><input type="text" class="hint-in${ov ? ' ovr' : ''}" data-b="people.${i}.over" value="${esc(ov || declFio(p.fio || '', c, p.g || null))}" placeholder="—" title="Так ФИО будет стоять в тексте. Можно исправить вручную"></div>`;
  }
  if (cols.length) h += '<div class="grid">' + cols.map(col => fieldHtml(col, `people.${i}.${col.k}`, p[col.k])).join('') + '</div>';
  if (pc) {
    const ov = p.posOver && p.posOver[pc];
    h += `<div class="hint-row"><span>в приказе:</span><input type="text" class="hint-in${ov ? ' ovr' : ''}" data-b="people.${i}.posOver" value="${esc(ov || autoPos(p, pc))}" placeholder="—" title="Так должность будет стоять в тексте. Можно исправить вручную"></div>`;
  }
  return h + '</div>';
}
function refreshPerson(i, skip){
  const o = cur, p = o.people[i], box = $(`#formArea .person[data-i="${i}"]`);
  if (!p || !box) return;
  const c = caseOf(o), pc = posCaseOf(o), g = p.g || genderOf(p.fio);
  $$('.seg button', box).forEach(b => { b.classList.toggle('on', b.dataset.g === g); b.classList.toggle('auto', !p.g); });
  const h1 = $('[data-b$=".over"]', box);
  if (h1 && h1 !== skip) { const ov = p.over && p.over[c]; h1.value = ov || declFio(p.fio || '', c, p.g || null); h1.classList.toggle('ovr', !!ov); }
  const h2 = $('[data-b$=".posOver"]', box);
  if (h2 && h2 !== skip && pc) { const ov = p.posOver && p.posOver[pc]; h2.value = ov || autoPos(p, pc); h2.classList.toggle('ovr', !!ov); }
}

/* ---------- Проверка ---------- */

/* ---------- Лист ---------- */
const OK_TAGS = new Set(['P', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'BR', 'TABLE', 'TBODY', 'TR', 'TD', 'TH', 'UL', 'OL', 'LI']);
const OK_ATTR = new Set(['class', 'data-w', 'data-b', 'data-k', 'colspan', 'contenteditable']);
function cleanHtml(html){
  const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
  const walk = el => {
    for (const n of [...el.childNodes]) {
      if (n.nodeType === 1) {
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META|IMG|SVG|VIDEO|AUDIO|FORM|INPUT|BUTTON|TEXTAREA|SELECT)$/i.test(n.tagName)) { n.remove(); continue; }
        walk(n);
        if (!OK_TAGS.has(n.tagName)) { n.replaceWith(...n.childNodes); continue; }
        for (const a of [...n.attributes]) if (!OK_ATTR.has(a.name)) n.removeAttribute(a.name);
      } else if (n.nodeType !== 3) n.remove();
    }
  };
  const root = doc.body.firstChild;
  walk(root);
  return root.innerHTML;
}
const EXAMPLES = [
  ['Студент', 'Отчислить Иванова Ивана Ивановича, 2 курс, группа ИС-21, образовательная программа 6B06101 «Информационные системы», по собственному желанию с 10 ноября. Заявление от 5 ноября.'],
  ['Сотрудник', 'Предоставить трудовой отпуск доценту кафедры информатики Сериковой Айгуль Маратовне с 1 по 14 декабря, заявление от 20 ноября.'],
  ['Командировка', 'Направить в Астану с 20 по 22 ноября старшего преподавателя кафедры права Ахметова Данияра Кайратовича для участия в республиканской конференции.']
];
function applyWidths(root){ root.querySelectorAll('td[data-w]').forEach(td => { td.style.width = parseFloat(td.dataset.w) + '%'; }); }
function fitPage(){
  const sc = $('#scroll'), page = $('#page'), wrap = $('#wrap');
  if (!sc.clientWidth) return;
  const s = Math.min(1, Math.max(0.3, (sc.clientWidth - 48) / 794));
  page.style.transform = s < 1 ? `scale(${s})` : '';
  wrap.style.width = (794 * s) + 'px';
  wrap.style.height = (page.offsetHeight * s) + 'px';
}
function touch(){
  aiRemarks = null;
  clearTimeout(drawT);
  drawT = setTimeout(() => { drawDoc(); renderChecks(); save(); }, 140);
}
function renderAll(){ renderThread(); renderFiles(); renderForm(); drawDoc(); renderJCount(); }

function focusKey(key){
  if (!cur.type) return;
  if (view !== 'order') switchView('order');
  if (showCatalog) { showCatalog = false; renderForm(); }
  if (/^extra\./.test(key) && !cur.extra.length) { cur.extra.push(''); renderForm(); }
  const el = $(`#formArea [data-b="${key}"]`) || (/^extra\./.test(key) ? $('#formArea [data-b^="extra."]') : null);
  if (!el) return;
  for (let d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  setTimeout(() => { el.focus({ preventScroll: true }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }, 160);
}

/* ---------- Ввод в форме ---------- */
function syncDerived(skip){
  const o = cur;
  $$('#formArea [data-derived]').forEach(el => {
    if (el === skip || el === document.activeElement) return;
    const k = el.dataset.b.split('.')[1], v = o.fields[k] == null ? '' : String(o.fields[k]);
    if (el.value !== v) el.value = v;
  });
  const pre = $('#formArea [data-b="preamble"]');
  if (pre && pre !== document.activeElement && o.preamble == null) pre.value = effPreamble(o);
}
function onBind(el, committed){
  const o = cur;
  if (!o.type) return;
  const path = el.dataset.b, seg = path.split('.');
  const v = el.type === 'checkbox' ? el.checked : el.value;
  if (seg[0] === 'people') {
    const i = +seg[1], p = o.people[i];
    if (!p) return;
    if (seg[2] === 'over') {
      const c = caseOf(o), auto = declFio(p.fio || '', c, p.g || null);
      p.over = p.over || {};
      if (v.trim() && v.trim() !== auto) p.over[c] = v.trim(); else delete p.over[c];
      el.classList.toggle('ovr', !!p.over[c]);
      if (committed && !v.trim()) el.value = auto;
    } else if (seg[2] === 'posOver') {
      const pc = posCaseOf(o), auto = autoPos(p, pc);
      p.posOver = p.posOver || {};
      if (v.trim() && v.trim() !== auto) p.posOver[pc] = v.trim(); else delete p.posOver[pc];
      el.classList.toggle('ovr', !!p.posOver[pc]);
      if (committed && !v.trim()) el.value = auto;
    } else {
      p[seg[2]] = v;
      if (seg[2] === 'fio') { delete p.over; delete p.sid; const m = el.parentNode.querySelector('.rg'); if (m) m.remove(); }
      if (seg[2] === 'position' || seg[2] === 'department') delete p.posOver;
      refreshPerson(i, el);
    }
  } else if (path === 'preamble') {
    const t0 = T[o.type], def = t0.preamble ? t0.preamble(o) : '';
    o.preamble = v.trim() === def.trim() ? null : v;
  } else setPath(o, seg, v);
  const t = T[o.type];
  if (t.derive && seg[0] === 'fields') t.derive(o, path);
  syncDerived(el);
  if (committed && el.dataset.rr) renderForm();
  touch();
}

/* ---------- Действия ---------- */
async function onAct(act, el){
  const o = cur, t = T[o.type], i = el.dataset.i != null ? +el.dataset.i : -1;
  switch (act) {
    case 'pick-type': {
      applyType(o, el.dataset.type); showCatalog = false;
      renderAll(); save();
      if (pendingText && AI.ok) { const txt = pendingText; pendingText = ''; agentFill(txt); }
      else { pendingText = ''; const f = $('#formArea [data-b="people.0.fio"]') || $('#formArea [data-b^="fields."]'); if (f) f.focus(); }
      break;
    }
    case 'change-type': showCatalog = true; renderForm(); break;
    case 'cancel-catalog': showCatalog = false; renderForm(); break;
    case 'add-person': {
      const p = { fio: '' };
      for (const c of COLS[t.person]) if (c.def != null) p[c.k] = c.def;
      o.people.push(p); renderForm(); touch();
      const f = $(`#formArea [data-b="people.${o.people.length - 1}.fio"]`);
      if (f) f.focus();
      break;
    }
    case 'del-person': o.people.splice(i, 1); renderForm(); touch(); break;
    case 'gender': { const p = o.people[i]; p.g = p.g === el.dataset.g ? null : el.dataset.g; delete p.over; refreshPerson(i); touch(); break; }
    case 'add-basis': o.basis.push({ doc: '', num: '', date: '' }); renderForm(); { const f = $(`#formArea [data-b="basis.${o.basis.length - 1}.doc"]`); if (f) f.focus(); } break;
    case 'del-basis': o.basis.splice(i, 1); renderForm(); touch(); break;
    case 'add-extra': o.extra.push(''); renderForm(); { const f = $(`#formArea [data-b="extra.${o.extra.length - 1}"]`); if (f) f.focus(); } break;
    case 'del-extra': o.extra.splice(i, 1); renderForm(); touch(); break;
    case 'ai-extra': {
      const src = String(o.extra[i] || '').trim();
      if (!src) { toast('Сначала напишите поручение своими словами'); break; }
      if (!AI.ok) { toast('ИИ не подключён — обратитесь к администратору'); break; }
      const ta = $(`#formArea [data-b="extra.${i}"]`);
      try {
        const out = await aiRun('Формулирую пункт', () => aiClause(src, s => { if (ta) ta.value = s; }));
        if (out) { o.extra[i] = out; if (ta) ta.value = out; touch(); }
      } catch (e) { if (ta) ta.value = src; if (e.name !== 'AbortError') toast('Не получилось: ' + e.message, 5000); }
      break;
    }
    case 'ctl': { o.control = el.dataset.v; const f = $('#formArea [data-b="control"]'); if (f) f.value = o.control; touch(); break; }
    case 'reset-pre': o.preamble = null; renderForm(); touch(); break;
    case 'ai-check': {
      if (!AI.ok) break;
      try { aiRemarks = await aiRun('Проверяю текст', () => aiCheck(pageBodyText())); renderChecks(); }
      catch (e) { if (e.name !== 'AbortError') toast('Проверка не удалась: ' + e.message, 5000); }
      break;
    }
    case 'paste-list': openPaste(); break;
    case 'example': { const ta = $('#agentIn'); ta.value = EXAMPLES[+el.dataset.n][1]; ta.focus(); break; }
    case 'rebuild': {
      if (await confirmDlg({ title: 'Собрать документ заново?', text: 'Правки, внесённые прямо в текст приказа, будут потеряны. Документ соберётся из полей слева.', ok: 'Собрать заново' })) { o.manual = null; drawDoc(); renderChecks(); save(); }
      break;
    }
  }
}

/* ---------- Агент ---------- */
function say(r, t, extra){ cur.chat.push(Object.assign({ r, t }, extra || {})); if (cur.chat.length > 30) cur.chat.splice(0, cur.chat.length - 30); renderThread(); }
function renderThread(){
  const el = $('#thread');
  el.innerHTML = (cur.chat || []).slice(-12).map(m => `<div class="msg ${m.r === 'u' ? 'user' : 'agent'}${m.err ? ' err' : ''}">${esc(m.t)}` +
    (m.chips && m.chips.length ? '<div class="chips">' + m.chips.map(c => `<button type="button" class="chip" data-focus="${esc(c.k)}">${esc(c.label)}</button>`).join('') + '</div>' : '') + '</div>').join('');
  el.scrollTop = el.scrollHeight;
}
function renderFiles(){
  $('#files').innerHTML = pending.map((f, i) => `<span class="filechip">${IC.file}${esc(f.name)}<button type="button" data-unfile="${i}" title="Убрать">×</button></span>`).join('');
}
async function addFiles(list){
  for (const f of list) {
    try {
      let text;
      if (/\.docx$/i.test(f.name)) text = await readDocx(await f.arrayBuffer());
      else if (/\.(txt|md|csv)$/i.test(f.name)) text = await f.text();
      else { toast(`«${f.name}»: читаю только .docx и .txt. Скан или PDF перепечатайте текстом в поле агента.`, 6000); continue; }
      text = text.trim();
      if (!text) { toast(`В файле «${f.name}» нет текста`, 4000); continue; }
      if (text.length > 6000) { toast(`«${f.name}» длинный: агент прочитает первые 6000 знаков из ${text.length}`, 6000); text = text.slice(0, 6000); }
      pending.push({ name: f.name, text });
    } catch (e) { toast(`Не удалось прочитать «${f.name}»: ${e.message}`, 6000); }
  }
  renderFiles();
}
function agentErr(e){
  if (e && e.name === 'AbortError') { say('a', 'Остановлено.'); return; }
  say('a', 'Не получилось: ' + (e && e.message ? e.message : 'неизвестная ошибка') + '.', { err: true });
  aiPing();
}
async function agentSubmit(){
  const inp = $('#agentIn'), text = inp.value.trim();
  if ((!text && !pending.length) || AI.busy) return;
  const files = pending.splice(0);
  let full = text;
  for (const f of files) full += `\n\n[Приложенный документ «${f.name}»]\n${f.text}`;
  full = full.trim();
  say('u', (text || 'Заполни по приложенному документу') + (files.length ? '\n[' + files.map(f => f.name).join(', ') + ']' : ''));
  inp.value = ''; renderFiles();
  const o = cur;
  if (!o.type) {
    let type = detectType(full);
    if (!type && AI.ok) { try { type = await aiRun('Определяю вид приказа', () => aiClassify(full)); } catch (e) { return agentErr(e); } }
    if (!type) {
      pendingText = full;
      say('a', AI.ok ? 'Не понял, какой приказ нужен. Выберите вид ниже, и я заполню его по вашему описанию.'
        : 'Не смог определить вид приказа по словам, а ИИ сейчас не подключён. Выберите вид ниже.');
      SO.cat = true; renderForm(); return;
    }
    applyType(o, type); showCatalog = false;
  }
  await agentFill(full);
}
async function agentFill(full){
  const o = cur, t = T[o.type];
  // Даты, срок и дни считают правила: они видны сразу и не зависят от ИИ.
  let got = t.id === 'custom' ? [] : mergeExtract(o, {}, full);
  const notes = t.id === 'custom' ? [] : mergeExtract.notes;
  renderAll(); save();
  if (!AI.ok && !(await aiPing())) {
    say('a', `ИИ сейчас не подключён. ${got.length ? 'Даты заполнил, остальное' : 'Поля'} впишите сами, документ обновляется сразу.${notes.map(n => ' ' + n + '.').join('')}`);
    return;
  }
  try {
    if (t.id === 'custom') {
      const d = await aiRun('Составляю приказ', () => aiDraftCustom(full));
      if (String(d.title || '').trim()) { o.fields.title = String(d.title).trim().replace(/\.$/, '').replace(/^Об(?=\s+[^аеёиоуыэюя\s])/i, 'О'); got.push('заголовок'); }
      if (String(d.preamble || '').trim()) { o.preamble = String(d.preamble).trim(); got.push('вводная часть'); }
      const cl = (Array.isArray(d.clauses) ? d.clauses : []).map(x => String(x || '').trim().replace(/^\d+[.)]\s*/, '')).filter(Boolean);
      if (cl.length) { o.extra = cl; got.push(`${cl.length} ${plural(cl.length, 'пункт', 'пункта', 'пунктов')}`); }
    } else {
      got = [...new Set([...got, ...mergeExtract(o, await aiRun('Читаю и заполняю', () => aiExtract(full, o)), full)])];
    }
  } catch (e) { renderAll(); save(); return agentErr(e); }
  o.manual = null;
  await linkPeople(o);
  if (cur !== o) return;
  renderAll(); save();
  const miss = missing(o);
  let msg = got.length ? `Заполнил: ${got.join(', ')}.` : 'Новых сведений в тексте не нашёл.';
  msg += miss.length ? ` Осталось указать: ${miss.length}, список ниже.` : ' Обязательное заполнено, проверьте документ.';
  if (got.length) for (const n of new Set([...notes, ...(t.id === 'custom' ? [] : mergeExtract.notes)])) msg += ' ' + n + '.';
  say('a', msg);
}
function setBusy(label){
  const b = $('#busy');
  clearInterval(busyT);
  $('#agentGo').disabled = !!label;
  if (!label) { b.hidden = true; return; }
  b.hidden = false;
  const upd = () => { $('#busyText').textContent = `${label}… ${Math.round((Date.now() - AI.t0) / 1000)} с`; };
  upd(); busyT = setInterval(upd, 1000);
}
function renderAiPill(){
  const p = $('#aiPill');
  p.classList.toggle('ok', AI.ok); p.classList.toggle('off', !AI.ok);
  $('#aiText').textContent = AI.ok ? 'ИИ готов · ' + S.model : AI.reason === 'nomodel' ? 'ИИ: нет модели' : 'ИИ не подключён';
  p.title = AI.ok ? 'Локальная модель работает на этом компьютере' : 'Без ИИ приказы составляются по шаблонам вручную. Нажмите, чтобы проверить ещё раз';
  $('#kzBtn').hidden = !(AI.ok && aiStrong());
  if (!!$('[data-act="ai-check"]') !== (AI.ok && aiStrong())) renderChecks();
}

/* ---------- Выгрузка ---------- */
function pageBodyText(){
  const page = $('#page'), lines = [];
  let on = false;
  for (const el of page.children) {
    if (el.classList.contains('title')) on = true;
    if (el.matches('table.sign') || el.classList.contains('visa-h')) break;
    if (!on) continue;
    if (el.tagName === 'TABLE') { for (const r of el.rows) lines.push([...r.cells].map(c => c.innerText.replace(/\s+/g, ' ').trim()).join(' | ')); }
    else { const s = el.innerText.replace(/\s+/g, ' ').trim(); if (s) lines.push(s); }
  }
  return lines.length ? lines.join('\n') : htmlToText(page);
}
async function guardPh(action){
  const n = $$('#page .ph').length;
  if (!n) return true;
  return confirmDlg({ title: 'В приказе есть незаполненные места', text: `Жёлтым отмечено ${n} ${plural(n, 'место', 'места', 'мест')}. В файле они останутся в квадратных скобках. ${action} всё равно?`, ok: action });
}
function fileBase(o){
  const num = String(o.number || '').trim().replace(/[\\/:*?"<>|]/g, '-');
  return ('Приказ' + (num ? ' № ' + num : '') + (o.date ? ' от ' + dShort(o.date) : '') + ' — ' + T[o.type].name).slice(0, 110);
}
function copyText(){
  if (!cur.type) return;
  navigator.clipboard.writeText(htmlToText($('#page'))).then(() => toast('Текст приказа скопирован'), () => toast('Не удалось скопировать — выделите текст и нажмите Ctrl+C'));
}
async function translateKz(){
  if (!cur.type) return;
  if (!AI.ok) { toast('Для перевода нужен подключённый ИИ — обратитесь к администратору', 4500); return; }
  const src = pageBodyText(), out = $('#trOut');
  out.value = '';
  $('#dlgKz').showModal();
  try { out.value = await aiRun('Перевожу на казахский', () => aiTranslate(src, s => { out.value = s; out.scrollTop = out.scrollHeight; })); }
  catch (e) { if (e.name !== 'AbortError') out.value += (out.value ? '\n\n' : '') + '[Не получилось: ' + e.message + ']'; }
}
function kzDocx(){
  const lines = $('#trOut').value.split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return;
  const tmp = document.createElement('div');
  tmp.className = 'page';
  tmp.style.cssText = 'position:absolute;left:-9999px;top:0;transform:none';
  tmp.innerHTML = headerHtml(cur) + lines.map((l, i) => `<p class="${i === 0 ? 'title' : 'txt'}">${esc(l)}</p>`).join('') + signHtml(Object.assign({}, cur, { type: '' }));
  document.body.appendChild(tmp);
  const u8 = buildDocx(tmp);
  tmp.remove();
  saveBytes(u8, fileBase(cur) + ' (қаз, черновик).docx', DOCX_MIME);
}

/* ---------- Журнал ---------- */

/* ---------- Настройки ---------- */
/* ---------- Вставка списком ---------- */
function openPaste(){
  const t = T[cur.type], cols = ['ФИО', ...COLS[t.person].map(c => c.label.replace(/\s*\(.*\)/, ''))];
  $('#pasteHint').textContent = 'Каждый человек — с новой строки. Можно вставить столбцы прямо из Excel или разделить их точкой с запятой. Порядок: ' + cols.join(' → ') + '. Достаточно одного ФИО.';
  $('#pasteIn').value = '';
  const d = $('#dlgPaste');
  d.returnValue = '';
  d.onclose = () => { if (d.returnValue === 'ok') applyPaste(); };
  d.showModal();
}
async function applyPaste(){
  const o = cur, cols = COLS[T[o.type].person];
  let n = 0;
  for (let line of $('#pasteIn').value.split(/\r?\n/)) {
    line = line.trim().replace(/^\d+[.)]?\s+/, '');
    if (!line) continue;
    let parts = line.split(/\t|;/);
    if (parts.length === 1 && line.includes(',')) parts = line.split(',');
    parts = parts.map(s => s.trim());
    const fio = normFio(parts[0]);
    if (!fio) continue;
    const p = { fio };
    cols.forEach((c, j) => {
      let v = parts[j + 1] || '';
      if (c.type === 'select') v = v ? (c.options.find(x => x.toLowerCase() === v.toLowerCase()) || c.options.find(x => x.toLowerCase().includes(v.toLowerCase())) || '') : '';
      if (v) p[c.k] = v; else if (c.def != null) p[c.k] = c.def;
    });
    const e = o.people.findIndex(q => !String(q.fio || '').trim());
    if (e >= 0) o.people[e] = p; else o.people.push(p);
    n++;
  }
  if (!n) { toast('Не нашёл ни одного ФИО'); return; }
  await linkPeople(o);
  renderForm(); touch();
  toast(`Добавлено: ${n} чел.`);
}

/* ---------- Запуск ---------- */
