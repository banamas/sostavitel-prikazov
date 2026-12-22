'use strict';
/* =====================================================================
   КУАМ · Составитель приказов — локальный ИИ (Ollama).
   Модель работает на этом компьютере или на сервере университета;
   в интернет ничего не отправляется.
   ИИ используется для узких задач со строгим форматом ответа:
   понять описание, извлечь данные, сформулировать пункт, проверить текст.
   ===================================================================== */

const AI = { ok: false, reason: 'offline', models: [], busy: false, ctrl: null, t0: 0 };
const MODEL_PREF = ['gemma3:27b', 'gemma3:12b', 'qwen2.5:14b', 'gemma3:4b', 'qwen2.5:7b', 'qwen3:8b', 'qwen3:4b', 'qwen2.5:3b'];

async function aiPing(){
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch('/api/ai/tags', { signal: ctl.signal });
    clearTimeout(tm);
    if (!r.ok) throw new Error('offline');
    const j = await r.json();
    AI.models = (j.models || []).map(m => m.name).filter(n => !/embed/i.test(n));
    if (AI.models.length && !AI.models.includes(S.model)) { S.model = MODEL_PREF.find(p => AI.models.includes(p)) || AI.models[0]; }
    AI.ok = AI.models.length > 0;
    AI.reason = AI.ok ? '' : 'nomodel';
  } catch (e) {
    AI.ok = false; AI.models = []; AI.reason = 'offline';
  }
  if (typeof renderAiPill === 'function') renderAiPill();
  if (typeof cur !== 'undefined' && cur && view === 'order' && !cur.type) aiWarm();
  return AI.ok;
}

/* Проверка текста и перевод на казахский на маленьких моделях дают неверный результат, поэтому там они скрыты. */
function aiStrong(){ const m = /(\d+(?:\.\d+)?)b/i.exec(S.model || ''); return !m || +m[1] >= 12; }

function stripThink(s){ return String(s).replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim(); }

/* Один запрос к модели. Ответ читается потоком, чтобы можно было остановить и показать ход работы. */
/* Маленькая модель иногда зацикливается: «3 дня, 3 дня, 3 дня…». Такой ответ обрываем и пробуем ещё раз. */
const looped = s => /(\S.{0,38}?)\1{7,}$/s.test(s.slice(-400)) || /\s{60,}$/.test(s);
const AI_WAIT = 180e3;
async function aiChat(messages, opt){
  let late = false, tm = 0;
  const alive = () => { clearTimeout(tm); tm = setTimeout(() => { late = true; if (AI.ctrl) AI.ctrl.abort(); }, AI_WAIT); };
  alive();
  try {
    try { return await aiStream(messages, { ...opt, alive }); }
    catch (e) { if (!e.loop) throw e; return await aiStream(messages, { ...opt, alive, retry: true }); }
  }
  catch (e) { if (late) throw new Error('ИИ не отвечает уже 3 минуты. Обычно компьютеру не хватает памяти: закройте лишние программы и попробуйте ещё раз'); throw e; }
  finally { clearTimeout(tm); }
}
/* Загрузка модели в память занимает до минуты. Начинаем, пока человек ещё пишет. */
let warmAt = 0;
function aiWarm(){
  if (!AI.ok || AI.busy || Date.now() - warmAt < 10 * 60e3) return;
  warmAt = Date.now();
  fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: S.model, messages: [], options: { num_ctx: Math.max(4096, Number(S.ctx) || 4096) } }) }).then(r => r.text()).catch(() => { warmAt = 0; });
}
async function aiStream(messages, opt){
  opt = opt || {};
  const body = { model: S.model, messages, stream: true, options: { temperature: opt.retry ? 0.4 : opt.schema ? 0 : 0.2, ...(opt.retry ? { repeat_penalty: 1.25 } : {}), num_ctx: opt.ctx || Number(S.ctx) || 4096, num_predict: 2000 } };
  if (opt.schema) body.format = opt.schema;
  let r;
  try {
    r = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AI.ctrl ? AI.ctrl.signal : undefined });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('нет связи с Ollama. Сообщите администратору');
  }
  if (r.status === 502) throw new Error('нет связи с Ollama. Сообщите администратору');
  if (!r.ok) { let t = ''; try { t = (await r.json()).error || ''; } catch (e) {} throw new Error(t || ('ошибка Ollama ' + r.status)); }
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', out = '';
  const take = line => {
    line = line.trim();
    if (!line) return;
    const j = JSON.parse(line);
    if (j.error) throw new Error(j.error);
    if (j.message && j.message.content) { out += j.message.content; if (looped(out)) throw Object.assign(new Error('ИИ сбился и начал повторяться. Попробуйте описать короче'), { loop: true }); if (opt.onText) opt.onText(stripThink(out)); }
  };
  try { for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    opt.alive();
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) { take(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
  } } catch (e) { reader.cancel().catch(() => {}); throw e; }                    // модель тоже останавливается
  if (buf.trim()) take(buf);
  return stripThink(out);
}
function aiJson(text){
  text = String(text).trim();
  try { return JSON.parse(text); } catch (e) {}
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch (e) {} }
  throw new Error('модель ответила не в том формате. Попробуйте ещё раз');
}
/* Обёртка: занятость, таймер, кнопка «Стоп» */
async function aiRun(label, fn){
  if (AI.busy) throw new Error('агент ещё занят предыдущей задачей');
  AI.busy = true; AI.ctrl = new AbortController(); AI.t0 = Date.now();
  if (typeof setBusy === 'function') setBusy(label);
  try { return await fn(); }
  finally { AI.busy = false; AI.ctrl = null; if (typeof setBusy === 'function') setBusy(null); }
}

/* ---------- 1. Какой приказ нужен ---------- */
async function aiClassify(text){
  const list = TYPES.map(t => `${t.id} — ${t.name}${t.hint ? ' (' + t.hint + ')' : ''}`).join('\n');
  const schema = { type: 'object', properties: { type: { type: 'string', enum: [...TYPES.map(t => t.id), 'unknown'] } }, required: ['type'] };
  const out = await aiChat([
    { role: 'system', content: 'Ты помогаешь канцелярии университета. Определи, какой вид приказа нужен по описанию. Верни JSON с идентификатором вида из списка. Если описание не про приказ или ничего не подходит — «custom» для приказа на свободную тему, «unknown» если непонятно.' },
    { role: 'user', content: `Виды приказов:\n${list}\n\nОписание:\n"""\n${text.slice(0, 3000)}\n"""` }
  ], { schema, ctx: 4096 });
  const t = aiJson(out).type;
  return T[t] ? t : '';
}

/* ---------- 2. Извлечение данных ---------- */
const NUM_CUE = /приказ\S*\s*(№|N\s|номер)|приказ\S*\s+от\s/i, BNUM_CUE = /№|номер|(?<![A-Za-z])N\s*\d/i;
/* Число дней программа берёт из текста или считает по датам сама, модель здесь ошибается. */
const wants = (f, text) => !f.noAi && f.k !== 'days' && !(f.cue && !f.cue.test(text));
function extractSchema(t, text){
  // Предел длины не даёт модели писать в одно поле без конца.
  const lim = n => ({ type: 'string', maxLength: n });
  const strOrEnum = f => f.type === 'select' ? { type: 'string', enum: [...f.options, ''] } : lim(f.type === 'date' ? 10 : f.type === 'textarea' ? 300 : 140);
  const fp = {}, fr = [];
  for (const f of t.fields) { if (!wants(f, text)) continue; fp[f.k] = strOrEnum(f); fr.push(f.k); }
  const str = lim(60), props = { fields: { type: 'object', properties: fp, required: fr }, basis_doc: str }, req = ['fields', 'basis_doc'];
  if (NUM_CUE.test(text)) { props.number = str; props.date = str; req.push('number', 'date'); }
  if (BNUM_CUE.test(text)) { props.basis_num = str; req.push('basis_num'); }
  if (t.person) {
    const pp = { fio: lim(70) }, pr = ['fio'];
    for (const c of COLS[t.person]) if (wants(c, text)) { pp[c.k] = strOrEnum(c); pr.push(c.k); }
    props.people = { type: 'array', items: { type: 'object', properties: pp, required: pr } };
    req.push('people');
  }
  return { type: 'object', properties: props, required: req };
}
function extractGuide(t, text){
  const opts = f => f.type === 'select' ? ' Варианты: ' + f.options.map(x => '«' + x + '»').join(', ') + '.' : f.type === 'combo' ? ' Например: ' + f.options.slice(0, 4).join(' / ') + '. Верни одно значение.' : '';
  const L = NUM_CUE.test(text) ? ['number — номер самого приказа, если он назван', 'date — дата самого приказа, если она названа (не путай с датой события)'] : [];
  for (const f of t.fields) { if (!wants(f, text)) continue; L.push(`fields.${f.k} — ${f.ai || f.label}${f.type === 'date' ? ' (дата)' : ''}.${opts(f)}`); }
  if (t.person) {
    L.push('people — люди, которых касается приказ. У каждого:');
    L.push('   fio — фамилия, имя, отчество в именительном падеже');
    for (const c of COLS[t.person]) if (wants(c, text)) L.push(`   ${c.k} — ${c.ai || c.label}.${opts(c)}`);
  }
  L.push('basis_doc — документ-основание одним-двумя словами (заявление, служебная записка, протокол, акт…)');
  if (BNUM_CUE.test(text)) L.push('basis_num — номер этого документа');
  return L.join('\n');
}
function knownData(o){
  const t = T[o.type], k = {};
  if (o.number) k.number = o.number;
  const f = {};
  for (const x of t.fields) if (!x.noAi && x.k !== 'days' && x.type !== 'date' && fv(o, x.k) && fv(o, x.k) !== String(x.def)) f[x.k] = fv(o, x.k);
  if (Object.keys(f).length) k.fields = f;
  const ps = personsOf(o).filter(p => String(p.fio || '').trim()).map(p => { const r = { fio: p.fio }; for (const c of (COLS[t.person] || [])) if (p[c.k]) r[c.k] = p[c.k]; return r; });
  if (ps.length) k.people = ps;
  return Object.keys(k).length ? JSON.stringify(k) : '';
}
async function aiExtract(text, o){
  const t = T[o.type], known = knownData(o), year = new Date().getFullYear();
  const sys = 'Ты — ассистент канцелярии университета. Извлеки из текста сведения для приказа и верни JSON строго по схеме.\n' +
    'Правила:\n' +
    '1. Бери только то, что прямо сказано в тексте. Ничего не придумывай и не додумывай. Если сведения нет — пустая строка "".\n' +
    `2. Все даты пиши в формате ДД.ММ.ГГГГ. Сегодня ${todayHuman()}. Если год не назван — ${year}. «Завтра», «с понедельника» пересчитай от сегодняшней даты.\n` +
    '3. ФИО — полностью, в именительном падеже, в порядке «Фамилия Имя Отчество». Примеры: «отчислить Иванова Ивана Ивановича» → «Иванов Иван Иванович»; «Сериковой Айгуль Маратовне» → «Серикова Айгуль Маратовна». Если в тексте инициалы, оставь инициалы: «Иванов И.И.».\n' +
    '4. Должность и подразделение — в именительном падеже со строчной буквы: «доцента кафедры информатики» → должность «доцент», подразделение «кафедра информатики». Подразделение не названо — "".\n' +
    '5. Для полей с вариантами выбирай только из перечисленных вариантов или "".\n' +
    '6. Если людей несколько — каждого отдельным элементом people. Если новых людей в тексте нет — people пустой.\n' +
    '7. «Заявление от 5 ноября» — это дата документа, а не его номер и не дата события. Номер — только если в тексте стоит знак № или слово «номер».';
  const user = `Вид приказа: ${t.name}\n\nЧто нужно извлечь:\n${extractGuide(t, text)}\n` +
    (known ? `\nУже известно (это повторять не нужно; верни только новое или изменённое): ${known}\n` : '') +
    `\nТекст:\n"""\n${text.slice(0, 6000)}\n"""`;
  return aiJson(await aiChat([{ role: 'system', content: sys }, { role: 'user', content: user }], { schema: extractSchema(t, text), ctx: Math.max(4096, Number(S.ctx) || 4096) }));
}

