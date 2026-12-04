// Task#6 step4: core supervision flow smoke on isolated instance A (real headless Edge via CDP).
// Flow: login -> dashboard -> project ledger -> daily inspection create+edit save -> diary draft ->
//       safety log -> notice list -> operation log -> logout redirect.
// Asserts: console errors 0, unexpected 4xx/5xx 0 (benign whitelist: favicon 404, protectImages first-hit uploads 401).
const fs = require('fs');
const path = require('path');
const CDP = 'http://127.0.0.1:19340';
const BASE = 'http://127.0.0.1:18241';
const OUT = __dirname;
const TS = Date.now();
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail == null ? '' : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail).slice(0, 300)}`);
}
async function api(method, p, body, token, form, extraHeaders) {
  const headers = Object.assign({}, extraHeaders || {});
  if (token) headers.Authorization = 'Bearer ' + token;
  let payload;
  if (form) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(BASE + '/api' + p, { method, headers, body: payload });
  let json = null; try { json = await r.json(); } catch (e) {}
  return { status: r.status, json };
}
class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.consoleErrors = []; this.httpErrors = [];
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); return; }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
        this.consoleErrors.push({ kind: 'console', text: (m.params.args || []).map(a => a.value ?? a.description ?? a.type).join(' ').slice(0, 300) });
      if (m.method === 'Runtime.exceptionThrown')
        this.consoleErrors.push({ kind: 'exception', text: JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300) });
      if (m.method === 'Network.responseReceived' && m.params.response.status >= 400)
        this.httpErrors.push({ url: m.params.response.url, status: m.params.response.status });
    }); }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 30000); }); }
  async eval(expression) { const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500)); return r.result.value; }
  async waitFor(expression, desc, timeout = 25000) { const end = Date.now() + timeout; let last;
    while (Date.now() < end) { try { const v = await this.eval(expression); if (v) return v; } catch (e) { last = e; } await sleep(150); }
    throw new Error('wait timeout: ' + desc + (last ? ' / ' + last.message : '')); }
  async navigate(url, ready = "document.readyState === 'complete'", desc = url) { await this.send('Page.navigate', { url }); return this.waitFor(ready, desc, 30000); }
  async screenshot(name) { const r = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); }
}
async function main() {
  // ---- setup: admin token + one supervision project (isolated H2 only) ----
  const login = await api('POST', '/auth/login', { username: 'admin', password: '123456' });
  if (login.status !== 200) throw new Error('admin api login failed');
  const admin = login.json.data.token;
  const proj = await api('POST', '/projects', { name: '冒烟监理项目' + TS, code: 'SMK-' + TS, buildUnit: '冒烟建设单位', status: 'active', category: '监理' }, admin);
  if (proj.status !== 200) throw new Error('project create failed: ' + JSON.stringify(proj).slice(0, 300));
  const pid = proj.json.data.id;
  const pname = proj.json.data.name;
  // ---- CDP session with error collectors ----
  const page = (await (await fetch(CDP + '/json/list')).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const s = new Session(ws);
  await s.send('Page.enable'); await s.send('Runtime.enable'); await s.send('Network.enable');
  await s.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const set = (sel, value) => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  const click = sel => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.click(); return true; })()`);
  const editorReady = "!!document.querySelector('#fwForm [data-field=\"projectId\"]') && !!document.querySelector('#fwSave') && !document.querySelector('#fwSave').hidden";
  const rowFor = pidv => `[...document.querySelectorAll('#fwRows tr')].some(tr => tr.textContent.includes(${JSON.stringify(pname)}) && tr.querySelector('button[data-id]'))`;
  // ---- 1. login ----
  // Clear leftover probe session BEFORE first navigation: login.html auto-redirects logged-in tabs
  // to index.html, and a revoked token would produce benign-but-noisy dashboard 401s.
  await s.navigate(BASE + '/login.html');
  await s.eval('sessionStorage.clear()');
  await sleep(1200); // let any in-flight residual-session requests settle
  s.httpErrors.length = 0; s.consoleErrors.length = 0; // discard residual-session bounce noise
  await s.navigate(BASE + '/login.html');
  await set('#username', 'admin'); await set('#password', '123456'); await click('#loginBtn');
  await s.waitFor("location.pathname.endsWith('/index.html') && document.readyState==='complete'", 'login redirect', 30000);
  check('冒烟1 登录成功跳转仪表盘', true, { url: await s.eval('location.pathname') });
  // ---- 2. dashboard ----
  await s.waitFor("!!document.querySelector('#statPendingNotices') && document.querySelectorAll('.sidebar .menu-item').length > 10", 'dashboard render');
  await sleep(1200); // let dashboard stat APIs settle
  check('冒烟2 仪表盘统计卡与侧栏渲染', await s.eval("!!document.querySelector('#statPendingNotices') && document.querySelectorAll('.sidebar .menu-item').length > 10"),
    { menus: await s.eval("document.querySelectorAll('.sidebar .menu-item').length") });
  await s.screenshot('smoke-02-仪表盘.png');
  // ---- 3. project ledger ----
  await s.navigate(BASE + '/project-ledger.html', `document.readyState==='complete' && [...document.querySelectorAll('#tableBody tr')].some(tr=>tr.textContent.includes(${JSON.stringify(pname)}))`, 'ledger rows');
  check('冒烟3 项目台账列表含新建监理项目', true, { pid });
  await s.screenshot('smoke-03-项目台账.png');
  // ---- 4. daily inspection: create draft then edit save ----
  await s.navigate(BASE + '/daily-inspection.html', `!!document.querySelector('#fwProject option[value="${pid}"]')`, 'daily page ready');
  await click('#fwNew');
  await s.waitFor(editorReady, 'daily editor open');
  await set('#fwF-projectId', String(pid));
  await set('#fwF-location', '冒烟检查部位A');
  await set('#fwF-content', '冒烟巡视内容第一次保存 ' + TS);
  await click('#fwSave');
  await s.waitFor(rowFor(pid), 'daily draft row in list', 25000);
  const dailyList1 = await api('GET', '/daily-inspections?projectId=' + pid + '&pageNum=1&pageSize=20', undefined, admin);
  const dailyRec = (dailyList1.json?.data?.list || [])[0];
  check('冒烟4a 日常巡检新建保存草稿入列表', !!dailyRec && dailyRec.status === 'draft', { id: dailyRec?.id, status: dailyRec?.status });
  await s.screenshot('smoke-04-日常巡检草稿.png');
  // edit: reopen from list, modify content, save again
  await s.eval(`(() => { const tr=[...document.querySelectorAll('#fwRows tr')].find(t=>t.textContent.includes(${JSON.stringify(pname)})); tr.querySelector('button[data-id]').click(); })()`);
  await s.waitFor(`(() => { const e=document.querySelector('#fwF-content'); return !!e && e.value.includes('第一次保存'); })()`, 'daily editor reopened with saved content');
  await set('#fwF-content', '冒烟巡视内容第二次编辑保存 ' + TS);
  await click('#fwSave');
  // Assert server-side content update (toast timing is fragile); dump real DOM on failure.
  let dailyGet = { json: null };
  for (let i = 0; i < 60; i++) {
    dailyGet = await api('GET', '/daily-inspections/' + dailyRec.id, undefined, admin);
    if (dailyGet.json?.data?.content?.includes('第二次编辑保存')) break;
    await sleep(250);
  }
  const edited = dailyGet.json?.data?.content?.includes('第二次编辑保存');
  if (!edited) console.log('DUMP-EDIT-STATE', JSON.stringify(await s.eval(`({ err: document.querySelector('#fieldError')?.textContent, toast: document.body.innerText.slice(-600), saveHidden: document.querySelector('#fwSave')?.hidden, content: document.querySelector('#fwF-content')?.value })()`)).slice(0, 800));
  check('冒烟4b 日常巡检编辑保存后服务端内容更新', edited, { content: (dailyGet.json?.data?.content || '').slice(0, 60) });
  await s.screenshot('smoke-05-日常巡检编辑保存.png');
  // close editor back to list (guard: dirty=false after save, so plain close)
  await s.eval(`(() => { const b=document.querySelector('#fwClose') || document.querySelector('#fwEditor [data-close]'); if (b) b.click(); })()`);
  // ---- 5. supervision diary: new draft ----
  await s.navigate(BASE + '/supervision-diary.html', `!!document.querySelector('#fwProject option[value="${pid}"]')`, 'diary page ready');
  await click('#fwNew');
  await s.waitFor(editorReady, 'diary editor open');
  await set('#fwF-projectId', String(pid));
  await set('#fwF-weather', '晴');
  await set('#fwF-construction', '冒烟日记施工部位草稿 ' + TS);
  await click('#fwSave');
  await s.waitFor(rowFor(pid), 'diary draft row in list', 25000);
  const diaryList = await api('GET', '/supervision-diaries?projectId=' + pid + '&pageNum=1&pageSize=20', undefined, admin);
  const diaryRec = (diaryList.json?.data?.list || [])[0];
  check('冒烟5 监理日记新建草稿保存', !!diaryRec && diaryRec.status === 'draft', { id: diaryRec?.id, status: diaryRec?.status });
  await s.screenshot('smoke-06-监理日记草稿.png');
  // ---- 6. safety log ----
  await s.navigate(BASE + '/safety-log.html', `!!document.querySelector('#projectFilter option[value="${pid}"]')`, 'safety log ready');
  await sleep(800);
  check('冒烟6 安全日志页渲染与项目过滤可用', await s.eval("!!document.querySelector('#projectFilter') && !!document.querySelector('table')"), {});
  await s.screenshot('smoke-07-安全日志.png');
  // ---- 7. notice list ----
  await s.navigate(BASE + '/supervision-notice.html', `!!document.querySelector('#projectSelect option[value="${pid}"]')`, 'notice page ready');
  await sleep(800);
  check('冒烟7 通知单列表页渲染', await s.eval("!!document.querySelector('table') && document.readyState==='complete'"), {});
  await s.screenshot('smoke-08-通知单列表.png');
  // ---- 8. operation log ----
  await s.navigate(BASE + '/operation-log.html', `document.readyState==='complete' && [...document.querySelectorAll('#tableBody tr')].filter(tr=>!tr.dataset.appPlaceholder && tr.querySelectorAll('td').length>1).length>0`, 'operation log rows');
  const opRows = await s.eval("document.querySelectorAll('#tableBody tr').length");
  check('冒烟8 操作日志有本轮操作记录', opRows > 0, { rows: opRows });
  await s.screenshot('smoke-09-操作日志.png');
  // ---- 9. logout via real UI (user menu -> confirm dialog -> login redirect) ----
  await click('.user-info');
  await s.waitFor("!!document.querySelector('#appLogout') && !!document.querySelector('#appLogout').offsetParent", 'user menu open');
  await click('#appLogout');
  await s.waitFor("!!document.querySelector('[data-act=\"ok\"]')", 'logout confirm dialog');
  await click('[data-act="ok"]');
  await s.waitFor("location.pathname.endsWith('/login.html')", 'logout redirect to login', 30000);
  check('冒烟9 退出登录重定向登录页', true, { url: await s.eval('location.pathname') });
  await s.screenshot('smoke-10-退出重定向.png');
  // ---- error budget ----
  await sleep(1000);
  const benignHttp = e => /favicon\.ico/.test(e.url) || (/\/api\/uploads\//.test(e.url) && e.status === 401);
  const unexpectedHttp = s.httpErrors.filter(e => !benignHttp(e));
  check('冒烟 console 错误为 0', s.consoleErrors.length === 0, s.consoleErrors.slice(0, 10));
  check('冒烟 非预期 4xx/5xx 为 0', unexpectedHttp.length === 0, { unexpected: unexpectedHttp.slice(0, 10), benign: s.httpErrors.filter(benignHttp).slice(0, 5) });
  // ---- cleanup smoke data (isolated instance only) ----
  const cleanup = [];
  for (const [label, kind, rec] of [['daily', 'daily-inspections', dailyRec], ['diary', 'supervision-diaries', diaryRec]]) {
    if (!rec) continue;
    const cur = await api('GET', '/' + kind + '/' + rec.id, undefined, admin);
    const lv = cur.json?.data?.lockVersion;
    cleanup.push([label, (await api('DELETE', '/' + kind + '/' + rec.id, undefined, admin, false, { 'X-Record-Version': String(lv) })).status]);
  }
  cleanup.push(['project', (await api('DELETE', '/projects/' + pid, undefined, admin)).status]);
  check('冒烟数据全部清理', cleanup.every(([, st]) => st === 200), cleanup);
  fs.writeFileSync(path.join(OUT, 'results-smoke.json'), JSON.stringify({ ts: TS, pid, results, consoleErrors: s.consoleErrors, httpErrors: s.httpErrors, cleanup }, null, 2));
  console.log(`SUMMARY | ${results.filter(r => r.ok).length}/${results.length} passed`);
  ws.close();
  process.exit(results.every(r => r.ok) ? 0 : 2);
}
main().catch(e => { console.error('FATAL', e.stack || e); fs.writeFileSync(path.join(OUT, 'results-smoke-partial.json'), JSON.stringify({ results, error: String(e.stack || e) }, null, 2)); process.exit(1); });