// Diagnostic: dump real DOM/URL after suite1 submit timeout. Read-only against isolated instance A.
const CDP = 'http://127.0.0.1:19340';
async function main() {
  const targets = await (await fetch(CDP + '/json/list')).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); } });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.has(i)) { pending.delete(i); reject(new Error('timeout ' + method)); } }, 20000); });
  const ev = async expression => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800)); return r.result.value; };
  const dump = await ev(`(() => ({
    url: location.href,
    formHidden: document.querySelector('#formView')?.hidden,
    homeHidden: document.querySelector('#homeView')?.hidden,
    detailOpen: document.querySelector('#detailDialog')?.open,
    projectIdValue: document.querySelector('#projectId')?.value,
    projectIdOptions: [...(document.querySelector('#projectId')?.options || [])].map(o => ({ v: o.value, t: o.textContent })),
    title: document.querySelector('#title')?.value,
    toast: [...document.querySelectorAll('.toast, .app-toast, [class*=toast]')].map(e => e.textContent.trim()),
    bodySnippet: document.body.innerText.slice(0, 600)
  }))()`);
  console.log('DOM_DUMP ' + JSON.stringify(dump, null, 2));
  // Reproduce the submit through the public API exactly as the UI would (no projectId) to capture the server response.
  const api = await ev(`(async () => {
    const headers = { Authorization: 'Bearer ' + App.getToken(), 'Content-Type': 'application/json' };
    const t = await (await fetch('/api/safety-inspections/templates/exhibition', { headers })).json();
    const payload = { title: 'diag-no-project', categoryCode: 'exhibition', inspectionTime: '2026-12-02T10:00:00', location: 'diag', inspector: 'diag', answers: t.data.questions.map((q, i) => ({ questionId: q.id, answer: i === 0 ? 'no' : i === 1 ? 'yes' : 'na', note: '' })) };
    const r = await fetch('/api/safety-inspections', { method: 'POST', headers, body: JSON.stringify(payload) });
    const noProject = { status: r.status, body: await r.json() };
    const projects = await (await fetch('/api/projects?pageNum=1&pageSize=100', { headers })).json();
    return { noProject, projectList: (projects.data.list || []).map(p => ({ id: p.id, name: p.name, category: p.category })) };
  })()`);
  console.log('API_DUMP ' + JSON.stringify(api, null, 2));
  ws.close();
}
main().catch(e => { console.error('FATAL', e.stack || e); process.exit(1); });