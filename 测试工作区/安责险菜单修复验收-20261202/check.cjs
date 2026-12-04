// 安责险菜单刷新与全业务页覆盖验收（只读，不创建业务数据）。
const fs = require('fs');
const path = require('path');
const CDP = 'http://127.0.0.1:19341';
const BASE = 'http://127.0.0.1:8081';
const OUT = __dirname;
const results = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail == null ? '' : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail)}`);
}
class Session {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
        else pending.resolve(message.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
      }, 30000);
    });
  }
  async eval(expression) {
    const response = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.exceptionDetails) throw new Error(JSON.stringify(response.exceptionDetails).slice(0, 500));
    return response.result.value;
  }
  async waitFor(expression, description, timeout = 30000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      try { if (await this.eval(expression)) return; } catch (_) { /* 导航期间上下文尚未就绪 */ }
      await sleep(150);
    }
    throw new Error('等待超时: ' + description);
  }
  async navigate(url, ready = "document.readyState === 'complete'") {
    const expectedPath = new URL(url).pathname;
    await this.send('Page.navigate', { url });
    await this.waitFor(`location.pathname === ${JSON.stringify(expectedPath)} && (${ready})`, url);
  }
  async reload() {
    await this.send('Page.reload', { ignoreCache: true });
    await this.waitFor("document.readyState === 'complete' && !!document.querySelector('.sidebar')");
    await sleep(400);
  }
  async screenshot(name) {
    const response = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(response.data, 'base64'));
  }
}
async function main() {
  const pages = await (await fetch(CDP + '/json/list')).json();
  const page = pages.find(item => item.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });
  const session = new Session(ws);
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  await session.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await session.navigate(BASE + '/welcome.html');
  await session.eval('sessionStorage.clear()');
  await session.navigate(BASE + '/login.html');
  await session.eval(`(() => {
    document.querySelector('#username').value = 'admin';
    document.querySelector('#password').value = '123456';
    document.querySelector('#loginBtn').click();
    return true;
  })()`);
  await session.waitFor("location.pathname.endsWith('/index.html') && document.readyState === 'complete'", '登录');

  const inspectMenu = `(() => {
    const sidebar = document.querySelector('.sidebar');
    const links = [...document.querySelectorAll('a[href="safety-inspection.html"]')];
    const link = links[0];
    if (!sidebar || links.length !== 1 || !link) return { count: links.length, visible: false };
    const style = getComputedStyle(link);
    const rect = link.getBoundingClientRect();
    const sideRect = sidebar.getBoundingClientRect();
    return {
      count: links.length,
      visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0 && rect.top >= sideRect.top - 1 && rect.bottom <= sideRect.bottom + 1,
      text: link.textContent.trim(),
      injected: !!link.parentNode.hasAttribute('data-safety-inspection-menu')
    };
  })()`;

  const htmlFiles = fs.readdirSync(path.join(__dirname, '..', '..', '补后端')).filter(name => name.endsWith('.html'));
  const businessPages = [];
  for (const file of htmlFiles) {
    if (file === 'login.html' || file === 'welcome.html') continue;
    await session.navigate(BASE + '/' + file);
    const hasSidebar = await session.eval("!!document.querySelector('.sidebar')");
    if (!hasSidebar) continue;
    businessPages.push(file);
    const menu = await session.eval(inspectMenu);
    check('菜单存在且可见: ' + file, menu.visible && menu.count === 1, menu);
  }

  await session.navigate(BASE + '/project-ledger.html');
  await session.reload();
  check('项目台账强制刷新后菜单仍存在', (await session.eval(inspectMenu)).visible);
  await session.screenshot('01-项目台账刷新后菜单.png');
  await session.eval("document.querySelector('a[href=\"safety-inspection.html\"]').click()");
  await session.waitFor("location.pathname.endsWith('/safety-inspection.html') && document.readyState === 'complete'", '点击安责险菜单');
  check('点击安责险菜单可进入巡检页', await session.eval("location.pathname.endsWith('/safety-inspection.html') && !!document.querySelector('#categoryList')"));

  await session.navigate(BASE + '/index.html');
  await session.reload();
  const dashboard = await session.eval(inspectMenu);
  check('仪表盘强制刷新后菜单不重复', dashboard.visible && dashboard.count === 1 && !dashboard.injected, dashboard);

  await session.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true });
  await session.reload();
  await session.eval("document.querySelector('.mobile-menu-btn').click()");
  await sleep(350);
  const mobile = await session.eval(inspectMenu);
  check('手机刷新后展开菜单可见安责险入口', mobile.visible && mobile.count === 1, mobile);
  await session.screenshot('02-手机刷新展开菜单.png');

  const failed = results.filter(item => !item.ok);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ total: results.length, failed: failed.length, businessPages, results }, null, 2));
  console.log(`SUMMARY total=${results.length} failed=${failed.length}`);
  ws.close();
  if (failed.length) process.exitCode = 1;
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
