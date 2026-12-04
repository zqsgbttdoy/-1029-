'use strict';
// Task#12 评审 M1/m1 修复 步骤1：备份原件 + 提取两份 docx 的 word/document.xml 全文定位
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const backups = path.join(root, 'local-data', 'backups');
const work = path.join(__dirname, 'review-fix-20261202-work');
fs.mkdirSync(work, { recursive: true });
const hash = b => crypto.createHash('sha256').update(b).digest('hex');

// ---- 备份（不覆盖既有备份）----
const targets = [
  '内网部署操作指南-零基础版.docx',
  '内网部署操作指南-零基础版.md',
  '快速启动说明.md',
  '部署交接清单-给网管.md',
  '交接包-给网管-20261202.zip',
];
const backupReport = [];
for (const name of targets) {
  const src = path.join(root, name);
  let dst = path.join(backups, name + '.bak-20261202');
  if (fs.existsSync(dst)) dst = path.join(backups, name + '.bak-20261202-reviewfix');
  if (fs.existsSync(dst)) throw new Error('备份目标已存在，禁止覆盖：' + dst);
  fs.copyFileSync(src, dst);
  const a = hash(fs.readFileSync(src)), b = hash(fs.readFileSync(dst));
  if (a !== b) throw new Error('备份校验失败：' + name);
  backupReport.push({ name, backup: path.basename(dst), sha256: a, bytes: fs.statSync(src).size });
}

// ---- zip 中央目录解析，提取 word/document.xml ----
function readEntry(bytes, wantName) {
  for (let pos = 0; pos + 46 < bytes.length; pos++) {
    if (bytes.readUInt32LE(pos) !== 0x02014b50) continue;
    const len = bytes.readUInt16LE(pos + 28), extra = bytes.readUInt16LE(pos + 30), comment = bytes.readUInt16LE(pos + 32);
    const name = bytes.subarray(pos + 46, pos + 46 + len).toString();
    if (name === wantName) {
      const off = bytes.readUInt32LE(pos + 42), size = bytes.readUInt32LE(pos + 20), method = bytes.readUInt16LE(pos + 10);
      const data = off + 30 + bytes.readUInt16LE(off + 26) + bytes.readUInt16LE(off + 28);
      const buf = bytes.subarray(data, data + size);
      return (method === 8 ? zlib.inflateRawSync(buf) : buf).toString('utf8');
    }
    pos += 45 + len + extra + comment;
  }
  return null;
}
function plainText(xml) {
  return xml.split('</w:p>').map(p => {
    const t = p.replace(/<[^>]+>/g, '');
    return t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }).filter(t => t.trim() !== '');
}
const docxReport = [];
for (const name of ['内网部署操作指南-零基础版.docx', '软件安装操作指南-零基础版.docx']) {
  const bytes = fs.readFileSync(path.join(root, name));
  const xml = readEntry(bytes, 'word/document.xml');
  if (!xml) throw new Error('未找到 word/document.xml：' + name);
  const paras = plainText(xml);
  const base = name.replace(/\.docx$/, '');
  fs.writeFileSync(path.join(work, base + '.document.xml'), xml);
  fs.writeFileSync(path.join(work, base + '.全文.txt'), paras.map((t, i) => `[P${i}] ${t}`).join('\r\n'), 'utf8');
  const hits = [];
  paras.forEach((t, i) => { if (/30\s*张|31\s*张|schema-|老库|升级|权限|冒烟/.test(t)) hits.push(`[P${i}] ${t}`); });
  fs.writeFileSync(path.join(work, base + '.命中段落.txt'), hits.join('\r\n'), 'utf8');
  docxReport.push({ name, xmlBytes: Buffer.byteLength(xml), paragraphs: paras.length, hitParagraphs: hits.length });
}
const report = { backupReport, docxReport };
fs.writeFileSync(path.join(work, 'step1-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));