// Проверка правил без ИИ: год, сроки, ФИО, основание. Ответ модели подставлен, в том числе с её типичными ошибками.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const A = new URL('../public/assets/', import.meta.url);
function load(today) {
  class D extends Date { constructor(...a) { if (a.length) super(...a); else super(today + 'T10:00:00'); } static now() { return new Date(today + 'T10:00:00').getTime(); } }
  const c = vm.createContext({ Date: D, console }); c.S = { units: {}, controlStud: '' };
  for (const f of ['lang.js', 'types.js', 'ai.js']) vm.runInContext(fs.readFileSync(new URL(f, A), 'utf8'), c, { filename: f });
  return (type, text, x) => {
    c.arg = { type, text, x };
    return JSON.parse(vm.runInContext(`(() => { const t = T[arg.type], o = { type: arg.type, fields: {}, people: t.person ? [{ fio: '' }] : [], basis: (t.basis || []).map(d => ({ doc: d, num: '', date: '' })), opts: {}, extra: [] };
      const got = mergeExtract(o, arg.x, arg.text); return JSON.stringify({ o, got, notes: mergeExtract.notes, miss: missing(o).map(m => m.label), pre: t.preamble(o), found: detectType(arg.text), schema: extractSchema(t, arg.text) }); })()`, c));
  };
}
const dec = load('2026-12-22'), jan = load('2027-01-10');
const ab = r => [r.o.fields.from, r.o.fields.to];

