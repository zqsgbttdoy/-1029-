/* 空间模块静态资源一致性回归；--sync 仅同步静态菜单和重复 DDL 区块。 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../补后端');
const sync = process.argv.includes('--sync');
const link = '<a class="menu-item" href="building-management.html"><span class="icon">▥</span> 建筑详情管理</a>';
let pages = 0;
for (const name of fs.readdirSync(root).filter(n => n.endsWith('.html'))) {
  const file = path.join(root, name), original = fs.readFileSync(file, 'utf8');
  const anchor = /<a class="menu-item(?: active)?" href="project-ledger\.html">[\s\S]*?<\/a>/;
  if (!anchor.test(original)) continue;
  let text = original;
  if (!text.includes('href="building-management.html"')) {
    assert.ok(sync, name + ' 缺少建筑菜单');
    text = text.replace(anchor, match => match + link);
  }
  assert.match(text, /href="project-ledger\.html">[\s\S]*?<\/a>\s*<a class="menu-item(?: active)?" href="building-management\.html">/);
  if (text !== original) fs.writeFileSync(file, text);
  pages++;
}
assert.ok(pages >= 24);
const dir = path.join(root, 'backend/src/main/resources');
const ddl = fs.readFileSync(path.join(dir, 'schema-project-spaces.sql'), 'utf8').replace(/\r+\n/g, '\n').match(/-- BEGIN PROJECT SPACE TABLES[\s\S]*?-- END PROJECT SPACE TABLES/)[0];
for (const [name, marker] of [['schema.sql', '-- ============================================================\n-- 初始化数据'], ['schema-field-workflow.sql', '-- 只初始化缺失的业务版本；旧请求没有幂等凭据，不伪造 request_key。']]) {
  const file = path.join(dir, name), original = fs.readFileSync(file, 'utf8');
  let text = original.replace(/\r+\n/g, '\n');
  const block = /-- BEGIN PROJECT SPACE TABLES[\s\S]*?-- END PROJECT SPACE TABLES/;
  if (!block.test(text)) {
    assert.ok(sync, name + ' 缺少空间表'); assert.ok(text.includes(marker)); text = text.replace(marker, ddl + '\n\n' + marker);
  } else if (sync) text = text.replace(block, ddl);
  assert.equal(text.match(block)[0], ddl, name + ' DDL 不一致');
  if (sync && text !== original) fs.writeFileSync(file, text);
}
console.log('空间静态回归通过：' + pages + ' 个菜单，3 份 DDL 一致');
