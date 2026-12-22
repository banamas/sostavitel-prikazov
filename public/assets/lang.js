'use strict';
/* =====================================================================
   КУАМ · Составитель приказов — язык: даты, числа, склонение ФИО,
   должностей и подразделений. Работает без ИИ, по правилам.
   ===================================================================== */

function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function cap(s){ s = String(s || ''); return s ? s[0].toUpperCase() + s.slice(1) : s; }

/* ---------- Даты ---------- */
const MON_RU = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const MON_ROOT = ['янв','фев','мар','апр','ма','июн','июл','авг','сен','окт','ноя','дек'];
const MON_KZ = ['қаңтар','ақпан','наурыз','сәуір','мамыр','маусым','шілде','тамыз','қыркүйек','қазан','қараша','желтоқсан'];
const WD_RU = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];

function pad2(n){ return String(n).padStart(2, '0'); }
function isoToday(){ const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function isoParts(iso){ const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; }
function mkIso(y, m, d){
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return '';
  return y + '-' + pad2(m) + '-' + pad2(d);
}
function dLong(iso){ const p = isoParts(iso); return p ? `${p.d} ${MON_RU[p.m - 1]} ${p.y} года` : ''; }
function dShort(iso){ const p = isoParts(iso); return p ? `${pad2(p.d)}.${pad2(p.m)}.${p.y}` : ''; }
function dKz(iso){ const p = isoParts(iso); return p ? `${p.y} жылғы ${p.d} ${MON_KZ[p.m - 1]}` : ''; }
function todayHuman(){ const d = new Date(); return dShort(isoToday()) + ' (' + WD_RU[d.getDay()] + ')'; }

/* «10.11.2026», «10 ноября 2026 г.», «2026-11-10» → ISO; иначе '' */
function parseDate(s){
  s = String(s || '').trim().toLowerCase();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return mkIso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/.exec(s);
  if (m) return mkIso(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{1,2})\s+([а-яё]+)\.?\s*(\d{4})?/.exec(s);
  if (m) {
    const i = MON_ROOT.findIndex(r => m[2].startsWith(r));
    if (i >= 0) return mkIso(m[3] ? +m[3] : new Date().getFullYear(), i + 1, +m[1]);
  }
  return '';
}
function daysIncl(a, b){
  const pa = isoParts(a), pb = isoParts(b);
  if (!pa || !pb) return 0;
  const n = Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 864e5) + 1;
  return n > 0 ? n : 0;
}
function plural(n, one, few, many){
  n = Math.abs(parseInt(n, 10)) || 0;
  const a = n % 10, b = n % 100;
  return (a === 1 && b !== 11) ? one : (a >= 2 && a <= 4 && (b < 10 || b >= 20)) ? few : many;
}
function calDays(n){ return `${n} ${plural(n, 'календарный день', 'календарных дня', 'календарных дней')}`; }

/* ---------- Склонение: общие помощники ---------- */
const SIBIL = 'гкхжчшщ';       // после них -и вместо -ы
const HUSH = 'жчшщц';          // после них -ем/-ей в творительном
const VOW_ALL = 'аеёиоуыэюяәіөұү';
function isUp(w){ return w.length > 1 && w === w.toUpperCase() && w !== w.toLowerCase(); }
function sfx(w, cut, add){ return (cut ? w.slice(0, -cut) : w) + (isUp(w) ? add.toUpperCase() : add); }
function E(c, gen, dat, acc, ins){ return { gen, dat, acc, ins }[c]; }

