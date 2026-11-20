// 探针：dump 当前建筑管理页搜索树 DOM（只读诊断）
const http = require('http');
function j(p, m) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: 19233, path: p, method: m || 'GET' }, (x) => {
      let b = ''; x.on('data', (d) => (b += d)); x.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    r.on('error', rej); r.end();
  });
}
(async () => {
  const l = await j('/json/list');
  const t = l.find((x) => x.type === 'page' && (x.url || '').includes('building-management'));
  if (!t) { console.log('NO_TARGET'); return; }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let i = 0; const p = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && p.has(m.id)) { p.get(m.id)(m.result); p.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const id = ++i; p.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result.value;
  console.log('SEARCH_VALUE', await ev("document.getElementById('bmSearch').value"));
  console.log('TREE_HTML', await ev("document.getElementById('bmTree').innerHTML.slice(0, 2000)"));
  ws.close();
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });