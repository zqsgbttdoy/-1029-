'use strict';
// Task#12 M1 修复：zip 级精确编辑 内网部署操作指南-零基础版.docx 的 word/document.xml
// 除目标文本外不改动任何格式/结构/其他部件；其余 zip 条目按原始压缩字节逐字保留。
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const work = path.join(__dirname, 'review-fix-20261202-work');
const docxPath = path.join(root, '内网部署操作指南-零基础版.docx');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');

// ---------- CRC32 ----------
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

// ---------- zip 解析 ----------
function parseZip(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) { if (bytes.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('未找到 EOCD');
  const count = bytes.readUInt16LE(eocd + 10), cdSize = bytes.readUInt32LE(eocd + 12), cdOff = bytes.readUInt32LE(eocd + 16);
  const entries = []; let pos = cdOff;
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(pos) !== 0x02014b50) throw new Error('中央目录签名不符 @' + pos);
    const nameLen = bytes.readUInt16LE(pos + 28), extraLen = bytes.readUInt16LE(pos + 30), commentLen = bytes.readUInt16LE(pos + 32);
    const flags = bytes.readUInt16LE(pos + 8);
    if (flags & 8) throw new Error('存在数据描述符条目，需另行处理：' + bytes.subarray(pos + 46, pos + 46 + nameLen).toString());
    entries.push({
      name: bytes.subarray(pos + 46, pos + 46 + nameLen).toString(),
      method: bytes.readUInt16LE(pos + 10), crc: bytes.readUInt32LE(pos + 16),
      csize: bytes.readUInt32LE(pos + 20), usize: bytes.readUInt32LE(pos + 24),
      localOff: bytes.readUInt32LE(pos + 42),
      centralRaw: bytes.subarray(pos, pos + 46 + nameLen + extraLen + commentLen),
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  if (pos !== cdOff + cdSize) throw new Error('中央目录尺寸不符');
  return { entries, eocdRaw: bytes.subarray(eocd, eocd + 22), comment: bytes.subarray(eocd + 22) };
}
function localRecord(bytes, e) {
  const off = e.localOff;
  if (bytes.readUInt32LE(off) !== 0x04034b50) throw new Error('本地头签名不符：' + e.name);
  const len = 30 + bytes.readUInt16LE(off + 26) + bytes.readUInt16LE(off + 28) + e.csize;
  return bytes.subarray(off, off + len);
}
function entryContent(bytes, e) {
  const off = e.localOff, data = off + 30 + bytes.readUInt16LE(off + 26) + bytes.readUInt16LE(off + 28);
  const buf = bytes.subarray(data, data + e.csize);
  return e.method === 8 ? zlib.inflateRawSync(buf) : Buffer.from(buf);
}
function buildZip(orig, entries, newTarget) {
  // newTarget: {name, content(Buffer)} 仅该条目重压缩，其余条目本地记录逐字节复制
  const parts = [], centrals = []; let offset = 0;
  for (const e of entries) {
    let local, crc = e.crc, csize = e.csize, usize = e.usize;
    if (newTarget && e.name === newTarget.name) {
      const comp = zlib.deflateRawSync(newTarget.content, { level: 9 });
      crc = crc32(newTarget.content); csize = comp.length; usize = newTarget.content.length;
      const oldLocal = localRecord(orig, e);
      const head = Buffer.from(oldLocal.subarray(0, oldLocal.length - e.csize));
      head.writeUInt32LE(crc, 14); head.writeUInt32LE(csize, 18); head.writeUInt32LE(usize, 22);
      local = Buffer.concat([head, comp]);
    } else {
      local = localRecord(orig, e);
    }
    const central = Buffer.from(e.centralRaw);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(csize, 20); central.writeUInt32LE(usize, 24);
    central.writeUInt32LE(offset, 42);
    parts.push(local); centrals.push(central); offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

// ---------- 文本替换 ----------
const orig = fs.readFileSync(docxPath);
const zip = parseZip(orig);
const target = zip.entries.find(e => e.name === 'word/document.xml');
if (!target) throw new Error('缺少 word/document.xml');
let xml = entryContent(orig, target).toString('utf8');
const before = xml;
function plain(x) { return x.split('</w:p>').map(p => p.replace(/<[^>]+>/g, '')).filter(t => t.trim() !== ''); }
const beforeParas = plain(before);
const replacements = [
  ['已包含系统全部 30 张表（含现场记录工作流所需的列，以及建筑详情管理的 4 张空间表）。 resources 目录下另有 `schema-field-workflow.sql` 与 `schema-project-spaces.sql`',
   '已包含系统全部 31 张表（含现场记录工作流所需的列、建筑详情管理的 4 张空间表与安责险巡检问卷表）。 resources 目录下另有 `schema-field-workflow.sql`、`schema-safety-inspection.sql` 与 `schema-project-spaces.sql`'],
  ['SHOW TABLES 列出 30 行', 'SHOW TABLES 列出 31 行'],
  ['`SHOW TABLES` 列出 30 张表', '`SHOW TABLES` 列出 31 张表'],
  ['`schema-project-spaces.sql` 为建筑详情管理新增 4 张空间表',
   '`schema-field-workflow.sql` 与 `schema-safety-inspection.sql` 均幂等可重复执行；后者单独执行不补 project_id 列（`biz_safety_inspection` 的 project_id 与 `biz_project` 的 category 列由 field-workflow 补齐）。12-01 前的老库没有 `biz_safety_inspection` 表，漏执行 `schema-safety-inspection.sql` 会导致启动失败。`schema-project-spaces.sql` 为建筑详情管理新增 4 张空间表'],
  ['全新安装第 3 步的 30 张表已含 4 张空间表', '全新安装第 3 步的 31 张表已含 4 张空间表与安责险巡检问卷表'],
  ['不足 30 张表', '不足 31 张表'],
  ['老库补跑 `schema-project-spaces.sql`', '老库补跑 `schema-field-workflow.sql`、`schema-safety-inspection.sql` 与 `schema-project-spaces.sql`（均幂等）'],
];
const changeLog = [];
for (const [oldS, newS] of replacements) {
  const n = xml.split(oldS).length - 1;
  if (n !== 1) throw new Error(`目标文本出现 ${n} 次（须恰 1 次）：${oldS.slice(0, 40)}…`);
  xml = xml.replace(oldS, newS);
  changeLog.push({ before: oldS, after: newS });
}
// 插入 safety-inspection SOURCE 行：克隆 field-workflow SOURCE 段落（保留全部格式）
const anchor = 'resources/schema-field-workflow.sql;';
const ai = xml.indexOf(anchor);
if (ai < 0 || xml.indexOf(anchor, ai + 1) >= 0) throw new Error('SOURCE 锚点不唯一');
const pStart = xml.lastIndexOf('<w:p>', ai), pEnd = xml.indexOf('</w:p>', ai) + '</w:p>'.length;
const srcBlock = xml.slice(pStart, pEnd);
const newBlock = srcBlock.replace('schema-field-workflow.sql', 'schema-safety-inspection.sql');
xml = xml.slice(0, pEnd) + newBlock + xml.slice(pEnd);
changeLog.push({ before: '（老库升级段仅 field-workflow → project-spaces 两条 SOURCE）', after: '新增 SOURCE …/schema-safety-inspection.sql;（克隆原段落格式，置于 field-workflow 之后、project-spaces 之前）' });

// ---------- 核验 ----------
const afterParas = plain(xml);
const fullText = afterParas.join('\n');
if (/30\s*张|30\s*行/.test(fullText)) throw new Error('仍有 30 张/30 行残留');
const c31 = (fullText.match(/31 张表/g) || []).length;
if (c31 !== 4) throw new Error('31 张表出现次数异常：' + c31);
const iFW = fullText.indexOf('resources/schema-field-workflow.sql;'), iSI = fullText.indexOf('resources/schema-safety-inspection.sql;'), iPS = fullText.indexOf('resources/schema-project-spaces.sql;');
if (!(iFW >= 0 && iFW < iSI && iSI < iPS)) throw new Error('升级脚本顺序不符');
if (!fullText.includes('均幂等可重复执行') || !fullText.includes('后者单独执行不补 project_id 列')) throw new Error('幂等/不补列说明缺失');
// 段落数 = 原 + 1（仅新增一条 SOURCE）
if (afterParas.length !== beforeParas.length + 1) throw new Error('段落数变化异常');
// XML 良构（.NET XmlDocument）
const tmpXml = path.join(work, 'document.fixed.xml');
fs.writeFileSync(tmpXml, xml, 'utf8');
const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$x = New-Object System.Xml.XmlDocument; $x.Load('${tmpXml.replace(/'/g, "''")}'); Write-Output ('WELLFORMED ' + $x.DocumentElement.Name)`], { encoding: 'utf8' });
if (ps.status !== 0 || !String(ps.stdout).includes('WELLFORMED')) throw new Error('XML 良构校验失败：' + (ps.stderr || ps.stdout));

// ---------- 重打包并写回 ----------
const newXmlBuf = Buffer.from(xml, 'utf8');
const out = buildZip(orig, zip.entries, { name: 'word/document.xml', content: newXmlBuf });
// 逐条目核验：除目标外内容逐字节一致
const zip2 = parseZip(out);
if (zip2.entries.length !== zip.entries.length) throw new Error('条目数变化');
for (let i = 0; i < zip.entries.length; i++) {
  const a = zip.entries[i], b = zip2.entries[i];
  if (a.name !== b.name) throw new Error('条目顺序/名称变化：' + a.name);
  const ca = entryContent(orig, a), cb = entryContent(out, b);
  if (a.name === 'word/document.xml') { if (!cb.equals(newXmlBuf)) throw new Error('目标条目内容不符'); }
  else if (!ca.equals(cb)) throw new Error('非目标条目被改动：' + a.name);
}
fs.writeFileSync(docxPath, out);
// 写回后再读盘复核
const reread = fs.readFileSync(docxPath);
const zip3 = parseZip(reread);
const xml3 = entryContent(reread, zip3.entries.find(e => e.name === 'word/document.xml')).toString('utf8');
if (xml3 !== xml) throw new Error('写回后内容不一致');
const report = {
  sha256Before: hash(orig), sha256After: hash(reread), bytesBefore: orig.length, bytesAfter: reread.length,
  entries: zip.entries.length, xmlWellFormed: true, count31: c31,
  changes: changeLog,
  afterParagraphs: { P143: afterParas[143], P147: afterParas[147], P148: afterParas[148], P152: afterParas[152], P153: afterParas[153], P154: afterParas[154], P155: afterParas[155], P220: afterParas[220], P255: afterParas[255], P256: afterParas[256] },
};
fs.writeFileSync(path.join(work, 'step3-docx-report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(work, '内网部署操作指南-零基础版.修复后全文.txt'), afterParas.map((t, i) => `[P${i}] ${t}`).join('\r\n'), 'utf8');
console.log(JSON.stringify(report, null, 2));