/* ---------- Пол по ФИО ---------- */
const F_NAMES = new Set(('айгерим айгерім асель әсел асел айгуль айгүл гульнар гүлнар гульнур гүлнұр айжан жанар дильназ ділназ томирис ' +
  'айсулу айсұлу сауле сәуле меруерт ботагоз ботагөз акмарал ақмарал айым айнур айнұр балжан гаухар гауһар жулдыз жұлдыз карлыгаш қарлығаш ' +
  'кымбат қымбат лаззат ләззат маржан назгуль назгүл нургуль нұргүл раушан шолпан шынар аружан айару инкар іңкәр нурай нұрай адель әдел ' +
  'аяулым айзере любовь нинель эсфирь рахиль жибек жібек зере каусар кәусар молдир мөлдір назым перизат сымбат улжан ұлжан гульшат гүлшат ' +
  'гульжан гүлжан бибигуль бибігүл зауре зәуре куралай құралай макпал мақпал салтанат толганай толғанай алтынай айсель ясмин дариға дарига ' +
  'гүлім гулим айдай еркежан жансая балнұр балнур ақбота акбота нұрсұлу нурсулу').split(' '));
const M_NAMES = new Set(('александр алексей андрей антон артём артем виктор владимир дмитрий евгений иван игорь максим михаил николай олег ' +
  'павел пётр петр роман сергей юрий нурлан нұрлан ерлан ержан серик серік бауыржан данияр даулет дәулет асхат азамат айдос алмас арман ' +
  'бекзат болат ғалым галым дархан ерболат жандос жанибек жәнібек канат қанат марат мурат мұрат нуржан нұржан олжас руслан рустем рүстем ' +
  'талгат талғат тимур темирлан темірлан ернар санжар мадияр мирас алихан әлихан абай айбек бекжан кайрат қайрат самат саят ильяс ілияс ' +
  'тимофей денис кирилл константин станислав вячеслав василий геннадий валерий анатолий борис георгий григорий леонид эдуард ярослав ' +
  'адиль әділ ануар әнуар арсен даурен дәурен диас елдос ерасыл жасулан жасұлан мейрам нурсултан нұрсұлтан рахим рахым сакен сәкен ' +
  'султан сұлтан тлеген төлеген чингиз шыңғыс эльдар елдар никита илья лука кузьма фома савва данила муса мұса иса мустафа абдулла ' +
  'ерик ерік берик берік кайсар қайсар нурболат нұрболат аскар асқар бахытжан бақытжан ермек жомарт куаныш қуаныш мухтар мұхтар ' +
  'нуркен нұркен оразбек сабит сәбит серикбол серікбол тохтар тоқтар умирзак өмірзақ шамиль эрик егор степан фёдор федор лев').split(' '));

function genderOf(fio){
  const p = String(fio || '').trim().toLowerCase().replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean);
  if (!p.length) return null;
  for (let i = 1; i < p.length; i++) {
    if (/(овна|евна|ична|инична|қызы|кызы|гызы|кизи)$/.test(p[i])) return 'f';
    if (p[i].length > 4 && /(ович|евич|ьич|ич|ұлы|улы|оглы|оғлы|углы|уулу)$/.test(p[i])) return 'm';
  }
  for (const w of p) {
    if (/(ова|ева|ёва|ина|ына|ская|цкая)$/.test(w) && w.length > 4) return 'f';
    if (/(ов|ев|ёв|ский|цкий)$/.test(w) && w.length > 3) return 'm';
  }
  if (/(ин|ын)$/.test(p[0]) && p[0].length > 4) return 'm';
  const n = p[1] || '';
  if (n) {
    if (F_NAMES.has(n)) return 'f';
    if (M_NAMES.has(n)) return 'm';
    if (/[ая]$/.test(n)) return 'f';
  }
  return null;
}

/* ---------- Склонение ФИО ---------- */
const INDECL = /(ұлы|улы|қызы|кызы|гызы|оглы|оғлы|углы|уулу|кизи|заде)$/;

function declSurname(w, g, c){
  const l = w.toLowerCase(), last = l.slice(-1), prev = l.slice(-2, -1);
  if (l.length < 2 || INDECL.test(l) || /(ко|ых|их|аго|яго|ово)$/.test(l)) return w;
  const nounA = () => VOW_ALL.includes(prev) ? w : sfx(w, 1, E(c, SIBIL.includes(prev) ? 'и' : 'ы', 'е', 'у', HUSH.includes(prev) ? 'ей' : 'ой'));
  const nounYa = () => (VOW_ALL.includes(prev) && prev !== 'и') ? w : sfx(w, 1, E(c, 'и', prev === 'и' ? 'и' : 'е', 'ю', 'ей'));
  if (g === 'm') {
    if (/(ов|ев|ёв|ин|ын)$/.test(l)) return sfx(w, 0, E(c, 'а', 'у', 'а', 'ым'));
    if (/ый$/.test(l) || (/ой$/.test(l) && l.length > 4)) return sfx(w, 2, E(c, 'ого', 'ому', 'ого', 'гкх'.includes(l.slice(-3, -2)) ? 'им' : 'ым'));
    if (/[кгх]ий$/.test(l)) return sfx(w, 2, E(c, 'ого', 'ому', 'ого', 'им'));
    if (/[жшчщн]ий$/.test(l)) return sfx(w, 2, E(c, 'его', 'ему', 'его', 'им'));
    if (last === 'й' || last === 'ь') return sfx(w, 1, E(c, 'я', 'ю', 'я', 'ем'));
    if (last === 'а') return nounA();
    if (last === 'я') return nounYa();
    if (VOW_ALL.includes(last)) return w;
    return sfx(w, 0, E(c, 'а', 'у', 'а', HUSH.includes(last) ? 'ем' : 'ом'));
  }
  if (/(ова|ева|ёва|ина|ына)$/.test(l)) return sfx(w, 1, E(c, 'ой', 'ой', 'у', 'ой'));
  if (/ая$/.test(l)) return sfx(w, 2, E(c, 'ой', 'ой', 'ую', 'ой'));
  if (/яя$/.test(l)) return sfx(w, 2, E(c, 'ей', 'ей', 'юю', 'ей'));
  if (last === 'а') return nounA();
  if (last === 'я') return nounYa();
  return w;                                   // женские фамилии на согласный не склоняются
}

const FLEET = { 'павел': 'Павл', 'лев': 'Льв', 'пётр': 'Петр', 'петр': 'Петр' };
function declName(w, g, c){
  const l = w.toLowerCase(), last = l.slice(-1), prev = l.slice(-2, -1);
  if (l.length < 2 || INDECL.test(l)) return w;
  if (g === 'm') {
    if (FLEET[l]) { const up = isUp(w); return (up ? FLEET[l].toUpperCase() : FLEET[l]) + (up ? E(c, 'А', 'У', 'А', 'ОМ') : E(c, 'а', 'у', 'а', 'ом')); }
    if (last === 'й' || last === 'ь') return sfx(w, 1, E(c, 'я', 'ю', 'я', 'ем'));
    if (last === 'а') return sfx(w, 1, E(c, SIBIL.includes(prev) ? 'и' : 'ы', 'е', 'у', HUSH.includes(prev) ? 'ей' : 'ой'));
    if (last === 'я') return sfx(w, 1, E(c, 'и', 'е', 'ю', 'ёй'));
    if (VOW_ALL.includes(last)) return w;
    return sfx(w, 0, E(c, 'а', 'у', 'а', HUSH.includes(last) ? 'ем' : 'ом'));
  }
  if (l === 'любовь') return sfx(w, 1, E(c, 'и', 'и', 'ь', 'ью'));
  if (last === 'я') return sfx(w, 1, E(c, 'и', prev === 'и' ? 'и' : 'е', 'ю', 'ей'));
  if (last === 'а') return sfx(w, 1, E(c, SIBIL.includes(prev) ? 'и' : 'ы', 'е', 'у', HUSH.includes(prev) ? 'ей' : 'ой'));
  return w;                                   // женские имена на согласный (Айгерим, Асель) не склоняем
}

