/* 新统计菜单机械同步及静态契约回归；默认只读，--sync 只添加缺失菜单。 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../补后端');
const target = 'inspection-problem-statistics.html';
const code = 'page:inspection-problem-statistics';
const link = `<a class="menu-item" href="${target}" data-permission="${code}" hidden style="display:none"><span class="icon">📉</span> 日常巡检问题分析</a>`;
let pages = 0;
const htmls = fs.readdirSync(root).filter(n => n.endsWith('.html'));
for (const name of htmls) {
  const file = path.join(root, name), original = fs.readFileSync(file, 'utf8');
  const anchor = /<a class="menu-item(?: active)?" href="safety-log-statistics\.html">[\s\S]*?<\/a>/;
  if (!anchor.test(original)) continue;
  let text = original;
  if (!text.includes(`href="${target}"`)) {
    assert.ok(process.argv.includes('--sync'), name + ' 缺少分析菜单');
    text = text.replace(anchor, match => match + link);
  }
  const menus = [...text.matchAll(/<a[^>]+href="inspection-problem-statistics\.html"[^>]*>/g)];
  assert.equal(menus.length, 1, name + ' 菜单不能重复');
  assert.ok(menus[0][0].includes(`data-permission="${code}"`));
  assert.match(menus[0][0], /hidden/); assert.match(menus[0][0], /display:none/);
  assert.match(text, /href="safety-log-statistics\.html">[\s\S]*?<\/a>\s*<a[^>]+href="inspection-problem-statistics\.html"/);
  assert.equal(menus[0][0].includes('menu-item active'), name === target, name + ' 不应改变旧页面 active');
  if (text !== original) fs.writeFileSync(file, text);
  pages++;
}
assert.equal(htmls.length, 30); assert.equal(pages, 27);
const sql = fs.readFileSync(path.join(root, 'backend/src/main/resources/admin-full-permissions.sql'), 'utf8');
assert.match(sql, /SELECT '日常巡检问题分析', 'page:inspection-problem-statistics'/);
assert.ok(sql.indexOf("SELECT '日常巡检问题分析'") < sql.indexOf('SELECT r.id, p.id'));
assert.equal([...sql.matchAll(/SELECT '[^']+', 'page:[^']+'/g)].length, 27);
assert.equal((fs.readFileSync(path.join(root, 'backend/src/main/resources/schema.sql'), 'utf8').match(/CREATE TABLE IF NOT EXISTS/gi) || []).length, 31);
const js = fs.readFileSync(path.join(root, 'assets/inspection-problem-statistics.js'), 'utf8');
assert.ok(!/\/daily-inspections\?/.test(js)); assert.match(js, /App\.fileUrl\(file\.url\)/);
assert.match(js, /App\.downloadFile/); assert.match(js, /gate\.begin/); assert.match(js, /App\.onPermissionsChanged/);
console.log(`问题分析静态回归通过：${pages} 个侧栏入口、${htmls.length} 个 HTML、27 页面权限、31 张表`);
