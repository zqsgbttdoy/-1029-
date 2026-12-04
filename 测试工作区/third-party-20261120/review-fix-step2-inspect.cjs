'use strict';
// 检查 docx XML 中目标段落的 run 结构 + 全文扫描权限数/冒烟口径
const fs = require('node:fs'), path = require('node:path');
const work = path.join(__dirname, 'review-fix-20261202-work');
const xml = fs.readFileSync(path.join(work, '内网部署操作指南-零基础版.document.xml'), 'utf8');
const paras = xml.split('</w:p>');
// 与 step1 相同的过滤逻辑重建索引
const idx = [];
paras.forEach((p, i) => {
  const t = p.replace(/<[^>]+>/g, '');
  if (t.trim() !== '') idx.push(i);
});
const want = [143, 147, 148, 151, 152, 153, 154, 219, 254, 255];
const out = [];
for (const n of want) {
  const raw = paras[idx[n]] + '</w:p>';
  out.push(`===== P${n} (raw ${raw.length} chars) =====`);
  out.push(raw);
}
// 权限数/冒烟扫描（全文纯文本）
const full = fs.readFileSync(path.join(work, '内网部署操作指南-零基础版.全文.txt'), 'utf8');
const scan = full.split(/\r?\n/).filter(l => /冒烟|34|33 |27 个|权限总数|安责险|safety/i.test(l));
out.push('===== 权限数/冒烟/安责险 扫描 =====');
out.push(scan.join('\n') || '（无命中）');
fs.writeFileSync(path.join(work, 'step2-inspect.txt'), out.join('\r\n'), 'utf8');
console.log('written, paragraphs inspected:', want.length, 'scan hits:', scan.length);