// 安责险提交后修改问卷：隔离浏览器验收。
const fs = require('fs');
const path = require('path');
const CDP = 'http://127.0.0.1:19540';
const BASE = 'http://127.0.0.1:18401';
const OUT = __dirname;
const TITLE = '安责险提交后修改验收' + Date.now();
const results = [], errors = [], resourceErrors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let recordId = null, projectId = null;
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail == null ? '' : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail).slice(0, 260)}`);
}
class Session {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
      else if (m.method) this.handlers.forEach(h => h(m)); });
  }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, {resolve, reject}); this.ws.send(JSON.stringify({id, method, params}));
    setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 30000); }); }
  on(fn) { this.handlers.push(fn); }
  async eval(expression) { const r = await this.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 700)); return r.result.value; }
  async waitFor(expression, desc, timeout = 30000) { const end = Date.now() + timeout; let last;
    while (Date.now() < end) { try { const v = await this.eval(expression); if (v) return v; } catch (e) { last = e; } await sleep(150); }
    throw new Error('等待超时: ' + desc + (last ? ' / ' + last.message : '')); }
  async navigate(url, ready = "document.readyState === 'complete'", desc = url) { await this.send('Page.navigate', {url}); return this.waitFor(ready, desc); }
  async screenshot(name) { const r = await this.send('Page.captureScreenshot', {format: 'png', fromSurface: true, captureBeyondViewport: false}); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); }
}
async function main() {
  const page = (await (await fetch(CDP + '/json/list')).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const s = new Session(ws);
  await s.send('Page.enable'); await s.send('Runtime.enable'); await s.send('Log.enable');
  s.on(m => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.text + ' ' + (m.params.entry.url || ''))) resourceErrors.push({text: m.params.entry.text, url: m.params.entry.url});
  });
  await s.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
  const click = sel => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.click(); return true; })()`);
  const set = (sel, value) => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  const dialogOk = () => s.waitFor(`(() => { const b=document.querySelector('[data-act="ok"]'); if(!b)return false; b.click(); return true; })()`, '确认弹窗');
  try {
    await s.navigate(BASE + '/login.html');
    await s.eval('sessionStorage.clear()');
    await s.navigate(BASE + '/safety-inspection.html', "location.pathname.endsWith('/login.html')", '未登录跳转');
    await set('#username', 'admin'); await set('#password', '123456'); await click('#loginBtn');
    await s.waitFor("location.pathname.endsWith('/index.html')", '登录');
    const setup = await s.eval(`(async()=>{
      const headers={Authorization:'Bearer '+App.getToken(),'Content-Type':'application/json'};
      const project=await (await fetch('/api/projects',{method:'POST',headers,body:JSON.stringify({name:'提交后修改验收项目',code:'SI-EDIT-'+Date.now(),buildUnit:'验收建设单位',category:'安责险',status:'active'})})).json();
      if(!project.data) throw new Error(JSON.stringify(project));
      const upload=async(name,type)=>{const c=document.createElement('canvas');c.width=32;c.height=32;c.getContext('2d').fillRect(0,0,32,32);const b=await new Promise(r=>c.toBlob(r,type));const f=new FormData();f.append('file',new File([b],name,{type}));const r=await (await fetch('/api/files/upload',{method:'POST',headers:{Authorization:'Bearer '+App.getToken()},body:f})).json();if(!r.data)throw new Error(JSON.stringify(r));return r.data;};
      const photo=await upload('开始现场照片.png','image/png');
      const signature=await upload('检查人签字.png','image/png');
      const template=await (await fetch('/api/safety-inspections/templates/exhibition',{headers})).json();
      const payload={title:${JSON.stringify(TITLE)},projectId:project.data.id,categoryCode:'exhibition',inspectionTime:'2026-12-03T10:00:00',location:'修改验收现场',inspector:'验收员',remark:'提交后修改验收',startEvidence:{photo},inspectorSignature:signature,answers:template.data.questions.map((q,i)=>({questionId:q.id,answer:i===0?'no':i===1?'':'na',note:i===0?'原隐患说明':''}))};
      const created=await (await fetch('/api/safety-inspections',{method:'POST',headers,body:JSON.stringify(payload)})).json();
      if(!created.data) throw new Error(JSON.stringify(created));
      return {projectId:project.data.id,recordId:created.data.id,answers:JSON.parse(created.data.answersJson)};
    })()`);
    projectId = setup.projectId; recordId = setup.recordId;
    check('创建含未作答项目的已提交问卷', setup.answers.length === 29 && setup.answers[0].answer === 'no' && setup.answers[1].answer === '', {projectId, recordId});
    await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '巡检首页');
    await set('#filterKeyword', TITLE); await click('#recordFilters button[type=submit]');
    await s.waitFor(`document.querySelectorAll('#recordRows tr').length===1 && document.querySelector('#recordRows').textContent.includes(${JSON.stringify(TITLE)})`, '查询验收记录');
    check('记录列表提供修改问卷入口', await s.eval(`!!document.querySelector('[data-edit-record="${recordId}"]')`));
    await click(`[data-edit-record="${recordId}"]`);
    await s.waitFor("!document.querySelector('#formView').hidden && document.querySelectorAll('#questionList .question').length===29", '修改问卷表单');
    const editMode = await s.eval(`({title:document.querySelector('#formTitle').textContent,notice:!document.querySelector('#editNotice').hidden,evidenceHidden:document.querySelector('#startEvidencePanel').hidden,basicDisabled:document.querySelector('#title').disabled&&document.querySelector('#projectId').disabled,saveText:document.querySelector('#submitInspection').textContent,blankChecked:[...document.querySelectorAll('#questionList .question')][1].querySelector('input:checked')!==null})`);
    check('修改模式仅开放问卷且保留空题', editMode.notice && editMode.evidenceHidden && editMode.basicDisabled && editMode.saveText === '保存修改' && !editMode.blankChecked, editMode);
    await s.eval(`(() => {const qs=[...document.querySelectorAll('#questionList .question')];qs[0].querySelector('input[value=yes]').click();qs[1].querySelector('input[value=no]').click();const n=qs[1].querySelector('textarea');n.value='提交后补填的隐患说明';n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await s.screenshot('01-提交后修改问卷.png');
    await click('#submitInspection');
    await s.waitFor("!!document.querySelector('#detailDialog').open && document.querySelector('#detailBody').textContent.includes('提交后补填的隐患说明')", '保存后详情');
    const detail = await s.eval(`({title:document.querySelector('#detailTitle').textContent,stats:[...document.querySelectorAll('#detailBody .stat b')].map(e=>Number(e.textContent)),text:document.querySelector('#detailBody').textContent})`);
    check('保存后详情统计与补填说明更新', JSON.stringify(detail.stats) === '[29,1,0,27]' && detail.text.includes('提交后补填的隐患说明'), detail.stats);
    const persisted = await s.eval(`(async()=>{const h={Authorization:'Bearer '+App.getToken()};const r=await (await fetch('/api/safety-inspections/${recordId}',{headers:h})).json();const a=JSON.parse(r.data.answersJson);const logs=await (await fetch('/api/operation-logs?module=安责险巡检&action=修改巡检问卷',{headers:h})).json();return {id:r.data.id,first:a[0].answer,second:a[1].answer,note:a[1].note,hazard:r.data.hazardCount,na:r.data.naCount,audit:logs.data.list.some(x=>x.detail.includes('inspectionId=${recordId}'))};})()`);
    check('重新读取确认空题已补填且操作留痕', persisted.id === recordId && persisted.first === 'yes' && persisted.second === 'no' && persisted.note === '提交后补填的隐患说明' && persisted.hazard === 1 && persisted.na === 27 && persisted.audit, persisted);
    await s.screenshot('02-修改后详情.png');
    check('浏览器无未捕获脚本错误', errors.length === 0, errors);
    const unexpectedResources = resourceErrors.filter(e => !(/404/.test(e.text) && /api\/safety-inspections/.test(e.url || '')) && !(/401/.test(e.text) && /api\/(safety-inspections\/templates|uploads\/)/.test(e.url || '')));
    check('浏览器无意外资源错误', unexpectedResources.length === 0, unexpectedResources);
    fs.writeFileSync(path.join(OUT, 'submit-edit-results.json'), JSON.stringify({results, errors, resourceErrors, recordId, projectId, persisted}, null, 2));
  } finally {
    if (recordId) await s.eval(`fetch('/api/safety-inspections/${recordId}',{method:'DELETE',headers:{Authorization:'Bearer '+App.getToken()}})`);
    if (projectId) await s.eval(`fetch('/api/projects/${projectId}',{method:'DELETE',headers:{Authorization:'Bearer '+App.getToken()}})`);
    ws.close();
  }
  console.log(`SUMMARY | ${results.filter(r => r.ok).length}/${results.length} passed`);
  process.exit(results.every(r => r.ok) ? 0 : 2);
}
main().catch(e => { console.error('FATAL', e.stack || e); fs.writeFileSync(path.join(OUT, 'submit-edit-results-partial.json'), JSON.stringify({results, errors, error: String(e.stack || e)}, null, 2)); process.exit(1); });
