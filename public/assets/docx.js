'use strict';
/* =====================================================================
   КУАМ · Составитель приказов — файлы Word.
   1) buildDocx(page) — настоящий .docx из того, что видно на листе
      (учитывает и правки, внесённые вручную);
   2) readDocx(buffer) — текст из приложенного .docx (заявление и т.п.).
   Без сторонних библиотек.
   ===================================================================== */

/* ---------- ZIP без сжатия ---------- */
const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
  return t;
})();
function crc32(u8){ let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

function zipStore(files){            // [{name, text}] → Uint8Array
  const enc = new TextEncoder(), now = new Date();
  const dosT = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosD = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const local = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    local.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  const all = [...local, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

/* ---------- DOM → WordprocessingML ---------- */
const DOC_W = 9637;                                   // ширина текста: A4 минус поля 25 и 15 мм, в twips
const TW = px => Math.round(px * 15);                 // 1px = 0,75pt = 15 twips
const BLOCK_RE = /^(P|DIV|TABLE|UL|OL|LI|H[1-6]|BLOCKQUOTE)$/;
function xesc(s){ return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

function runXml(text, cs, hl){
  if (!text) return '';
  const fw = cs.fontWeight;
  let rp = '';
  if (fw === 'bold' || parseInt(fw, 10) >= 600) rp += '<w:b/>';
  if (cs.fontStyle === 'italic') rp += '<w:i/>';
  const ls = parseFloat(cs.letterSpacing);
  if (ls && isFinite(ls)) rp += `<w:spacing w:val="${TW(ls)}"/>`;
  const sz = Math.max(4, Math.round(parseFloat(cs.fontSize) * 1.5));     // px → полупункты
  rp += `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`;
  if (hl) rp += '<w:highlight w:val="yellow"/>';
  if ((cs.textDecorationLine || '').includes('underline')) rp += '<w:u w:val="single"/>';
  return `<w:r><w:rPr>${rp}</w:rPr><w:t xml:space="preserve">${xesc(text)}</w:t></w:r>`;
}
function inlineRuns(node, out, hl){
  for (const n of node.childNodes) {
    if (n.nodeType === 3) {
      const t = n.nodeValue.replace(/[ \t\r\n]+/g, ' ');
      if (t) out.push(runXml(t, getComputedStyle(n.parentElement), hl));
    } else if (n.nodeType === 1) {
      if (n.tagName === 'BR') { if (n.nextSibling && out.length) out.push('<w:r><w:br/></w:r>'); }
      else inlineRuns(n, out, hl || n.classList.contains('ph'));
    }
  }
}
function paraXml(el){
  const cs = getComputedStyle(el);
  const jc = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', justify: 'both' }[cs.textAlign] || 'left';
  const first = TW(parseFloat(cs.textIndent) || 0);
  const isCell = el.tagName === 'TD' || el.tagName === 'TH';
  const left = isCell ? 0 : TW(parseFloat(cs.marginLeft) || 0);
  const right = isCell ? 0 : TW(parseFloat(cs.marginRight) || 0);
  const before = isCell ? 0 : TW(parseFloat(cs.marginTop) || 0);
  const after = isCell ? 0 : TW(parseFloat(cs.marginBottom) || 0);
  const runs = [];
  inlineRuns(el, runs, false);
  let pp = '';
  if (!isCell && parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none') pp += '<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="1" w:color="000000"/></w:pBdr>';
  pp += `<w:spacing w:before="${before}" w:after="${after}"/>`;
  if (first || left || right) pp += `<w:ind w:left="${left}" w:right="${right}"${first ? ` w:firstLine="${first}"` : ''}/>`;
  pp += `<w:jc w:val="${jc}"/>`;
  if (!runs.length) { const sz = Math.max(2, Math.round(parseFloat(cs.fontSize) * 1.5)); pp += `<w:rPr><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`; }
  return `<w:p><w:pPr>${pp}</w:pPr>${runs.join('')}</w:p>`;
}
function tableXml(t){
  const rows = [...t.rows];
  if (!rows.length) return '';
  const bordered = t.dataset.b === '1';
  const n = Math.max(...rows.map(r => r.cells.length));
  let ws = Array.from({ length: n }, (_, i) => { const c = rows[0].cells[i]; return (c && parseFloat(c.dataset.w)) || 0; });
  const zeros = ws.filter(x => !x).length;
  if (zeros) { const rest = Math.max(0, 100 - ws.reduce((a, b) => a + b, 0)) / zeros || (100 / n); ws = ws.map(x => x || rest); }
  const tot = ws.reduce((a, b) => a + b, 0);
  const tw = ws.map(x => Math.round(DOC_W * x / tot));
  const bd = bordered ? '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('') + '</w:tblBorders>' : '';
  const mar = bordered ? 70 : 0;
  let x = `<w:tbl><w:tblPr><w:tblW w:w="${DOC_W}" w:type="dxa"/>${bd}<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="${mar}" w:type="dxa"/><w:right w:w="${mar}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${tw.map(v => `<w:gridCol w:w="${v}"/>`).join('')}</w:tblGrid>`;
  for (const r of rows) {
    x += '<w:tr><w:trPr><w:cantSplit/>' + (bordered && r === rows[0] && rows.length > 2 ? '<w:tblHeader/>' : '') + '</w:trPr>';
    [...r.cells].forEach((c, i) => { x += `<w:tc><w:tcPr><w:tcW w:w="${tw[i] || tw[tw.length - 1]}" w:type="dxa"/></w:tcPr>${blockChildren(c) || '<w:p/>'}</w:tc>`; });
    x += '</w:tr>';
  }
  return x + '</w:tbl>';
}
function blockChildren(el){
  if (![...el.children].some(c => BLOCK_RE.test(c.tagName))) return paraXml(el);
  let x = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 1) x += n.tagName === 'TABLE' ? tableXml(n) : BLOCK_RE.test(n.tagName) ? blockChildren(n) : paraXml(n);
    else if (n.nodeType === 3 && n.nodeValue.trim()) x += `<w:p>${runXml(n.nodeValue.trim(), getComputedStyle(el), false)}</w:p>`;
  }
  return x;
}

const DOCX_STATIC = {
  types: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
  rels: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  docRels: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>',
  header: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:hdr>',
  styles: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults>' +
    '<w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="28"/><w:szCs w:val="28"/><w:lang w:val="ru-RU" w:eastAsia="ru-RU" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>'
};

/* Лист (элемент .page) → байты .docx */
function buildDocx(page){
  let body = '';
  for (const n of page.childNodes) {
    if (n.nodeType === 1) body += n.tagName === 'TABLE' ? tableXml(n) : blockChildren(n);
    else if (n.nodeType === 3 && n.nodeValue.trim()) body += `<w:p>${runXml(n.nodeValue.trim(), getComputedStyle(page), false)}</w:p>`;
  }
  if (!body || /<\/w:tbl>$/.test(body)) body += '<w:p/>';
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' + body +
    '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/><w:titlePg/></w:sectPr></w:body></w:document>';
  return zipStore([
    { name: '[Content_Types].xml', text: DOCX_STATIC.types },
    { name: '_rels/.rels', text: DOCX_STATIC.rels },
    { name: 'word/document.xml', text: doc },
    { name: 'word/styles.xml', text: DOCX_STATIC.styles },
    { name: 'word/header1.xml', text: DOCX_STATIC.header },
    { name: 'word/_rels/document.xml.rels', text: DOCX_STATIC.docRels }
  ]);
}
function saveBytes(u8, name, mime){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([u8], { type: mime || 'application/octet-stream' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/* ---------- Чтение .docx и .xlsx ---------- */
/* Содержимое zip: Map имя → функция, возвращающая текст. */
function unzip(buf){
  const dv = new DataView(buf), out = new Map();
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('файл повреждён или сохранён в старом формате');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nlen));
    out.set(name, async () => {
      const data = new Uint8Array(buf, loff + 30 + dv.getUint16(loff + 26, true) + dv.getUint16(loff + 28, true), csize);
      return method === 0 ? new TextDecoder().decode(data) : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    });
    p += 46 + nlen + elen + clen;
  }
  return out;
}
async function readDocx(buf){
  const f = unzip(buf).get('word/document.xml');
  if (!f) throw new Error('в файле не найден текст документа');
  return docxXmlText(await f());
}
/* Первый лист .xlsx → массив строк, в каждой массив ячеек-строк. */
async function readXlsx(buf){
  const z = unzip(buf), xml = async n => new DOMParser().parseFromString(await z.get(n)(), 'application/xml');
  const tag = (el, n) => [...el.getElementsByTagNameNS('*', n)];
  let sheet = 'xl/worksheets/sheet1.xml';
  if (z.has('xl/workbook.xml') && z.has('xl/_rels/workbook.xml.rels')) {
    const first = tag(await xml('xl/workbook.xml'), 'sheet')[0];
    const id = first && [...first.attributes].find(a => a.localName === 'id' && a.name !== 'sheetId');
    const rel = id && tag(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').find(r => r.getAttribute('Id') === id.value);
    if (rel) sheet = rel.getAttribute('Target').startsWith('/') ? rel.getAttribute('Target').slice(1) : 'xl/' + rel.getAttribute('Target');
  }
  if (!z.has(sheet)) throw new Error('это не таблица Excel (.xlsx)');
  const text = el => tag(el, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const shared = z.has('xl/sharedStrings.xml') ? tag(await xml('xl/sharedStrings.xml'), 'si').map(text) : [];
  const rows = [];
  for (const r of tag(await xml(sheet), 'row')) {
    const cells = [];
    for (const c of tag(r, 'c')) {
      const ref = /^[A-Z]+/.exec(c.getAttribute('r') || ''), v = tag(c, 'v')[0], ty = c.getAttribute('t');
      const i = ref ? [...ref[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      cells[i] = (ty === 's' ? shared[+(v && v.textContent)] || '' : ty === 'inlineStr' ? text(c) : v ? v.textContent : '').trim();
    }
    rows[(+r.getAttribute('r') || rows.length + 1) - 1] = Array.from(cells, x => x || '');
  }
  return Array.from(rows, r => r || []);
}
function docxXmlText(xml){
  const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return xml.split(/<\/w:p>/).map(par => {
    let t = ''; const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g; let m;
    while ((m = re.exec(par))) t += m[1] !== undefined ? dec(m[1]) : (m[0] === '<w:tab/>' ? '\t' : '\n');
    return t;
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