function normFio(s){
  s = String(s || '').replace(/["«»]/g, '').replace(/\s+/g, ' ').trim();
  if (!s || /^(нет|не указан[оа]?|неизвестно|-|—)$/i.test(s)) return '';
  if (s === s.toLowerCase() || s === s.toUpperCase()) s = s.toLowerCase().split(' ').map(w => /\./.test(w) ? w.toUpperCase() : w.split('-').map(cap).join('-')).join(' ');
  return s;
}
function sameFio(a, b){
  const pa = String(a || '').toLowerCase().split(/\s+/), pb = String(b || '').toLowerCase().split(/\s+/);
  if (!pa[0] || !pb[0]) return false;
  return pa[0].slice(0, 4) === pb[0].slice(0, 4) && (!pa[1] || !pb[1] || pa[1][0] === pb[1][0]);
}
const EMPTYISH = /^(нет|не указан[оаы]?|неизвестно|отсутствует|-|—|н\/д)$/i;

/* ---------- Сверка ответа модели с исходным текстом ----------
   Маленькая модель путает даты, придумывает номера и искажает имена,
   поэтому всё проверяемое перепроверяется здесь, без ИИ. */
const RELATIVE_DATE = /завтра|сегодня|понедельник|вторник|сред[ауы]|четверг|пятниц|суббот|воскресен|недел/i;
/* Год не назван: берём ближайшую к сегодня дату. «С 1 февраля» в декабре — это следующий год, «с 25 декабря» в январе — прошлый. */
function nearDate(mon, day){
  const now = Date.parse(isoToday()), y = isoParts(isoToday()).y;
  return [y - 1, y, y + 1].map(v => mkIso(v, mon, day)).filter(Boolean).sort((a, b) => Math.abs(Date.parse(a) - now) - Math.abs(Date.parse(b) - now))[0] || '';
}
function yearFor(iso, ok, step){ let p = isoParts(iso); for (let i = 0; p && i < 6; i++, p = { ...p, y: p.y + step }) { const v = mkIso(p.y, p.m, p.d); if (v && ok(v)) return v; } return iso; }
function fixYears(list){
  const today = isoToday(), back = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10);
  list.forEach((d, i) => {
    if (!d.g) return;
    if (d.prep === 'от') { d.iso = yearFor(d.iso, v => v <= today, -1); return; }              // документ уже существует
    const start = d.prep === 'с' || d.prep === 'со', end = d.prep === 'по' || d.prep === 'до';
    if (start) { const e = list.slice(i + 1).find(x => x.prep === 'по' || x.prep === 'до'); if (e && !e.g) d.iso = yearFor(yearFor(d.iso, v => v >= e.iso, 1), v => v <= e.iso, -1); }
    if (end) { const s = list.slice(0, i).reverse().find(x => x.prep === 'с' || x.prep === 'со'); d.iso = s ? yearFor(yearFor(d.iso, v => v < s.iso, -1), v => v >= s.iso, 1) : yearFor(d.iso, v => v >= back, 1); }
  });
  return list;
}
/* «На год», «на 10 дней», «на полгода»: последний день срока. */
const NUM_WORD = { один: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, десять: 10 };
function durationEnd(text, from){
  const p = isoParts(from), m = /(?<![а-яё])на\s+(?:срок\s+(?:в\s+)?)?(?:(\d{1,3}|один|одну|два|две|три|четыре|пять|шесть|семь|десять)\s+)?(?:календарн\S+\s+)?(год|года|лет|полгода|месяц|месяца|месяцев|неделю|недели|недель|день|дня|дней)(?![а-яё])/i.exec(text);
  if (!p || !m) return '';
  const n = +m[1] || NUM_WORD[(m[1] || '').toLowerCase()] || 1, u = m[2].toLowerCase();
  const mon = /^(год|лет)/.test(u) ? 12 * n : u === 'полгода' ? 6 : /^месяц/.test(u) ? n : 0;
  const t = mon ? new Date(Date.UTC(p.y, p.m - 1 + mon, p.d)) : new Date(Date.UTC(p.y, p.m - 1, p.d + n * (/^недел/.test(u) ? 7 : 1)));
  return new Date(t - 864e5).toISOString().slice(0, 10);
}
/* Документ-основание, у которого в тексте стоит дата: «справка ВКК от 15 января». */
const DOC_STEMS = [['заявлени', 'заявление'], ['справк', 'справка'], ['заключени', 'заключение'], ['служебн', 'служебная записка'], ['протокол', 'протокол'], ['акт', 'акт'], ['представлени', 'представление'], ['приглашени', 'приглашение'], ['письм', 'письмо'], ['договор', 'договор'], ['решени', 'решение'], ['рапорт', 'рапорт']];
function basisDocOf(text, t){
  const m = /(?<![а-яё])((заявлени|справк|заключени|служебн|протокол|акт|представлени|приглашени|письм|договор|решени|рапорт)[а-яё]*(?:\s+(?:записк[а-яё]*|вкк|врачебн\S*(?:\s+[а-яё]+){0,2}))?)\s*(?:№\s*\S+\s*)?от\s+\d/i.exec(text);
  if (!m) return '';
  if (/вкк|врачебн/i.test(m[1])) return 'заключение врачебно-консультативной комиссии';
  const st = m[2].toLowerCase();
  return (t.docs || []).find(d => d.startsWith(st)) || DOC_STEMS.find(d => d[0] === st)[1];
}
/* Цель после слов «В целях» стоит в родительном падеже. Не уверены — лучше без вводной части, чем с ошибкой. */
function purposeGen(v){
  v = v.replace(/^(для|с целью|в целях)\s+/i, ''); const w = v.split(' ')[0].toLowerCase(), rest = v.slice(w.length);
  if (/(ния|тия|ции|сии|сти|ки|ства|ля)$/.test(w)) return w + rest;
  if (/(ние|тие)$/.test(w)) return w.slice(0, -1) + 'я' + rest;
  if (/(ция|сия|ка|сть)$/.test(w)) return w.slice(0, -1) + 'и' + rest;
  if (/ство$/.test(w)) return w.slice(0, -1) + 'а' + rest;
  return '';
}
/* Есть ли в тексте хотя бы половина слов этого значения: подразделения и группы модель иногда придумывает. */
function grounded(v, text){
  const flat = s => s.toLowerCase().replace(/ё/g, 'е'), w = flat(v).match(/[a-zа-яәіңғүұқөһ]{3,}|\d+/g) || [], toks = flat(text).match(/[a-zа-яәіңғүұқөһ]{2,}|\d+/g) || [];
  return !w.length || w.filter(x => toks.some(t => /\d/.test(x) ? t === x : lcp(t, x) >= Math.min(5, x.length - 1))).length * 2 >= w.length;
}
function scanDates(text){
  const out = [], LB = '(?<![а-яёА-ЯЁ\\d.])';
  const prep = '(?:(с|со|по|до|от|на)\\s+)?';
  const reW = new RegExp(LB + prep + '(\\d{1,2})(?:\\s*(?:по|[-–—])\\s*(\\d{1,2}))?\\s+(январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-яё]*(?:\\s+(\\d{4}))?', 'gi');
  let m;
  while ((m = reW.exec(text))) {
    const mon = MON_ROOT.findIndex(r => m[4].toLowerCase().startsWith(r)) + 1, p = (m[1] || '').toLowerCase(), g = !m[5], mk = d => g ? nearDate(mon, d) : mkIso(+m[5], mon, d);
    if (m[3]) { out.push({ prep: p || 'с', iso: mk(+m[2]), at: m.index, g }); out.push({ prep: 'по', iso: mk(+m[3]), at: m.index + 1, g }); }
    else out.push({ prep: p, iso: mk(+m[2]), at: m.index, g });
  }
  const reN = new RegExp(LB + prep + '(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})(?!\\d)', 'gi');
  while ((m = reN.exec(text))) out.push({ prep: (m[1] || '').toLowerCase(), iso: mkIso(+m[4] < 100 ? 2000 + +m[4] : +m[4], +m[3], +m[2]), at: m.index });
  return fixYears(out.filter(d => d.iso).sort((a, b) => a.at - b.at));
}
function lev(a, b){
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}
function lcp(a, b){ let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; }
const NOM_ENDS = ['', 'а', 'я', 'й', 'ь', 'ий', 'ый', 'ой', 'ая', 'яя', 'ел', 'ёл'];
function wordCands(w, fn, g, c){
  const out = new Set();
  for (let cut = 0; cut <= 3 && cut < w.length - 1; cut++) for (const e of NOM_ENDS) {
    const cand = w.slice(0, w.length - cut) + e;
    if (fn(cand, g, c) === w) out.add(cand);
  }
  return [...out];
}
/* Находит человека в тексте и восстанавливает именительный падеж по настоящему написанию.
   Возвращает ФИО или '' — если такого человека в тексте нет. */
function groundFio(fio, text){
  const m = fio.split(' ');
  const toks = [...text.matchAll(/[A-Za-zА-Яа-яЁёӘәІіҢңҒғҮүҰұҚқӨөҺһ]+(?:-[A-Za-zА-Яа-яЁёӘәІіҢңҒғҮүҰұҚқӨөҺһ]+)*/g)];
  const low = s => s.toLowerCase(), need = Math.min(4, m[0].length - 1);
  const hits = toks.map((t, i) => i).filter(i => lcp(low(toks[i][0]), low(m[0])) >= need);
  if (!hits.length) return '';
  if (m.length < 2 || /[.-]/.test(fio)) return fio;
  // В тексте инициалы: полного имени там нет, и выдумывать его нельзя.
  const ini = r => r ? m[0] + ' ' + r[1] + '.' + (r[2] ? r[2] + '.' : '') : '', UP = '([А-ЯЁӘІҢҒҮҰҚӨҺ])\\.\\s*(?:([А-ЯЁӘІҢҒҮҰҚӨҺ])\\.)?';
  for (const i of hits) { const r = ini(new RegExp('^\\s+' + UP).exec(text.slice(toks[i].index + toks[i][0].length))); if (r) return r; }
  for (const i of hits) {
    const seq = toks.slice(i, i + m.length);
    if (seq.length < m.length) continue;
    if (!seq.every((t, j) => j === 0 || (/^\s+$/.test(text.slice(seq[j - 1].index + seq[j - 1][0].length, t.index)) && low(t[0])[0] === low(m[j])[0]))) continue;
    const ws = seq.map(t => t[0] === low(t[0]) || t[0] === t[0].toUpperCase() ? cap(low(t[0])) : t[0]);
    if (ws.some(w => w.includes('-'))) return fio;
    const last = low(ws[ws.length - 1]), three = ws.length > 2;
    const gs = three && /(ич|ича|ичу|ичем|ичом|ұлы|улы|оглы)$/.test(last) ? ['m'] : three && /(на|ны|не|ну|ной|қызы|кызы)$/.test(last) ? ['f'] : ['m', 'f'];
    let best = null, bestD = Infinity;
    if (three ? /(ич|вна|чна|ұлы|улы|қызы|кызы)$/.test(last) : true) {
      const d = ws.reduce((s, w, j) => s + lev(low(w), low(m[j])), 0);
      if (d < bestD) { best = ws; bestD = d; }
    }
    const fns = [declSurname, declName, declPatr];
    for (const g of gs) for (const c of ['gen', 'dat', 'acc', 'ins']) {
      const pick = [];
      let d = 0;
      for (let j = 0; j < ws.length; j++) {
        const cs = wordCands(ws[j], fns[j], g, c);
        if (!cs.length) { d = Infinity; break; }
        const b = cs.reduce((x, y) => lev(low(y), low(m[j])) < lev(low(x), low(m[j])) ? y : x);
        pick.push(b); d += lev(low(b), low(m[j]));
      }
      if (d < bestD) { best = pick; bestD = d; }
    }
    if (best) return best.join(' ');
  }
  for (const i of hits) { const r = ini(new RegExp(UP + '\\s*$').exec(text.slice(Math.max(0, toks[i].index - 8), toks[i].index))); if (r) return r; }
  return [m[0], ...m.slice(1).filter(w => toks.some((t, i) => !hits.includes(i) && lcp(low(t[0]), low(w)) >= Math.max(2, w.length - 2)))].join(' ');
}

/* Модель иногда дописывает к ответу обрывки подсказки: «по болезни”, “в связи с призывом”, 15.01.2026”». Оставляем только сам ответ. */
function tidy(v, options){
  v = String(v == null ? '' : v).trim().replace(/^[“”"]+/, '');
  const cut = v.search(/[”“"]\s*[,;”“"«]|»\s*[”“"]/); if (cut >= 0) v = v.slice(0, cut + (v[cut] === '»' ? 1 : 0));
  v = v.replace(/[“”"\s,;]+$/, '');
  const low = v.toLowerCase(), own = (options || []).filter(o => low.includes(o.toLowerCase())).sort((a, b) => low.indexOf(a.toLowerCase()) - low.indexOf(b.toLowerCase()) || b.length - a.length);
  return own.length ? own[0] : v.length > 400 ? '' : v;
}
/* Переносит извлечённое в приказ. Возвращает список того, что заполнено. */
function mergeExtract(o, x, text){
  const t = T[o.type], got = [], notes = mergeExtract.notes = [];
  text = String(text || '');
  const clean = v => { v = String(v == null ? '' : v).trim().replace(/[,;]?\s*[^,;]*не указан\S*/i, '').trim(); return EMPTYISH.test(v) ? '' : v; };
  const dates = scanDates(text), relative = RELATIVE_DATE.test(text);
  const firstBy = ps => dates.find(d => ps.includes(d.prep));
  const dateFor = (k, raw) => {
    const byRole = (k === 'since' || k === 'from') ? firstBy(['с', 'со']) : k === 'to' ? firstBy(['по', 'до']) : k === 'deadline' ? firstBy(['до']) : null;
    if (byRole) return byRole.iso;
    const v = parseDate(raw), hit = v && dates.find(d => d.prep !== 'от' && d.iso.slice(5) === v.slice(5));
    return hit ? hit.iso : v && relative ? v : '';
  };
  const num = clean(x.number).replace(/^№\s*/, '');
  if (num && num !== o.number && /приказ\S*\s*(№|N\s|номер)/i.test(text)) { o.number = num; got.push('номер'); }
  const od = parseDate(clean(x.date));
  if (od && od !== o.date && /приказ\S*(\s*(№|N)\s*\S+)?\s+от\s/i.test(text)) { o.date = od; got.push('дата приказа'); }
  const xf = x.fields || {};
  for (const f of t.fields) {
    if (f.noAi || (f.cue && !f.cue.test(text))) continue;
    let v = clean(tidy(xf[f.k], f.type === 'combo' && f.options));
    if (f.k === 'days') { const m = /(\d{1,3})\s*(?:\([^)]*\)\s*)?(?:календарн\S*\s+)?(?:дн(?:я|ей)|день)(?![а-яё])/i.exec(text); if (m) v = m[1]; else { v = ''; if (firstBy(['с', 'со', 'по', 'до'])) o.daysManual = false; } }
    if (f.type === 'date') v = dateFor(f.k, v);
    if (v && f.k === 'place' && !grounded(v, text)) v = '';
    if (v && t.id === 'commission' && f.k === 'name') v = v.replace(/^((о\s+)?созда\S+\s+)?комисси\S*\s+/i, '');
    if (v && t.id === 'commission' && f.k === 'purpose') v = purposeGen(v);
    if (!v) continue;
    if (f.k === 'place' && /^[А-ЯЁӘІҢҒҮҰҚӨҺ][а-яёәіңғүұқөһ-]+$/.test(v)) v = 'г. ' + v;
    if (t.id === 'trip' && f.k === 'purpose' && !/^(для|с целью|в целях)\s/i.test(v)) v = 'для ' + v;
    if (f.type === 'date') { /* уже проверено */ }
    else if (f.type === 'select') { if (!f.options.includes(v)) continue; }
    else if (f.type === 'number' || f.k === 'course' || f.k === 'toCourse') { v = (v.match(/\d+/) || [''])[0]; if (!v) continue; }
    if (String(o.fields[f.k] == null ? '' : o.fields[f.k]) !== v) {
      o.fields[f.k] = v; got.push(f.label.replace(/\s*\(.*\)/, '').toLowerCase());
      if (f.k === 'days') o.daysManual = true;
    }
  }
  if (t.fields.some(f => f.k === 'from') && t.fields.some(f => f.k === 'to') && !firstBy(['по', 'до'])) {
    const end = durationEnd(text, o.fields.from);
    if (end && end !== o.fields.to) { o.fields.to = end; got.push('по'); notes.push(`Дату окончания посчитал от срока: ${dShort(end)}`); }
  }
  if (o.daysManual && +o.fields.days === daysIncl(o.fields.from, o.fields.to)) o.daysManual = false;
  if (t.person && Array.isArray(x.people)) {
    const cols = COLS[t.person];
    let list = x.people;
    if (!t.multi) list = list.slice(0, 1);
    for (const xp of list) {
      const raw = normFio(xp && xp.fio);
      const fio = raw ? groundFio(raw, text) : '';
      if (!fio) continue;
      let p = o.people.find(q => sameFio(q.fio, fio));
      if (!p) {
        p = o.people.find(q => !String(q.fio || '').trim());
        if (!p) { if (!t.multi && o.people.length) p = o.people[0]; else { p = { fio: '' }; o.people.push(p); } }
      }
      if (p.fio !== fio && (!p.fio || fio.split(' ').length >= String(p.fio).split(' ').length)) { p.fio = fio; delete p.over; got.push('ФИО'); }
      for (const c of cols) {
        let v = clean(tidy(xp[c.k]));
        if (!v || (c.cue && !c.cue.test(text))) continue;
        if (c.type === 'select' && !c.options.includes(v)) continue;
        if (c.k === 'course') { v = /курс/i.test(text) ? (v.match(/\d+/) || [''])[0] : ''; if (!v) continue; }
        else if (c.type !== 'select' && !grounded(v, text)) continue;
        if (c.k === 'position' || c.k === 'department') v = v[0].toLowerCase() === v[0] ? v : (/^[А-ЯЁ][а-яё]/.test(v) && !/^[А-ЯЁ][а-яё]+\s+[А-ЯЁ]/.test(v) ? v[0].toLowerCase() + v.slice(1) : v);
        if (p[c.k] !== v) { p[c.k] = v; if (c.k === 'position' || c.k === 'department') delete p.posOver; got.push(c.label.replace(/\s*\(.*\)/, '').toLowerCase()); }
      }
    }
  }
  let bdoc = basisDocOf(text, t) || clean(tidy(x.basis_doc)).toLowerCase();
  if (bdoc && !basisDocOf(text, t) && !grounded(bdoc, text)) bdoc = '';                       // документ, которого нет в описании, не выдумываем
  let bnum = clean(x.basis_num).replace(/^№\s*/, '');
  if (bnum && !new RegExp('(№|N|номер)\\s*' + bnum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(text)) bnum = '';
  const fromDate = firstBy(['от']), bdate = fromDate ? fromDate.iso : '';
  if (bdoc || bnum || bdate) {
    if (!o.basis.length) o.basis.push({ doc: '', num: '', date: '' });
    let row = bdoc ? o.basis.find(b => b.doc && b.doc.toLowerCase().slice(0, 5) === bdoc.slice(0, 5)) : null;
    if (!row) { row = o.basis[0]; if (bdoc && !row.date && !row.num && row.doc !== 'заявление') row.doc = bdoc; else if (bdoc && row.doc) { row = { doc: bdoc, num: '', date: '' }; o.basis.push(row); } }
    if (bnum && row.num !== bnum) row.num = bnum;
    if (bdate && row.date !== bdate) { row.date = bdate; got.push('дата основания'); }
  }
  if (t.derive) t.derive(o, '*');
  const used = new Set([...Object.values(o.fields), ...o.basis.map(b => b.date)]), ys = [...new Set(dates.filter(d => d.g && used.has(d.iso)).map(d => d.iso.slice(0, 4)))].sort();
  if (ys.length) notes.unshift(`Год вы не назвали, поставил ${ys.join(' и ')}`);
  return [...new Set(got)];
}

/* ---------- 3. Свободный приказ по описанию ---------- */
async function aiDraftCustom(text){
  const schema = { type: 'object', properties: { title: { type: 'string' }, preamble: { type: 'string' }, clauses: { type: 'array', items: { type: 'string' } } }, required: ['title', 'preamble', 'clauses'] };
  const sys = 'Ты — ассистент канцелярии университета. По описанию составь проект приказа по основной деятельности в официально-деловом стиле. Верни JSON:\n' +
    'title — заголовок, начинается с «О» или «Об» (например: «О проведении Дня открытых дверей»);\n' +
    'preamble — вводная часть без слова «ПРИКАЗЫВАЮ» (например: «В целях организации…»); может быть пустой;\n' +
    'clauses — пункты распорядительной части без номеров. Каждый пункт начинается с глагола в неопределённой форме («Провести…», «Назначить…») или с исполнителя в дательном падеже («Деканам факультетов обеспечить…») и содержит срок, если он назван.\n' +
    'Не придумывай фамилии, даты и суммы, которых нет в описании: если чего-то не хватает — напиши [уточнить]. Пункт о контроле исполнения не добавляй.';
  return aiJson(await aiChat([{ role: 'system', content: sys }, { role: 'user', content: `Сегодня ${todayHuman()}.\nОписание:\n"""\n${text.slice(0, 6000)}\n"""` }], { schema, ctx: Math.max(4096, Number(S.ctx) || 4096) }));
}

/* ---------- 4. Сформулировать пункт ---------- */
async function aiClause(text, onText){
  const sys = 'Ты — редактор канцелярии университета. Перепиши поручение как один пункт распорядительной части приказа в официально-деловом стиле. ' +
    'Начинай с исполнителя в дательном падеже («Декану факультета…») или с глагола в неопределённой форме («Обеспечить…», «Назначить…»). Одно-два предложения. ' +
    'Без номера пункта, без кавычек и без пояснений. Не добавляй сведений, которых нет в исходном тексте. Верни только текст пункта.';
  const out = await aiChat([{ role: 'system', content: sys }, { role: 'user', content: text }], { onText, ctx: 4096 });
  return out.replace(/^["«\s]+|["»\s]+$/g, '').replace(/^\d+[.)]\s*/, '');
}

/* ---------- 5. Проверка ---------- */
async function aiCheck(text){
  const schema = { type: 'object', properties: { remarks: { type: 'array', items: { type: 'object', properties: { level: { type: 'string', enum: ['ошибка', 'замечание'] }, text: { type: 'string' } }, required: ['level', 'text'] } } }, required: ['remarks'] };
  const sys = 'Ты — внимательный корректор канцелярии университета. Проверь проект приказа и перечисли только настоящие проблемы:\n' +
    '— опечатки и орфографические ошибки;\n— несогласованные падежи, род и число (например: «отчислить Иванова Анну»);\n— противоречия в датах и сроках;\n' +
    '— пропущенные сведения (пометки в квадратных скобках) и незаконченные фразы.\n' +
    'Не предлагай стилистических улучшений, не переписывай стандартные формулировки приказа и не проверяй ссылки на статьи законов. ' +
    'Каждое замечание — одно короткое предложение с цитатой места. Если проблем нет — верни пустой список remarks.';
  const j = aiJson(await aiChat([{ role: 'system', content: sys }, { role: 'user', content: `Сегодня ${todayHuman()}.\nПроект приказа:\n"""\n${text.slice(0, 7000)}\n"""` }], { schema, ctx: Math.max(4096, Number(S.ctx) || 4096) }));
  return Array.isArray(j.remarks) ? j.remarks.filter(r => r && String(r.text || '').trim()).slice(0, 8) : [];
}

/* ---------- 6. Черновик перевода на казахский ---------- */
async function aiTranslate(text, onText){
  const sys = 'Ты — переводчик официальных документов с русского на казахский язык (ресми іс қағаздар стилі). Переведи текст приказа.\n' +
    'Требования: сохрани структуру, абзацы и нумерацию пунктов; фамилии, имена, отчества, даты, номера, коды образовательных программ и названия в кавычках не изменяй; ' +
    '«ПРИКАЗЫВАЮ:» переводи как «БҰЙЫРАМЫН:», «Основание:» — как «Негіздеме:». Верни только перевод, без пояснений.';
  return aiChat([{ role: 'system', content: sys }, { role: 'user', content: text }], { onText, ctx: Math.max(8192, Number(S.ctx) || 4096) });
}