test('год: ближайший к сегодня, конец не раньше начала', () => {
  const f = { from: '01.02.2026', to: '30.06.2026' };
  let r = dec('scholarship', 'повышенная стипендия с 1 февраля по 30 июня', { fields: f });
  assert.deepEqual(ab(r), ['2027-02-01', '2027-06-30']); assert.match(r.notes.join(), /Год вы не назвали, поставил 2027/);
  assert.deepEqual(ab(dec('trip', 'с 25 декабря по 8 января', { fields: {} })), ['2026-12-25', '2027-01-08']);
  assert.deepEqual(ab(jan('trip', 'с 25 декабря по 8 января', { fields: {} })), ['2026-12-25', '2027-01-08']);
  assert.deepEqual(ab(dec('trip', 'с 1 февраля по 5 февраля 2028 года', { fields: {} })), ['2028-02-01', '2028-02-05']);
  assert.equal(dec('expel', 'отчислить с 10 ноября', { fields: { since: '10.11.2026' } }).o.fields.since, '2026-11-10', 'недавнее прошлое остаётся');
  r = dec('expel', 'отчислить с 10 ноября 2025 года', { fields: { since: '10.11.2025' } }); assert.equal(r.o.fields.since, '2025-11-10'); assert.equal(r.notes.length, 0, 'названный год не трогаем');
  assert.equal(dec('commission', 'комиссия, срок до 1 марта', { fields: { deadline: '01.03.2026' } }).o.fields.deadline, '2027-03-01');
});
test('дни командировки считает программа, а не модель', () => {
  let r = dec('trip', 'командировка в Алматы 3-5 февраля на конференцию', { fields: { days: '2', place: 'Алматы', purpose: 'участия в конференции' } });
  assert.deepEqual([...ab(r), r.o.fields.days], ['2027-02-03', '2027-02-05', '3']); assert.equal(r.o.fields.place, 'г. Алматы');
  r = dec('vacation', 'отпуск на 14 календарных дней с 1 февраля', { fields: {} }); assert.deepEqual([...ab(r), r.o.fields.days], ['2027-02-01', '2027-02-14', '14']);
  assert.ok(!('days' in r.schema.properties.fields.properties));
});
test('срок словами: «на год», «на полгода»', () => {
  let r = dec('academic_leave', 'Серикова просит академ по болезни с 1 февраля на год, справка ВКК от 15 января', { fields: { from: '01.02.2026' }, people: [{ fio: 'Серикова Айгуль Маратовна' }], basis_doc: 'заявление' });
  assert.equal(r.found, 'academic_leave'); assert.deepEqual(ab(r), ['2027-02-01', '2028-01-31']); assert.equal(r.o.people[0].fio, 'Серикова', 'имя и отчество не выдуманы');
  assert.deepEqual(r.o.basis, [{ doc: 'заявление', num: '', date: '' }, { doc: 'заключение врачебно-консультативной комиссии', num: '', date: '2026-01-15' }]);
  assert.equal(dec('academic_leave', 'академический отпуск с 1 февраля на полгода', { fields: {} }).o.fields.to, '2027-07-31');
  assert.equal(dec('academic_leave', 'академический отпуск с 1 февраля, на 2 курсе', { fields: {} }).o.fields.to, undefined);
});
test('ФИО: только то, что написал человек', () => {
  const fio = (text, f, type = 'commission') => dec(type, text, { fields: {}, people: [{ fio: f, position: 'проректор' }] }).o.people[0].fio;
  assert.equal(fio('председатель проректор Иванов И.И., срок до 1 марта', 'Иванов Иван Иванович'), 'Иванов И.И.');
  assert.equal(fio('председатель И. И. Иванов', 'Иванов Иван Иванович'), 'Иванов И.И.');
  assert.equal(fio('стипендию Абишеву Ивану', 'Абишев Иван Иванович', 'scholarship'), 'Абишев Иван');
  assert.equal(fio('отчислить Иванова Ивана Ивановича', 'Иванов Иван Иванович', 'expel'), 'Иванов Иван Иванович');
  assert.equal(fio('отправь доцента Ким Веру Павловну', 'Ким Вера Павловна', 'trip'), 'Ким Вера Павловна');
  const p = dec('trip', 'отправь доцента Ким Веру Павловну в командировку', { fields: {}, people: [{ fio: 'Ким Вера Павловна', position: 'доцент', department: 'кафедра' }] }).o.people[0];
  assert.equal(p.position, 'доцент'); assert.equal(p.department, undefined, 'подразделение не названо');
});
test('зацикленный ответ модели распознаётся, обычный нет', () => {
  const c = vm.createContext({ console }); vm.runInContext(fs.readFileSync(new URL('ai.js', A), 'utf8') + ';this.L = looped', c);
  assert.ok(c.L('"to": "05.02.2026 ' + '3 дня”, '.repeat(12))); assert.ok(c.L('{' + '\n'.repeat(80))); assert.ok(c.L('ааааааааааааааа'));
  assert.ok(!c.L('{\n  "fields": {\n    "place": "Алматы",\n    "from": "03.02.2026",\n    "to": "05.02.2026"\n  }\n}'));
  assert.ok(!c.L('{"people": [' + ['Абишев Иван', 'Ахметов Ержан', 'Ким Вера', 'Серикова Айгуль', 'Иванов Пётр', 'Омарова Гульнар', 'Ли Анна', 'Тен Олег'].map(f => '\n    {\n      "fio": "' + f + '",\n      "course": "2",\n      "group": "ИС-21"\n    }').join(',')));
});
test('у каждого поля в схеме есть предел длины, «создать комиссию» не повторяется', () => {
  const r = dec('commission', 'создать комиссию по списанию мебели до 1 марта', { fields: { name: 'создать комиссию по списанию мебели' } });
  assert.equal(r.o.fields.name, 'по списанию мебели');
  assert.equal(dec('commission', 'комиссия по списанию мебели', { fields: { name: 'по списанию мебели' } }).o.fields.name, 'по списанию мебели');
  const walk = s => s.type === 'string' ? assert.ok(s.enum || s.maxLength) : s.items ? walk(s.items) : Object.values(s.properties).forEach(walk);
  for (const [t, x] of [['commission', 'комиссия'], ['academic_leave', 'академ'], ['trip', 'командировка']]) walk(dec(t, x, {}).schema);
});
test('документ-основание, которого нет в описании, не появляется', () => {
  const docs = (text, d) => dec('trip', text, { fields: {}, basis_doc: d }).o.basis.map(b => b.doc).join();
  assert.ok(!docs('отправь доцента Ким в командировку в Алматы', 'заявление').includes('заявление'));
  assert.ok(docs('командировка Ким в Алматы по приглашению университета', 'приглашение').includes('приглашение'));
});
test('обрывки подсказки в ответ не попадают', () => {
  const real = 'по состоянию здоровья (на основании заключения врачебно-консультативной комиссии)”, “в связи с призывом на воинскую службу”, «в связи с рождением, усыновлением (удочерением) ребёнка»”, 15.01.2026”, 01.02.2026” ,';
  const reason = v => dec('academic_leave', 'академ по болезни с 1 февраля на год', { fields: { reason: v } }).o.fields.reason;
  assert.equal(reason(real), 'по состоянию здоровья (на основании заключения врачебно-консультативной комиссии)');
  assert.equal(reason('по семейным обстоятельствам'), 'по семейным обстоятельствам'); assert.equal(reason('в связи с обучением в «Болашак»'), 'в связи с обучением в «Болашак»');
  assert.equal(dec('trip', 'командировка в Алматы', { fields: { place: 'Алматы”, “Астана”' } }).o.fields.place, 'г. Алматы');
});
test('комиссия: падеж цели и состав', () => {
  const r = dec('commission', 'создать комиссию по списанию старой мебели, председатель проректор Иванов И.И.', { fields: { name: 'по списанию старой мебели', purpose: 'для списание старой мебели' }, people: [{ fio: 'Иванов Иван Иванович', role: 'председатель' }] });
  assert.equal(r.pre, 'В целях списания старой мебели'); assert.ok(r.miss.includes('Члены комиссии'));
});
