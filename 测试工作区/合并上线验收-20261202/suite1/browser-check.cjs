// Isolated browser acceptance for the safety inspection questionnaire.
const fs = require('fs');
const path = require('path');
const CDP = 'http://127.0.0.1:19340';
const BASE = 'http://127.0.0.1:18241';
const OUT = __dirname;
const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const TITLE = '=2+2 安责险浏览器验收' + RUN;
const results = [];
const runtimeErrors = [];
const resourceErrors = [];
const created = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail == null ? '' : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail).slice(0, 240)}`);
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
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500)); return r.result.value; }
  async waitFor(expression, desc, timeout = 20000) { const end = Date.now() + timeout; let last;
    while (Date.now() < end) { try { const v = await this.eval(expression); if (v) return v; } catch (e) { last = e; } await sleep(150); }
    throw new Error('等待超时: ' + desc + (last ? ' / ' + last.message : '')); }
  async navigate(url, ready = "document.readyState === 'complete'", desc = url) { await this.send('Page.navigate', {url}); return this.waitFor(ready, desc, 30000); }
  async screenshot(name) { const r = await this.send('Page.captureScreenshot', {format: 'png', fromSurface: true, captureBeyondViewport: false}); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); }
}
async function main() {
  const targets = await (await fetch(CDP + '/json/list')).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const s = new Session(ws);
  await s.send('Page.enable'); await s.send('Runtime.enable'); await s.send('Log.enable');
  s.on(m => {
    if (m.method === 'Runtime.exceptionThrown') runtimeErrors.push(m.params.exceptionDetails.text + ': ' + (m.params.exceptionDetails.exception?.description || '').slice(0, 300));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.text)) resourceErrors.push({text: m.params.entry.text, url: m.params.entry.url});
  });
  await s.send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false});
  const click = sel => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.click(); return true; })()`);
  const clickText = (sel, text) => s.eval(`(() => { const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.textContent.trim().includes(${JSON.stringify(text)})); if(!e)return false; e.click(); return true; })()`);
  const set = (sel, value) => s.eval(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e)return false; e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
  const dialogAct = act => s.waitFor(`(() => { const b=document.querySelector('[data-act="${act}"]'); if(!b)return false; b.click(); return true; })()`, 'dialog ' + act);
  // Adapted 20261202 for merged contract: submission requires safety-insurance project + start photo + inspector signature.
  const uploadStartPhoto = async () => {
    await s.eval(`(async()=>{const c=document.createElement('canvas');c.width=32;c.height=32;c.getContext('2d').fillRect(0,0,32,32);const b=await new Promise(r=>c.toBlob(r));const f=new File([b],'现场照片.png',{type:'image/png'});const d=new DataTransfer();d.items.add(f);const i=document.querySelector('#startPhotoInput');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await s.waitFor("document.querySelector('#startPhotoStatus').textContent.includes('已上传')", '现场照片上传');
  };
  const draw = () => s.eval(`(()=>{const c=document.querySelector('#signatureCanvas'),r=c.getBoundingClientRect(),o={bubbles:true,pointerId:1,pointerType:'mouse',buttons:1,isPrimary:true};c.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:r.left+r.width*.15,clientY:r.top+r.height*.6}));for(let i=1;i<=20;i++){c.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:r.left+r.width*(.15+i*.025),clientY:r.top+r.height*(.6+Math.sin(i/3)*.12)}));}c.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:r.left+r.width*.65,clientY:r.top+r.height*.6}));return true;})()`);
  const signInspector = async () => {
    await s.waitFor("document.querySelector('#signatureDialog').open", '检查人签字页');
    await draw(); await click('#confirmSignature');
  };

  await s.navigate(BASE + '/login.html', "document.readyState === 'complete'", '登录页加载');
  await s.waitFor("document.body && document.body.innerText.length > 0", '登录页渲染');
  await s.eval('sessionStorage.clear()');
  await s.navigate(BASE + '/safety-inspection.html', "location.pathname.endsWith('/login.html') && document.readyState === 'complete'", '未登录跳转');
  check('未登录访问自动跳转登录页', await s.eval("location.pathname.endsWith('/login.html')"));
  await set('#username', 'admin'); await set('#password', '123456'); await click('#loginBtn');
  await s.waitFor("document.readyState==='complete' && location.pathname.endsWith('/index.html')", '登录后仪表盘', 30000);
  const projectId = await s.eval(`(async()=>{const r=await fetch('/api/projects',{method:'POST',headers:{Authorization:'Bearer '+App.getToken(),'Content-Type':'application/json'},body:JSON.stringify({name:'问卷闭环验收项目',code:'QST-'+Date.now(),buildUnit:'验收建设单位',category:'安责险',status:'active'})});const j=await r.json();if(!r.ok)throw new Error(JSON.stringify(j));return j.data.id;})()`);
  check('隔离安责险项目创建成功', !!projectId, projectId);
  await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '巡检首页加载', 30000);
  await s.eval(`(async()=>{const h={Authorization:'Bearer '+App.getToken()};const p=await (await fetch('/api/safety-inspections?pageNum=1&pageSize=100',{headers:h})).json();for(const r of p.data.list){await fetch('/api/safety-inspections/'+r.id,{method:'DELETE',headers:h});}})()`);
  await click('#resetFilters'); await sleep(500);
  const cards = await s.eval("[...document.querySelectorAll('.category-card')].map(e=>({name:e.querySelector('h2').textContent,count:e.querySelector('.category-meta span').textContent}))");
  check('显示4个分类及正确题数', cards.length === 4 && cards.map(c => c.count).join('|') === '89 个检查项|138 个检查项|147 个检查项|29 个检查项', cards);
  await s.screenshot('01-分类首页.png');
  await s.navigate(BASE + '/index.html', "document.readyState==='complete' && [...document.querySelectorAll('a')].some(a=>a.textContent.includes('安责险巡检'))", '仪表盘菜单');
  check('仪表盘存在安责险巡检入口', await s.eval("[...document.querySelectorAll('a')].some(a=>a.getAttribute('href')==='safety-inspection.html')"));
  await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '巡检页');
  await clickText('.category-card', '会展演出');
  await s.waitFor("!document.querySelector('#formView').hidden && document.querySelectorAll('.question').length===29", '会展问卷');
  check('会展演出选项使用是/否/不适用', await s.eval("[...document.querySelectorAll('#questionList .question .option')].slice(0,3).map(e=>e.textContent.trim()).join('/')") === '是/否/不适用');
  await s.eval("document.querySelector('#questionList input[value=no]').click()");
  await s.eval("document.querySelector('#questionList textarea').value='@SUM(A1:A2)';document.querySelector('#questionList textarea').dispatchEvent(new Event('input',{bubbles:true}))");
  await click('#saveDraft'); await sleep(300);
  const draft = await s.eval("JSON.parse(sessionStorage.getItem('safety-inspection:draft:1:exhibition')||'{}')");
  check('保存暂存包含答案和说明', draft.answers?.['exhibition-001']?.answer === 'no' && draft.answers?.['exhibition-001']?.note === '@SUM(A1:A2)', draft.answers?.['exhibition-001']);
  await click('#backHome'); await s.waitFor("!document.querySelector('#homeView').hidden", '返回首页');
  await clickText('.category-card', '会展演出'); await dialogAct('ok');
  await s.waitFor("!document.querySelector('#formView').hidden && document.querySelector('#questionList input[value=no]')?.checked===true", '恢复暂存');
  check('重新进入分类可恢复暂存', await s.eval("document.querySelector('#title').value==='' && document.querySelector('#questionList textarea').value==='@SUM(A1:A2)'"));
  await set('#questionSearch', '不存在内容XYZ'); check('无结果搜索显示空状态', await s.eval("!document.querySelector('#noQuestion').hidden"));
  await set('#questionSearch', ''); await click('#collapseAll'); check('收起大类生效', await s.eval("[...document.querySelectorAll('#questionList details')].every(d=>!d.open)"));
  await click('#expandAll'); check('展开大类生效', await s.eval("[...document.querySelectorAll('#questionList details')].every(d=>d.open)"));
  await set('#title', TITLE); await set('#location', '隔离测试地点'); await set('#remark', '浏览器专项验收');
  await set('#projectId', String(projectId));
  await uploadStartPhoto();
  check('GPS未定位仍可进入提交（定位选填）', await s.eval("document.querySelector('#locationStatus').textContent.includes('选填')"));
  await click('#submitInspection');
  await s.waitFor("document.querySelector('#signatureDialog').open", '缺答提交进入签字');
  check('缺答时仍允许提交并显示选填提示', (await s.eval("document.body.textContent.includes('检查项均为选填，可留空后直接提交')")) && !(await s.eval("!!document.querySelector('#detailDialog').open")));
  await click('#closeSignature'); await sleep(300);
  await set('#questionFilter', 'all');
  await s.eval("[...document.querySelectorAll('#questionList .question')].forEach((q,i)=>{const v=i===0?'no':i===1?'yes':'na';q.querySelector('input[value='+v+']').click();})");
  await click('#submitInspection');
  await signInspector();
  await s.waitFor("!!document.querySelector('#detailDialog').open && document.querySelector('#detailBody')?.textContent.includes('29')", '提交后详情', 30000);
  check('提交后自动打开详情', await s.eval("document.querySelector('#detailTitle').textContent"));
  // protectImages (app.js) rewrites raw /api/uploads img src to signed /files/content URLs; first raw fetch logs a benign 401.
  await sleep(1500);
  check('详情照片与签字图经签名链接实际加载成功', await s.eval("[...document.querySelectorAll('#detailBody img')].length>=2 && [...document.querySelectorAll('#detailBody img')].every(i=>i.complete&&i.naturalWidth>0)"), await s.eval("[...document.querySelectorAll('#detailBody img')].map(i=>({src:i.src.slice(0,60),w:i.naturalWidth}))"));
  check('详情统计为29项且1项隐患', await s.eval("[...document.querySelectorAll('#detailBody .stat b')].map(e=>Number(e.textContent)).join(',')") === '29,1,0,27');
  check('标题按纯文本展示不发生HTML注入', await s.eval("document.querySelector('#detailTitle').textContent=== " + JSON.stringify(TITLE) + " && !document.querySelector('#detailTitle img')"));
  await s.screenshot('02-提交详情.png');
  await s.waitFor("[...document.querySelectorAll('#recordRows tr')].some(e=>e.textContent.includes(" + JSON.stringify(TITLE) + "))", '记录列表回显');
  const detailInfo = await s.eval("(() => { const t=[...document.querySelectorAll('#recordRows tr')].find(e=>e.textContent.includes(" + JSON.stringify(TITLE) + ")); return {recordId:t?.querySelector('[data-detail]')?.getAttribute('data-detail'), badge:t?.textContent, token:App.getToken()}; })()");
  const recordId = Number(detailInfo.recordId); created.push(recordId);
  check('记录列表展示隐患徽章与创建人', /发现 1 项隐患/.test(detailInfo.badge) && /admin/.test(detailInfo.badge), detailInfo.badge);
  // Merged contract: detail export is server-side XLSX via async App.downloadFile (old client CSV path retired).
  const exported = await s.eval(`(async () => { const oldCreate=URL.createObjectURL, oldClick=HTMLAnchorElement.prototype.click; let blob; URL.createObjectURL=b=>{blob=b;return 'blob:test';}; HTMLAnchorElement.prototype.click=function(){}; document.querySelector('#exportDetail').click(); for(let i=0;i<100&&!blob;i++)await new Promise(r=>setTimeout(r,100)); URL.createObjectURL=oldCreate; HTMLAnchorElement.prototype.click=oldClick; if(!blob) return {ok:false}; const bytes=[...new Uint8Array(await blob.arrayBuffer())]; return {ok:true, size:bytes.length, head:bytes.slice(0,2)}; })()`);
  check('详情导出Excel有效（PK头且大于1000字节）', exported.ok && exported.size > 1000 && exported.head.join(',') === '80,75', exported);
  let printed = false;
  await s.eval("window.__origPrint=window.print;window.print=()=>{window.__printCalled=true}");
  await click('#printDetail'); printed = await s.eval("!!window.__printCalled");
  await s.eval("window.print=window.__origPrint;delete window.__printCalled;delete window.__origPrint");
  check('打印按钮触发打印', printed);
  await click('#closeDetail');

  await set('#filterKeyword', TITLE); await click('#recordFilters button[type=submit]');
  await s.waitFor("document.querySelectorAll('#recordRows tr').length===1 && document.querySelector('#recordRows').textContent.includes(" + JSON.stringify(TITLE) + ")", '关键词查询');
  check('关键词查询准确命中记录', true);
  await click('#resetFilters'); await s.waitFor("document.querySelectorAll('#recordRows tr').length>=1", '重置查询');

  // Verify switching categories and declining a target draft does not delete another category draft.
  await clickText('.category-card', '房屋建筑'); await s.waitFor("!document.querySelector('#formView').hidden", '建筑问卷');
  await s.eval("document.querySelector('#questionList input[value=hazard]').click()"); await click('#saveDraft');
  await click('#backHome'); await s.waitFor("!document.querySelector('#homeView').hidden", '返回建筑暂存首页');
  await clickText('.category-card', '市政工程'); await s.waitFor("!document.querySelector('#formView').hidden && document.querySelectorAll('.question').length===138", '市政问卷');
  await set('#title', '市政未提交暂存'); await click('#saveDraft'); await click('#backHome'); await s.waitFor("!document.querySelector('#homeView').hidden", '返回市政暂存首页');
  await clickText('.category-card', '市政工程'); await dialogAct('cancel');
  await s.waitFor("!document.querySelector('#formView').hidden", '拒绝恢复后的分类表单');
  const draftKeys = await s.eval("Object.keys(sessionStorage).filter(k=>k.startsWith('safety-inspection:draft:'))");
  check('拒绝恢复目标分类后重新进入为空白表单', !(await s.eval("document.querySelector('#title').value==='市政未提交暂存'")));
  check('拒绝一个分类暂存不影响另一分类暂存', draftKeys.some(k => k.endsWith(':building')), draftKeys);
  await click('#cancelForm'); await dialogAct('ok'); await s.waitFor("!document.querySelector('#homeView').hidden", '取消巡检');

  // Exercise all 403 questions through the public API inside the authenticated browser.
  const apiSummary = await s.eval(`(async()=>{const headers={Authorization:'Bearer '+App.getToken(),'Content-Type':'application/json'}; const c=document.createElement('canvas');c.width=32;c.height=32;c.getContext('2d').fillRect(0,0,32,32);const b=await new Promise(r=>c.toBlob(r));const up=async(name)=>{const d=new FormData();d.append('file',new File([b],name,{type:'image/png'}));const j=await (await fetch('/api/files/upload',{method:'POST',headers:{Authorization:'Bearer '+App.getToken()},body:d})).json();if(!j.data)throw new Error(JSON.stringify(j));return j.data;};const photo=await up('开始现场照片.png');const sig=await up('检查人签字.png');const cats=await (await fetch('/api/safety-inspections/templates',{headers})).json(); const out=[]; for(const c of cats.data){const t=(await (await fetch('/api/safety-inspections/templates/'+c.code,{headers})).json()).data;const payload={projectId:${projectId},title:'安责险全量验收'+c.code+${JSON.stringify(RUN)},categoryCode:c.code,inspectionTime:'2026-12-01T12:00:00',location:'隔离验收',inspector:'验收员',remark:'全部分类逐项提交',startEvidence:{photo},inspectorSignature:sig,answers:t.questions.map((q,i)=>({questionId:q.id,answer:i===0?(c.mode==='compliance'?'no':'hazard'):i===1?(c.mode==='compliance'?'yes':'safe'):'na',note:i===0?'验收说明':''}))};const r=await (await fetch('/api/safety-inspections',{method:'POST',headers,body:JSON.stringify(payload)})).json();if(!r.data)throw new Error(JSON.stringify(r));const d=(await (await fetch('/api/safety-inspections/'+r.data.id,{headers})).json()).data;out.push({code:c.code,total:d.totalCount,hazard:d.hazardCount,major:d.majorCount,na:d.naCount,snapshots:JSON.parse(d.answersJson).length,id:d.id});}return out;})()`);
  const expected = {building:[89,1,1,87],municipal:[138,1,0,136],decoration:[147,1,0,145],exhibition:[29,1,0,27]};
  for (const r of apiSummary) { created.push(r.id); const exp = expected[r.code]; check('API全量提交 ' + r.code, JSON.stringify([r.total,r.hazard,r.major,r.na]) === JSON.stringify(exp) && r.snapshots === exp[0], r); }
  check('四个分类合计403项', apiSummary.reduce((n,r)=>n+r.total,0) === 403, apiSummary.map(r=>r.total));

  const uiDeleteId = created[created.length - 1];
  await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '删除验收首页');
  await s.waitFor("!!document.querySelector('[data-delete]')", '可删除记录');
  await s.eval("document.querySelector('[data-delete=\"" + uiDeleteId + "\"]').click()");
  await dialogAct('ok');
  await s.waitFor("!document.querySelector('[data-delete=\"" + uiDeleteId + "\"]')", 'UI删除记录');
  created.pop();
  const deletedStatus = await s.eval("(async()=>{const r=await fetch('/api/safety-inspections/' + " + uiDeleteId + ", {headers:{Authorization:'Bearer '+App.getToken()}});return r.status;})()");
  check('列表删除按钮及确认流程可用', deletedStatus === 404, {id: uiDeleteId, status: deletedStatus});

  // Clean up only this run's records, then verify from both UI and API.
  const cleanup = await s.eval(`(async()=>{const h={Authorization:'Bearer '+App.getToken()};const out=[];for(const id of ${JSON.stringify(created)}){const r=await fetch('/api/safety-inspections/'+id,{method:'DELETE',headers:h});out.push(r.status)}return out;})()`);
  check('验收记录全部清理成功', cleanup.every(x => x === 200), cleanup);
  const projectCleanup = await s.eval(`(async()=>{const r=await fetch('/api/projects/${projectId}',{method:'DELETE',headers:{Authorization:'Bearer '+App.getToken()}});return r.status;})()`);
  check('验收项目清理成功', projectCleanup === 200, projectCleanup);
  await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '清理后首页');
  await set('#filterKeyword', TITLE); await click('#recordFilters button[type=submit]'); await sleep(700);
  check('清理后列表不再显示测试记录', await s.eval("document.querySelector('#recordCount').textContent==='共 0 条巡检记录'"));
  await click('#resetFilters'); await sleep(500);
  await s.screenshot('04-清理后首页.png');

  await s.navigate(BASE + '/safety-inspection.html', "!!document.querySelector('#categoryList .category-card')", '移动端首页');
  await s.send('Emulation.setDeviceMetricsOverride', {width: 375, height: 667, deviceScaleFactor: 1, mobile: true});
  await sleep(300);
  check('375px首页无横向溢出', await s.eval("document.documentElement.scrollWidth<=window.innerWidth+1"), await s.eval("[document.documentElement.scrollWidth,window.innerWidth]"));
  await clickText('.category-card', '会展演出'); await s.waitFor("!document.querySelector('#formView').hidden", '移动端问卷');
  check('375px问卷页无横向溢出', await s.eval("document.documentElement.scrollWidth<=window.innerWidth+1"), await s.eval("[document.documentElement.scrollWidth,window.innerWidth]"));
  await s.screenshot('03-移动端问卷.png');
  const unexpectedResources = resourceErrors.filter(e => !(/api\/safety-inspections\/\d+/.test(e.url || '') && /404/.test(e.text)) && !(/api\/uploads\//.test(e.url || '') && /401/.test(e.text)));
  check('浏览器无未捕获JavaScript错误', runtimeErrors.length === 0, runtimeErrors);
  check('浏览器无意外资源加载错误', unexpectedResources.length === 0, unexpectedResources);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({run: RUN, results, runtimeErrors, resourceErrors, created, apiSummary}, null, 2));
  console.log(`SUMMARY | ${results.filter(r=>r.ok).length}/${results.length} passed`);
  ws.close();
  process.exit(results.every(r => r.ok) ? 0 : 2);
}
main().catch(e => { console.error('FATAL', e.stack || e); fs.writeFileSync(path.join(OUT, 'results-partial.json'), JSON.stringify({results, runtimeErrors, created, error: String(e.stack || e)}, null, 2)); process.exit(1); });
