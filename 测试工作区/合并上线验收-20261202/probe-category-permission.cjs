// Task#6 probe: category isolation + page:safety-inspection permission (isolated instance A only).
// Covers: (1) safety page project dropdown only safety-insurance projects; (2) supervision pages reverse filter;
// (3) cross-category projectId create/query -> 400; (4) managed account without permission: sidebar hidden + API 403, after grant visible+usable;
// (5) admin and role-less legacy account pass; (6) legacy project without category defaults to supervision.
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
async function login(username, password) {
  const r = await api('POST', '/auth/login', { username, password });
  if (r.status !== 200 || !r.json?.data?.token) throw new Error('login failed ' + username + ': ' + JSON.stringify(r).slice(0, 300));
  return r.json.data.token;
}
class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } }); }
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
function findPerm(nodes, code) {
  for (const n of nodes || []) {
    if (n.code === code) return n.id;
    const hit = findPerm(n.children, code);
    if (hit != null) return hit;
  }
  return null;
}
async function main() {
  const admin = await login('admin', '123456');
  // Setup cleanup: isolated H2 persists across probe rounds; remove leftover probe daily records first.
  const leftover = await api('GET', '/daily-inspections?pageNum=1&pageSize=100', undefined, admin);
  for (const r of leftover.json?.data?.list || []) {
    await api('DELETE', '/daily-inspections/' + r.id, undefined, admin, false, { 'X-Record-Version': String(r.lockVersion ?? r.version) });
  }
  // ---- setup: three projects (safety / supervision / legacy-no-category) ----
  const mk = async (name, category) => {
    const body = { name, code: 'PRB-' + TS + '-' + Math.floor(Math.random() * 1e4), buildUnit: '探针建设单位', status: 'active' };
    if (category) body.category = category;
    const r = await api('POST', '/projects', body, admin);
    if (r.status !== 200) throw new Error('project create failed: ' + JSON.stringify(r).slice(0, 300));
    return r.json.data.id;
  };
  const pSafety = await mk('探针安责险项目', '安责险');
  const pSup = await mk('探针监理项目', '监理');
  const pLegacy = await mk('探针无类别旧项目', null);
  const legacyRead = await api('GET', '/projects/' + pLegacy, undefined, admin);
  check('⑥未设类别旧项目API默认监理', legacyRead.json?.data?.category === '监理', { id: pLegacy, category: legacyRead.json?.data?.category });
  // uploads + valid payload builder (exhibition template)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII=', 'base64');
  const upload = async (name, token) => {
    const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), name);
    const r = await api('POST', '/files/upload', fd, token || admin, true);
    if (r.status !== 200) throw new Error('upload failed: ' + JSON.stringify(r).slice(0, 200));
    return r.json.data;
  };
  const photo = await upload('探针现场照片.png');
  const sig = await upload('探针检查人签字.png');
  const tpl = (await api('GET', '/safety-inspections/templates/exhibition', undefined, admin)).json.data;
  const safetyPayload = (pid, evidence, signature) => ({ projectId: pid, title: '探针问卷' + TS, categoryCode: 'exhibition', inspectionTime: '2026-12-02T10:00:00', location: '探针地点', inspector: '探针检查人', startEvidence: { photo: evidence || photo }, inspectorSignature: signature || sig, answers: tpl.questions.map((q, i) => ({ questionId: q.id, answer: i === 0 ? 'no' : 'na', note: '' })) });
  // ---- CDP browser session ----
  const page = (await (await fetch(CDP + '/json/list')).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const s = new Session(ws);
  await s.send('Page.enable'); await s.send('Runtime.enable');
  await s.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const set = (sel, value) => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  const click = sel => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.click(); return true; })()`);
  const browserLogin = async (username, password) => {
    await s.navigate(BASE + '/login.html');
    await s.eval('sessionStorage.clear()');
    await s.navigate(BASE + '/login.html');
    await set('#username', username); await set('#password', password); await click('#loginBtn');
    await s.waitFor("location.pathname.endsWith('/index.html') && document.readyState==='complete'", 'login ' + username, 30000);
  };
  const optionValues = sel => s.eval(`[...(document.querySelector(${JSON.stringify(sel)})?.options || [])].map(o => o.value)`);
  await browserLogin('admin', '123456');
  // ---- (1) safety page dropdown only safety-insurance projects ----
  await s.navigate(BASE + '/safety-inspection.html', `!!document.querySelector('#projectId option[value="${pSafety}"]')`, 'safety dropdown ready');
  const formOpts = await optionValues('#projectId');
  const filterOpts = await optionValues('#filterProject');
  check('①安责险页项目下拉仅见安责险类别项目',
    formOpts.includes(String(pSafety)) && !formOpts.includes(String(pSup)) && !formOpts.includes(String(pLegacy))
    && filterOpts.includes(String(pSafety)) && !filterOpts.includes(String(pSup)) && !filterOpts.includes(String(pLegacy)),
    { pSafety, pSup, pLegacy, formOpts, filterOpts });
  await s.screenshot('probe-01-安责险项目下拉.png');
  // ---- (2) supervision pages reverse filter ----
  const supPages = [
    ['supervision-diary.html', '#fwProject', 'probe-02-监理日记项目下拉.png'],
    ['daily-inspection.html', '#fwProject', 'probe-03-日常巡检项目下拉.png'],
    ['safety-log.html', '#projectFilter', 'probe-04-安全日志项目下拉.png'],
    ['supervision-notice.html', '#projectSelect', 'probe-05-通知单项目下拉.png'],
    ['work-contact.html', '#projectSelect', 'probe-06-联系单项目下拉.png'],
  ];
  for (const [pageName, sel, shot] of supPages) {
    await s.navigate(BASE + '/' + pageName, `!!document.querySelector('${sel} option[value="${pSup}"]')`, pageName + ' dropdown ready');
    const opts = await optionValues(sel);
    check('②' + pageName + ' 反向过滤不见安责险项目', opts.includes(String(pSup)) && opts.includes(String(pLegacy)) && !opts.includes(String(pSafety)), { sel, opts: opts.slice(0, 20), pSafety, pSup, pLegacy });
    await s.screenshot(shot);
  }
  // ---- (3) cross-category API create/query -> 400 ----
  const cross = [];
  const expect400 = async (label, method, p, body, headers) => {
    const r = await api(method, p, body, admin, false, headers);
    cross.push({ label, status: r.status, message: r.json?.message });
    return r.status === 400 && /类别/.test(r.json?.message || '');
  };
  const c1 = await expect400('POST safety-inspections(监理项目)', 'POST', '/safety-inspections', safetyPayload(pSup));
  const c2 = await expect400('GET safety-inspections?projectId=监理', 'GET', '/safety-inspections?projectId=' + pSup);
  const c3 = await expect400('GET daily-inspections?projectId=安责险', 'GET', '/daily-inspections?projectId=' + pSafety);
  const c4 = await expect400('POST daily-inspections(安责险项目)', 'POST', '/daily-inspections', { projectId: pSafety, inspectionDate: '2026-12-02', location: '探针', content: '跨类别创建探针', photos: '[]', attachments: '[]' }, { 'Idempotency-Key': 'probe-cross-' + TS });
  const c5 = await expect400('GET supervision-diaries?projectId=安责险', 'GET', '/supervision-diaries?projectId=' + pSafety);
  const c6 = await expect400('GET safety-logs?projectId=安责险', 'GET', '/safety-logs?projectId=' + pSafety);
  const c7 = await expect400('GET supervision-notices?projectId=安责险', 'GET', '/supervision-notices?projectId=' + pSafety);
  const c8 = await expect400('GET work-contacts?projectId=安责险', 'GET', '/work-contacts?projectId=' + pSafety);
  check('③跨类别projectId创建/查询全部400且提示类别', c1 && c2 && c3 && c4 && c5 && c6 && c7 && c8, cross);
  // ---- (5) admin always passes ----
  const adminCreate = await api('POST', '/safety-inspections', safetyPayload(pSafety), admin);
  const recId = adminCreate.json?.data?.id;
  check('⑤admin恒放行创建安责险记录', adminCreate.status === 200 && !!recId, { status: adminCreate.status, recId });
  // ---- (4) managed account without page:safety-inspection ----
  const tree = (await api('GET', '/permissions/tree', undefined, admin)).json.data;
  const safetyPermId = findPerm(tree, 'page:safety-inspection');
  const statPermId = findPerm(tree, 'page:inspection-problem-statistics');
  if (safetyPermId == null || statPermId == null) throw new Error('permission ids not found: ' + JSON.stringify({ safetyPermId, statPermId }));
  const role = (await api('POST', '/roles', { name: '探针仅统计角色', code: 'probe_stat_' + TS, status: 'active', description: 'merge release probe' }, admin)).json.data;
  await api('POST', '/roles/' + role.id + '/permissions', [statPermId], admin);
  const managedPhone = '139' + String(TS).slice(-8);
  const managed = (await api('POST', '/users', { name: '探针受管账号', phone: managedPhone, password: 'probe123456', status: 'active', projectIds: [pSafety, pSup] }, admin)).json.data;
  await api('PUT', '/users/' + managed.id + '/roles', [role.id], admin);
  const tokenM = await login(managedPhone, 'probe123456');
  const permsBefore = (await api('GET', '/auth/permissions', undefined, tokenM)).json.data;
  check('④受管无权账号权限集不含page:safety-inspection', Array.isArray(permsBefore) && !permsBefore.includes('page:safety-inspection'), permsBefore);
  const denied = [];
  for (const [label, method, p, body] of [
    ['templates', 'GET', '/safety-inspections/templates'],
    ['list', 'GET', '/safety-inspections'],
    ['detail', 'GET', '/safety-inspections/' + recId],
    ['create', 'POST', '/safety-inspections', safetyPayload(pSafety)],
    ['delete', 'DELETE', '/safety-inspections/' + recId],
  ]) {
    const r = await api(method, p, body, tokenM);
    denied.push({ label, status: r.status, message: r.json?.message });
  }
  check('④受管无权账号安责险API全部403', denied.every(d => d.status === 403), denied);
  await browserLogin(managedPhone, 'probe123456');
  await s.waitFor("[...document.querySelectorAll('.menu-group')].some(g => !g.hidden && getComputedStyle(g).display !== 'none')", 'sidebar rendered');
  await sleep(600);
  const groupBefore = await s.eval(`(() => { const g=document.querySelector('[data-permission="page:safety-inspection"]'); return { exists: !!g, hidden: g ? (g.hidden || getComputedStyle(g).display === 'none' || g.offsetParent === null) : null }; })()`);
  check('④受管无权账号侧栏安责险菜单不可见', !groupBefore.exists || groupBefore.hidden === true, groupBefore);
  await s.screenshot('probe-07-无权账号侧栏.png');
  // grant permission -> visible + usable
  await api('POST', '/roles/' + role.id + '/permissions', [statPermId, safetyPermId], admin);
  const permsAfter = (await api('GET', '/auth/permissions', undefined, tokenM)).json.data;
  const tplAfter = await api('GET', '/safety-inspections/templates', undefined, tokenM);
  check('④授权后权限集含page:safety-inspection且模板200', permsAfter.includes('page:safety-inspection') && tplAfter.status === 200 && tplAfter.json.data.length === 4, { permsAfter, status: tplAfter.status });
  await s.navigate(BASE + '/index.html', "document.readyState==='complete' && [...document.querySelectorAll('.menu-group')].some(g => !g.hidden)", 'index reload');
  await sleep(600);
  const groupAfter = await s.eval(`(() => { const g=document.querySelector('[data-permission="page:safety-inspection"]'); return { exists: !!g, visible: g ? (!g.hidden && getComputedStyle(g).display !== 'none' && g.offsetParent !== null) : false }; })()`);
  check('④授权后侧栏安责险菜单可见', groupAfter.exists && groupAfter.visible, groupAfter);
  await s.navigate(BASE + '/safety-inspection.html', "document.querySelectorAll('#categoryList .category-card').length===4", 'safety page usable');
  check('④授权后安责险页可用（4分类渲染）', await s.eval("document.querySelectorAll('#categoryList .category-card').length===4"));
  await s.screenshot('probe-08-授权后安责险页.png');
  // ---- (5) legacy role-less account keeps historical access ----
  const legacyPhone = '138' + String(TS).slice(-8);
  const legacyUser = (await api('POST', '/users', { name: '探针无角色旧账号', phone: legacyPhone, password: 'probe123456', status: 'active', projectIds: [pSafety] }, admin)).json.data;
  const tokenL = await login(legacyPhone, 'probe123456');
  // Attachment ownership guard: create payload must reference files uploaded by the creating account itself.
  const lPhoto = await upload('探针旧账号现场照片.png', tokenL);
  const lSig = await upload('探针旧账号签字.png', tokenL);
  const lTpl = await api('GET', '/safety-inspections/templates', undefined, tokenL);
  const lCreate = await api('POST', '/safety-inspections', safetyPayload(pSafety, lPhoto, lSig), tokenL);
  const lRec = lCreate.json?.data?.id;
  const lDetail = lRec ? await api('GET', '/safety-inspections/' + lRec, undefined, tokenL) : { status: 0 };
  const lDelete = lRec ? await api('DELETE', '/safety-inspections/' + lRec, undefined, tokenL) : { status: 0 };
  check('⑤无角色旧账号沿用历史规则放行', lTpl.status === 200 && lCreate.status === 200 && lDetail.status === 200 && lDelete.status === 200, { tpl: lTpl.status, create: lCreate.status, createMessage: lCreate.json?.message, detail: lDetail.status, del: lDelete.status });
  // ---- (6) legacy project usable for supervision record creation ----
  const dailyLegacy = await api('POST', '/daily-inspections', { projectId: pLegacy, inspectionDate: '2026-12-02', location: '探针', content: '旧项目默认监理探针', photos: '[]', attachments: '[]' }, admin, false, { 'Idempotency-Key': 'probe-legacy-' + TS });
  const dailyLegacyId = dailyLegacy.json?.data?.id;
  check('⑥未设类别旧项目可创建监理日常巡检', dailyLegacy.status === 200 && !!dailyLegacyId, { status: dailyLegacy.status, message: dailyLegacy.json?.message, id: dailyLegacyId });
  // ---- cleanup probe data ----
  const cleanup = [];
  if (recId) cleanup.push(['record', (await api('DELETE', '/safety-inspections/' + recId, undefined, admin)).status]);
  if (dailyLegacyId) {
    const ver = (await api('GET', '/daily-inspections/' + dailyLegacyId, undefined, admin)).json?.data?.lockVersion;
    cleanup.push(['dailyLegacy', (await api('DELETE', '/daily-inspections/' + dailyLegacyId, undefined, admin, false, { 'X-Record-Version': String(ver) })).status]);
  }
  cleanup.push(['managedUser', (await api('DELETE', '/users/' + managed.id, undefined, admin)).status]);
  cleanup.push(['legacyUser', (await api('DELETE', '/users/' + legacyUser.id, undefined, admin)).status]);
  cleanup.push(['role', (await api('DELETE', '/roles/' + role.id, undefined, admin)).status]);
  for (const [label, pid] of [['pSafety', pSafety], ['pSup', pSup], ['pLegacy', pLegacy]]) cleanup.push([label, (await api('DELETE', '/projects/' + pid, undefined, admin)).status]);
  check('探针数据全部清理', cleanup.every(([, st]) => st === 200), cleanup);
  fs.writeFileSync(path.join(OUT, 'results-probe.json'), JSON.stringify({ ts: TS, pSafety, pSup, pLegacy, results, cleanup }, null, 2));
  console.log(`SUMMARY | ${results.filter(r => r.ok).length}/${results.length} passed`);
  ws.close();
  process.exit(results.every(r => r.ok) ? 0 : 2);
}
main().catch(e => { console.error('FATAL', e.stack || e); fs.writeFileSync(path.join(OUT, 'results-probe-partial.json'), JSON.stringify({ results, error: String(e.stack || e) }, null, 2)); process.exit(1); });