function declPatr(w, g, c){
  const l = w.toLowerCase();
  if (INDECL.test(l)) return w;
  if (g === 'm' && /ич$/.test(l)) return sfx(w, 0, E(c, 'а', 'у', 'а', /(ильич|кузьмич|лукич|фомич)$/.test(l) ? 'ом' : 'ем'));
  if (g === 'f' && /на$/.test(l)) return sfx(w, 1, E(c, 'ы', 'е', 'у', 'ой'));
  return w;
}

/* ФИО в падеже: c = nom | gen | dat | acc | ins; g = 'm' | 'f' | null (авто) */
function declFio(fio, c, g){
  fio = String(fio || '').trim().replace(/\s+/g, ' ');
  if (!fio || c === 'nom') return fio;
  g = g || genderOf(fio);
  if (!g) return fio;
  return fio.split(' ').map((w, i) => {
    if (/[.\d«»"()]/.test(w)) return w;       // инициалы и прочее не трогаем
    const fn = i === 0 ? declSurname : i === 1 ? declName : declPatr;
    return w.split('-').map(x => x ? fn(x, g, c) : x).join('-');
  }).join(' ');
}
/* «Иванов И.И.» */
function fioShort(fio){
  const p = String(fio || '').trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return p[0] || '';
  return p[0] + ' ' + p.slice(1).map(x => /\./.test(x) ? x : x[0].toUpperCase() + '.').join('');
}
/* «И.И. Иванов» */
function fioSign(fio){
  const p = String(fio || '').trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return p[0] || '';
  return p.slice(1).map(x => /\./.test(x) ? x : x[0].toUpperCase() + '.').join('') + ' ' + p[0];
}
/* «Иванова И.И.» — фамилия в падеже + инициалы */
function fioShortIn(fio, c, g){
  const p = String(fio || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '';
  g = g || genderOf(fio);
  const s = g ? p[0].split('-').map(x => declSurname(x, g, c)).join('-') : p[0];
  return p.length < 2 ? s : s + ' ' + p.slice(1).map(x => /\./.test(x) ? x : x[0].toUpperCase() + '.').join('');
}

/* ---------- Должности ---------- */
const ADJ_NOUN = new Set(['заведующий','заведующая','управляющий','управляющая','дежурный','дежурная','рабочий','рабочая','служащий','горничная','вожатый','вожатая']);
const DOUBLE = new Set(['инженер','врач','секретарь','преподаватель','учитель','тренер','техник','мастер','лаборант','программист','специалист',
  'юрист','бухгалтер','экономист','менеджер','педагог','психолог','методист','библиотекарь','слесарь','электрик','водитель','оператор',
  'переводчик','дизайнер','аналитик','администратор','директор','член','художник','архитектор','социолог','воспитатель']);

function declAdj(w, c){
  const l = w.toLowerCase(), p3 = l.slice(-3, -2);
  if (/(ый|ой)$/.test(l)) return sfx(w, 2, E(c, 'ого', 'ому', 'ого', 'гкх'.includes(p3) ? 'им' : 'ым'));
  if (/ий$/.test(l)) return 'гкх'.includes(p3) ? sfx(w, 2, E(c, 'ого', 'ому', 'ого', 'им')) : sfx(w, 2, E(c, 'его', 'ему', 'его', 'им'));
  if (/ая$/.test(l)) { const h = 'жшчщ'.includes(p3) ? 'ей' : 'ой'; return sfx(w, 2, E(c, h, h, 'ую', h)); }
  if (/яя$/.test(l)) return sfx(w, 2, E(c, 'ей', 'ей', 'юю', 'ей'));
  return null;
}
function declNounAnim(w, c){
  const l = w.toLowerCase(), last = l.slice(-1), prev = l.slice(-2, -1);
  if (last === 'ь' || last === 'й') return sfx(w, 1, E(c, 'я', 'ю', 'я', 'ем'));
  if (last === 'а') return sfx(w, 1, E(c, SIBIL.includes(prev) ? 'и' : 'ы', 'е', 'у', 'ой'));
  if (last === 'я') return sfx(w, 1, E(c, 'и', prev === 'и' ? 'и' : 'е', 'ю', 'ей'));
  if (VOW_ALL.includes(last)) return w;
  return sfx(w, 0, E(c, 'а', 'у', 'а', 'ом'));
}
/* «старший преподаватель» → «старшего преподавателя» (gen), «старшему преподавателю» (dat) */
function declPos(phrase, c){
  phrase = String(phrase || '').trim().replace(/\s+/g, ' ');
  if (!phrase || c === 'nom') return phrase;
  if (/^(и\.\s?о\.|ио\s|врио|в\.\s?и\.\s?о\.)/i.test(phrase)) return phrase;
  const ws = phrase.split(' ');
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i], l = w.toLowerCase();
    if (/[.\d«»"()]/.test(w) || isUp(w)) continue;          // сокращения, аббревиатуры
    if (ADJ_NOUN.has(l)) { ws[i] = declAdj(w, c) || w; break; }
    const a = l.length > 4 ? declAdj(w, c) : null;
    if (a) { ws[i] = a; continue; }
    const parts = w.split('-');
    ws[i] = parts.map((x, j) => (j === parts.length - 1 || DOUBLE.has(x.toLowerCase())) ? declNounAnim(x, c) : x).join('-');
    break;
  }
  return ws.join(' ');
}

/* ---------- Подразделения (родительный падеж) ---------- */
const DEPT_GEN = /^(кафедры|отдела|факультета|центра|департамента|службы|управления|института|офиса|деканата|сектора|лаборатории|бухгалтерии|библиотеки|школы|ректората|канцелярии|архива|общежития|колледжа|комиссии|музея|клуба|группы|части)$/i;
/* «кафедра информатики» → «кафедры информатики»; «отдел кадров» → «отдела кадров» */
function declDept(phrase){
  phrase = String(phrase || '').trim().replace(/\s+/g, ' ');
  if (!phrase) return '';
  const ws = phrase.split(' ');
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i], l = w.toLowerCase();
    if (DEPT_GEN.test(l) || isUp(w) || /[.\d«"(]/.test(w) || /^(бюро|депо)$/.test(l)) break;
    const m = l.length > 4 ? /(ая|яя|ый|ий|ой|ое|ее)$/.exec(l) : null;
    if (m) {
      const e = m[1], p3 = l.slice(-3, -2);
      const add = e === 'ая' ? ('жшчщ'.includes(p3) ? 'ей' : 'ой') : e === 'яя' ? 'ей'
        : e === 'ее' ? 'его' : e === 'ий' ? ('гкх'.includes(p3) ? 'ого' : 'его') : 'ого';
      ws[i] = sfx(w, 2, add);
      continue;
    }
    const last = l.slice(-1), prev = l.slice(-2, -1);
    if (/ия$/.test(l)) ws[i] = sfx(w, 1, 'и');
    else if (/ие$/.test(l)) ws[i] = sfx(w, 1, 'я');
    else if (last === 'а') ws[i] = sfx(w, 1, SIBIL.includes(prev) ? 'и' : 'ы');
    else if (last === 'я' || last === 'ь') ws[i] = sfx(w, 1, 'и');
    else if (last === 'й') ws[i] = sfx(w, 1, 'я');
    else if (last === 'о') ws[i] = sfx(w, 1, 'а');
    else if (!VOW_ALL.includes(last)) ws[i] = sfx(w, 0, 'а');
    break;
  }
  return ws.join(' ');
}

const STUD = {
  m: { nom: 'обучающийся', gen: 'обучающегося', dat: 'обучающемуся', acc: 'обучающегося', ins: 'обучающимся' },
  f: { nom: 'обучающаяся', gen: 'обучающейся', dat: 'обучающейся', acc: 'обучающуюся', ins: 'обучающейся' }
};
