// 建筑详情管理 + 巡检位置关联：隔离环境真实浏览器验收
// 依赖：静态页 18121 -> 后端 18120（e2e H2 内存库，admin/123456 为种子测试账号）
// 无头 Edge CDP 19233（start-edge.ps1）。不触碰 8080/8081 正式本地实例。
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = 19233;
const BASE = process.env.E2E_BASE || 'http://127.0.0.1:18121';
const OUT = __dirname;
const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const B1 = '验收楼' + RUN + '甲';
const B2 = '验收楼' + RUN + '乙';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail).slice(0, 300)}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpJson(p, method) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: method || 'GET' }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end();
  });
}

class Session {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method) this.handlers.forEach((h) => h(msg));
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 30000);
    });
  }
  on(fn) { this.handlers.push(fn); }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  }
  async waitFor(expression, desc, timeout = 20000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { if (await this.eval(expression)) return true; } catch (_) { /* 页面切换中 */ }
      await sleep(150);
    }
    throw new Error('等待超时: ' + desc);
  }
  async metrics(width, height, mobile) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !!mobile, screenWidth: width, screenHeight: height });
  }
  async screenshot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  }
  async navigate(url, readyExpr, desc) {
    await this.send('Page.navigate', { url });
    await this.waitFor(readyExpr || `document.readyState === 'complete'`, desc || url, 25000);
  }
  async setFiles(selector, files) {
    const doc = await this.send('DOM.getDocument', { depth: -1 });
    const q = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!q.nodeId) throw new Error('未找到文件输入: ' + selector);
    await this.send('DOM.setFileInputFiles', { files, nodeId: q.nodeId });
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.dispatchEvent(new Event('change', { bubbles: true })); return el.files.length; })()`);
  }
}

// ---------- 页面操作助手（在页面上下文执行的字符串工具） ----------
const HELPERS = `
window.__t = {
  click(sel) { const el = document.querySelector(sel); if (!el) return false; el.click(); return true; },
  clickText(sel, text) { const el = [...document.querySelectorAll(sel)].find(e => e.textContent.trim().includes(text)); if (!el) return false; el.click(); return true; },
  set(sel, value) {
    const el = document.querySelector(sel); if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  },
  text(sel) { const el = document.querySelector(sel); return el ? el.textContent : null; },
  ok() { const btns = [...document.querySelectorAll('[data-act="ok"]')]; if (!btns.length) return false; btns[btns.length - 1].click(); return true; },
  overflow() { return document.documentElement.scrollWidth - document.documentElement.clientWidth; }
}; true;`;

(async () => {
  // 测试上传文件（写入验收目录，不进正式上传目录）
  const pngFile = path.join(OUT, '验收图纸.png');
  fs.writeFileSync(pngFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  const txtFile = path.join(OUT, '公共说明.txt');
  fs.writeFileSync(txtFile, '建筑公共说明 ' + RUN, 'utf8');

  const list = await httpJson('/json/list');
  const pages = list.filter((t) => t.type === 'page' && !/^(edge|devtools|chrome):/i.test(t.url || ''));
  let target = pages.find((t) => t.url === 'about:blank') || pages[0];
  if (!target) target = await httpJson('/json/new?about:blank', 'PUT');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const s = new Session(ws);
  const consoleErrors = [];
  s.on((msg) => {
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200));
    if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push('EXCEPTION: ' + (msg.params.exceptionDetails.text || ''));
    if (msg.method === 'Page.javascriptDialogOpening') { s.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => { }); }
  });
  await Promise.all([s.send('Page.enable'), s.send('Runtime.enable'), s.send('DOM.enable')]);

  const H = async (expr) => { await s.eval(HELPERS); return s.eval(expr); };
  const dlg = 'dialog.bm-dialog';
  const picker = 'dialog.space-picker';
  const waitDlgGone = () => s.waitFor(`!document.querySelector('${dlg}')`, '业务弹窗关闭');
  const waitPickerGone = () => s.waitFor(`!document.querySelector('${picker}')`, '位置选择弹窗关闭');
  // 选择器行名称精确匹配（避免 B1层 包含 1层 之类的误选）
  const rowMatch = (name) => `(() => { const rows = [...document.querySelectorAll('${picker} .sp-row')]; return rows.find(r => { const span = r.querySelector('label span'); if (!span) return false; const text = [...span.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(); return text === ${JSON.stringify(name)}; }) || null; })()`;
  // 在位置选择弹窗中展开某行（建筑/楼层）
  const pickerOpen = async (name) => {
    await s.waitFor(`!!${rowMatch(name)}`, '选择器出现 ' + name);
    await H(`(() => { const row = ${rowMatch(name)}; row.querySelector('[data-open]').click(); return true; })()`);
    await sleep(400);
  };
  // 勾选某行并返回其空间 ID
  const pickerCheck = async (name) => {
    await s.waitFor(`!!${rowMatch(name)}`, '选择器出现 ' + name);
    return H(`(() => { const row = ${rowMatch(name)}; const box = row.querySelector('[data-id]'); if (!box.checked) box.click(); return Number(box.dataset.id); })()`);
  };
  // 通过“基本信息”页签的下级卡片逐级进入空间（卡片标题精确匹配）
  const cardMatch = (t) => `[...document.querySelectorAll('#bmTabContent .bm-card')].find(c => c.querySelector('strong')?.textContent.trim() === ${JSON.stringify(t)}) || null`;
  const selectViaCards = async (texts) => {
    await H(`__t.click('#bmRoot')`);
    // 页签状态跨节点保留：资料库/问题页签不渲染下级卡片，逐级进入前统一切回基本信息
    await H(`__t.click('[data-tab="info"]')`);
    await s.waitFor(`!document.getElementById('bmTabContent').textContent.includes('正在加载')`, '根视图加载完成');
    for (const t of texts) {
      // 保存后 refresh() 异步重绘卡片：点击可能落在已脱离 DOM 的旧节点上，需重取卡片重试并二次确认标题
      let done = false;
      for (let attempt = 0; attempt < 6 && !done; attempt++) {
        await s.waitFor(`!!${cardMatch(t)}`, '下级卡片 ' + t);
        await H(`(() => { const c = ${cardMatch(t)}; if (c) c.click(); return !!c; })()`);
        try {
          await s.waitFor(`document.getElementById('bmTitle').textContent.includes(${JSON.stringify(t)})`, '选中 ' + t, 2500);
          await sleep(350);
          done = await H(`document.getElementById('bmTitle').textContent.includes(${JSON.stringify(t)}) && !document.getElementById('bmTabContent').textContent.includes('正在加载')`);
        } catch (_) { done = false; }
      }
      if (!done) throw new Error('等待超时: 选中 ' + t);
    }
  };
  const submitDlg = async () => { await H(`document.querySelector('${dlg} [type=submit]').click()`); await waitDlgGone(); await sleep(400); };

  let pid = 0, id101 = 0, id102 = 0, idFloor1 = 0, sourceHref = '', inspectionId = 0;

  try {
    // ---------- 登录（隔离环境种子测试账号） ----------
    await s.metrics(1440, 900, false);
    await s.navigate(BASE + '/login.html');
    await s.eval(`(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) { } return true; })()`);
    await s.navigate(BASE + '/login.html', `document.readyState === 'complete' && !!document.getElementById('loginBtn')`);
    await H(`(() => { __t.set('#username', 'admin'); __t.set('#password', '123456'); return __t.click('#loginBtn'); })()`);
    await s.waitFor(`location.pathname !== '/login.html'`, '登录跳转', 25000);
    check('隔离环境登录成功', true, { run: RUN });

    // ---------- 建筑详情管理：菜单与项目 ----------
    // 隔离 e2e 库无种子项目（data-e2e.sql 仅部门/用户），沿用仓库范式：登录后自建本次验收专用项目
    pid = await H(`(async () => { const p = await App.apiFetch('/projects', { method: 'POST', body: { name: '空间验收项目${RUN}', code: 'KJ${RUN}', buildUnit: '验收建设单位', type: '房屋建筑', status: 'active', startDate: '2026-01-01', endDate: '2027-01-01' } }); return p.id; })()`);
    check('创建本次验收专用项目', pid > 0, { pid });
    await s.navigate(BASE + '/building-management.html?projectId=' + pid, `document.readyState === 'complete' && document.querySelectorAll('#bmProject option').length > 1`, '建筑管理页加载');
    check('侧栏菜单高亮建筑详情管理', await H(`document.querySelector('.menu-item.active')?.textContent.includes('建筑详情管理')`));
    await s.waitFor(`!!document.querySelector('#bmActions [data-action="create"]')`, '项目空间加载');
    check('projectId 深链接自动选中项目', await H(`Number(document.getElementById('bmProject').value) === ${pid}`));

    // ---------- 新建建筑甲 + 批量楼层 ----------
    await H(`__t.click('#bmActions [data-action="create"]')`);
    await s.waitFor(`!!document.querySelector('${dlg}')`, '新建建筑弹窗');
    await H(`(() => { __t.set('${dlg} [name=code]', 'YS${RUN}-1'); __t.set('${dlg} [name=name]', '${B1}'); return true; })()`);
    await submitDlg();
    await s.waitFor(`[...document.querySelectorAll('#bmTabContent .bm-card')].some(c => c.textContent.includes('${B1}'))`, '建筑甲出现在列表');
    check('新建建筑甲成功', true, { code: 'YS' + RUN + '-1' });

    await selectViaCards([B1]);
    await H(`__t.click('#bmActions [data-action="batch"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [name=below]')`, '批量楼层弹窗');
    await H(`(() => { __t.set('${dlg} [name=below]', '1'); __t.set('${dlg} [name=above]', '2'); return __t.click('${dlg} [data-preview]'); })()`);
    await s.waitFor(`document.querySelectorAll('${dlg} [data-preview-index]').length === 3`, '楼层预览 3 行');
    const floorPreview = await H(`[...document.querySelectorAll('${dlg} [data-preview-index] [data-code]')].map(i => i.value)`);
    check('批量楼层预览含地下层 B1/1/2', JSON.stringify(floorPreview) === JSON.stringify(['B1', '1', '2']), floorPreview);
    await submitDlg();
    await s.waitFor(`[...document.querySelectorAll('#bmTabContent .bm-card')].filter(c => c.textContent.includes('层')).length === 3`, '3 个楼层创建');
    check('批量创建楼层成功（含地下层）', true);

    // ---------- 1层批量房间 101-103 ----------
    await selectViaCards([B1, '1层']);
    await H(`__t.click('#bmActions [data-action="batch"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [name=prefix]')`, '批量房间弹窗');
    await H(`(() => { __t.set('${dlg} [name=prefix]', '1'); __t.set('${dlg} [name=start]', '1'); __t.set('${dlg} [name=count]', '3'); __t.set('${dlg} [name=digits]', '2'); return __t.click('${dlg} [data-preview]'); })()`);
    await s.waitFor(`document.querySelectorAll('${dlg} [data-preview-index]').length === 3`, '房间预览 3 行');
    const roomPreview = await H(`[...document.querySelectorAll('${dlg} [data-preview-index] [data-code]')].map(i => i.value)`);
    check('批量房间预览 101/102/103（补零）', JSON.stringify(roomPreview) === JSON.stringify(['101', '102', '103']), roomPreview);
    await submitDlg();
    await s.waitFor(`[...document.querySelectorAll('#bmTabContent .bm-card')].filter(c => /10[123]/.test(c.textContent)).length === 3`, '3 个房间创建');
    check('批量创建房间成功', true);

    // ---------- 复制房间到 2层（不同楼层允许同房号） ----------
    await H(`__t.click('#bmActions [data-action="copy"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [data-targets]')`, '复制弹窗');
    await H(`__t.click('${dlg} [data-targets]')`);
    await s.waitFor(`!!document.querySelector('${picker}')`, '目标楼层选择器');
    await pickerOpen(B1);
    await pickerCheck('2层');
    await H(`__t.click('${picker} [data-confirm]')`);
    await waitPickerGone();
    await s.waitFor(`document.querySelector('${dlg} [data-target-label]').textContent.includes('2层')`, '目标楼层回显');
    await H(`__t.click('${dlg} [data-preview]')`);
    await s.waitFor(`document.querySelectorAll('${dlg} [data-preview-index]').length === 3`, '复制预览 3 行');
    await submitDlg();
    await selectViaCards([B1, '2层']);
    const floor2Rooms = await H(`[...document.querySelectorAll('#bmTabContent .bm-card strong')].map(e => e.textContent)`);
    check('复制房间到 2层成功且房号可重复', JSON.stringify(floor2Rooms) === JSON.stringify(['101', '102', '103']), floor2Rooms);

    // ---------- 建筑乙：不同层数与房间数、字母房号 ----------
    await H(`__t.click('#bmRoot')`);
    await s.waitFor(`!!document.querySelector('#bmActions [data-action="create"]')`, '回到项目根');
    await H(`__t.click('#bmActions [data-action="create"]')`);
    await s.waitFor(`!!document.querySelector('${dlg}')`, '新建建筑乙弹窗');
    await H(`(() => { __t.set('${dlg} [name=code]', 'YS${RUN}-2'); __t.set('${dlg} [name=name]', '${B2}'); return true; })()`);
    await submitDlg();
    await selectViaCards([B2]);
    await H(`__t.click('#bmActions [data-action="batch"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [name=below]')`, '乙批量楼层');
    await H(`(() => { __t.set('${dlg} [name=below]', '0'); __t.set('${dlg} [name=above]', '1'); return __t.click('${dlg} [data-preview]'); })()`);
    await s.waitFor(`document.querySelectorAll('${dlg} [data-preview-index]').length === 1`, '乙楼层预览');
    await submitDlg();
    await selectViaCards([B2, '1层']);
    await H(`__t.click('#bmActions [data-action="batch"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [name=prefix]')`, '乙批量房间');
    await H(`(() => { __t.set('${dlg} [name=prefix]', 'A-'); __t.set('${dlg} [name=start]', '301'); __t.set('${dlg} [name=count]', '2'); __t.set('${dlg} [name=digits]', '2'); return __t.click('${dlg} [data-preview]'); })()`);
    await s.waitFor(`document.querySelectorAll('${dlg} [data-preview-index]').length === 2`, '乙房间预览');
    await submitDlg();
    const b2Rooms = await H(`[...document.querySelectorAll('#bmTabContent .bm-card strong')].map(e => e.textContent)`);
    check('建筑乙字母房号 A-301/A-302 创建成功', JSON.stringify(b2Rooms) === JSON.stringify(['A-301', 'A-302']), b2Rooms);

    // ---------- 搜索：同名房间返回完整路径 ----------
    await H(`(() => { __t.set('#bmSearch', '101'); document.getElementById('bmSearchForm').requestSubmit(); return true; })()`);
    await s.waitFor(`[...document.querySelectorAll('#bmTree small')].filter(e => e.textContent.includes('${B1}') && /101$/.test(e.textContent)).length === 2`, '搜索结果两条完整路径');
    const searchPaths = await H(`[...document.querySelectorAll('#bmTree small')].map(e => e.textContent).filter(t => t.includes('${B1}') && /101$/.test(t))`);
    check('搜索 101 返回两条完整路径（1层/2层）', searchPaths.length === 2, searchPaths);
    await s.screenshot('01-桌面-搜索结果.png');

    // ---------- 房间 101 上传多位置资料 ----------
    await H(`(() => { const rows = [...document.querySelectorAll('#bmTree > div')]; const row = rows.find(r => [...r.querySelectorAll('small')].some(sm => sm.textContent.includes('${B1} / 1层 / 101'))); row.querySelector('[data-node]').click(); return true; })()`);
    await s.waitFor(`document.getElementById('bmTitle').textContent.includes('101')`, '选中房间 101');
    id101 = await H(`Number(document.querySelector('#bmTree .bm-tree-row.selected [data-node]')?.dataset.node || 0)`);
    await H(`(() => { __t.set('#bmSearch', ''); document.getElementById('bmSearchForm').requestSubmit(); return true; })()`);
    await sleep(300);
    await H(`__t.click('#bmActions [data-action="upload"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [type=file]')`, '上传资料弹窗');
    await H(`(() => { __t.set('${dlg} [name=name]', '验收图纸${RUN}'); __t.set('${dlg} [name=category]', '图纸'); return true; })()`);
    await s.setFiles(`${dlg} [type=file]`, [pngFile]);
    await H(`__t.click('${dlg} [data-locations]')`);
    await s.waitFor(`!!document.querySelector('${picker}')`, '资料位置选择器');
    check('上传默认关联当前房间', await H(`document.querySelector('${picker} .sp-count').textContent.includes('(1)')`));
    await pickerOpen(B1);
    await pickerOpen('1层');
    id102 = await pickerCheck('102');
    await s.screenshot('02-桌面-位置选择器.png');
    await H(`__t.click('${picker} [data-confirm]')`);
    await waitPickerGone();
    check('资料关联两个房间回显', await H(`document.querySelectorAll('${dlg} [data-selected] span').length === 2`));
    await submitDlg();
    await H(`__t.click('[data-tab="documents"]')`);
    await s.waitFor(`document.getElementById('bmTabContent').textContent.includes('验收图纸${RUN}')`, '房间 101 资料显示');
    check('房间 101 资料库显示新资料', true);
    check('房间视角区分上级公共资料区域', await H(`document.getElementById('bmTabContent').textContent.includes('上级公共资料')`));

    // ---------- 房间 102 同样可见；楼层汇总去重 ----------
    await selectViaCards([B1, '1层', '102']);
    await H(`__t.click('[data-tab="documents"]')`);
    await s.waitFor(`document.getElementById('bmTabContent').textContent.includes('验收图纸${RUN}')`, '房间 102 资料显示');
    check('房间 102 可见同一份资料', true);
    await selectViaCards([B1, '1层']);
    await H(`__t.click('[data-tab="documents"]')`);
    await s.waitFor(`document.querySelector('#bmTabContent .bm-pager')?.textContent.includes('共 1 项')`, '楼层资料汇总');
    check('楼层资料汇总去重只计 1 份', true);

    // ---------- 建筑公共资料 ----------
    await selectViaCards([B1]);
    await H(`__t.click('#bmActions [data-action="upload"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [type=file]')`, '建筑资料弹窗');
    await H(`(() => { __t.set('${dlg} [name=name]', '公共说明${RUN}'); __t.set('${dlg} [name=category]', '其他'); return true; })()`);
    await s.setFiles(`${dlg} [type=file]`, [txtFile]);
    await submitDlg();
    await selectViaCards([B1, '1层', '101']);
    await H(`__t.click('[data-tab="documents"]')`);
    await s.waitFor(`document.getElementById('bmTabContent').textContent.includes('公共说明${RUN}')`, '上级公共资料显示');
    const ancestorSection = await H(`(() => { const sec = document.querySelector('#bmTabContent section[aria-label="上级公共范围"]'); return sec ? { has: sec.textContent.includes('公共说明${RUN}'), path: sec.textContent.includes('${B1}') } : null; })()`);
    check('房间上级公共资料单独标注归属', !!ancestorSection && ancestorSection.has && ancestorSection.path, ancestorSection);
    await s.screenshot('03-桌面-房间资料与公共资料.png');

    // ---------- 日常巡检：检查项关联 楼层+两个房间，问题继承 ----------
    await s.navigate(BASE + '/daily-inspection.html', `document.readyState === 'complete' && !!document.getElementById('fwNew')`, '日常巡检页');
    await H(`(() => { const sel = document.getElementById('fwProject'); if (sel) { sel.value = '${pid}'; sel.dispatchEvent(new Event('change')); } return true; })()`);
    await sleep(400);
    await H(`__t.click('#fwNew')`);
    await s.waitFor(`!document.getElementById('fwEditor').hidden`, '巡检编辑器打开');
    await H(`(() => { const sel = document.querySelector('#fwForm [data-field="projectId"]'); if (sel && sel.value !== '${pid}') { sel.value = '${pid}'; sel.dispatchEvent(new Event('change')); } const d = document.getElementById('fwF-inspectionDate'); if (d && !d.value) __t.set('#fwF-inspectionDate', new Date().toISOString().slice(0, 10)); return true; })()`);
    await H(`__t.click('[data-ic-action="add"]')`);
    await s.waitFor(`!!document.querySelector('[data-ic-field="content"]')`, '检查项添加');
    await H(`(() => { const areas = document.querySelectorAll('[data-ic-field="content"]'); const el = areas[areas.length - 1]; el.value = '墙面验收检查${RUN}'; el.dispatchEvent(new Event('input', { bubbles: true })); const radio = document.querySelector('.ic-results input[value="noncompliant"]'); radio.click(); return true; })()`);
    await sleep(200);
    check('新检查项默认未关联位置', await H(`document.querySelector('.ic-table .ic-space-tags').textContent.includes('未关联位置')`));
    await H(`__t.click('[data-ic-action="locations"]')`);
    await s.waitFor(`!!document.querySelector('${picker}')`, '巡检位置选择器');
    await pickerOpen(B1);
    const floorChecked = await pickerCheck('1层');
    await pickerOpen('1层');
    const r101 = await pickerCheck('101');
    const r102 = await pickerCheck('102');
    check('父楼层与子房间可同时显式选择', floorChecked > 0 && r101 > 0 && r102 > 0, { floorChecked, r101, r102 });
    await H(`__t.click('${picker} [data-confirm]')`);
    await waitPickerGone();
    check('检查项回显 3 个完整路径标签', await H(`document.querySelectorAll('.ic-table .ic-space-tags > span').length === 3`));
    await s.screenshot('04-桌面-巡检检查项位置.png');
    await H(`__t.click('[data-ic-action="problems"]')`);
    await s.waitFor(`!!document.querySelector('[data-problem-field="description"]')`, '问题面板打开');
    await H(`(() => { const el = document.querySelector('[data-problem-field="description"]'); el.value = '墙面垂直度偏差超标${RUN}'; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    check('问题面板只读继承检查项位置', await H(`document.querySelector('.ic-dialog .ic-space-readonly').textContent.includes('1层')`));
    await H(`__t.click('[data-ic-action="confirm-problems"]')`);
    await s.waitFor(`!document.querySelector('.ic-dialog')`, '问题确认回填');
    check('检查项显示问题数量 1', await H(`document.querySelector('.ic-problem-count').textContent.includes('1')`));
    await H(`__t.click('#fwSubmit')`);
    await s.waitFor(`document.getElementById('fwEditor').hidden`, '巡检保存', 30000);
    check('巡检保存成功（免审核流程不变）', true);

    // ---------- 空间反查：楼层去重、来源定位 ----------
    await s.navigate(BASE + '/building-management.html?projectId=' + pid, `document.readyState === 'complete' && document.querySelectorAll('#bmProject option').length > 1`, '返回建筑管理');
    await s.waitFor(`!!document.querySelector('#bmActions [data-action="create"]') || document.getElementById('bmTree').textContent.includes('${B1}')`, '项目自动选中');
    await selectViaCards([B1, '1层']);
    await H(`__t.click('[data-tab="problems"]')`);
    await s.waitFor(`document.getElementById('bmTabContent').textContent.includes('墙面垂直度偏差超标${RUN}')`, '楼层问题反查');
    const floorProblems = await H(`(() => { const rows = document.querySelectorAll('#bmTabContent .bm-table tbody tr'); const pager = document.querySelector('#bmTabContent .bm-pager')?.textContent || ''; const tags = document.querySelectorAll('#bmTabContent .bm-table tbody tr:first-child .bm-location').length; return { count: rows.length, pager, tags }; })()`);
    check('楼层问题去重计 1 条且回显 3 个位置', floorProblems.pager.includes('共 1 项') && floorProblems.tags >= 3, floorProblems);
    const problemStat = await H(`[...document.querySelectorAll('#bmStats .bm-stat')].find(e => e.textContent.includes('问题'))?.querySelector('strong')?.textContent`);
    check('楼层汇总问题数为 1', problemStat === '1', { problemStat });
    sourceHref = await H(`document.querySelector('#bmTabContent .bm-table a')?.getAttribute('href') || ''`);
    check('问题行提供来源巡检深链接', /daily-inspection\.html\?.*(itemId|problemId)=/.test(sourceHref), sourceHref);
    await s.screenshot('05-桌面-楼层问题反查.png');

    // ---------- 房间视角：本房间问题与上级范围问题分开 ----------
    await selectViaCards([B1, '1层', '101']);
    await H(`__t.click('[data-tab="problems"]')`);
    await s.waitFor(`document.getElementById('bmTabContent').textContent.includes('墙面垂直度偏差超标${RUN}')`, '房间问题显示');
    const roomSections = await H(`(() => { const host = document.getElementById('bmTabContent'); const sec = host.querySelector('section[aria-label="上级公共范围"]'); return { self: host.textContent.includes('本房间问题'), ancestor: !!sec && sec.textContent.includes('墙面垂直度偏差超标${RUN}') }; })()`);
    check('房间本房间问题与上级范围问题分区展示', roomSections.self && roomSections.ancestor, roomSections);

    // ---------- 来源定位：打开原巡检并高亮问题（位置已归属检查项） ----------
    inspectionId = Number((sourceHref.match(/[?&]id=(\d+)/) || [])[1] || 0);
    await s.navigate(BASE + '/' + sourceHref, `document.readyState === 'complete' && !!document.querySelector('.space-highlight')`, '来源巡检定位', 30000);
    const located = await H(`(() => { const el = document.querySelector('.space-highlight'); const ro = document.querySelector('.ic-dialog .ic-space-readonly')?.textContent || ''; return { found: !!el, text: el?.textContent.includes('墙面垂直度偏差超标${RUN}'), inherited: ro.includes('所属检查项位置') && ro.split('；').length === 3, itemTags: document.querySelectorAll('.ic-table .ic-space-tags > span').length }; })()`);
    check('深链接直达来源问题并高亮回显检查项位置', located.found && located.text && located.inherited && located.itemTags === 3, located);
    await s.screenshot('06-桌面-来源问题定位.png');

    // ---------- 只读定位视图不提供写入口；从列表继续编辑后在检查项上移除位置 ----------
    check('只读定位视图无位置写入口', await H(`!document.querySelector('.space-highlight [data-ic-action="remove-location"]') && !document.querySelector('.space-highlight [data-ic-action="locations"]')`));
    await H(`__t.click('#fwClose')`);
    await s.waitFor(`document.getElementById('fwEditor').hidden`, '关闭只读视图');
    await s.waitFor(`!!document.querySelector('#fwRows [data-id="${inspectionId}"]')`, '列表出现来源巡检');
    await H(`__t.click('#fwRows [data-id="${inspectionId}"]')`);
    await s.waitFor(`!document.getElementById('fwEditor').hidden && !!document.querySelector('.ic-table [data-ic-action="locations"]')`, '继续编辑打开');
    // v2：位置在检查项行维护，问题面板只读继承；移除 102 不影响其余位置
    await H(`(() => { const btn = document.querySelector('.ic-table [data-ic-action="remove-location"][data-space-id="${id102}"]'); if (!btn) return false; btn.click(); return true; })()`);
    await s.waitFor(`document.querySelectorAll('.ic-table .ic-space-tags > span').length === 2`, '移除 102 位置');
    await H(`__t.click('#fwSubmit')`);
    await s.waitFor(`document.getElementById('fwEditor').hidden`, '保存修改', 30000);
    await s.navigate(BASE + '/building-management.html?projectId=' + pid, `document.readyState === 'complete' && document.querySelectorAll('#bmProject option').length > 1`, '返回建筑管理');
    await selectViaCards([B1, '1层', '102']);
    await H(`__t.click('[data-tab="problems"]')`);
    await s.waitFor(`document.querySelector('#bmTabContent .bm-pager')?.textContent.includes('共 0 项')`, '房间 102 问题清空');
    check('移除位置后房间 102 反查同步清空', true);
    await selectViaCards([B1, '1层']);
    await H(`__t.click('[data-tab="problems"]')`);
    await s.waitFor(`document.querySelector('#bmTabContent .bm-pager')?.textContent.includes('共 1 项')`, '楼层问题仍在');
    check('楼层与房间 101 关联保留', true);

    // ---------- 删除巡检后索引清空；被引用空间不可删除 ----------
    await s.navigate(BASE + '/daily-inspection.html', `document.readyState === 'complete' && !!document.getElementById('fwNew')`, '巡检页');
    await s.waitFor(`!!document.querySelector('#fwRows [data-del="${inspectionId}"]')`, '列表删除按钮');
    await H(`__t.click('#fwRows [data-del="${inspectionId}"]')`);
    await s.waitFor(`!!document.querySelector('[data-act="ok"]')`, '删除巡检确认');
    await H(`__t.ok()`);
    await s.waitFor(`!document.querySelector('#fwRows [data-del="${inspectionId}"]')`, '巡检删除完成');
    check('列表删除来源巡检成功', true);
    await s.navigate(BASE + '/building-management.html?projectId=' + pid, `document.readyState === 'complete' && document.querySelectorAll('#bmProject option').length > 1`, '返回建筑管理');
    await selectViaCards([B1, '1层']);
    await H(`__t.click('[data-tab="problems"]')`);
    await s.waitFor(`document.querySelector('#bmTabContent .bm-pager')?.textContent.includes('共 0 项')`, '删除巡检后索引清空');
    check('删除巡检后楼层问题索引同步清空', true);
    await selectViaCards([B1, '1层', '101']);
    await H(`__t.click('#bmActions [data-action="delete"]')`);
    await s.waitFor(`!!document.querySelector('[data-act="ok"]')`, '删除确认弹窗');
    await H(`__t.ok()`);
    await s.waitFor(`document.getElementById('bmError').textContent.includes('历史引用') || document.getElementById('bmError').textContent.includes('停用')`, '删除被拒提示');
    check('曾被引用的房间不可删除并提示停用', true, await H(`document.getElementById('bmError').textContent`));

    // ---------- 停用建筑乙：不可新增关联 ----------
    await selectViaCards([B2]);
    await H(`__t.click('#bmActions [data-action="status"]')`);
    await s.waitFor(`!!document.querySelector('[data-act="ok"]')`, '停用确认弹窗');
    await H(`__t.ok()`);
    await s.waitFor(`document.getElementById('bmKind').textContent.includes('停用')`, '停用状态回显');
    const disabledActions = await H(`document.getElementById('bmActions').textContent`);
    check('停用建筑不提供上传/新建入口', !disabledActions.includes('上传资料') && !disabledActions.includes('新建'), disabledActions);
    check('停用建筑树节点标注停用', await H(`document.getElementById('bmTree').textContent.includes('（停用）')`));

    // ---------- 375px 窄屏 ----------
    await s.metrics(375, 812, true);
    await sleep(400);
    const narrowPage = await H(`__t.overflow()`);
    check('建筑管理页 375 无横向溢出', narrowPage <= 0, { overflow: narrowPage });
    await s.screenshot('07-窄屏375-建筑管理.png');
    await H(`__t.click('#bmRoot')`);
    await s.waitFor(`!!document.querySelector('#bmActions [data-action="create"]')`, '窄屏回到根');
    await H(`__t.click('#bmActions [data-action="create"]')`);
    await s.waitFor(`!!document.querySelector('${dlg}')`, '窄屏新建弹窗');
    await sleep(300);
    const narrowDlg = await H(`(() => { const d = document.querySelector('${dlg}'); const r = d.getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right), overflow: __t.overflow() }; })()`);
    check('窄屏新建弹窗不超屏', narrowDlg.w <= 375 && narrowDlg.right <= 375 && narrowDlg.overflow <= 0, narrowDlg);
    await s.screenshot('08-窄屏375-新建弹窗.png');
    await H(`__t.clickText('${dlg} [data-close]', '取消')`);
    await waitDlgGone();
    await selectViaCards([B1, '1层', '101']);
    await H(`__t.click('#bmActions [data-action="upload"]')`);
    await s.waitFor(`!!document.querySelector('${dlg} [data-locations]')`, '窄屏上传弹窗');
    await H(`__t.click('${dlg} [data-locations]')`);
    await s.waitFor(`!!document.querySelector('${picker}')`, '窄屏位置选择器');
    await sleep(400);
    const narrowPicker = await H(`(() => { const d = document.querySelector('${picker}'); const r = d.getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right), overflow: __t.overflow() }; })()`);
    check('窄屏位置选择器不超屏', narrowPicker.w <= 375 && narrowPicker.right <= 375 && narrowPicker.overflow <= 0, narrowPicker);
    await s.screenshot('09-窄屏375-位置选择器.png');
    await H(`__t.click('${picker} [data-cancel]')`);
    await waitPickerGone();
    await H(`__t.clickText('${dlg} [data-close]', '取消')`);
    await s.waitFor(`!document.querySelector('${dlg}') || !!document.querySelector('[data-act="ok"]')`, '关闭或放弃确认');
    await H(`__t.ok()`);
    await waitDlgGone();
    await s.navigate(BASE + '/daily-inspection.html', `document.readyState === 'complete' && !!document.getElementById('fwNew')`, '窄屏巡检页');
    await sleep(400);
    const narrowDaily = await H(`__t.overflow()`);
    check('日常巡检页 375 无横向溢出', narrowDaily <= 0, { overflow: narrowDaily });
    await s.screenshot('10-窄屏375-日常巡检.png');

    const badConsole = consoleErrors.filter((e) => !/favicon/i.test(e));
    check('全程无控制台业务错误', badConsole.length === 0, badConsole.slice(0, 5));
  } catch (e) {
    check('验收脚本执行完成', false, { error: e.message });
    try { await s.screenshot('99-失败现场.png'); } catch (_) { }
  }

  fs.writeFileSync(path.join(OUT, '验收结果.json'), JSON.stringify({ run: RUN, results, consoleErrors }, null, 2), 'utf8');
  const failed = results.filter((r) => !r.ok).length;
  console.log(`TOTAL ${results.length} PASS ${results.length - failed} FAIL ${failed}`);
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });