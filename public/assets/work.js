'use strict';
/* =====================================================================
   Составитель приказов — работа с сервером: вход, сохранение,
   согласование, журнал, реестр студентов, управление.
   ===================================================================== */

let S = { units: {}, sfx: {} };          // настройки университета, приходят с сервера
let ME = null;                           // кто вошёл
const STATUS = { draft: 'Черновик', review: 'На согласовании', signed: 'Подписан' };
const ST_NAME = { active: 'обучается', leave: 'академический отпуск', expelled: 'отчислен', graduated: 'выпущен' };
const ROLE = { editor: 'Сотрудник', office: 'Канцелярия', admin: 'Администратор' };
const val = id => $('#' + id).value.trim();
const when = ts => { const d = new Date(ts); return isNaN(d) ? '' : `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

/* ---------- Запросы ---------- */
async function api(method, path, body, raw) {
  let r;
  try { r = await fetch('/api/' + path, { method, headers: raw ? { 'Content-Type': 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}, body: raw || (body ? JSON.stringify(body) : undefined) }); }
  catch (e) { const x = new Error('нет связи с сервером'); x.offline = true; throw x; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = Object.assign(new Error(j.error || 'ошибка ' + r.status), j, { status: r.status });
    if (r.status === 401 && ME) { ME = null; showGate('login', 'Сеанс закончился. Войдите ещё раз — несохранённое на экране останется.'); }
    if (j.mustChange) askPassword(true);
    throw e;
  }
  return j;
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(cap(e.message), 5500); } };
function dlg(id, onOk) {
  const d = $('#' + id);
  d.returnValue = '';
  d.onclose = () => { if (d.returnValue === 'ok' && onOk) onOk(); };
  d.showModal();
  return d;
}
/* Окно с проверкой: закрывается, только если действие удалось. */
function dlgForm(id, onOk) {
  const d = $('#' + id), f = $('form', d), err = $('.dlg-err', d);
  if (err) err.textContent = '';
  f.onsubmit = async e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    const b = e.submitter; if (b) b.disabled = true;
    try { await onOk(); d.close('ok'); } catch (x) { if (err) err.textContent = cap(x.message); else toast(cap(x.message), 5000); }
    finally { if (b) b.disabled = false; }
  };
  if (!d.open) d.showModal();
  return d;
}

/* ---------- Вход ---------- */
function showGate(kind, note) {
  $('#gate').hidden = !kind; $('#gLogin').hidden = kind !== 'login'; $('#gSetup').hidden = kind !== 'setup'; $('#gRemote').hidden = kind !== 'remote';
  $('#gNote').textContent = note || '';
  if (kind === 'login') setTimeout(() => $('#l_login').focus(), 50);
}
async function start() {
  const st = await api('GET', 'state');
  if (st.setup) return showGate(st.local ? 'setup' : 'remote');
  if (!st.user) return showGate('login');
  const same = ME === null && cur && cur.type && dirty;             // вернулись после истёкшего сеанса
  ME = st.user; S = st.settings; showGate('');
  $('#passBtn').title = $('#logout').title = ME.name;
  $('#meName').textContent = ME.name; $('#meRole').textContent = ROLE[ME.role];
  if (ME.mustChange) return askPassword(true);
  const stud = ME.role !== 'editor' || ME.sections.includes('stud');
  $('.tab[data-view="students"]').hidden = !stud; $('.tab[data-view="admin"]').hidden = ME.role !== 'admin';
  $('#newBtn').hidden = !ME.sections.length;
  await loadFacets(); aiPing();
  if (same) { renderAll(); flush(); return; }
  cur = newOrder(); renderAll(); switchView('journal');
}
function askPassword(forced) {
  $('#pw_note').textContent = forced ? 'Вам выдали временный пароль. Придумайте свой — его не узнает даже администратор.' : '';
  for (const id of ['pw_old', 'pw_new', 'pw_new2']) $('#' + id).value = '';
  $('#pw_cancel').hidden = !!forced;
  const d = dlgForm('dlgPass', async () => {
    if ($('#pw_new').value !== $('#pw_new2').value) throw new Error('новые пароли не совпадают');
    await api('POST', 'password', { old: $('#pw_old').value, password: $('#pw_new').value });
    toast('Пароль изменён');
    if (forced) { ME.mustChange = false; start(); }
  });
  d.oncancel = e => { if (forced) e.preventDefault(); };
}

/* ---------- Приказ: создание и сохранение ---------- */
function newOrder() {
  return { id: '', rev: 0, status: 'draft', type: '', number: '', date: isoToday(), fields: {}, people: [], basis: [], opts: {}, extra: [], control: '', preamble: null,
    signerPos: '', signerName: '', manual: null, ref: null, srv: [], can: { edit: true }, chat: [] };
}
const locked = o => !!o.type && !(o.status === 'draft' && o.can && o.can.edit);
function isBlank(o) {
  if (!o.type) return true;
  if ((o.extra || []).some(x => String(x || '').trim()) || o.manual != null || (o.ref && o.ref.id)) return false;
  if ((o.people || []).some(p => String(p.fio || '').trim())) return false;
  return !T[o.type].fields.some(f => fv(o, f.k) && fv(o, f.k) !== String(f.def == null ? '' : f.def));
}
let saveT = 0, saving = null, dirty = false, saveState = '';
function setSave(s) { saveState = s; renderState(); }
function save() {
  if (!cur || !cur.type || locked(cur) || (!cur.id && isBlank(cur))) return;
  dirty = true; setSave('сохраняю…');
  clearTimeout(saveT); saveT = setTimeout(flush, 700);
}
function orderBody(o) {
  const data = {};
  for (const k of ['fields', 'people', 'basis', 'opts', 'extra', 'control', 'preamble', 'signerPos', 'signerName', 'visasOn', 'manual', 'daysManual', 'ref']) if (o[k] !== undefined) data[k] = o[k];
  return { rev: o.rev, type: o.type, date: o.date, data };
}
/* Возвращает true, если всё сохранено. */
async function flush() {
  clearTimeout(saveT);
  if (saving) await saving;
  if (!dirty) return true;
  const o = cur; dirty = false;
  let ok = false;
  saving = (async () => {
    try {
      const j = await api(o.id ? 'PUT' : 'POST', o.id ? 'orders/' + o.id : 'orders', orderBody(o));
      for (const k of ['id', 'rev', 'status', 'cat', 'can', 'srv', 'author']) o[k] = j[k];
      ok = true;
      if (cur === o) { if (!dirty) setSave('сохранено'); renderChecks(); renderStatusCard(); }
    } catch (e) {
      if (e.stale) {
        toast(cap(e.message) + '. Открываю свежую версию.', 6000);
        if (cur === o) { cur = Object.assign(newOrder(), await api('GET', 'orders/' + o.id)); renderAll(); setSave(''); }
      } else {
        dirty = true;
        if (cur === o) setSave('не сохранено: ' + e.message);
        if (e.offline) saveT = setTimeout(flush, 5000);
      }
    }
  })();
  await saving; saving = null;
  return dirty && ok ? flush() : ok;
}
async function leave() {
  if (!dirty || await flush()) return true;
  if (!dirty) return true;
  if (!(await confirmDlg({ title: 'Приказ не сохранён', text: 'Последние изменения не удалось сохранить на сервере. Уйти и потерять их?', ok: 'Уйти', danger: true }))) return false;
  dirty = false; return true;
}
async function openOrder(o) {
  if (!(await leave())) return false;
  cur = o; SO = {}; showCatalog = false; aiRemarks = null; pending = []; pendingText = ''; saveState = o.id ? 'сохранено' : '';
  renderAll(); await switchView('order');
  $('#work').scrollTop = 0; $('#scroll').scrollTop = 0;
  return true;
}
const openById = guard(async id => openOrder(Object.assign(newOrder(), await api('GET', 'orders/' + id))));

/* ---------- Согласование ---------- */
async function act(path, body) {
  const j = await api('POST', `orders/${cur.id}/${path}`, body || {});
  const o = Object.assign(newOrder(), j.order || j, { chat: cur.chat });
  cur = o; dirty = false; saveState = 'сохранено'; renderAll();
  return j;
}
const W = {
  submit: guard(async () => {
    if (!(await flush())) throw new Error('сначала нужно сохранить приказ, а сервер недоступен');
    if (!cur.id) throw new Error('приказ пустой');
    const miss = missing(cur);
    if (miss.length) { toast('Не заполнено: ' + miss.slice(0, 3).map(m => m.label).join(', '), 4500); return focusKey(miss[0].k); }
    if ($('#page .ph')) throw new Error('в тексте остались жёлтые незаполненные места');
    const errs = (cur.srv || []).filter(c => c.lv === 'err');
    if (errs.length && !(await confirmDlg({ title: 'Есть противоречия с реестром', text: errs.slice(0, 5).map(c => c.text).join('. ') + '. Всё равно отправить?', ok: 'Отправить' }))) return;
    await act('submit'); toast('Отправлено на согласование. Приказ появился у канцелярии');
  }),
  recall: guard(async () => { await act('recall'); toast('Приказ снова черновик, его можно править'); }),
  back: () => { $('#rt_text').value = ''; dlgForm('dlgReturn', async () => { await act('return', { comment: val('rt_text') }); toast('Возвращён на доработку'); }); },
  sign: guard(async () => {
    const o = cur;
    $('#sg_date').value = o.date || isoToday();
    const sug = async () => { $('#sg_num').value = (await api('GET', `next-number?cat=${o.cat}&date=${$('#sg_date').value}`)).number; };
    await sug();
    $('#sg_date').onchange = guard(sug);
    const errs = (o.srv || []).filter(c => c.lv === 'err');
    $('#sg_warn').textContent = errs.length ? 'Противоречия с реестром: ' + errs.slice(0, 4).map(c => c.text).join('; ') : '';
    dlgForm('dlgSign', async () => {
      const number = val('sg_num').replace(/^№\s*/, ''), date = val('sg_date');
      if (!number || !date) throw new Error('укажите номер и дату');
      const box = document.createElement('div');
      box.innerHTML = o.manual != null ? cleanHtml(o.manual) : docHtml(Object.assign({}, o, { number, date }));
      const put = (c, v) => { const el = box.querySelector(c); if (el) el.textContent = v; };
      put('.h-num', number); put('.h-dru', dLong(date)); put('.h-dkz', dKz(date));
      if (box.querySelector('.ph')) throw new Error('в тексте остались незаполненные места, верните приказ на доработку');
      const e = (await act('sign', { rev: o.rev, number, date, html: box.innerHTML })).effects;
      const notes = [...(e.skipped.length ? [`нет в реестре: ${e.skipped.slice(0, 3).join(', ')}${e.skipped.length > 3 ? '…' : ''}`] : []), ...e.notes];
      toast(`Приказ № ${number} зарегистрирован` + (e.done ? `, карточек обновлено: ${e.done}` : '') + (notes.length ? '. ' + notes.join('; ') : ''), notes.length ? 9000 : 4000);
      loadFacets();
    });
  }),
  del: guard(async () => {
    if (!(await confirmDlg({ title: 'Удалить черновик?', text: 'Восстановить его будет нельзя.', ok: 'Удалить', danger: true }))) return;
    if (saving) await saving;
    dirty = false; clearTimeout(saveT);
    if (cur.id) await api('DELETE', 'orders/' + cur.id);
    cur = newOrder(); renderAll(); switchView('journal'); toast('Черновик удалён');
  }),
  copy: guard(async () => {
    const o = cur, c = newOrder(), b = JSON.parse(JSON.stringify(orderBody(o)));
    Object.assign(c, b.data, { type: o.type, manual: null, ref: null });
    for (const x of c.basis) { x.num = ''; x.date = ''; }
    if (await openOrder(c)) { save(); toast('Создана копия. Проверьте даты и людей'); }
  }),
  amend: () => fix('amend_order'),
  cancel: () => fix('cancel_order'),
  scan: () => $('#scanIn').click(),
  history: guard(async () => {
    const h = await api('GET', `orders/${cur.id}/history`);
    $('#hsBody').innerHTML = h.map(x => `<div class="hs"><span>${esc(when(x.ts))}</span><b>${esc(x.action)}</b> ${esc(x.who)}${x.info ? `<div>${esc(x.info)}</div>` : ''}</div>`).join('') || '<p>Записей нет</p>';
    $('#hsTitle').textContent = 'История приказа'; dlg('dlgHistory');
  }),
  open: el => openById(el.dataset.id)
};
async function fix(type) {
  const src = cur, o = newOrder();
  applyType(o, type);
  Object.assign(o.fields, { refNum: src.number, refDate: src.date, refTitle: phPlain(src.title || '') });
  o.ref = { id: src.id, cat: src.cat };
  if (await openOrder(o)) { save(); focusKey(type === 'amend_order' ? 'fields.item' : 'fields.reason'); }
}
async function sendScan(f) {
  cur = Object.assign(newOrder(), await api('PUT', `orders/${cur.id}/scan?name=${encodeURIComponent(f.name)}`, null, f));
  renderAll(); toast('Скан приложен');
}

/* Слева — что с приказом, справа над листом — одно следующее действие. Остальное в «Ещё». */
function statusHtml(o) {
  let h = `<div class="st-row"><span class="st ${o.annulledBy ? 'annul' : o.status}">${o.annulledBy ? 'Отменён' : STATUS[o.status]}</span>` +
    (o.status === 'signed' ? `<b>№ ${esc(o.number)} от ${dShort(o.date)}</b>` : '') + (o.author ? `<span class="note">${esc(o.author)}</span>` : '') + '</div>';
  if (o.comment) h += `<div class="msg err"><b>Вернули на доработку:</b> ${esc(o.comment)}</div>`;
  if (o.annulledBy) h += `<div class="msg warn">Отменён другим приказом. <button type="button" class="link" data-w="open" data-id="${esc(o.annulledBy)}">Открыть</button></div>`;
  if (o.scan) h += `<p style="margin-top:10px"><a href="/api/orders/${esc(o.id)}/scan" target="_blank" rel="noopener">Открыть скан с подписью</a></p>`;
  return h;
}
function renderActs(o) {
  const c = o.can || {}, b = (w, text, cls) => `<button type="button" class="btn ${cls || ''}" data-w="${w}">${text}</button>`, on = !!o.type;
  $('#actMain').innerHTML = !on ? '' : (o.status === 'draft' && c.submit !== false && !locked(o) ? b('submit', 'На согласование', 'pri') : '') + (c.decide ? b('back', 'Вернуть') + b('sign', 'Зарегистрировать', 'pri') : '') +
    (c.recall ? b('recall', 'Отозвать') : '') + (c.scan && !o.scan ? b('scan', 'Приложить скан', 'pri') : '');
  $('#actMore').innerHTML = !on ? '' : (o.id && ME && ME.sections.length && T[o.type].cat !== 'corr' ? b('copy', 'Создать похожий') : '') + (c.scan && o.scan ? b('scan', 'Заменить скан') : '') +
    (c.fix && !o.annulledBy ? b('amend', 'Изменить другим приказом') + b('cancel', 'Отменить другим приказом', 'danger') : '') + (o.id ? b('history', 'История') : '') + (o.status === 'draft' && o.id && c.del ? b('del', 'Удалить черновик', 'danger') : '');
}
function renderStatusCard() { const el = $('#statusCard'); if (el) el.innerHTML = statusHtml(cur); renderActs(cur); }

/* ---------- Форма ---------- */
function regMark(p) { return p.sid ? '<em class="rg">из реестра</em>' : ''; }
const myCats = () => CATS.filter(c => c.id === 'corr' ? ME.sections.length : ME.sections.includes(c.id));
let SO = {};                              // какие разделы формы раскрыл человек
const sec = (k, title, html, open) => `<details class="det" data-fs="${k}"${(SO[k] ?? open) ? ' open' : ''}><summary>${title}</summary><div>${html}</div></details>`;
function catalogHtml() {
  return myCats().map(c => `<h3 class="cat-t">${esc(c.name)}</h3><div class="type-grid">` + TYPES.filter(t => t.cat === c.id).map(t => `<button type="button" class="type-btn" data-act="pick-type" data-type="${t.id}">${esc(t.name)}</button>`).join('') + '</div>').join('');
}
function peopleCard(o, t) {
  const ps = personsOf(o), fromReg = t.cat === 'stud' && t.id !== 'enroll';
  const ttl = t.person === 'comm' ? 'Состав комиссии' : t.cat === 'stud' ? (t.multi ? 'Обучающиеся' : 'Обучающийся') : (t.multi ? 'Работники' : 'Работник');
  let h = t.personNote ? `<div class="note" style="margin-bottom:10px">${esc(t.personNote)}</div>` : '';
  if (ps.length > 8) {
    h += '<div class="plist">' + ps.map((p, i) => `<div class="pl" data-i="${i}"><span class="n">${i + 1}</span><span class="f">${esc(p.fio || '— нет ФИО —')}<small>${esc([p.course && p.course + ' курс', p.group, p.position, p.sid ? 'из реестра' : ''].filter(Boolean).join(' · '))}</small></span>` +
      `<button type="button" class="icon-btn" data-act="del-person" data-i="${i}" title="Убрать">${IC.x}</button></div>`).join('') + '</div>' +
      '<div class="note">Длинный список показан сжато. Чтобы исправить человека, уберите его и добавьте заново.</div>';
  } else h += ps.map((p, i) => personHtml(o, i)).join('');
  const lk = (a, text) => `<button type="button" class="link" ${a}>${text}</button>`;
  if (t.multi) h += '<div class="alt">' + (fromReg ? lk('data-w="pickReg"', 'Выбрать из реестра') : '') + (ps.length > 8 ? '' : lk('data-act="add-person"', 'Добавить ещё')) + lk('data-act="paste-list"', 'Вставить списком') + '</div>';
  return sec('people', `${ttl}${t.multi ? ` <span class="mut">${ps.filter(p => p.fio).length || ''}</span>` : ''}`, h, true);
}
function renderForm() {
  const o = cur, A = $('#formArea'), H = $('#orderHead'), t = T[o.type], ag = $('#agentIn');
  const bk = '<button type="button" class="back tab" data-view="journal">← Приказы</button>';
  $('#viewOrder').classList.toggle('start', !t); $('#agentCard').hidden = locked(o); renderActs(o);
  $('#agentGo').textContent = t ? 'Дополнить' : 'Составить'; ag.placeholder = t ? 'Что добавить или изменить?' : 'Например: отчислить Иванова Ивана с 10 ноября по собственному желанию';
  if (!t) {
    aiWarm(); H.innerHTML = `${bk}<h1>Какой приказ подготовить?</h1>`;
    A.innerHTML = `<div class="ex"><span class="mut">Примеры:</span> ${EXAMPLES.map((e, i) => `<button type="button" class="link" data-act="example" data-n="${i}">${esc(e[0].toLowerCase())}</button>`).join('')}</div>` + sec('cat', 'Выбрать вид из списка', catalogHtml(), false);
    return;
  }
  H.innerHTML = `${bk}<h1>${esc(t.name)}</h1>${locked(o) || t.cat === 'corr' || showCatalog ? '' : '<button type="button" class="link" data-act="change-type">Другой вид приказа</button>'}<div id="statusCard">${statusHtml(o)}</div>`;
  if (showCatalog) { A.innerHTML = '<div style="margin-top:20px"><button type="button" class="link" data-act="cancel-catalog">Оставить как есть</button></div>' + catalogHtml(); return; }
  if (locked(o)) { A.innerHTML = o.status === 'review' ? '<div id="checksCard"></div>' : ''; renderChecks(); return; }
  let h = '<div id="checksCard"></div>';
  if (t.cat === 'corr' && !(o.ref && o.ref.id)) h += `<label class="fld full" style="margin-bottom:20px"><span>К какому разделу относится исходный приказ <i class="req">*</i></span><select id="refCat">${CATS.filter(c => ME.sections.includes(c.id)).map(c => `<option value="${c.id}"${catOf(o) === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select><div class="note">Если приказ есть в журнале, откройте его там и выберите «Ещё», «Отменить другим приказом»: тогда обновятся и карточки студентов.</div></label>`;
  if (t.person) h += peopleCard(o, t);
  const fs = t.fields.filter(f => !f.show || f.show(o)), nx = o.extra.filter(x => String(x || '').trim()).length;
  if (fs.length) h += sec('fields', t.id === 'custom' ? 'О чём приказ' : 'Условия', `<div class="grid">${fs.map(f => fieldHtml(f, 'fields.' + f.k, o.fields[f.k])).join('')}</div>`, true);
  h += sec('basis', 'Основание', `<datalist id="docsList">${(t.docs || []).map(x => `<option value="${esc(x)}"></option>`).join('')}</datalist>` +
    o.basis.map((b, i) => `<div class="b-row"><input type="text" list="docsList" data-b="basis.${i}.doc" value="${esc(b.doc)}" placeholder="документ" aria-label="Документ"><input type="text" data-b="basis.${i}.num" value="${esc(b.num)}" placeholder="№" aria-label="Номер документа">` +
      `<input type="date" data-b="basis.${i}.date" value="${esc(b.date)}" aria-label="Дата документа"><button type="button" class="icon-btn" data-act="del-basis" data-i="${i}" title="Убрать" aria-label="Убрать документ">${IC.x}</button></div>`).join('') +
    '<div class="alt"><button type="button" class="link" data-act="add-basis">Добавить документ</button></div>', true);
  h += sec('extra', `${t.id === 'custom' ? 'Пункты приказа' : 'Поручения и контроль'}${nx ? ` <span class="mut">${nx}</span>` : ''}`,
    (t.opts || []).filter(op => !op.show || op.show(o)).map(op => `<label class="opt"><input type="checkbox" data-b="opts.${op.k}"${(o.opts[op.k] != null ? o.opts[op.k] : !!op.def) ? ' checked' : ''}><span>${esc(op.label)}</span></label>`).join('') +
    o.extra.map((x, i) => `<div class="x-row"><textarea data-b="extra.${i}" rows="2" placeholder="Напишите поручение своими словами" aria-label="Пункт ${i + 1}">${esc(x)}</textarea><div class="alt"><button type="button" class="link" data-act="ai-extra" data-i="${i}">Переписать официально</button><button type="button" class="link" data-act="del-extra" data-i="${i}">Убрать</button></div></div>`).join('') +
    `<div class="alt"><button type="button" class="link" data-act="add-extra">Добавить пункт</button></div>` +
    `<div class="fld" style="margin-top:18px"><span>Контроль за исполнением возложить на</span><input type="text" data-b="control" value="${esc(o.control)}" placeholder="пункт о контроле не нужен"><div class="alt" style="margin-top:4px">` +
    [...new Set([S.controlStud, 'оставляю за собой'].filter(Boolean))].map(v => `<button type="button" class="link" data-act="ctl" data-v="${esc(v)}">${esc(v)}</button>`).join('') + '<button type="button" class="link" data-act="ctl" data-v="">без контроля</button></div></div>', t.id === 'custom');
  h += sec('more', 'Дата, вводная часть, подпись', `<div class="grid"><label class="fld"><span>Дата приказа</span><input type="date" data-b="date" value="${esc(o.date)}"></label><div class="fld"><span>Номер</span><div class="note" style="margin-top:8px">присвоит канцелярия</div></div>` +
    `<div class="fld full"><span>Вводная часть, до слова «ПРИКАЗЫВАЮ»</span><textarea data-b="preamble" rows="3" placeholder="без вводной части">${esc(effPreamble(o))}</textarea>${o.preamble != null ? '<div><button type="button" class="link" data-act="reset-pre">Вернуть стандартную</button></div>' : ''}</div>` +
    `<label class="fld"><span>Подписывает (должность)</span><input type="text" data-b="signerPos" value="${esc(o.signerPos)}" placeholder="${esc(S.signerPos)}"></label><label class="fld"><span>И.О. Фамилия</span><input type="text" data-b="signerName" value="${esc(o.signerName)}" placeholder="${esc(S.signerName || 'А.Б. Фамилия')}"></label></div>` +
    (String(S.visas || '').trim() ? `<label class="opt" style="margin-top:8px"><input type="checkbox" data-b="visasOn"${o.visasOn === false ? '' : ' checked'}><span>Добавить лист согласования</span></label>` : ''), false);
  A.innerHTML = h;
  renderChecks();
}

/* ---------- Проверка ---------- */
function computeChecks(o) {
  const t = T[o.type], out = [], miss = missing(o);
  for (const m of miss.slice(0, 10)) out.push({ lv: 'warn', text: 'Не заполнено: ' + (/^[А-ЯЁ]{2}/.test(m.label) ? m.label : m.label[0].toLowerCase() + m.label.slice(1)), k: m.k });
  if (miss.length > 10) out.push({ lv: 'warn', text: `и ещё ${miss.length - 10} незаполненных мест` });
  for (const [a, b] of [['from', 'to'], ['periodFrom', 'periodTo']]) if (fv(o, a) && fv(o, b) && fv(o, b) < fv(o, a)) out.push({ lv: 'err', text: 'Дата окончания раньше даты начала', k: 'fields.' + b });
  if (fv(o, 'days') && fv(o, 'from') && fv(o, 'to')) { const n = daysIncl(fv(o, 'from'), fv(o, 'to')); if (n && n !== +fv(o, 'days')) out.push({ lv: 'warn', text: `По датам выходит ${calDays(n)}, а указано ${fv(o, 'days')}`, k: 'fields.days' }); }
  const old = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  for (const f of t.fields) if (f.type === 'date' && !f.noAi && !/^period/.test(f.k) && fv(o, f.k) && fv(o, f.k) < old) out.push({ lv: 'warn', text: `Дата ${dShort(fv(o, f.k))} давно прошла. Проверьте год`, k: 'fields.' + f.k });
  if (t.person === 'comm' && personsOf(o).some(p => p.fio) && !personsOf(o).some(p => p.role === 'председатель')) out.push({ lv: 'warn', text: 'В комиссии не назначен председатель', k: 'people.0.fio' });
  const c = caseOf(o), seen = new Set(), ps = personsOf(o);
  ps.forEach((p, i) => {
    const fio = String(p.fio || '').trim();
    if (!fio) return;
    if (c !== 'nom' && ps.length <= 8 && !p.g && !genderOf(fio) && !(p.over && p.over[c])) out.push({ lv: 'warn', text: `Не удалось определить пол (${fioShort(fio)}), поэтому ФИО не просклонялись. Нажмите М или Ж`, k: `people.${i}.fio` });
    if (t.person !== 'comm' && /\./.test(fio)) out.push({ lv: 'warn', text: `Впишите ФИО полностью: ${fio}`, k: `people.${i}.fio` });
    const key = p.sid || fio.toLowerCase().replace(/\s+/g, ' ') + '|' + (p.group || '');
    if (seen.has(key)) out.push({ lv: 'err', text: `${fioShort(fio)} указан(а) дважды`, k: `people.${i}.fio` });
    seen.add(key);
  });
  if (!(String(o.signerName || '').trim() || S.signerName)) out.push({ lv: 'warn', text: 'Не указаны инициалы и фамилия подписанта', k: 'signerName' });
  for (const b of (o.basis || [])) if (b.date && o.date && b.date > o.date) out.push({ lv: 'warn', text: `Документ-основание датирован позже приказа (${dShort(b.date)})` });
  if (o.type === 'dismiss' && fv(o, 'ground') === 'по инициативе работодателя') out.push({ lv: 'warn', text: 'Укажите в норме конкретный подпункт пункта 1 статьи 52 Трудового кодекса', k: 'fields.legal' });
  out.push(...(o.srv || []));
  if (!out.some(x => x.lv !== 'info')) out.push({ lv: 'ok', text: 'Обязательные сведения заполнены' });
  const defs = t.fields.filter(f => f.def != null && fv(o, f.k) === String(f.def) && (!f.show || f.show(o))).map(f => `${f.label.replace(/\s*\(.*\)/, '').toLowerCase()} — ${f.def}`);
  if (defs.length) out.push({ lv: 'info', text: 'Стоит значение по умолчанию, проверьте: ' + defs.join('; ') });
  if (t.legalNote) out.push({ lv: 'info', text: 'Ссылки на статьи Трудового кодекса сверьте с действующей редакцией' });
  return out;
}
function renderChecks() {
  const el = $('#checksCard');
  if (!el || !cur.type) return;
  const ic = { err: IC.alert, warn: IC.alert, info: IC.info, ok: IC.check }, list = cur.status === 'draft' ? computeChecks(cur) : (cur.srv || []);
  const line = c => `<div class="chk ${c.lv}"${c.k ? ` data-focus="${esc(c.k)}"` : ''}>${ic[c.lv]}<span>${esc(c.text)}</span></div>`, need = list.filter(c => c.k && /^Не заполнено: /.test(c.text)), top = list.filter(c => c.lv !== 'info' && !need.includes(c)), info = list.filter(c => c.lv === 'info');
  el.innerHTML = (need.length ? `<p class="need">Осталось заполнить: ${need.map(c => `<button type="button" class="link" data-focus="${esc(c.k)}">${esc(c.text.slice(14))}</button>`).join(', ')}</p>` : '') + (top.map(line).join('') || (need.length ? ' ' : '') || `<div class="chk ok">${IC.check}<span>Противоречий с реестром нет</span></div>`) + info.map(line).join('') +
    (aiRemarks || []).map(r => `<div class="chk ai">${IC.spark}<span><b>ИИ, ${esc(r.level)}:</b> ${esc(r.text)}</span></div>`).join('') +
    (AI.ok && aiStrong() && cur.status === 'draft' ? '<div class="alt"><button type="button" class="link" data-act="ai-check">Проверить текст с ИИ</button></div>' : '');
}

/* ---------- Лист и панель ---------- */
function drawDoc() {
  const page = $('#page'), o = cur;
  page.contentEditable = o.type && !locked(o) ? 'true' : 'false';
  page.innerHTML = !o.type ? '' : o.status === 'signed' ? cleanHtml(o.html) : o.manual != null ? cleanHtml(o.manual) : docHtml(o);
  applyWidths(page);
  $('#manualBanner').hidden = !(o.type && o.manual != null && !locked(o));
  fitPage(); renderState();
}
function renderState() {
  const o = cur, t = o && T[o.type];
  $('#docState').textContent = !t || o.status === 'signed' ? '' : cap(saveState);
  $('#docState').classList.toggle('bad', /^не сохранено/.test(saveState));
  for (const id of ['cpBtn', 'prBtn', 'dlBtn']) $('#' + id).disabled = !t;
}
function renderJCount() { }
async function downloadWord() {
  if (!cur.type || !(await guardPh('Скачать'))) return;
  saveBytes(buildDocx($('#page')), fileBase(cur) + (cur.status === 'signed' ? '' : ' (проект)') + '.docx', DOCX_MIME);
  toast('Файл Word сохранён в папку «Загрузки»');
}
async function printDoc() { if (cur.type && await guardPh('Печатать')) window.print(); }

async function switchView(v) {
  if (view === 'order' && v !== 'order' && !(await leave())) return;
  view = v;
  for (const x of ['Order', 'Journal', 'Students', 'Admin']) $('#view' + x).hidden = v !== x.toLowerCase();
  $$('.tab').forEach(t => t.classList.toggle('on', t.dataset.view === v));
  if (v === 'order') fitPage(); else if (v === 'journal') loadJournal(); else if (v === 'students') loadStudents(); else loadAdmin();
}

/* ---------- Журнал ---------- */
let journal = [];
const loadJournal = guard(async () => {
  const q = new URLSearchParams({ q: val('jSearch') }), show = val('jShow').split(':');
  if (show[1]) q.set(show[0], show[1]);
  const r = await api('GET', 'orders?' + q);
  journal = r.items;
  $('#jCount').hidden = !r.review || show[1] === 'review'; $('#jCount').textContent = 'Ждут регистрации: ' + r.review;
  const el = $('#jBody');
  if (!journal.length) { el.innerHTML = `<div class="panel empty">${[...q.values()].some(Boolean) ? 'Ничего не найдено' : ME.sections.length ? 'Приказов пока нет. Нажмите «Новый приказ» и опишите его своими словами.' : 'Приказов пока нет.'}</div>`; return; }
  el.innerHTML = '<div class="tw"><table><thead><tr><th>Приказ</th><th class="hm">Подготовил</th><th style="width:210px">Состояние</th></tr></thead><tbody>' + journal.map(o =>
    `<tr class="go" data-w="open" data-id="${esc(o.id)}"><td><button type="button" class="plain" data-w="open" data-id="${esc(o.id)}">${esc(o.title)}</button><div class="note">${esc(o.who || CATS.find(c => c.id === o.cat).name)}</div></td><td class="hm">${esc(o.author)}<div class="note">${esc(when(o.updated))}</div></td>` +
    `<td><span class="st ${o.annulled ? 'annul' : o.status}">${o.annulled ? 'Отменён' : STATUS[o.status]}</span><div class="note">${o.number ? `№ ${esc(o.number)} от ` : ''}${esc(dShort(o.date) || '')}${o.scan ? ', скан' : ''}</div></td></tr>`).join('') + '</tbody></table></div>' +
    (journal.length >= 500 ? '<p class="note">Показаны последние 500. Уточните поиск, чтобы найти более старые.</p>' : '');
});
function csvFile(name, head, rows) {
  // Ячейка, начинающаяся с = + - @, в Excel стала бы формулой.
  const q = s => { s = String(s == null ? '' : s); return '"' + (/^[=+\-@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
  saveBytes(new TextEncoder().encode('\ufeff' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n')), name + '.csv', 'text/csv');
}

/* ---------- Реестр студентов ---------- */
let FACETS = { programs: [], groups: [], courses: [] };
async function loadFacets() {
  try { FACETS = await api('GET', 'facets'); } catch (e) { return; }
  const opts = a => a.map(v => `<option value="${esc(v)}"></option>`).join('');
  $('#dlProg').innerHTML = opts(FACETS.programs); $('#dlGrp').innerHTML = opts(FACETS.groups);
  const sel = (id, first, a) => { const el = $('#' + id), v = el.value; el.innerHTML = `<option value="">${first}</option>` + a.map(x => `<option>${esc(x)}</option>`).join(''); el.value = a.includes(v) ? v : ''; };
  for (const p of ['s', 'k']) { sel(p + 'Course', 'Все курсы', FACETS.courses); sel(p + 'Group', 'Все группы', FACETS.groups); sel(p + 'Prog', 'Все программы', FACETS.programs); }
}
const studQuery = (p, limit) => new URLSearchParams({ q: val(p + 'Search'), course: val(p + 'Course'), group: val(p + 'Group'), program: val(p + 'Prog'), status: val(p + 'Status'), limit });
const canReg = () => ME.role === 'admin' || ME.sections.includes('stud');
const loadStudents = guard(async () => {
  const r = await api('GET', 'students?' + studQuery('s', 200));
  $('#sAdd').hidden = $('#sImport').hidden = !canReg();
  $('#sTotal').textContent = r.total ? `${r.total} чел.` : '';
  $('#sBody').innerHTML = r.items.length ? '<div class="tw"><table><thead><tr><th>Студент</th><th>Группа</th><th class="hm" style="width:230px">Состояние</th></tr></thead><tbody>' +
    r.items.map(s => `<tr class="go" data-w="card" data-id="${s.id}"><td><button type="button" class="plain" data-w="card" data-id="${s.id}">${esc(s.fio)}</button><div class="note">${esc([s.code, s.program].filter(Boolean).join(', '))}</div></td><td>${esc(s.grp)}<div class="note">${s.course ? esc(s.course) + ' курс' : ''}</div></td>` +
      `<td class="hm"><span class="st ${s.status}">${ST_NAME[s.status]}${s.until ? ' до ' + dShort(s.until) : ''}</span></td></tr>`).join('') + '</tbody></table></div>' + (r.total > r.items.length ? `<p class="note">Показаны первые ${r.items.length} из ${r.total}. Уточните поиск или фильтры.</p>` : '')
    : `<div class="panel empty">${[...studQuery('s', '').values()].some(Boolean) ? 'Никого не найдено' : 'Реестр пуст. Загрузите список студентов из Excel, тогда данные в приказы будут подставляться сами.'}</div>`;
});
const C_FIELDS = ['fio', 'code', 'course', 'grp', 'program', 'form', 'funding', 'lang', 'level', 'status', 'until', 'g'];
W.card = guard(async el => {
  const id = el && el.dataset.id, r = id ? await api('GET', 'students/' + id) : { student: { status: 'active', course: '1' }, orders: [], events: [] }, ro = !canReg();
  for (const k of C_FIELDS) { const f = $('#c_' + k); f.value = r.student[k] || ''; f.disabled = ro; }
  $('#cdTitle').textContent = id ? r.student.fio : 'Новая карточка'; $('#cdSave').hidden = ro;
  const NAMES = { fio: 'ФИО', course: 'курс', grp: 'группа', program: 'программа', status: 'состояние', funding: 'основа', form: 'форма', code: 'код', until: 'до', lang: 'язык', level: 'уровень', g: 'пол' };
  const show = (k, v) => k === 'status' ? ST_NAME[v] || '—' : k === 'until' ? dShort(v) || '—' : v || '—';
  $('#cdInfo').innerHTML = (r.orders.length ? '<h4>Приказы</h4>' + r.orders.map(o => `<div class="hs"><span class="st ${o.annulled ? 'annul' : o.status}">${o.annulled ? 'Отменён' : STATUS[o.status]}</span> <button type="button" class="link" data-w="cardOrder" data-id="${esc(o.id)}">${esc(o.title)}</button> ${o.number ? `№ ${esc(o.number)} от ${dShort(o.date)}` : ''}</div>`).join('') : '') +
    (r.events.length ? '<h4>Изменения</h4>' + r.events.map(e => { const a = JSON.parse(e.after), b = e.before ? JSON.parse(e.before) : null;
      return `<div class="hs"><span>${esc(when(e.ts))}</span> ${esc(e.who)}: ${b ? esc(Object.keys(NAMES).filter(k => a[k] !== b[k]).map(k => `${NAMES[k]} ${show(k, b[k])} → ${show(k, a[k])}`).join(', ')) : 'карточка создана'}</div>`; }).join('') : '');
  dlgForm('dlgCard', async () => { const b = {}; for (const k of C_FIELDS) b[k] = val('c_' + k); await api(id ? 'PUT' : 'POST', id ? 'students/' + id : 'students', b); toast('Карточка сохранена'); loadFacets(); loadStudents(); });
});
W.cardOrder = el => { $('#dlgCard').close(); openById(el.dataset.id); };

/* Подсказки при вводе фамилии */
let acT = 0, acBox = null;
function acClose() { if (acBox) { acBox.remove(); acBox = null; } }
function acInput(el) {
  clearTimeout(acT);
  const q = el.value.trim();
  if (q.length < 2) return acClose();
  acT = setTimeout(async () => {
    let r; try { r = await api('GET', 'students?limit=8&q=' + encodeURIComponent(q)); } catch (e) { return; }
    acClose();
    if (document.activeElement !== el || !r.items.length) return;
    acBox = document.createElement('div'); acBox.className = 'ac';
    acBox.innerHTML = r.items.map((s, i) => `<button type="button" data-n="${i}"><b>${esc(s.fio)}</b><small>${esc([s.course && s.course + ' курс', s.grp, ST_NAME[s.status]].filter(Boolean).join(' · '))}</small></button>`).join('');
    acBox.onmousedown = e => {
      e.preventDefault();
      const b = e.target.closest('button'); if (!b) return;
      const i = +el.dataset.b.split('.')[1];
      cur.people[i] = personFrom(r.items[+b.dataset.n]); acClose(); renderForm(); touch();
    };
    el.parentNode.appendChild(acBox);
  }, 200);
}
function personFrom(s, p) {
  p = Object.assign({ fio: s.fio }, p || {}); p.sid = s.id;
  for (const [k, v] of [['course', s.course], ['group', s.grp], ['program', s.program], ['funding', s.funding]]) if (v && !String(p[k] || '').trim()) p[k] = v;
  if (s.g && !genderOf(p.fio)) p.g = s.g;
  return p;
}
/* Полного совпадения нет: показываем похожих, выбирает человек. */
let SUG = {};
const suggestHtml = (p, i) => { const l = SUG[String(p.fio || '').trim()]; return !l ? '' : `<div class="note" style="margin:8px 0">${l.length ? 'Похожие в реестре: ' + l.map((s, n) => `<button type="button" class="link" data-w="sug" data-i="${i}" data-n="${n}">${esc(s.fio)}${s.grp ? ', ' + esc(s.grp) : ''}</button>`).join('; ') : 'В реестре такого студента нет'}</div>`; };
W.sug = el => { const i = +el.dataset.i; cur.people[i] = personFrom(SUG[String(cur.people[i].fio).trim()][+el.dataset.n]); renderForm(); touch(); };
async function suggest(o, idx) {
  for (const i of idx.slice(0, 8)) {
    const f = String(o.people[i].fio).trim(), [a, b = ''] = f.toLowerCase().split(/\s+/);
    try { const r = await api('GET', 'students?limit=50&q=' + encodeURIComponent(a)); SUG[f] = r.items.filter(s => { const w = s.fio.toLowerCase().split(/\s+/), n = b.replace(/\..*$/, ''); return w[0] === a && (!n || String(w[1] || '').startsWith(n.slice(0, 3))); }).slice(0, 4); } catch (e) { return; }
  }
}
/* Связывает введённые ФИО с карточками; пустые сведения берутся из реестра. */
async function linkPeople(o) {
  const t = T[o.type];
  if (!t || t.cat !== 'stud' || t.id === 'enroll') return;
  const idx = personsOf(o).map((p, i) => i).filter(i => o.people[i].fio && !o.people[i].sid);
  if (!idx.length) return;
  try { (await api('POST', 'match', { fios: idx.map(i => o.people[i].fio) })).forEach((s, j) => { if (s.id) o.people[idx[j]] = personFrom(s, o.people[idx[j]]); }); } catch (e) { return; }
  await suggest(o, idx.filter(i => !o.people[i].sid));
}

/* Выбор из реестра в массовый приказ */
let pickItems = [];
const pickLoad = guard(async () => {
  const r = await api('GET', 'students?' + studQuery('k', 3000)), have = new Set(cur.people.map(p => p.sid));
  pickItems = r.items;
  $('#kBody').innerHTML = r.items.map((s, i) => `<label class="pk"><input type="checkbox" data-n="${i}"${have.has(s.id) ? ' checked disabled' : ''}><span><b>${esc(s.fio)}</b><small>${esc([s.course && s.course + ' курс', s.grp, s.program].filter(Boolean).join(' · '))}</small></span></label>`).join('') || '<div class="j-empty">Никого не найдено</div>';
  pickCount();
});
function pickCount() { $('#kCount').textContent = `Найдено ${pickItems.length}, отмечено ${$$('#kBody input:checked:not(:disabled)').length}`; }
W.pickReg = () => {
  $('#kStatus').value = { restore: 'expelled', return_leave: 'leave' }[cur.type] || 'active';
  dlg('dlgPick', () => {
    const add = $$('#kBody input:checked:not(:disabled)').map(x => personFrom(pickItems[+x.dataset.n]));
    cur.people = cur.people.filter(p => String(p.fio || '').trim()).concat(add);
    if (!cur.people.length) cur.people.push({ fio: '' });
    renderForm(); touch(); toast(`Добавлено: ${add.length} чел.`);
  });
  pickLoad();
};
W.pickAll = () => { const b = $$('#kBody input:not(:disabled)'), on = b.some(x => !x.checked); b.forEach(x => { x.checked = on; }); pickCount(); };

/* ---------- Загрузка из Excel ---------- */
const IMP = [
  ['fio', 'ФИО одной колонкой', /^ф\.?\s*и\.?\s*о\.?|фамилия.*имя|аты-жөні/i], ['last', 'Фамилия', /^фамилия$|^тегі$/i], ['first', 'Имя', /^имя$|^аты$/i], ['middle', 'Отчество', /^отчество/i],
  ['program', 'Образовательная программа', /программ|специальн|^оп$/i], ['grp', 'Группа', /групп|^топ/i], ['course', 'Курс', /курс/i], ['code', 'Код или ИИН', /иин|жсн|^код$|студенческ|зач[её]тн|^id$/i],
  ['form', 'Форма обучения', /форма/i], ['funding', 'Основа обучения', /основа|финанс|оплат|грант/i], ['lang', 'Язык обучения', /язык|отделение/i], ['level', 'Уровень', /уровень|степень/i], ['g', 'Пол', /^пол$|жынысы/i], ['status', 'Состояние', /статус|состояние/i]
];
let imp = null;
function impValue(k, v) {
  v = String(v || '').replace(/\s+/g, ' ').trim();
  if (!v) return '';
  if (k === 'course') return (/\d/.exec(v) || [''])[0];
  if (k === 'g') return /^(м|муж|ер)/i.test(v) ? 'm' : /^(ж|жен|әй)/i.test(v) ? 'f' : '';
  if (k === 'funding') return /грант/i.test(v) && /универ|вуз/i.test(v) ? FUND[2] : /грант|бюдж|^гос/i.test(v) ? FUND[1] : /плат|догов|контракт/i.test(v) ? FUND[0] : v;
  if (k === 'level') return /бак/i.test(v) ? 'бакалавриат' : /маг/i.test(v) ? 'магистратура' : /докт|phd/i.test(v) ? 'докторантура' : v;
  if (k === 'status') return /отчисл/i.test(v) ? 'expelled' : /академ/i.test(v) ? 'leave' : /выпу|законч|заверш/i.test(v) ? 'graduated' : 'active';
  if (k === 'form' || k === 'lang') return v.toLowerCase();
  if (k === 'fio' || k === 'last' || k === 'first' || k === 'middle') return normFio(v);
  return v;
}
function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const line = text.slice(0, text.indexOf('\n') + 1 || undefined), d = [';', '\t', ','].sort((a, b) => line.split(b).length - line.split(a).length)[0];
  const rows = [[]]; let c = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === d) { rows.at(-1).push(c); c = ''; }
    else if (ch === '\n') { rows.at(-1).push(c.replace(/\r$/, '')); c = ''; rows.push([]); }
    else c += ch;
  }
  rows.at(-1).push(c);
  return rows;
}
async function readTable(f) {
  if (/\.xlsx$/i.test(f.name)) return readXlsx(await f.arrayBuffer());
  if (!/\.(csv|txt)$/i.test(f.name)) throw new Error('нужен файл .xlsx или .csv. Старый .xls откройте в Excel и сохраните как .xlsx');
  const buf = await f.arrayBuffer();
  try { return parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(buf)); } catch (e) { return parseCsv(new TextDecoder('windows-1251').decode(buf)); }
}
const importFile = guard(async f => {
  const rows = await readTable(f);
  let head = -1, best = 1;
  rows.slice(0, 20).forEach((r, i) => { const n = r.filter(c => IMP.some(x => x[2].test(String(c).trim()))).length; if (n > best) { best = n; head = i; } });
  if (head < 0) throw new Error('не нашёл строку с заголовками. В таблице должны быть колонки ФИО, Курс, Группа, Программа');
  const cols = rows[head].map(c => String(c || '').trim()), map = {};
  cols.forEach((c, i) => { const m = IMP.find(x => map[x[0]] === undefined && x[2].test(c)); if (m) map[m[0]] = i; });
  imp = { rows, head, cols, map };
  $('#imName').textContent = f.name;
  $('#imMap').innerHTML = IMP.map(([k, label]) => `<label class="fld w4"><span>${label}</span><select data-im="${k}"><option value="">— нет —</option>${cols.map((c, i) => c ? `<option value="${i}"${map[k] === i ? ' selected' : ''}>${esc(c)}</option>` : '').join('')}</select></label>`).join('');
  $('#dlgImport').returnValue = '';
  dlgForm('dlgImport', async () => {
    const r = await api('POST', 'students/import', { rows: impRows() });
    toast(`Загружено: новых ${r.created}, изменено ${r.updated}${r.errors.length ? `, пропущено ${r.errors.length}` : ''}`, 6000);
    loadFacets(); loadStudents();
  });
  impPreview();
});
function impRows() {
  const m = imp.map, get = (r, k) => m[k] === undefined ? '' : impValue(k, r[m[k]]);
  return imp.rows.slice(imp.head + 1).map((r, i) => {
    const o = { line: imp.head + i + 2 };
    for (const [k] of IMP) if (!['fio', 'last', 'first', 'middle'].includes(k) && m[k] !== undefined) o[k] = get(r, k);
    o.fio = get(r, 'fio') || [get(r, 'last'), get(r, 'first'), get(r, 'middle')].filter(Boolean).join(' ');
    return o;
  }).filter(o => o.fio || Object.keys(o).some(k => k !== 'line' && k !== 'status' && o[k]));
}
const impPreview = guard(async () => {
  const el = $('#imInfo'), ok = $('#imOk'); ok.disabled = true; el.textContent = 'Проверяю…';
  const rows = impRows();
  if (!rows.length) { el.textContent = 'Под заголовками нет строк.'; return; }
  try {
    const r = await api('POST', 'students/import', { rows, dry: true });
    el.innerHTML = `<div class="chk ok">${IC.check}<span>Новых: ${r.created}. Изменится: ${r.updated}. Без изменений: ${r.same}.</span></div>` +
      (r.errors.length ? `<div class="chk warn">${IC.alert}<span>Не загрузятся (${r.errors.length}): ${r.errors.slice(0, 6).map(e => `строка ${e.line}${e.fio ? ', ' + esc(e.fio) : ''} — ${esc(e.text)}`).join('; ')}${r.errors.length > 6 ? '…' : ''}</span></div>` : '') +
      '<div class="note">Первые строки, как их прочитала программа:</div><div class="im-tab"><table class="j-table"><tbody>' + rows.slice(0, 4).map(o => `<tr><td><b>${esc(o.fio)}</b></td><td>${esc(o.course || '')}</td><td>${esc(o.grp || '')}</td><td>${esc(o.program || '')}</td><td>${esc(o.funding || '')}</td></tr>`).join('') + '</tbody></table></div>';
    ok.disabled = !(r.created + r.updated); ok.textContent = `Загрузить ${r.created + r.updated}`;
  } catch (e) { el.textContent = cap(e.message); }
});

/* ---------- Управление ---------- */
const loadAdmin = guard(async () => {
  const [users, log] = await Promise.all([api('GET', 'users'), api('GET', 'audit')]);
  $('#uBody').innerHTML = '<div class="tw"><table><thead><tr><th>Сотрудник</th><th class="hm">Логин</th><th>Роль</th></tr></thead><tbody>' + users.map(u => `<tr data-w="user" data-id="${u.id}" class="go ${u.active ? '' : 'off'}"><td><b>${esc(u.name)}</b><div class="note">${u.active ? u.mustChange ? 'ещё не сменил пароль' : '' : 'отключён'}</div></td><td class="hm">${esc(u.login)}</td><td>${ROLE[u.role]}` +
    `<div class="note">${u.sections.map(s => CATS.find(c => c.id === s).name).join(', ')}</div></td></tr>`).join('') + '</tbody></table></div>';
  loadAdmin.users = users;
  $('#aBody').innerHTML = log.map(x => `<div class="hs"><span>${esc(when(x.ts))}</span> <b>${esc(x.action)}</b> ${esc(x.who)}${x.info ? ' · ' + esc(x.info) : ''}</div>`).join('');
});
W.user = el => {
  const u = el && el.dataset.id ? loadAdmin.users.find(x => x.id === +el.dataset.id) : null;
  $('#usTitle').textContent = u ? u.name : 'Новый сотрудник';
  $('#u_name').value = u ? u.name : ''; $('#u_login').value = u ? u.login : ''; $('#u_login').disabled = !!u; $('#u_role').value = u ? u.role : 'editor';
  $$('#dlgUser [data-sec]').forEach(x => { x.checked = u ? u.sections.includes(x.dataset.sec) : x.dataset.sec === 'stud'; });
  $('#u_pass').value = ''; $('#u_passL').textContent = u ? 'Новый временный пароль (если забыл)' : 'Временный пароль'; $('#u_activeL').hidden = !u; $('#u_active').checked = !u || u.active;
  dlgForm('dlgUser', async () => {
    await api(u ? 'PUT' : 'POST', u ? 'users/' + u.id : 'users', { name: val('u_name'), login: val('u_login'), role: val('u_role'), sections: $$('#dlgUser [data-sec]:checked').map(x => x.dataset.sec), password: $('#u_pass').value, active: $('#u_active').checked });
    toast('Сохранено'); loadAdmin();
  });
};
const S_MAP = ['nameRu', 'nameKz', 'cityRu', 'cityKz', 'signerPos', 'signerName', 'visas', 'exec', 'controlStud', 'programs'];
W.settings = () => {
  for (const k of S_MAP) $('#s_' + k).value = S[k] || '';
  $('#s_bilingual').checked = !!S.bilingual; $('#s_ctx').value = String(S.ctx);
  for (const k of ['reg', 'acc', 'hr']) $('#s_unit_' + k).value = S.units[k] || '';
  for (const k of ['stud', 'staff', 'main']) $('#s_sfx_' + k).value = S.sfx[k] || '';
  const ms = [...new Set([...AI.models, S.model].filter(Boolean))];
  $('#s_model').innerHTML = '<option value="">выбрать автоматически</option>' + ms.map(m => `<option${m === S.model ? ' selected' : ''}>${esc(m)}</option>`).join('');
  $('#s_aiNote').textContent = AI.ok ? aiStrong() ? 'ИИ подключён.' : 'ИИ подключён. На этой модели работает заполнение полей и формулировка пунктов. Проверка текста и перевод на казахский включаются на моделях от 12B: маленькие делают их неверно.' : 'ИИ не подключён. Приказы можно составлять без него.';
  dlgForm('dlgSettings', async () => {
    const b = { bilingual: $('#s_bilingual').checked, ctx: +val('s_ctx'), model: val('s_model'), units: {}, sfx: {} };
    for (const k of S_MAP) b[k] = val('s_' + k);
    for (const k of ['reg', 'acc', 'hr']) b.units[k] = val('s_unit_' + k);
    for (const k of ['stud', 'staff', 'main']) b.sfx[k] = val('s_sfx_' + k);
    S = await api('PUT', 'settings', b); renderAll(); loadFacets(); aiPing(); toast('Настройки сохранены');
  });
};

/* ---------- Запуск ---------- */
document.addEventListener('DOMContentLoaded', () => {
  $$('[data-ic]').forEach(el => el.insertAdjacentHTML('afterbegin', IC[el.dataset.ic] || ''));
  cur = newOrder();
  const A = $('#formArea'), page = $('#page');
  A.addEventListener('input', e => { const el = e.target.closest('[data-b]'); if (el) { onBind(el, false); if (el.dataset.ac) acInput(el); } });
  A.addEventListener('change', e => {
    if (e.target.id === 'refCat') { cur.ref = { cat: e.target.value }; touch(); return; }
    const el = e.target.closest('[data-b]'); if (el) onBind(el, true);
  });
  A.addEventListener('focusout', e => { if (e.target.dataset && e.target.dataset.ac) acClose(); });
  A.addEventListener('toggle', e => { if (e.target.dataset.fs) SO[e.target.dataset.fs] = e.target.open; }, true);
  // Выпадающие меню закрываются после выбора, по клику мимо и по Esc.
  document.addEventListener('click', e => { for (const d of $$('details.mn[open]')) if (!d.contains(e.target) || e.target.closest('.mn>div a,.mn>div button')) d.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const d of $$('details.mn[open]')) { d.open = false; $('summary', d).focus(); } });
  document.addEventListener('click', e => {
    const q = s => e.target.closest(s);
    let el;
    if ((el = q('.tab'))) return void switchView(el.dataset.view);
    if ((el = q('[data-unfile]'))) { pending.splice(+el.dataset.unfile, 1); return renderFiles(); }
    if ((el = q('[data-focus]'))) return focusKey(el.dataset.focus);
    if ((el = q('[data-w]'))) return void (W[el.dataset.w] && W[el.dataset.w](el));
    if ((el = q('[data-act]'))) onAct(el.dataset.act, el);
  });
  page.addEventListener('input', () => {
    if (!cur.type || locked(cur)) return;
    cur.manual = page.innerHTML; aiRemarks = null; $('#manualBanner').hidden = false; fitPage();
    clearTimeout(drawT); drawT = setTimeout(() => { renderChecks(); save(); }, 400);
  });
  page.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
  page.addEventListener('drop', e => e.preventDefault());
  page.addEventListener('click', e => { const ph = e.target.closest('.ph'); if (ph && !locked(cur)) { e.preventDefault(); focusKey(ph.dataset.k); } });

  $('#agentGo').onclick = agentSubmit;
  $('#agentIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); agentSubmit(); } });
  $('#attachBtn').onclick = () => $('#fileIn').click();
  const files = (id, fn) => { $('#' + id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) fn(f); }; };
  files('fileIn', addFiles); files('scanIn', guard(f => sendScan(f[0]))); files('impIn', f => importFile(f[0]));
  $('#agentCard').addEventListener('dragover', e => e.preventDefault());
  $('#agentCard').addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  $('#stopBtn').onclick = () => { if (AI.ctrl) AI.ctrl.abort(); };
  $('#newBtn').onclick = async () => { if (await openOrder(newOrder())) $('#agentIn').focus(); };
  $('#aiPill').onclick = async () => { const ok = await aiPing(); toast(ok ? 'ИИ подключён: ' + S.model : 'ИИ не подключён. Приказы можно составлять без него, заполняя поля.', 4500); renderChecks(); };
  $('#dlBtn').onclick = downloadWord; $('#prBtn').onclick = printDoc; $('#cpBtn').onclick = copyText; $('#kzBtn').onclick = translateKz;
  $('#trCopy').onclick = () => navigator.clipboard.writeText($('#trOut').value).then(() => toast('Перевод скопирован')); $('#trDl').onclick = kzDocx;
  $('#dlgKz').addEventListener('close', () => { if (AI.ctrl) AI.ctrl.abort(); });

  let t = 0; const later = fn => () => { clearTimeout(t); t = setTimeout(fn, 250); };
  $('#jSearch').oninput = later(loadJournal); $('#jShow').onchange = loadJournal; $('#jCount').onclick = () => { $('#jShow').value = 'status:review'; loadJournal(); };
  $('#jCsv').onclick = () => journal.length ? csvFile('Журнал приказов ' + dShort(isoToday()), ['Номер', 'Дата', 'Раздел', 'Приказ', 'Кого касается', 'Состояние', 'Подготовил'], journal.map(o => [o.number, dShort(o.date), CATS.find(c => c.id === o.cat).name, o.title, o.who, o.annulled ? 'Отменён' : STATUS[o.status], o.author])) : toast('В журнале нет приказов');
  $('#sSearch').oninput = later(loadStudents); for (const id of ['sCourse', 'sGroup', 'sProg', 'sStatus']) $('#' + id).onchange = loadStudents;
  $('#kSearch').oninput = later(pickLoad); for (const id of ['kCourse', 'kGroup', 'kProg', 'kStatus']) $('#' + id).onchange = pickLoad;
  $('#kBody').onchange = pickCount;
  $('#sAdd').onclick = () => W.card(); $('#sImport').onclick = () => $('#impIn').click();
  $('#sCsv').onclick = guard(async () => { const r = await api('GET', 'students?' + studQuery('s', 3000)); csvFile('Студенты ' + dShort(isoToday()), ['ФИО', 'Код или ИИН', 'Курс', 'Группа', 'Образовательная программа', 'Форма обучения', 'Основа обучения', 'Язык обучения', 'Уровень', 'Состояние'], r.items.map(s => [s.fio, s.code, s.course, s.grp, s.program, s.form, s.funding, s.lang, s.level, ST_NAME[s.status]])); if (r.total > r.items.length) toast(`В файл вошли первые ${r.items.length} из ${r.total}. Выгружайте по курсам`, 6000); });
  $('#imMap').onchange = e => { const k = e.target.dataset.im; if (e.target.value === '') delete imp.map[k]; else imp.map[k] = +e.target.value; impPreview(); };

  const gate = (id, fn) => { $('#' + id).onsubmit = async e => { e.preventDefault(); $('#gNote').textContent = ''; const b = $('button', e.target); b.disabled = true; try { await fn(); await start(); } catch (x) { $('#gNote').textContent = cap(x.message); } finally { b.disabled = false; } }; };
  gate('gLogin', async () => { await api('POST', 'login', { login: val('l_login'), password: $('#l_pass').value }); $('#l_pass').value = ''; });
  gate('gSetup', async () => { if ($('#g_pass').value !== $('#g_pass2').value) throw new Error('пароли не совпадают'); await api('POST', 'setup', { name: val('g_name'), login: val('g_login'), password: $('#g_pass').value }); setTimeout(() => W.settings(), 600); });
  $('#logout').onclick = guard(async () => { if (!(await leave())) return; await api('POST', 'logout', {}); location.reload(); });
  $('#passBtn').onclick = () => askPassword(false);

  new ResizeObserver(fitPage).observe($('#scroll'));
  addEventListener('beforeprint', () => { page.style.transform = ''; }); addEventListener('afterprint', fitPage);
  addEventListener('beforeunload', e => { if (dirty || saving) e.preventDefault(); });
  setInterval(() => { if (ME && !AI.busy && document.visibilityState === 'visible') aiPing(); }, 30000);
  start().catch(e => { showGate('login', cap(e.message)); });
});
