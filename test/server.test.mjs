// Проверка сервера: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/server.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prk-'));
let app, base;
function client() {
  let cookie = '';
  return async (method, p, body, extra = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + '/api/' + p, { method, headers: { ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), cookie, ...extra }, body: body ? raw ? body : JSON.stringify(body) : undefined });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { s: r.status, j };
  };
}
const admin = client(), ed = client(), hr = client(), off = client();
const ok = r => { assert.equal(r.s, 200, JSON.stringify(r.j)); return r.j; };
const PROG = '6B06101 «Информационные системы»';
const person = (s, x = {}) => ({ fio: s.fio, sid: s.id, course: s.course, group: s.grp, program: s.program, ...x });
const order = (type, people, fields, x = {}) => ({ type, date: '2026-12-22', data: { fields, people, basis: [{ doc: 'заявление', num: '', date: '2026-12-20' }], opts: {}, extra: [], control: '', ...x } });
const find = async fio => ok(await ed('GET', 'students?q=' + encodeURIComponent(fio))).items[0];
async function sign(id, number, date = '2026-12-22') { const r = ok(await off('GET', 'orders/' + id)); return off('POST', `orders/${id}/sign`, { rev: r.rev, number, date, html: '<p>текст</p>' }); }
async function through(body, number) { const o = ok(await ed('POST', 'orders', body)); ok(await ed('POST', `orders/${o.id}/submit`, {})); const r = ok(await sign(o.id, number)); return { id: o.id, ...r }; }

