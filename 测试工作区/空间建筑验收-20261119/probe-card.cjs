// 探针：live 点击建筑卡片，观察是否发出 /project-spaces/<id> 请求与 bmTitle 变化（只读诊断）
const http = require('http');
const PORT = 19233;
function httpJson(p, method) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: method || 'GET' }, (res) => {
      let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const list = await httpJson('/json/list');
  const target = list.find((t) => t.type === 'page' && (t.url || '').includes('building-management'));
  if (!target) { console.log('NO_TARGET', list.map((t) => t.url)); return; }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pending = new Map(); const requests = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.method + ' ' + m.params.request.url);
    if (m.method === 'Runtime.consoleAPICalled') console.log('CONSOLE', m.params.type, m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200));
    if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 300));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalx = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result.value; };
  await send('Network.enable'); await send('Runtime.enable');
  console.log('BEFORE', await evalx(`(() => ({ title: document.getElementById('bmTitle').textContent, error: document.getElementById('bmError').textContent, cards: [...document.querySelectorAll('#bmTabContent .bm-card')].map(c => ({ node: c.dataset.node, text: c.querySelector('strong')?.textContent })) }))()`));
  console.log('CLICK', await evalx(`(() => { const c = document.querySelector('#bmTabContent .bm-card'); if (!c) return false; c.click(); return c.dataset.node; })()`));
  await sleep(2500);
  console.log('AFTER', await evalx(`(() => ({ title: document.getElementById('bmTitle').textContent, error: document.getElementById('bmError').textContent, kind: document.getElementById('bmKind').textContent, tab: document.getElementById('bmTabContent').textContent.slice(0, 80) }))()`));
  console.log('REQUESTS', JSON.stringify(requests.filter((u) => u.includes('/api/')), null, 1));
  ws.close();
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });