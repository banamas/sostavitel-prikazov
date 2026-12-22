// Составитель приказов — сервер. Без сторонних библиотек: Node.js 22 и встроенная SQLite.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb, dailyBackup } from './db.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'public');
const SESSION_MS = 12 * 3600e3;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const SCAN_TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const ROLES = ['editor', 'office', 'admin'];
const SECTIONS = ['stud', 'staff', 'main'];
const ST = { active: 'обучается', leave: 'в академическом отпуске', expelled: 'отчислен(а)', graduated: 'завершил(а) обучение' };
const S_FIELDS = ['code', 'fio', 'g', 'level', 'course', 'grp', 'program', 'form', 'funding', 'lang', 'status', 'until'];

export const DEF_SETTINGS = {
  nameRu: 'УЧРЕЖДЕНИЕ «КОКШЕТАУСКИЙ УНИВЕРСИТЕТ ИМЕНИ АБАЯ МЫРЗАХМЕТОВА»',
  nameKz: '«АБАЙ МЫРЗАХМЕТОВ АТЫНДАҒЫ КӨКШЕТАУ УНИВЕРСИТЕТІ» МЕКЕМЕСІ',
  cityRu: 'город Кокшетау', cityKz: 'Көкшетау қаласы', bilingual: true,
  signerPos: 'Ректор', signerName: '', visas: '', exec: '', controlStud: 'проректора по академическим вопросам',
  units: { reg: 'Офису регистратора', acc: 'Бухгалтерии', hr: 'Отделу кадров' },
  sfx: { stud: '-С', staff: '-Л', main: '-О' }, programs: '', model: '', ctx: 4096
};

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const bad = (msg, extra) => new HttpError(400, msg, extra);
const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
const now = () => new Date().toISOString();
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s));
const human = iso => iso ? iso.slice(0, 10).split('-').reverse().join('.') : '';
export const lc = s => str(s, 300).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

/* Шаблоны приказов общие для браузера и сервера: сервер ими же проверяет заполненность. */
function loadTemplates(getSettings) {
  const src = ['lang.js', 'types.js'].map(f => fs.readFileSync(path.join(PUBLIC, 'assets', f), 'utf8').replace(/^'use strict';/, '')).join('\n');
  const box = {};
  Object.defineProperty(box, 'S', { get: getSettings });
  vm.createContext(box);
  return vm.runInContext(src + '\n;({ T, missing, docModel, phPlain, personsOf, fioShort, genderOf, catOf })', box, { filename: 'templates.js' });
}

function hashPass(p) { const salt = crypto.randomBytes(16); return 's1$' + salt.toString('hex') + '$' + crypto.scryptSync(p, salt, 32).toString('hex'); }
function checkPass(p, stored) {
  const [, salt, h] = stored.split('$');
  return crypto.timingSafeEqual(crypto.scryptSync(p, Buffer.from(salt, 'hex'), 32), Buffer.from(h, 'hex'));
}
const DUMMY = hashPass('несуществующий пользователь');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