test.before(async () => { app = createApp({ dataDir: dir, ollama: 'http://127.0.0.1:1' }); await new Promise(r => app.server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + app.server.address().port; });
test.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('первая настройка, вход и роли', async () => {
  assert.equal(ok(await admin('GET', 'state')).setup, true);
  assert.equal((await admin('POST', 'setup', { name: 'Админ', login: 'admin', password: 'корот' })).s, 400);
  ok(await admin('POST', 'setup', { name: 'Админ', login: 'admin', password: 'parol-admin-1' }));
  assert.equal((await client()('POST', 'setup', { name: 'Х', login: 'evil', password: 'parol-evil-1' })).s, 403);
  assert.equal((await client()('GET', 'orders')).s, 401);
  for (const [login, role, sections] of [['reg', 'editor', ['stud']], ['kadry', 'editor', ['staff']], ['kanc', 'office', []]]) ok(await admin('POST', 'users', { name: login, login, role, sections, password: 'vremenny-1' }));
  for (const [c, login] of [[ed, 'reg'], [hr, 'kadry'], [off, 'kanc']]) {
    ok(await c('POST', 'login', { login, password: 'vremenny-1' }));
    assert.equal((await c('GET', 'orders')).s, 403, 'с временным паролем работать нельзя');
    ok(await c('POST', 'password', { old: 'vremenny-1', password: 'postoyanny-1' }));
    ok(await c('GET', 'orders'));
  }
  assert.equal((await ed('GET', 'users')).s, 403); assert.equal((await ed('PUT', 'settings', {})).s, 403); assert.equal((await off('GET', 'backup')).s, 403);
  assert.equal((await hr('GET', 'students')).s, 403, 'кадры не видят реестр студентов');
  ok(await admin('PUT', 'settings', { signerPos: 'Ректор', signerName: 'А.Б. Тестов', nameRu: 'ВУЗ', bilingual: true, sfx: { stud: '-С', staff: '-Л', main: '-О' } }));
});

test('подбор пароля и чужие сайты', async () => {
  const c = client();
  for (let i = 0; i < 5; i++) assert.equal((await c('POST', 'login', { login: 'nobody', password: 'x' })).s, 401);
  assert.equal((await c('POST', 'login', { login: 'nobody', password: 'x' })).s, 429);
  assert.equal((await ed('POST', 'orders', order('custom', [], {}), { origin: 'http://evil.example' })).s, 403);
  assert.equal((await fetch(base + '/..%2f..%2fserver%2fserver.mjs')).status, 404);
  assert.equal((await fetch(base + '/%2e%2e/server/server.mjs')).status, 404);
});

test('загрузка списка студентов', async () => {
  const rows = [{ fio: 'Иванов Иван Иванович', course: '2', grp: 'ИС-21', program: PROG, code: '001' }, { fio: 'Серикова Айгуль Маратовна', course: '2', grp: 'ИС-21', program: PROG, code: '002' },
    { fio: 'Ким Анна Сергеевна', course: '4', grp: 'ИС-19', program: PROG, code: '003' }, { fio: 'Безимени' }, { fio: 'Иванов Иван Иванович', code: '001' }];
  const dry = ok(await ed('POST', 'students/import', { rows, dry: true }));
  assert.deepEqual([dry.created, dry.errors.length], [3, 2]);
  assert.equal(ok(await ed('GET', 'students')).total, 0, 'проверка ничего не записывает');
  assert.equal(ok(await ed('POST', 'students/import', { rows })).created, 3);
  const again = ok(await ed('POST', 'students/import', { rows: [{ fio: 'Иванов Иван Иванович', code: '001', grp: 'ИС-22', course: '' }] }));
  assert.equal(again.updated, 1);
  const s = await find('иванов'); assert.equal(s.grp, 'ИС-22'); assert.equal(s.course, '2', 'пустая ячейка не стирает курс'); assert.equal(s.g, 'm');
});

test('путь приказа: черновик, согласование, возврат, подпись, реестр', async () => {
  const s = await find('Серикова');
  let o = ok(await ed('POST', 'orders', order('expel', [person(s)], { since: '2026-12-22' })));
  assert.match((await ed('POST', `orders/${o.id}/submit`, {})).j.error, /Причина/);
  assert.equal((await hr('GET', 'orders/' + o.id)).s, 404, 'кадры не видят приказ о студентах');
  const body = { ...order('expel', [person(s)], { since: '2026-12-22', reason: 'по собственному желанию' }), rev: o.rev };
  const o2 = ok(await ed('PUT', 'orders/' + o.id, body));
  assert.equal((await ed('PUT', 'orders/' + o.id, body)).s, 409, 'старая версия не перезаписывает новую');
  assert.equal(o2.title, 'Об отчислении обучающегося');
  o = ok(await ed('POST', `orders/${o.id}/submit`, {}));
  assert.equal((await ed('PUT', 'orders/' + o.id, { ...body, rev: o.rev })).s, 409, 'на согласовании править нельзя');
  assert.equal((await ed('POST', `orders/${o.id}/sign`, { rev: o.rev, number: '1', date: '2026-12-22', html: 'x' })).s, 409, 'сотрудник не регистрирует');
  assert.equal((await off('POST', `orders/${o.id}/return`, {})).s, 400);
  o = ok(await off('POST', `orders/${o.id}/return`, { comment: 'Проверьте дату' })); assert.equal(o.comment, 'Проверьте дату');
  ok(await ed('POST', `orders/${o.id}/submit`, {}));
  assert.equal(ok(await off('GET', 'next-number?cat=stud&date=2026-12-22')).number, '1-С');
  const r = ok(await sign(o.id, '1-С')); assert.equal(r.effects.done, 1); assert.equal(r.order.status, 'signed');
  assert.equal((await find('Серикова')).status, 'expelled');
  assert.equal((await ed('DELETE', 'orders/' + o.id)).s, 403, 'подписанный не удалить');
  assert.equal(ok(await off('GET', 'next-number?cat=stud&date=2026-12-22')).number, '2-С');
  assert.equal(ok(await off('GET', 'next-number?cat=stud&date=2027-01-10')).number, '1-С', 'с нового года номера сначала');
  const dup = ok(await ed('POST', 'orders', order('expel', [person(s)], { since: '2026-12-22', reason: 'по собственному желанию' })));
  assert.ok(dup.srv.some(c => c.lv === 'err' && /отчислен/.test(c.text)), 'повторное отчисление замечено');
  ok(await ed('POST', `orders/${dup.id}/submit`, {})); assert.match((await sign(dup.id, '1-С')).j.error, /занят/);

  // отмена возвращает карточку
  const c = await through(order('cancel_order', [], { refNum: '1-С', refDate: '2026-12-22', refTitle: 'Об отчислении обучающегося', reason: 'как изданный ошибочно' }, { ref: { id: o.id, cat: 'stud' } }), '2-С');
  assert.equal(c.order.cat, 'stud'); assert.equal((await find('Серикова')).status, 'active');
  assert.equal(ok(await ed('GET', 'orders/' + o.id)).annulledBy, c.id);
});

test('приказы обновляют реестр', async () => {
  let s = await find('Иванов');
  await through(order('academic_leave', [person(s)], { from: '2027-01-10', to: '2028-01-09', reason: 'в связи с призывом на воинскую службу' }), '10-С');
  s = await find('Иванов'); assert.deepEqual([s.status, s.until], ['leave', '2028-01-09']);
  await through(order('return_leave', [person(s, { group: 'ИС-23' })], { since: '2027-02-01' }), '11-С');
  s = await find('Иванов'); assert.deepEqual([s.status, s.grp, s.until], ['active', 'ИС-23', '']);
  await through(order('next_course', [person(s), person(await find('Серикова'))], { since: '2027-09-01', toCourse: '3' }), '12-С');
  assert.equal((await find('Иванов')).course, '3'); assert.equal((await find('Серикова')).course, '3');
  const k = await find('Ким');
  await through(order('graduate', [person(k)], { since: '2027-06-30', degree: 'бакалавра' }), '13-С'); assert.equal((await find('Ким')).status, 'graduated');
  await through(order('name_change', [person(await find('Серикова'))], { newFio: 'Петрова Айгуль Маратовна' }), '14-С'); assert.equal((await find('Петрова')).code, '002');
  await through(order('enroll', [{ fio: 'Ахметов Данияр Кайратович', group: 'ИС-26' }], { since: '2026-09-01', level: 'бакалавриат', program: PROG, course: '1', form: 'очная', funding: 'на платной основе' }), '15-С');
  s = await find('Ахметов'); assert.deepEqual([s.course, s.grp, s.status], ['1', 'ИС-26', 'active']);
  const card = ok(await ed('GET', 'students/' + s.id)); assert.equal(card.orders.length, 1, 'приказ виден в карточке');
});

test('скан и журнал', async () => {
  const list = ok(await off('GET', 'orders?status=signed&q=' + encodeURIComponent('иванов'))).items; assert.ok(list.length >= 3);
  const id = list[0].id;
  assert.equal((await off('PUT', `orders/${id}/scan?name=a.pdf`, Buffer.from('<html>'))).s, 400);
  assert.equal((await off('PUT', `orders/${id}/scan?name=a.exe`, Buffer.from('MZ'))).s, 400);
  assert.equal((await ed('PUT', `orders/${id}/scan?name=a.pdf`, Buffer.from('%PDF-1.4'))).s, 403);
  assert.equal(ok(await off('PUT', `orders/${id}/scan?name=a.pdf`, Buffer.from('%PDF-1.4 x'))).scan, 'a.pdf');
  assert.match((await off('GET', `orders/${id}/scan`)).j, /^%PDF/);
  assert.ok(ok(await ed('GET', `orders/${id}/history`)).some(h => h.action === 'Подписан и зарегистрирован'));
});

test('отключённый сотрудник теряет доступ, копия базы читается', async () => {
  const u = ok(await admin('GET', 'users')).find(x => x.login === 'kadry');
  ok(await admin('PUT', 'users/' + u.id, { ...u, active: false })); assert.equal((await hr('GET', 'orders')).s, 401);
  const me = ok(await admin('GET', 'users')).find(x => x.login === 'admin'); assert.equal((await admin('PUT', 'users/' + me.id, { ...me, active: false })).s, 400);
  assert.match((await admin('GET', 'backup')).j.slice(0, 15), /^SQLite format 3/);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some(f => /^prikazy-\d{4}-\d\d-\d\d\.db$/.test(f)));
});

test('ИИ: нет Ollama — понятная ошибка', async () => { assert.equal((await ed('GET', 'ai/tags')).s, 502); assert.equal((await client()('GET', 'ai/tags')).s, 401); });
