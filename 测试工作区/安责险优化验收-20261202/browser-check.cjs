// 隔离浏览器验收：检查人全屏签字、客户签字、Word 告知单下载与微信文件分享。
const fs = require('fs');
const path = require('path');
const CDP = 'http://127.0.0.1:19440';
const BASE = 'http://127.0.0.1:18341';
const OUT = __dirname;
const TITLE = '安责险签字告知单验收' + Date.now();
const results = [], errors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
function check(name, ok, detail) {
  results.push({name, ok: !!ok, detail: detail == null ? '' : detail});
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${JSON.stringify(detail == null ? '' : detail).slice(0, 260)}`);
}
class Session {
  constructor(ws) { this.ws=ws; this.id=0; this.pending=new Map(); this.handlers=[];
    ws.addEventListener('message', ev => { const m=JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p=this.pending.get(m.id); this.pending.delete(m.id); m.error?p.reject(new Error(JSON.stringify(m.error))):p.resolve(m.result); }
      else if (m.method) this.handlers.forEach(h=>h(m)); });
  }
  send(method, params={}) { const id=++this.id; return new Promise((resolve,reject)=>{ this.pending.set(id,{resolve,reject}); this.ws.send(JSON.stringify({id,method,params}));
    setTimeout(()=>{if(this.pending.has(id)){this.pending.delete(id);reject(new Error('CDP timeout '+method));}},30000); }); }
  on(fn) { this.handlers.push(fn); }
  async eval(expression) { const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,700)); return r.result.value; }
  async waitFor(expression, desc, timeout=30000) { const end=Date.now()+timeout; let last;
    while(Date.now()<end){try{const v=await this.eval(expression);if(v)return v;}catch(e){last=e;}await sleep(150);}throw new Error('等待超时 '+desc+(last?' / '+last.message:'')); }
  async navigate(url, ready="document.readyState==='complete'") { await this.send('Page.navigate',{url}); return this.waitFor(ready,url); }
  async screenshot(name) { const r=await this.send('Page.captureScreenshot',{format:'png',fromSurface:true}); fs.writeFileSync(path.join(OUT,name),Buffer.from(r.data,'base64')); }
}
async function main() {
  const page=(await (await fetch(CDP+'/json/list')).json()).find(t=>t.type==='page');
  const ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res,rej)=>{ws.addEventListener('open',res);ws.addEventListener('error',rej);});
  const s=new Session(ws);
  await s.send('Page.enable'); await s.send('Runtime.enable');
  s.on(m=>{if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);});
  await s.send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  const set=(sel,value)=>s.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const click=sel=>s.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true;})()`);
  const draw=()=>s.eval(`(()=>{const c=document.querySelector('#signatureCanvas'),r=c.getBoundingClientRect(),o={bubbles:true,pointerId:1,pointerType:'mouse',buttons:1,isPrimary:true};c.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:r.left+r.width*.15,clientY:r.top+r.height*.6}));for(let i=1;i<=20;i++){c.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:r.left+r.width*(.15+i*.025),clientY:r.top+r.height*(.6+Math.sin(i/3)*.12)}));}c.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:r.left+r.width*.65,clientY:r.top+r.height*.6}));return true;})()`);
  let recordId, projectId;
  try {
    await s.navigate(BASE+'/login.html');
    await s.eval('sessionStorage.clear()');
    await s.navigate(BASE+'/safety-inspection.html',"location.pathname.endsWith('/login.html')");
    await set('#username','admin'); await set('#password','123456'); await click('#loginBtn');
    await s.waitFor("location.pathname.endsWith('/index.html')",'登录');
    projectId=await s.eval(`(async()=>{const r=await fetch('/api/projects',{method:'POST',headers:{Authorization:'Bearer '+App.getToken(),'Content-Type':'application/json'},body:JSON.stringify({name:'签字告知单验收项目',code:'SIG-NOTICE-'+Date.now(),buildUnit:'验收建设单位',category:'安责险',status:'active'})});const j=await r.json();if(!r.ok)throw new Error(JSON.stringify(j));return j.data.id;})()`);
    check('隔离验收项目创建成功',!!projectId,projectId);
    await s.navigate(BASE+'/safety-inspection.html',"!!document.querySelector('#categoryList .category-card')");
    await click('[data-category="exhibition"]');
    await s.waitFor("!document.querySelector('#formView').hidden && document.querySelectorAll('.question').length===29",'会展问卷');
    await s.eval(`(async()=>{const c=document.createElement('canvas');c.width=32;c.height=32;c.getContext('2d').fillRect(0,0,32,32);const b=await new Promise(r=>c.toBlob(r));const f=new File([b],'现场照片.png',{type:'image/png'});const d=new DataTransfer();d.items.add(f);const i=document.querySelector('#startPhotoInput');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await s.waitFor("document.querySelector('#startPhotoStatus').textContent.includes('已上传')",'现场照片上传');
    await s.eval("document.querySelector('#questionList input[value=no]').click();document.querySelector('#questionList textarea').value='验收隐患说明';document.querySelector('#questionList textarea').dispatchEvent(new Event('input',{bubbles:true}))");
    await set('#title',TITLE); await set('#projectId',(await s.eval("document.querySelector('#projectId').options[1].value")));
    await set('#location','签字验收现场');
    await click('#submitInspection');
    await s.waitFor("document.querySelector('#signatureDialog').open",'检查人全屏签字');
    const fullscreen=await s.eval("(()=>{const d=document.querySelector('#signatureDialog'),r=d.getBoundingClientRect();return {w:r.width,h:r.height,vw:innerWidth,vh:innerHeight,title:d.querySelector('h2').textContent};})()");
    check('检查人签字页全屏展示',Math.abs(fullscreen.w-fullscreen.vw)<2&&Math.abs(fullscreen.h-fullscreen.vh)<2&&fullscreen.title.includes('检查人'),fullscreen);
    await s.screenshot('01-检查人全屏签字.png');
    await click('#confirmSignature'); await sleep(200);
    check('空白签字不能确认',await s.eval("document.querySelector('#signatureDialog').open && document.querySelector('#signatureStatus').textContent.includes('请先手写签字')"));
    await draw(); await click('#confirmSignature');
    await s.waitFor("!!document.querySelector('#detailDialog').open && document.querySelector('#detailBody').textContent.includes('签字确认')",'提交后详情');
    check('提交后详情显示检查人签字',await s.eval("!!document.querySelector('#detailBody .signature-card img')"));
    recordId=await s.eval(`(async()=>{const r=await (await fetch('/api/safety-inspections?keyword=${encodeURIComponent(TITLE)}',{headers:{Authorization:'Bearer '+App.getToken()}})).json();return r.data.list[0].id;})()`);
    await s.eval(`(async()=>{const oldCreate=URL.createObjectURL,oldClick=HTMLAnchorElement.prototype.click;window.__noticeBytes=null;URL.createObjectURL=b=>{window.__noticeBlob=b;return 'blob:test';};HTMLAnchorElement.prototype.click=function(){};document.querySelector('#exportDetail').click();for(let i=0;i<100&&!window.__noticeBlob;i++)await new Promise(r=>setTimeout(r,100));const b=window.__noticeBlob;const a=new Uint8Array(await b.arrayBuffer());window.__noticeBytes=Array.from(a);window.__noticeBlob=null;URL.createObjectURL=oldCreate;HTMLAnchorElement.prototype.click=oldClick;})()`);
    check('签字后可下载 Excel',await s.eval("window.__noticeBytes?.length>1000"));
    await s.eval(`(async()=>{const oldCreate=URL.createObjectURL,oldClick=HTMLAnchorElement.prototype.click;window.__noticeBytes=null;URL.createObjectURL=b=>{window.__noticeBlob=b;return 'blob:test';};HTMLAnchorElement.prototype.click=function(){};document.querySelector('#generateNotice').click();for(let i=0;i<100&&!window.__noticeBlob;i++)await new Promise(r=>setTimeout(r,100));const b=window.__noticeBlob;const a=new Uint8Array(await b.arrayBuffer());window.__noticeBytes=Array.from(a);URL.createObjectURL=oldCreate;HTMLAnchorElement.prototype.click=oldClick;})()`);
    const bytes=await s.eval('window.__noticeBytes');
    check('服务告知单生成有效 DOCX',bytes&&bytes.length>5000&&bytes.slice(0,2).join(',')==='80,75',bytes?.length);
    fs.writeFileSync(path.join(OUT,'安责险服务告知单-浏览器验收.docx'),Buffer.from(bytes||[]));
    await click('[data-customer-sign]');
    await s.waitFor("document.querySelector('#signatureDialog').open && !document.querySelector('#customerNameField').hidden",'客户签字页');
    await set('#signatureCustomerName','浏览器验收企业有限公司'); await draw();
    await s.screenshot('02-客户全屏签字.png');
    await click('#confirmSignature');
    await s.waitFor("document.querySelector('#detailBody').textContent.includes('浏览器验收企业有限公司') && !document.querySelector('#signatureDialog').open",'客户签字保存');
    check('客户企业名称与签字已保存',await s.eval("document.querySelectorAll('#detailBody .signature-card img').length===2"));
    await s.eval("Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:async d=>{window.__shared={files:d.files.length,name:d.files[0].name,size:d.files[0].size};}});document.querySelector('#shareNotice').click()");
    await s.waitFor('!!window.__shared','微信分享');
    check('微信发送调用系统文件分享',await s.eval("window.__shared.files===1&&window.__shared.name.endsWith('.docx')&&window.__shared.size>5000"),await s.eval('window.__shared'));
    await s.send('Emulation.setDeviceMetricsOverride',{width:375,height:667,deviceScaleFactor:1,mobile:true});
    await click('#closeDetail'); await click('[data-category="exhibition"]');
    await s.waitFor("!document.querySelector('#formView').hidden",'移动端问卷');
    await s.eval(`(async()=>{const c=document.createElement('canvas');c.width=32;c.height=32;c.getContext('2d').fillRect(0,0,32,32);const b=await new Promise(r=>c.toBlob(r));const f=new File([b],'移动端现场照片.png',{type:'image/png'});const d=new DataTransfer();d.items.add(f);const i=document.querySelector('#startPhotoInput');i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await s.waitFor("document.querySelector('#startPhotoStatus').textContent.includes('已上传')",'移动端现场照片上传');
    await set('#projectId',projectId); await set('#title','移动端签字验收'); await click('#submitInspection');
    await s.waitFor("document.querySelector('#signatureDialog').open",'移动端签字');
    check('375px签字页全屏且无横向溢出',await s.eval("(()=>{const r=document.querySelector('#signatureDialog').getBoundingClientRect();return Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2&&document.documentElement.scrollWidth<=innerWidth+1;})()"));
    await s.screenshot('03-移动端签字.png');
    await click('#closeSignature');
    await click('#backHome');
    check('浏览器无未捕获脚本错误',errors.length===0,errors);
    fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify({results,errors,recordId},null,2));
  } finally {
    if(recordId) await s.eval(`fetch('/api/safety-inspections/${recordId}',{method:'DELETE',headers:{Authorization:'Bearer '+App.getToken()}})`);
    if(projectId) await s.eval(`fetch('/api/projects/${projectId}',{method:'DELETE',headers:{Authorization:'Bearer '+App.getToken()}})`);
    ws.close();
  }
  console.log(`SUMMARY | ${results.filter(r=>r.ok).length}/${results.length} passed`);
  process.exit(results.every(r=>r.ok)?0:2);
}
main().catch(e=>{console.error('FATAL',e.stack||e);fs.writeFileSync(path.join(OUT,'results-partial.json'),JSON.stringify({results,errors,error:String(e.stack||e)},null,2));process.exit(1);});