export function createApp({ dataDir, ollama = 'http://127.0.0.1:11434' }) {
  const db = openDb(dataDir);
  let settings = null;
  function getSettings() {
    if (settings) return settings;
    const r = db.get('SELECT v FROM settings WHERE k = ?', 'org');
    const s = r ? JSON.parse(r.v) : {};
    settings = { ...DEF_SETTINGS, ...s, units: { ...DEF_SETTINGS.units, ...s.units }, sfx: { ...DEF_SETTINGS.sfx, ...s.sfx } };
    return settings;
  }
  const tpl = loadTemplates(getSettings);
  const audit = (u, action, entity = '', info = '') =>
    db.run('INSERT INTO audit(ts, user_id, who, action, entity, info) VALUES(?,?,?,?,?,?)', now(), u ? u.id : null, u ? u.name : '—', action, String(entity), str(info, 1000));

  /* ---------- Пользователи и вход ---------- */
  const pubUser = r => ({ id: r.id, login: r.login, name: r.name, role: r.role, sections: JSON.parse(r.sections), active: !!r.active, mustChange: !!r.must_change });
  const fails = new Map();
  function throttle(key) { const f = fails.get(key); if (f && f.n >= 5 && Date.now() < f.until) throw new HttpError(429, 'Слишком много попыток входа. Подождите минуту.'); }
  function fail(key) { const f = fails.get(key) || { n: 0 }; f.n = Date.now() > (f.until || 0) ? 1 : f.n + 1; f.until = Date.now() + 60e3; fails.set(key, f); if (fails.size > 5000) fails.clear(); }
  function checkNewPass(p) { if (typeof p !== 'string' || p.length < 8) throw bad('Пароль должен быть не короче 8 символов'); if (p.length > 200) throw bad('Слишком длинный пароль'); }
  function startSession(res, uid) {
    const token = crypto.randomBytes(32).toString('hex');
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions(hash, user_id, expires) VALUES(?,?,?)', sha(token), uid, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', `prk=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
  }
  function auth(req) {
    const m = /(?:^|;\s*)prk=([0-9a-f]{64})/.exec(req.headers.cookie || '');
    if (!m) return null;
    const h = sha(m[1]);
    const r = db.get('SELECT u.*, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ? AND u.active = 1', h, Date.now());
    if (!r) return null;
    if (r.expires - Date.now() < SESSION_MS / 2) db.run('UPDATE sessions SET expires = ? WHERE hash = ?', Date.now() + SESSION_MS, h);
    const u = pubUser(r); u.sessionHash = h;
    return u;
  }
  const isOffice = u => u.role === 'office' || u.role === 'admin';
  const inSection = (u, cat) => u.role === 'admin' || u.sections.includes(cat);
  const needAdmin = u => { if (u.role !== 'admin') throw new HttpError(403, 'Это может только администратор'); };
  const canStudents = u => isOffice(u) || u.sections.includes('stud');
  function userFields(b, prev) {
    const role = ROLES.includes(b.role) ? b.role : prev ? prev.role : 'editor';
    const name = str(b.name, 120) || (prev && prev.name);
    if (!name) throw bad('Укажите имя сотрудника');
    const sections = Array.isArray(b.sections) ? SECTIONS.filter(s => b.sections.includes(s)) : prev ? prev.sections : [];
    if (role === 'editor' && !sections.length) throw bad('Отметьте хотя бы один раздел приказов');
    return { role, name, sections: JSON.stringify(sections) };
  }

  /* ---------- Приказы ---------- */
  const DATA_KEYS = ['fields', 'people', 'basis', 'opts', 'extra', 'control', 'preamble', 'signerPos', 'signerName', 'visasOn', 'manual', 'daysManual', 'ref'];
  function cleanData(d) {
    if (!d || typeof d !== 'object') throw bad('Нет данных приказа');
    const o = {};
    for (const k of DATA_KEYS) if (d[k] !== undefined) o[k] = d[k];
    o.fields = o.fields && typeof o.fields === 'object' && !Array.isArray(o.fields) ? o.fields : {};
    for (const k of ['people', 'basis', 'extra']) o[k] = Array.isArray(o[k]) ? o[k] : [];
    if (o.people.length > 3000) throw bad('В одном приказе не больше 3000 человек');
    o.people = o.people.filter(p => p && typeof p === 'object');
    o.basis = o.basis.filter(p => p && typeof p === 'object');
    o.opts = o.opts && typeof o.opts === 'object' ? o.opts : {};
    return o;
  }
  function parseOrder(row) { return { ...JSON.parse(row.data), id: row.id, type: row.type, date: row.date, number: row.number }; }
  function meta(o) {
    const t = tpl.T[o.type], ps = tpl.personsOf(o).filter(p => str(p.fio));
    const who = ps.length && t.person !== 'comm' ? tpl.fioShort(ps[0].fio) + (ps.length > 1 ? ` и ещё ${ps.length - 1}` : '') : '';
    const title = str(tpl.phPlain(t.title(o)), 400);
    return { cat: tpl.catOf(o), title, who, search: lc([title, t.name].join(' ')) + ' ' + ps.map(p => lc(p.fio)).join(' ') };
  }
  const authorName = id => (db.get('SELECT name FROM users WHERE id = ?', id) || {}).name || '';
  function rights(u, r) {
    const edit = r.status === 'draft' && inSection(u, r.cat);
    return { edit, del: edit && (r.author === u.id || u.role === 'admin'), submit: edit, recall: r.status === 'review' && inSection(u, r.cat),
      decide: r.status === 'review' && isOffice(u), scan: r.status === 'signed' && isOffice(u), fix: r.status === 'signed' && inSection(u, r.cat) };
  }
  function full(u, r, withChecks = true) {
    const o = parseOrder(r);
    return { ...o, cat: r.cat, status: r.status, rev: r.rev, title: r.title, comment: r.comment, author: authorName(r.author), created: r.created, updated: r.updated,
      signedAt: r.signed_at, annulledBy: r.annulled_by, scan: r.scan_name, html: r.status === 'signed' ? r.html : '', can: rights(u, r),
      srv: withChecks && r.status !== 'signed' ? registryChecks(o) : [] };
  }
  function getOrder(u, id) {
    const r = db.get('SELECT * FROM orders WHERE id = ?', id);
    if (!r || !(isOffice(u) || inSection(u, r.cat))) throw new HttpError(404, 'Приказ не найден');
    return r;
  }
  function linkStudents(id, o) {
    db.run('DELETE FROM order_students WHERE order_id = ?', id);
    for (const p of tpl.personsOf(o)) if (Number.isInteger(p.sid)) db.run('INSERT OR IGNORE INTO order_students(order_id, student_id) VALUES(?,?)', id, p.sid);
  }
  function putOrder(u, b, prev) {
    const type = str(b.type, 40);
    if (!Object.hasOwn(tpl.T, type)) throw bad('Неизвестный вид приказа');
    const o = { ...cleanData(b.data), type, number: '', date: isDate(b.date) ? b.date : '' };
    let m;
    try { m = meta(o); } catch { throw bad('Данные приказа повреждены'); }
    if (!inSection(u, m.cat)) throw new HttpError(403, 'У вас нет доступа к этому разделу приказов');
    const { type: _t, number: _n, date: _d, ...data } = o;
    const json = JSON.stringify(data);
    if (json.length > 4e6) throw bad('Приказ слишком большой');
    return db.tx(() => {
      const id = prev ? prev.id : crypto.randomUUID();
      if (prev) db.run('UPDATE orders SET type=?, cat=?, date=?, title=?, who=?, search=?, data=?, rev=rev+1, updated=? WHERE id=?', type, m.cat, o.date, m.title, m.who, m.search, json, now(), id);
      else {
        db.run('INSERT INTO orders(id, type, cat, date, title, who, search, data, author, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, type, m.cat, o.date, m.title, m.who, m.search, json, u.id, now(), now());
        audit(u, 'Создан проект', id, m.title);
      }
      linkStudents(id, o);
      return db.get('SELECT * FROM orders WHERE id = ?', id);
    });
  }

  /* Проверка по реестру: противоречия, которые человек легко пропустит. */
  const NEED = { expel: ['active', 'leave'], transfer: ['active'], academic_leave: ['active'], next_course: ['active'], graduate: ['active'], final_admission: ['active'],
    scholarship: ['active'], name_change: ['active', 'leave'], return_leave: ['leave'], restore: ['expelled'] };
  function registryChecks(o) {
    const out = [], t = tpl.T[o.type];
    if (!t || t.cat !== 'stud') return out;
    const ps = tpl.personsOf(o).filter(p => str(p.fio)), unknown = [];
    const add = (lv, text) => { if (out.length < 40) out.push({ lv, text }); };
    for (const p of ps) {
      const name = tpl.fioShort(p.fio);
      const s = Number.isInteger(p.sid) ? db.get('SELECT * FROM students WHERE id = ?', p.sid) : null;
      if (o.type === 'enroll') {
        const same = db.get("SELECT status, grp FROM students WHERE fio_lc = ? AND status IN ('active','leave')", lc(p.fio));
        if (same) add('warn', `${name}: в реестре уже есть обучающийся с таким ФИО${same.grp ? ' (' + same.grp + ')' : ''}`);
        continue;
      }
      if (!s) { unknown.push(name); continue; }
      if (NEED[o.type] && !NEED[o.type].includes(s.status)) add('err', `${name}: по реестру сейчас ${ST[s.status]}`);
      if (!['return_leave', 'restore'].includes(o.type)) {
        for (const [k, sk, label] of [['course', 'course', 'курс'], ['group', 'grp', 'группа'], ['program', 'program', 'программа']])
          if (str(p[k]) && s[sk] && lc(p[k]) !== lc(s[sk])) add('warn', `${name}: ${label} в приказе «${str(p[k], 80)}», в реестре «${s[sk]}»`);
      }
      const other = db.get("SELECT o.title, o.status FROM order_students x JOIN orders o ON o.id = x.order_id WHERE x.student_id = ? AND o.id <> ? AND o.type = ? AND o.status IN ('draft','review')", s.id, o.id || '', o.type);
      if (other) add('warn', `${name}: уже есть другой незавершённый приказ «${other.title}»`);
    }
    if (unknown.length) add('warn', `Не из реестра: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ` и ещё ${unknown.length - 5}` : ''}. Их карточки после подписания не обновятся`);
    return out;
  }

  /* ---------- Реестр ---------- */
  const pick = s => Object.fromEntries(S_FIELDS.map(k => [k, s[k]]));
  function writeStudent(who, s, patch, orderId = '') {
    const before = s ? pick(s) : null, a = { ...(before || Object.fromEntries(S_FIELDS.map(k => [k, '']))), ...patch };
    if (!a.status) a.status = 'active';
    if (before && S_FIELDS.every(k => before[k] === a[k])) return s.id;
    const vals = S_FIELDS.map(k => a[k]);
    let id;
    if (s) { id = s.id; db.run(`UPDATE students SET ${S_FIELDS.map(k => k + '=?').join(', ')}, fio_lc=?, updated=? WHERE id=?`, ...vals, lc(a.fio), now(), id); }
    else id = Number(db.run(`INSERT INTO students(${S_FIELDS.join(', ')}, fio_lc, updated) VALUES(${S_FIELDS.map(() => '?').join(',')},?,?)`, ...vals, lc(a.fio), now()).lastInsertRowid);
    db.run('INSERT INTO student_events(student_id, order_id, ts, who, before, after) VALUES(?,?,?,?,?,?)', id, orderId, now(), who, before ? JSON.stringify(before) : '', JSON.stringify(a));
    return id;
  }
  function studentInput(b) {
    const s = {};
    for (const k of S_FIELDS) if (b[k] !== undefined) s[k] = str(b[k], 200);
    if (s.fio !== undefined) { s.fio = s.fio.replace(/\s+/g, ' '); if (s.fio.split(' ').length < 2) throw bad('Укажите фамилию и имя полностью'); }
    if (s.status && !ST[s.status]) throw bad('Неизвестное состояние обучающегося');
    if (s.g !== undefined && !['m', 'f', ''].includes(s.g)) s.g = '';
    if (s.course && !/^\d$/.test(s.course)) throw bad('Курс — одна цифра');
    if (s.until && !isDate(s.until)) s.until = '';
    return s;
  }
  // Кого обновит подписанный приказ. Возвращает {done, skipped, notes}.
  function applyEffects(u, o) {
    const f = Object.fromEntries(Object.entries(o.fields).map(([k, v]) => [k, str(v, 300)])), done = [], skipped = [], notes = [];
    const set = pairs => Object.fromEntries(Object.entries(pairs).filter(([, v]) => v));
    const EFFECT = {
      expel: () => ({ status: 'expelled', until: '' }),
      transfer: () => set({ course: f.toCourse, grp: f.toGroup, program: f.toProgram, form: f.toForm, funding: f.toFunding }),
      academic_leave: () => ({ status: 'leave', until: f.to || '' }),
      return_leave: p => ({ status: 'active', until: '', ...set({ course: str(p.course), grp: str(p.group), program: str(p.program), funding: str(p.funding) }) }),
      restore: p => ({ status: 'active', until: '', ...set({ course: str(p.course), grp: str(p.group), program: str(p.program), funding: str(p.funding) }) }),
      name_change: () => set({ fio: f.newFio }),
      next_course: () => set({ course: f.toCourse }),
      graduate: () => ({ status: 'graduated' })
    };
    if (o.type === 'enroll') {
      for (const p of o.people.filter(p => str(p.fio))) {
        const s = Number.isInteger(p.sid) ? db.get('SELECT * FROM students WHERE id = ?', p.sid) : null;
        writeStudent(u.name, s, { fio: str(p.fio, 200).replace(/\s+/g, ' '), g: p.g || tpl.genderOf(p.fio) || '', level: f.level || '', course: f.course || '1', grp: str(p.group), program: f.program || '', form: f.form || '', funding: f.funding || '', lang: f.lang || '', status: 'active', until: '' }, o.id);
        done.push(p.fio);
      }
    } else if (EFFECT[o.type]) {
      for (const p of tpl.personsOf(o)) {
        const s = Number.isInteger(p.sid) ? db.get('SELECT * FROM students WHERE id = ?', p.sid) : null;
        if (!s) { skipped.push(p.fio); continue; }
        writeStudent(u.name, s, EFFECT[o.type](p), o.id); done.push(p.fio);
      }
    } else if (o.type === 'cancel_order' && o.ref && o.ref.id) {
      db.run('UPDATE orders SET annulled_by = ? WHERE id = ?', o.id, str(o.ref.id));
      for (const e of db.all('SELECT * FROM student_events WHERE order_id = ? ORDER BY id DESC', str(o.ref.id))) {
        const last = db.get('SELECT MAX(id) m FROM student_events WHERE student_id = ?', e.student_id).m;
        const s = db.get('SELECT * FROM students WHERE id = ?', e.student_id);
        if (!s) continue;
        if (last !== e.id) { notes.push(`${s.fio}: карточка менялась позже, проверьте её вручную`); continue; }
        writeStudent(u.name, s, e.before ? JSON.parse(e.before) : { status: 'expelled' }, o.id); done.push(s.fio);
      }
    }
    return { done: done.length, skipped, notes };
  }
  function findStudent(r) {
    if (r.code) { const s = db.get('SELECT * FROM students WHERE code = ?', r.code); if (s) return s; }
    const same = db.all('SELECT * FROM students WHERE fio_lc = ?', lc(r.fio)).filter(s => !(r.code && s.code));
    if (same.length === 1) return same[0];
    const near = same.filter(s => (r.grp && lc(s.grp) === lc(r.grp)) || (r.program && lc(s.program) === lc(r.program)));
    if (near.length === 1) return near[0];
    return same.length > 1 ? 'many' : null;
  }
  function importStudents(u, rows, dry) {
    if (!Array.isArray(rows) || !rows.length) throw bad('В файле нет строк');
    if (rows.length > 20000) throw bad('За один раз не больше 20 000 строк');
    const st = { created: 0, updated: 0, same: 0, errors: [] }, seen = new Set();
    const work = () => {
      rows.forEach((raw, i) => {
        const line = Number.isInteger(raw.line) ? raw.line : i + 1;
        try {
          const r = studentInput(raw);
          if (!r.fio) throw bad('нет ФИО');
          const key = r.code || lc(r.fio) + '|' + lc(r.grp) + '|' + lc(r.program);
          if (seen.has(key)) throw bad('повтор в файле');
          seen.add(key);
          for (const k of Object.keys(r)) if (r[k] === '') delete r[k];       // пустые ячейки не стирают данные
          const s = findStudent(r);
          if (s === 'many') throw bad('в реестре несколько человек с таким ФИО, нужен код');
          if (!s) { writeStudent(u.name, null, { g: tpl.genderOf(r.fio) || '', ...r }); st.created++; }
          else if (Object.keys(r).every(k => s[k] === r[k])) st.same++;
          else { writeStudent(u.name, s, r); st.updated++; }
        } catch (e) { if (!(e instanceof HttpError)) throw e; if (st.errors.length < 200) st.errors.push({ line, fio: str(raw.fio, 100), text: e.message }); }
      });
    };
    if (dry) { try { db.tx(() => { work(); throw new Error('dry'); }); } catch (e) { if (e.message !== 'dry') throw e; } }
    else db.tx(() => { work(); audit(u, 'Загружен список студентов', 'students', `новых ${st.created}, изменено ${st.updated}, ошибок ${st.errors.length}`); });
    return st;
  }
  function listStudents(q) {
    const w = ['1=1'], a = [], like = s => '%' + s.replace(/[%_\\]/g, '\\$&') + '%';
    const text = lc(q.get('q'));
    if (text) { w.push("(fio_lc LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')"); a.push(like(text), like(text)); }
    for (const [k, col] of [['course', 'course'], ['group', 'grp'], ['program', 'program'], ['status', 'status']]) if (q.get(k)) { w.push(col + ' = ?'); a.push(q.get(k)); }
    const limit = Math.min(3000, Math.max(1, +q.get('limit') || 100));
    return { total: db.get(`SELECT COUNT(*) n FROM students WHERE ${w.join(' AND ')}`, ...a).n,
      items: db.all(`SELECT id, ${S_FIELDS.join(', ')} FROM students WHERE ${w.join(' AND ')} ORDER BY fio_lc LIMIT ${limit}`, ...a) };
  }
  function nextNumber(cat, year) {
    let max = 0;
    for (const r of db.all("SELECT number FROM orders WHERE status = 'signed' AND cat = ? AND year = ?", cat, year)) max = Math.max(max, parseInt(r.number, 10) || 0);
    return (max + 1) + (getSettings().sfx[cat] || '');
  }

  /* ---------- Разбор запроса ---------- */
  function readBody(req, limit) {
    return new Promise((ok, no) => {
      const parts = []; let n = 0;
      req.on('data', c => { n += c.length; if (n > limit) { no(new HttpError(413, 'Слишком большой файл')); req.resume(); } else parts.push(c); });
      req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no);
    });
  }
  async function readJson(req, limit = 12e6) {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) throw bad('Ожидался JSON');
    let j; try { j = JSON.parse((await readBody(req, limit)).toString('utf8')); } catch (e) { if (e instanceof HttpError) throw e; throw bad('Повреждённый запрос'); }
    if (!j || typeof j !== 'object') throw bad('Пустой запрос');
    return j;
  }
  function send(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

  function proxyAi(req, res, pathName, body) {
    return new Promise(done => {
      const u = new URL(ollama + pathName);
      const up = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, r => {
        res.writeHead(r.statusCode, { 'Content-Type': r.headers['content-type'] || 'application/json', 'Cache-Control': 'no-store' });
        r.pipe(res); r.on('end', done); r.on('error', () => { res.destroy(); done(); });
      });
      up.on('error', () => { if (!res.headersSent) send(res, 502, { error: 'Ollama не отвечает' }); done(); });
      res.on('close', () => { up.destroy(); done(); });               // «Стоп» в браузере останавливает и модель
      if (body) up.write(body);
      up.end();
    });
  }

  async function api(req, res, url) {
    const p = url.pathname.slice(5).split('/').map(decodeURIComponent), m = req.method, q = url.searchParams;
    const route = m + ' ' + p[0] + (p.length > 1 ? '/:' : '') + (p[2] ? '/' + p[2] : '');
    if (m !== 'GET') {                                                  // запросы с чужих сайтов
      const o = req.headers.origin;
      if (o) { let h = ''; try { h = new URL(o).host; } catch { } if (h !== req.headers.host) throw new HttpError(403, 'Запрос с чужого сайта'); }
    }
    const noUsers = () => !db.get('SELECT 1 FROM users LIMIT 1');
    const local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '');

    if (route === 'GET state') {
      const u = auth(req);
      return send(res, 200, { setup: noUsers(), local, user: u && { ...u, sessionHash: undefined }, settings: u ? getSettings() : null });
    }
    if (route === 'POST setup') {
      if (!noUsers()) throw new HttpError(403, 'Администратор уже создан');
      if (!local) throw new HttpError(403, 'Первую настройку выполняют на компьютере, где стоит программа');
      const b = await readJson(req), login = lc(b.login);
      if (!/^[a-zа-я0-9._-]{3,40}$/i.test(login)) throw bad('Логин: от 3 символов, буквы, цифры, точка, дефис');
      checkNewPass(b.password);
      const f = userFields({ name: b.name, role: 'admin', sections: SECTIONS });
      db.run('INSERT INTO users(login, name, role, sections, pass, created) VALUES(?,?,?,?,?,?)', login, f.name, f.role, f.sections, hashPass(b.password), now());
      const r = db.get('SELECT * FROM users WHERE login = ?', login);
      audit(pubUser(r), 'Создан администратор'); startSession(res, r.id);
      return send(res, 200, { ok: true });
    }
    if (route === 'POST login') {
      const b = await readJson(req, 1e4), login = lc(b.login), key = login + '|' + req.socket.remoteAddress;
      throttle(key);
      const r = db.get('SELECT * FROM users WHERE login = ? AND active = 1', login);
      const ok = checkPass(String(b.password || ''), r ? r.pass : DUMMY);
      if (!r || !ok) { fail(key); audit(null, 'Неудачный вход', '', login); throw new HttpError(401, 'Неверный логин или пароль'); }
      fails.delete(key); audit(pubUser(r), 'Вход'); startSession(res, r.id);
      return send(res, 200, { ok: true });
    }
    const u = auth(req);
    if (!u) throw new HttpError(401, 'Войдите в систему');
    if (route === 'POST logout') { db.run('DELETE FROM sessions WHERE hash = ?', u.sessionHash); res.setHeader('Set-Cookie', 'prk=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return send(res, 200, { ok: true }); }
    if (route === 'POST password') {
      const b = await readJson(req, 1e4), key = u.login + '|' + req.socket.remoteAddress;
      throttle(key);
      if (!checkPass(String(b.old || ''), db.get('SELECT pass FROM users WHERE id = ?', u.id).pass)) { fail(key); throw bad('Текущий пароль указан неверно'); }
      checkNewPass(b.password);
      if (b.password === b.old) throw bad('Новый пароль совпадает со старым');
      db.run('UPDATE users SET pass = ?, must_change = 0 WHERE id = ?', hashPass(b.password), u.id);
      db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', u.id, u.sessionHash);
      audit(u, 'Сменил пароль');
      return send(res, 200, { ok: true });
    }
    if (u.mustChange) throw new HttpError(403, 'Сначала смените временный пароль', { mustChange: true });

    switch (route) {
      /* приказы */
      case 'GET orders': {
        const w = ['1=1'], a = [];
        if (!isOffice(u)) { w.push(`cat IN (${u.sections.map(() => '?').join(',') || "''"})`); a.push(...u.sections); }
        if (q.get('status')) { w.push('status = ?'); a.push(q.get('status')); }
        if (q.get('cat')) { w.push('cat = ?'); a.push(q.get('cat')); }
        const t = lc(q.get('q')).replace(/[%_\\]/g, '\\$&');
        if (t) { w.push("(search LIKE ? ESCAPE '\\' OR number LIKE ? ESCAPE '\\')"); a.push('%' + t + '%', '%' + str(q.get('q')).replace(/[%_\\]/g, '\\$&') + '%'); }
        const items = db.all(`SELECT o.id, o.type, o.cat, o.status, o.number, o.date, o.title, o.who, o.updated, o.annulled_by annulled, o.scan_name scan, u.name author, o.author author_id
          FROM orders o JOIN users u ON u.id = o.author WHERE ${w.map(x => x.replace(/^(cat|status) /, 'o.$1 ')).join(' AND ')} ORDER BY o.updated DESC LIMIT 500`, ...a);
        const review = isOffice(u) ? db.get("SELECT COUNT(*) n FROM orders WHERE status = 'review'").n : 0;
        return send(res, 200, { items, review });
      }
      case 'POST orders': return send(res, 200, full(u, putOrder(u, await readJson(req), null)));
      case 'GET orders/:': return send(res, 200, full(u, getOrder(u, p[1])));
      case 'PUT orders/:': {
        const r = getOrder(u, p[1]), b = await readJson(req), fresh = getOrder(u, p[1]);
        if (!rights(u, fresh).edit) throw new HttpError(409, 'Приказ уже отправлен на согласование или подписан', { stale: true });
        if (b.rev !== fresh.rev) throw new HttpError(409, 'Этот приказ уже изменил другой сотрудник', { stale: true });
        return send(res, 200, full(u, putOrder(u, b, r)));
      }
      case 'DELETE orders/:': {
        const r = getOrder(u, p[1]);
        if (!rights(u, r).del) throw new HttpError(403, 'Удалить можно только свой черновик');
        db.tx(() => { db.run('DELETE FROM order_students WHERE order_id = ?', r.id); db.run('DELETE FROM orders WHERE id = ?', r.id); audit(u, 'Удалён черновик', r.id, r.title); });
        return send(res, 200, { ok: true });
      }
      case 'GET orders/:/history': { const r = getOrder(u, p[1]); return send(res, 200, db.all('SELECT ts, who, action, info FROM audit WHERE entity = ? ORDER BY id', r.id)); }
      case 'POST orders/:/submit': {
        const r = getOrder(u, p[1]); await readJson(req);
        if (!rights(u, r).submit) throw new HttpError(409, 'Приказ уже не черновик', { stale: true });
        const o = parseOrder(r), miss = tpl.missing(o);
        if (!(str(o.signerName) || getSettings().signerName)) miss.push({ label: 'Инициалы и фамилия подписанта' });
        if (!r.date) miss.push({ label: 'Дата приказа' });
        if (miss.length) throw bad('Не заполнено: ' + miss.slice(0, 5).map(x => x.label).join(', ') + (miss.length > 5 ? ` и ещё ${miss.length - 5}` : ''));
        db.tx(() => { db.run("UPDATE orders SET status='review', comment='', rev=rev+1, updated=? WHERE id=?", now(), r.id); audit(u, 'Отправлен на согласование', r.id); });
        return send(res, 200, full(u, getOrder(u, r.id)));
      }
      case 'POST orders/:/recall': case 'POST orders/:/return': {
        const r = getOrder(u, p[1]), b = await readJson(req), back = p[2] === 'return', can = rights(u, r), text = str(b.comment, 1000);
        if (!(back ? can.decide : can.recall)) throw new HttpError(409, 'Сейчас это действие недоступно', { stale: true });
        if (back && !text) throw bad('Напишите, что исправить');
        db.tx(() => { db.run("UPDATE orders SET status='draft', comment=?, rev=rev+1, updated=? WHERE id=?", back ? text : '', now(), r.id); audit(u, back ? 'Возвращён на доработку' : 'Отозван с согласования', r.id, text); });
        return send(res, 200, full(u, getOrder(u, r.id)));
      }
      case 'POST orders/:/sign': {
        const b = await readJson(req), r = getOrder(u, p[1]);
        if (!rights(u, r).decide) throw new HttpError(409, 'Зарегистрировать можно только приказ на согласовании', { stale: true });
        if (b.rev !== r.rev) throw new HttpError(409, 'Приказ изменился, откройте его заново', { stale: true });
        const number = str(b.number, 40).replace(/^№\s*/, ''), date = str(b.date, 10), html = String(b.html || '');
        if (!number) throw bad('Укажите номер приказа');
        if (!isDate(date)) throw bad('Укажите дату приказа');
        if (!html || html.length > 6e6) throw bad('Нет текста приказа');
        const year = +date.slice(0, 4);
        if (db.get("SELECT 1 FROM orders WHERE status='signed' AND cat=? AND year=? AND number=?", r.cat, year, number)) throw bad(`Номер ${number} за ${year} год уже занят`);
        const eff = db.tx(() => {
          db.run("UPDATE orders SET status='signed', number=?, year=?, date=?, html=?, comment='', signed_at=?, rev=rev+1, updated=? WHERE id=?", number, year, date, html, now(), now(), r.id);
          const e = applyEffects(u, { ...parseOrder(r), number, date });
          audit(u, 'Подписан и зарегистрирован', r.id, `№ ${number} от ${human(date)}` + (e.done ? `; карточек обновлено: ${e.done}` : ''));
          return e;
        });
        return send(res, 200, { order: full(u, getOrder(u, r.id)), effects: eff });
      }
      case 'PUT orders/:/scan': {
        const r = getOrder(u, p[1]), name = str(q.get('name'), 150), ext = path.extname(name).toLowerCase();
        if (!rights(u, r).scan) throw new HttpError(403, 'Скан прикладывают к подписанному приказу');
        if (!SCAN_TYPES[ext]) throw bad('Скан должен быть в PDF, JPG или PNG');
        const buf = await readBody(req, 25e6);
        const okSig = ext === '.pdf' ? buf.subarray(0, 5).toString() === '%PDF-' : ext === '.png' ? buf.subarray(1, 4).toString() === 'PNG' : buf[0] === 0xff && buf[1] === 0xd8;
        if (!okSig) throw bad('Содержимое файла не соответствует расширению');
        const file = path.join(dataDir, 'scans', r.id);
        if (r.scan_name) fs.renameSync(file, file + '.' + Date.now() + '.old');            // прежний скан не теряется
        fs.writeFileSync(file, buf);
        db.run('UPDATE orders SET scan_name=?, scan_type=? WHERE id=?', name, SCAN_TYPES[ext], r.id); audit(u, r.scan_name ? 'Заменён скан' : 'Приложен скан', r.id, name);
        return send(res, 200, full(u, getOrder(u, r.id)));
      }
      case 'GET orders/:/scan': {
        const r = getOrder(u, p[1]);
        if (!r.scan_name) throw new HttpError(404, 'Скан не приложен');
        res.writeHead(200, { 'Content-Type': r.scan_type, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(r.scan_name)}`, 'Cache-Control': 'no-store' });
        return fs.createReadStream(path.join(dataDir, 'scans', r.id)).on('error', () => res.destroy()).pipe(res);
      }
      case 'GET next-number': return send(res, 200, { number: nextNumber(str(q.get('cat')), +str(q.get('date')).slice(0, 4) || new Date().getFullYear()) });

      /* реестр студентов */
      case 'GET students': if (!canStudents(u)) throw new HttpError(403, 'Нет доступа к реестру'); return send(res, 200, listStudents(q));
      case 'GET facets': {
        if (!canStudents(u)) return send(res, 200, { programs: [], groups: [], courses: [] });
        const col = c => db.all(`SELECT DISTINCT ${c} v FROM students WHERE ${c} <> '' ORDER BY ${c} LIMIT 1000`).map(r => r.v);
        const extra = getSettings().programs.split('\n').map(s => s.trim()).filter(Boolean);
        return send(res, 200, { programs: [...new Set([...extra, ...col('program')])], groups: col('grp'), courses: col('course') });
      }
      case 'POST match': {
        if (!canStudents(u)) return send(res, 200, []);
        const b = await readJson(req);
        return send(res, 200, (Array.isArray(b.fios) ? b.fios : []).slice(0, 3000).map(f => {
          const s = db.all(`SELECT id, ${S_FIELDS.join(', ')} FROM students WHERE fio_lc = ? LIMIT 5`, lc(f));
          return s.length === 1 ? s[0] : { n: s.length };
        }));
      }
      case 'POST students/:': {
        if (p[1] !== 'import') break;
        if (!inSection(u, 'stud')) throw new HttpError(403, 'Нет права менять реестр');
        const b = await readJson(req, 25e6);
        return send(res, 200, importStudents(u, b.rows, !!b.dry));
      }
      case 'POST students': case 'PUT students/:': {
        if (!inSection(u, 'stud')) throw new HttpError(403, 'Нет права менять реестр');
        const s = p[1] ? db.get('SELECT * FROM students WHERE id = ?', +p[1]) : null;
        if (p[1] && !s) throw new HttpError(404, 'Карточка не найдена');
        const f = studentInput(await readJson(req));
        if (!s && !f.fio) throw bad('Укажите ФИО');
        if (f.code && db.get('SELECT 1 FROM students WHERE code = ? AND id <> ?', f.code, s ? s.id : 0)) throw bad('Такой код уже есть у другого обучающегося');
        const id = db.tx(() => { const x = writeStudent(u.name, s, f); audit(u, s ? 'Изменена карточка' : 'Добавлена карточка', 'student:' + x, f.fio || s.fio); return x; });
        return send(res, 200, { id });
      }
      case 'GET students/:': {
        if (!canStudents(u)) throw new HttpError(403, 'Нет доступа к реестру');
        const s = db.get('SELECT * FROM students WHERE id = ?', +p[1]);
        if (!s) throw new HttpError(404, 'Карточка не найдена');
        return send(res, 200, { student: { id: s.id, ...pick(s) },
          orders: db.all('SELECT o.id, o.title, o.number, o.date, o.status, o.annulled_by annulled FROM orders o WHERE o.cat = \'stud\' AND (o.id IN (SELECT order_id FROM order_students WHERE student_id = ?) OR o.id IN (SELECT order_id FROM student_events WHERE student_id = ?)) ORDER BY o.date DESC', s.id, s.id),
          events: db.all('SELECT ts, who, before, after, order_id FROM student_events WHERE student_id = ? ORDER BY id DESC LIMIT 50', s.id) });
      }

      /* управление */
      case 'GET users': needAdmin(u); return send(res, 200, db.all('SELECT * FROM users ORDER BY name').map(pubUser));
      case 'POST users': case 'PUT users/:': {
        needAdmin(u);
        const b = await readJson(req, 1e5), prev = p[1] ? db.get('SELECT * FROM users WHERE id = ?', +p[1]) : null;
        if (p[1] && !prev) throw new HttpError(404, 'Сотрудник не найден');
        const f = userFields(b, prev && pubUser(prev));
        if (!prev) {
          const login = lc(b.login);
          if (!/^[a-zа-я0-9._-]{3,40}$/i.test(login)) throw bad('Логин: от 3 символов, буквы, цифры, точка, дефис');
          if (db.get('SELECT 1 FROM users WHERE login = ?', login)) throw bad('Такой логин уже есть');
          checkNewPass(b.password);
          db.run('INSERT INTO users(login, name, role, sections, pass, must_change, created) VALUES(?,?,?,?,?,1,?)', login, f.name, f.role, f.sections, hashPass(b.password), now());
          audit(u, 'Добавлен сотрудник', '', `${f.name} (${login})`);
        } else {
          const active = b.active === undefined ? !!prev.active : !!b.active;
          if (prev.id === u.id && (!active || f.role !== 'admin')) throw bad('Нельзя отключить самого себя или снять с себя права администратора');
          if (b.password) checkNewPass(b.password);
          db.tx(() => {
            db.run('UPDATE users SET name=?, role=?, sections=?, active=? WHERE id=?', f.name, f.role, f.sections, active ? 1 : 0, prev.id);
            if (b.password) db.run('UPDATE users SET pass=?, must_change=1 WHERE id=?', hashPass(b.password), prev.id);
            if (!active || b.password) db.run('DELETE FROM sessions WHERE user_id = ?', prev.id);
            audit(u, 'Изменён сотрудник', '', f.name + (b.password ? ', новый пароль' : '') + (active ? '' : ', отключён'));
          });
        }
        return send(res, 200, { ok: true });
      }
      case 'PUT settings': {
        needAdmin(u);
        const b = await readJson(req, 1e6), s = { units: {}, sfx: {} };
        for (const k of ['nameRu', 'nameKz', 'cityRu', 'cityKz', 'signerPos', 'signerName', 'visas', 'exec', 'controlStud', 'model']) s[k] = str(b[k], 2000);
        s.programs = str(b.programs, 1e5); s.bilingual = !!b.bilingual; s.ctx = [4096, 8192, 16384].includes(+b.ctx) ? +b.ctx : 4096;
        for (const k of ['reg', 'acc', 'hr']) s.units[k] = str(b.units && b.units[k], 200) || DEF_SETTINGS.units[k];
        for (const k of SECTIONS) s.sfx[k] = str(b.sfx && b.sfx[k], 10);
        db.run('INSERT INTO settings(k, v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', 'org', JSON.stringify(s));
        settings = null; audit(u, 'Изменены настройки');
        return send(res, 200, getSettings());
      }
      case 'GET audit': needAdmin(u); return send(res, 200, db.all('SELECT ts, who, action, info FROM audit ORDER BY id DESC LIMIT 300'));
      case 'GET backup': {
        needAdmin(u);
        const f = path.join(dataDir, 'backups', 'download-' + crypto.randomUUID() + '.db');
        db.copyTo(f); audit(u, 'Скачана копия базы');
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="prikazy-${now().slice(0, 10)}.db"`, 'Cache-Control': 'no-store' });
        const s = fs.createReadStream(f); s.on('close', () => fs.rm(f, { force: true }, () => { })); res.on('close', () => s.destroy());
        return s.pipe(res);
      }

      /* локальный ИИ */
      case 'GET ai/:': if (p[1] === 'tags') return proxyAi(req, res, '/api/tags'); break;
      case 'POST ai/:': {
        if (p[1] !== 'chat') break;
        const b = await readJson(req, 1e6);
        return proxyAi(req, res, '/api/chat', JSON.stringify({ model: getSettings().model || str(b.model, 100), messages: b.messages, stream: true, keep_alive: '15m', options: b.options, format: b.format }));
      }
    }
    throw new HttpError(404, 'Нет такого адреса');
  }

  function serveStatic(res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC, rel), type = MIME[path.extname(file)];
    if (!type || !file.startsWith(path.resolve(PUBLIC) + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET') serveStatic(res, url.pathname);
      else { res.writeHead(405); res.end(); }
    } catch (e) {
      if (!(e instanceof HttpError) && !(e instanceof URIError)) console.error(now(), req.method, req.url, e);
      if (res.headersSent) return res.destroy();
      if (e instanceof HttpError) send(res, e.status, { error: e.message, ...e.extra });
      else send(res, e instanceof URIError ? 400 : 500, { error: 'Ошибка на сервере. Данные не изменены.' });
    }
  });
  server.requestTimeout = 0;
  const backup = () => { try { dailyBackup(db, dataDir); } catch (e) { console.error('Резервная копия не создана:', e.message); } };
  backup();
  const timer = setInterval(backup, 3600e3); timer.unref();
  return { server, db, close: () => new Promise(r => { clearInterval(timer); server.closeAllConnections(); server.close(() => { db.close(); r(); }); }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : ''; };
  const port = +arg('port') || 8737, lan = process.argv.includes('--lan');
  const app = createApp({ dataDir: path.resolve(arg('data') || path.join(HERE, '..', 'data')) });
  app.server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Порт ${port} уже занят` : e.message); process.exit(1); });
  app.server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => console.log(`Составитель приказов: http://localhost:${port}/${lan ? ' (доступен в сети)' : ''}`));
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => app.close().then(() => process.exit(0)));
}
