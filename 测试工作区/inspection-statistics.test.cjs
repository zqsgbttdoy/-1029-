const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const C = require('../补后端/assets/inspection-problem-statistics.js');
const code = 'page:inspection-problem-statistics';
const tick = () => new Promise(resolve => setImmediate(resolve));
test('近30日包含今天且跨月正确', () => assert.deepEqual(C.dateRange('recent', new Date(2024, 2, 1, 12)), { from: '2024-02-01', to: '2024-03-01' }));
test('本周以周一为起点，跨年无周编号歧义', () => assert.deepEqual(C.dateRange('week', new Date(2021, 0, 1, 12)), { from: '2020-12-28', to: '2021-01-01' }));
test('本月从自然月第一天开始', () => assert.deepEqual(C.dateRange('month', new Date(2024, 1, 29, 12)), { from: '2024-02-01', to: '2024-02-29' }));
test('空图不除零、不产生虚假柱高', () => {
  assert.equal(C.percent(0, 0), 0); assert.equal(C.percent(0, 12), 0);
  assert.equal(C.percent(3, 12), 25); assert.equal(C.percent(20, 10), 100);
  assert.deepEqual(C.trendGeometry([{ problemCount: 0 }]).points, [{ x: 310, y: 175 }]);
  assert.deepEqual(C.trendGeometry([]), { max: 1, points: [] });
});
test('单点和多点趋势坐标都为有限数值', () => {
  for (const rows of [[{ problemCount: 5 }], [{ problemCount: 1 }, { problemCount: 3 }]]) {
    const g = C.trendGeometry(rows); g.points.forEach(p => assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y)));
  }
});
test('公共筛选精确传递，发现人互斥且草稿显式开启', () => {
  const params = C.queryParams({ projectId: '2', from: '2026-11-01', to: '2026-11-20', finder: 'unknown', includeOwnDrafts: true, pageSize: 100, spaceScope: 'self', unrelated: '不发送' });
  assert.equal(params.unknownFinder, true); assert.equal(params.foundById, undefined); assert.equal(params.unrelated, undefined);
  assert.equal(params.includeOwnDrafts, true); assert.equal(params.pageSize, 100); assert.equal(params.spaceScope, 'self');
  assert.deepEqual(C.queryParams({ finder: '23', keyword: '.*', includeOwnDrafts: false }), { foundById: '23', keyword: '.*' });
});
test('来源 URL 固定只读页面并编码不可信参数', () => {
  const url = C.sourceUrl({ inspectionId: 3, checkItemId: 'a&evil=1', problemId: '<script>' });
  assert.equal(url, 'daily-inspection.html?id=3&readonly=true&itemId=a%26evil%3D1&problemId=%3Cscript%3E');
});
test('快切筛选、撤权或卸载后迟到响应不能覆盖新结果', async () => {
  const gate = C.requestGate(), first = gate.begin(), second = gate.begin();
  await tick(); assert.equal(first(), false); assert.equal(second(), true);
  gate.invalidate(); assert.equal(second(), false);
});
function permissionHarness() {
  const nodes = new Map(), events = {}, requests = [], saved = new Map(), local = new Map();
  const menu = { hidden: true, style: { display: 'none' }, getAttribute: () => code, parentNode: { insertBefore: n => nodes.set(n.id, n) } };
  const document = { readyState: 'loading', addEventListener() {}, documentElement: { style: {} },
    querySelectorAll: selector => selector === '[data-permission]' ? [menu] : [],
    querySelector: selector => selector === '[data-permission]' ? menu : null,
    getElementById: id => nodes.get(id), createElement: () => ({ style: {}, remove() { nodes.delete(this.id); } }) };
  const storage = map => ({ getItem: key => map.get(key) || null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) });
  const location = { pathname: '/login.html', search: '', replace() {} };
  const window = { location, addEventListener: (name, fn) => { events[name] = fn; } };
  const fetch = (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve: (data, status = 200) => resolve({ status, json: async () => ({ code: status, data }) }), reject }));
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../补后端/assets/app.js'), 'utf8'), { window, document, location, fetch, localStorage: storage(local), sessionStorage: storage(saved), URLSearchParams, setTimeout, FormData, atob });
  window.App.saveSession({ token: 'test-one', userId: 7, userName: '测试' });
  return { app: window.App, menu, requests, nodes, events, saved };
}
test('权限初始隐藏、只保存页内存并合并并发请求', async () => {
  const h = permissionHarness(), states = []; h.app.onPermissionsChanged(s => states.push(s.status));
  const first = h.app.loadPermissions(), second = h.app.loadPermissions(); assert.equal(first, second); assert.equal(h.menu.hidden, true);
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].url, '/api/auth/permissions');
  h.requests[0].resolve([code]); await first; assert.equal(h.menu.hidden, false);
  assert.deepEqual(states, ['pending', 'ready']); assert.ok(![...h.saved.keys()].some(k => k.includes('permission')));
});
test('权限失败关闭菜单并提供重试，不能当成授权或401', async () => {
  const h = permissionHarness(); const request = h.app.loadPermissions(); h.requests[0].reject(new Error('离线'));
  await assert.rejects(request); assert.equal(h.menu.hidden, true); assert.ok(h.nodes.has('appPermissionRetry'));
  assert.equal(h.app.getToken(), 'test-one');
  const retry = h.app.loadPermissions(); h.requests[1].resolve([code]); await retry;
  assert.equal(h.menu.hidden, false); assert.ok(!h.nodes.has('appPermissionRetry'));
});
test('撤权后旧权限在途响应不得再次显示入口', async () => {
  const h = permissionHarness(), old = h.app.loadPermissions(); h.app.invalidatePermissions();
  const current = h.app.loadPermissions(); h.requests[1].resolve([]); await current;
  h.requests[0].resolve([code]); await assert.rejects(old); assert.equal(h.menu.hidden, true);
});
test('切换身份清理权限且旧请求不污染新身份', async () => {
  const h = permissionHarness(), old = h.app.loadPermissions(); h.app.saveSession({ token: 'test-two', userId: 8 });
  h.requests[0].resolve([code]); await assert.rejects(old); assert.equal(h.menu.hidden, true);
  const current = h.app.loadPermissions(); h.requests[1].resolve([]); await current;
  assert.equal(h.menu.hidden, true); assert.equal(h.app.getToken(), 'test-two');
});
test('页面离开立即清理内存授权，返回必须重新请求', async () => {
  const h = permissionHarness(), first = h.app.loadPermissions(); h.requests[0].resolve([code]); await first;
  h.events.pagehide(); assert.equal(h.menu.hidden, true);
  const next = h.app.loadPermissions(); assert.equal(h.requests.length, 2); h.requests[1].resolve([]); await next; assert.equal(h.menu.hidden, true);
});
test('异常权限响应保持关闭并可重试', async () => {
  const h = permissionHarness(), first = h.app.loadPermissions(); h.requests[0].resolve({ codes: [code] });
  await assert.rejects(first); assert.equal(h.menu.hidden, true);
});
