'use strict';
// 真实 HTTP 第三方协作契约。只访问本测试器记录的 18130/18131 H2 实例。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib'), vm = require('node:vm');
const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'state.json'), 'utf8'));
if (state.backendPort !== 18130 || state.staticPort !== 18131) throw new Error('隔离端口不符');
const base = 'http://127.0.0.1:18131/api', out = path.join(state.run, 'http-' + Date.now());
fs.mkdirSync(out, { recursive: true });
const cases = [], requests = [], fixtures = [];
let admin, a, b, stranger, reviewer, ua, ub, us, ur, project, privateProject, role, statPermission;
const password = crypto.randomBytes(10).toString('hex'), prefix = 'TP-' + Date.now().toString(36);
const now = new Date(), date = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
const key = () => ({ 'Idempotency-Key': crypto.randomUUID() }), version = r => ({ 'X-Record-Version': String(r.lockVersion) });
const ok = r => r.http === 200 && r.code === 200;
const concise = r => ({ http: r.http, code: r.code, message: r.message });
function check(id, title, valid, actual, expected, category = '现有契约') {
  cases.push({ id, title, category, result: valid ? '通过' : '失败', expected, actual });
  console.log(id + ' ' + (valid ? '通过' : '失败') + ' ' + title);
}
async function api(method, route, body, token = admin, headers = {}) {
  const started = Date.now(), h = { ...headers }; if (token) h.Authorization = 'Bearer ' + token;
  if (body != null && !(body instanceof FormData)) h['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers: h, body: body == null ? undefined : body instanceof FormData ? body : JSON.stringify(body), signal: AbortSignal.timeout(30000), redirect: 'manual' });
  const bytes = Buffer.from(await res.arrayBuffer()); let json = {};
  if (res.headers.get('content-type')?.includes('json')) { try { json = JSON.parse(bytes.toString()); } catch (_) {} }
  requests.push({ method, route: route.startsWith('/files/') ? route.split('?')[0] : route, http: res.status, code: json.code, elapsedMs: Date.now() - started });
  return { http: res.status, ...json, bytes, headers: Object.fromEntries(res.headers) };
}
async function must(method, route, body, token = admin, headers = {}) {
  const r = await api(method, route, body, token, headers);
  if (!ok(r)) throw new Error(`${method} ${route.split('?')[0]} ${r.http} ${r.message}`);
  if (method === 'POST' && r.data?.id) fixtures.push({ route, id: r.data.id, projectId: r.data.projectId });
  return r.data;
}
async function login(username, pwd) { return (await must('POST', '/auth/login', { username, password: pwd }, null)).token; }
async function group(name, work) {
  try { await work(); } catch (error) { cases.push({ id: 'BLOCK-' + name, title: name, result: '受阻', actual: error.message }); console.error(name, error.message); }
}
async function file(name, bytes, type, token) {
  const form = new FormData(); form.append('file', new Blob([bytes], { type }), name);
  return must('POST', '/files/upload', form, token);
}
function wordText(bytes) {
  for (let pos = 0; pos + 46 < bytes.length; pos++) {
    if (bytes.readUInt32LE(pos) !== 0x02014b50) continue;
    const len = bytes.readUInt16LE(pos+28), extra = bytes.readUInt16LE(pos+30), comment = bytes.readUInt16LE(pos+32);
    const name = bytes.subarray(pos+46,pos+46+len).toString();
    if (name === 'word/document.xml') {
      const off = bytes.readUInt32LE(pos+42), size = bytes.readUInt32LE(pos+20), method = bytes.readUInt16LE(pos+10);
      const data = off + 30 + bytes.readUInt16LE(off+26) + bytes.readUInt16LE(off+28);
      const buf = bytes.subarray(data,data+size); return (method === 8 ? zlib.inflateRawSync(buf) : buf).toString();
    }
    pos += 45 + len + extra + comment;
  }
  return '';
}
function csvRows(bytes) {
  const text = bytes.toString('utf8').replace(/^\uFEFF/, ''), rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i+1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && c === ',') { row.push(cell); cell = ''; }
    else if (!quoted && c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); } return rows;
}
// 原导出函数＋真实列表接口；仅替换下载 DOM，不声称浏览器点击验收。
async function pcExport(kind, token, params) {
  const source=fs.readFileSync(path.resolve(__dirname,'../../补后端/assets/field-records.js'),'utf8');
  const start=source.indexOf('  async function exportRows() {'), end=source.indexOf("  $('fwSearch').onclick",start);
  const helpers=source.slice(source.indexOf('  function participantIds(raw) {'),source.indexOf('  function renderParticipants() {'));
  if(start<0 || end<start || !helpers.includes('participantText')) throw new Error('导出函数定位失败');
  const model=require('../../补后端/miniprogram/utils/schema.js'), downloads=[];
  const context={...model,kind,schema:model.schemas[kind],isDaily:kind==='daily-inspections',isLog:kind==='supervision-logs',isDiary:kind==='supervision-diaries',hasTemplate:['supervision-logs','supervision-diaries'].includes(kind),C:model.inspectionChecklist,links:null,projects:[project],AUTHOR_LABEL:'填写人',participantOptions:[],parse:v=>JSON.parse(v||'[]'),prettyTime:v=>String(v).replace('T',' '),filters:()=>params,assertAccount:()=>{},Blob,URL:{createObjectURL(blob){downloads.push(blob);return 'blob:test';},revokeObjectURL(){}},document:{createElement:()=>({click(){}})},setTimeout:()=>{},api:route=>must('GET',route,null,token),App:{apiGetPage:(route,q)=>must('GET',route+'?'+new URLSearchParams(q),null,token)}};
  vm.createContext(context); vm.runInContext(helpers+'\n'+source.slice(start,end)+'\nthis.runExport=exportRows;',context);
  await context.runExport(); if(downloads.length!==1) throw new Error('未生成唯一CSV');
  return Buffer.from(await downloads[0].arrayBuffer());
}
function evidence(name, r) {
  fs.writeFileSync(path.join(out, name), r.bytes);
  return { http: r.http, bytes: r.bytes.length, sha256: crypto.createHash('sha256').update(r.bytes).digest('hex'), contentType: r.headers['content-type'], cache: r.headers['cache-control'] };
}
(async () => {
  if (process.env.TP_ISOLATED !== '1' || !process.env.QA_ADMIN_PASSWORD) throw new Error('须确认隔离环境并提供 e2e 测试密码');
  admin = await login('admin', process.env.QA_ADMIN_PASSWORD);
  project = await must('POST', '/projects', { code: prefix+'-SHARED', name: prefix+'共同项目', buildUnit: '模拟建设单位', managerId: 1, status: 'active' });
  privateProject = await must('POST', '/projects', { code: prefix+'-PRIVATE', name: prefix+'独立项目', buildUnit: '模拟建设单位', managerId: 1, status: 'active' });
  const deptA = await must('POST', '/departments', { name: prefix+'机构甲（仅模拟标签）' });
  const deptB = await must('POST', '/departments', { name: prefix+'机构乙（仅模拟标签）' });
  async function user(index, label, deptId, projects) {
    return must('POST', '/users', { name: prefix+label, phone: '139'+String(Date.now()).slice(-7)+index, password, status: 'active', deptId, projectIds: projects, position: '外部协作测试人员', certNo: '' });
  }
  ua = await user(1,'甲录入',deptA.id,[project.id]); ub = await user(2,'乙只读',deptB.id,[project.id]);
  us = await user(3,'独立项目人员',deptB.id,[privateProject.id]); ur = await user(4,'审核人员',deptA.id,[project.id]);
  role = await must('POST', '/roles', { name: prefix+'仅巡检统计', code: prefix+'-stat' });
  const perms = await must('GET', '/permissions?pageSize=100');
  statPermission = perms.list.find(x => x.code === 'page:inspection-problem-statistics');
  await must('POST', `/roles/${role.id}/permissions`, [statPermission.id]); await must('POST', `/roles/${role.id}/users`, [ub.id,us.id]);
  await must('PUT', `/projects/${project.id}/members`, { userId: ur.id, enabled: true, canReview: true });
  a = await login(ua.phone,password); b = await login(ub.phone,password); stranger = await login(us.phone,password); reviewer = await login(ur.phone,password);
  await group('基础权限', async () => {
    check('A01','匿名不能访问项目',(await api('GET','/projects',null,null)).http===401,{},401);
    const ps = await must('GET','/projects',null,b); check('A02','外部账号只见授权项目',ps.total===1 && ps.list[0].id===project.id,{ids:ps.list.map(x=>x.id)},[project.id]);
    check('A03','猜测其他项目ID被拒绝',(await api('GET',`/projects/${privateProject.id}`,null,b)).http===403,{},403);
    for (const route of ['/roles','/permissions','/departments','/operation-logs']) check('A04-'+route.slice(1),'外部账号不能管理 '+route,(await api('GET',route,null,b)).http===403,{},403);
    const codes = await must('GET','/auth/permissions',null,b); check('A05','只授予真实存在的统计页面权限',codes.length===1 && codes[0]===statPermission.code,codes,[statPermission.code]);
    const r = await api('POST','/supervision-logs',{projectId:project.id,logDate:date,content:'未授权模块写入探针'},b,key());
    check('D01','仅统计权限账号不得写入监理日志',r.http===403,{...concise(r),createdId:r.data?.id},403,'第三方最小权限契约');
    const person=await api('GET','/users/'+us.id,null,b);
    check('D07-detail','外部账号不得读取无关项目人员完整资料',person.http===403,{http:person.http,phonePresent:!!person.data?.phone},403,'第三方个人信息最小化契约');
    const people=await api('GET','/users?name='+encodeURIComponent(us.name),null,b);
    check('D07-list','人员列表不得枚举无关项目人员',people.http===403 || (ok(people) && !people.data.list.some(x=>x.id===us.id)),{http:people.http,total:people.data?.total},'403或不返回无关人员','第三方个人信息最小化契约');
    const exposed=[person.data,...(people.data?.list||[])].filter(Boolean);
    check('D08','用户读取接口不得返回密码哈希',exposed.every(x=>!x.password),{passwordPresent:exposed.some(x=>!!x.password),hashLike:exposed.some(x=>/^\$2[aby]\$/.test(x.password||''))},'不返回密码字段内容','凭据保密契约');
  });
  let daily, draftA, dailyB, room1, floor;
  await group('巡检与统计', async () => {
    const building = await must('POST','/project-spaces',{projectId:project.id,nodeType:'building',code:'B1',name:'楼栋'});
    floor = await must('POST','/project-spaces',{projectId:project.id,parentId:building.id,nodeType:'floor',code:'F1',name:'一层'});
    room1 = await must('POST','/project-spaces',{projectId:project.id,parentId:floor.id,nodeType:'room',code:'R1',name:'101'});
    const room2 = await must('POST','/project-spaces',{projectId:project.id,parentId:floor.id,nodeType:'room',code:'R2',name:'102'});
    async function dailyInput(count, locations, pid=project.id, status='recorded') {
      return {projectId:pid,inspectionDate:date,status,content:'第三方模拟巡检',inspectorId:ub.id,checklist:JSON.stringify({version:2,items:Array.from({length:Math.ceil(count/10)},(_,i)=>({id:'i'+i,problemType:'其他质量问题',content:'墙体检查',result:'noncompliant',spaceIds:locations,spaceSnapshots:[],photos:[],problems:Array.from({length:Math.min(10,count-i*10)},(_,j)=>({id:'p'+(i*10+j),description:i===0&&j===0?'=1+1,"裂缝"\n渗水':'墙面裂缝',attachments:[],foundById:ub.id,foundByName:'伪造发现人'}))}))})};
    }
    const input = await dailyInput(25,[room1.id,room2.id]), h=key(); daily=await must('POST','/daily-inspections',input,a,h);
    const parsed=JSON.parse(daily.checklist); check('I01','服务器绑定作者和问题发现人',daily.inspectorId===ua.id && parsed.items.every(i=>i.problems.every(p=>p.foundById===ua.id)),{author:daily.inspectorId,finders:[...new Set(parsed.items.flatMap(i=>i.problems.map(p=>p.foundById)))]},ua.id);
    check('I02','同键重试不重复创建',(await must('POST','/daily-inspections',input,a,h)).id===daily.id,{id:daily.id},'同一ID');
    check('I03','同键异文拒绝',(await api('POST','/daily-inspections',{...input,content:'另一正文'},a,h)).http===409,{},409);
    dailyB=await must('POST','/daily-inspections',await dailyInput(2,[]),b,key());
    draftA=await must('POST','/daily-inspections',await dailyInput(1,[],project.id,'draft'),a,key());
    await must('POST','/daily-inspections',await dailyInput(1,[],project.id,'draft'),b,key());
    await must('POST','/daily-inspections',await dailyInput(7,[],privateProject.id),stranger,key());
    check('I04','同项目已保存巡检按当前共享规则可读',ok(await api('GET',`/daily-inspections/${daily.id}`,null,b)),{},200);
    check('I05','同项目他人草稿不可读',(await api('GET',`/daily-inspections/${draftA.id}`,null,b)).http===403,{},403);
    check('I06','跨项目巡检明细不可读',(await api('GET',`/daily-inspections/${daily.id}`,null,stranger)).http===403,{},403);
    check('I07','同项目非作者不可改巡检',(await api('PUT',`/daily-inspections/${daily.id}`,{content:'乙覆盖甲'},b,version(daily))).http===403,{},403);
    check('I08','缺少版本号拒绝更新',(await api('PUT',`/daily-inspections/${daily.id}`,{content:'更新'},a)).http===428,{},428);
    const edited=await must('PUT',`/daily-inspections/${daily.id}`,{content:'更新后的真实模拟内容'},a,version(daily));
    check('I09','过期版本拒绝覆盖',(await api('PUT',`/daily-inspections/${daily.id}`,{content:'过期内容'},a,version(daily))).http===409,{},409); daily=edited;
    const dailyCsv=await pcExport('daily-inspections',b,{projectId:project.id,status:'recorded'});
    fs.writeFileSync(path.join(out,'pc-daily.csv'),dailyCsv);
    check('I10','巡检原导出脚本读取真实授权记录',csvRows(dailyCsv).length===3 && dailyCsv.toString().includes('裂缝'),{rows:csvRows(dailyCsv).length-1},'2条已保存记录','原导出脚本+真实HTTP');
    const p='/statistics/inspection-problems', q=`?projectId=${project.id}&from=${date}&to=${date}`;
    const overview=await must('GET',p+'/overview'+q,null,b); check('S01','跨机构同项目统计总数按已保存问题计数',overview.summary.problemCount===27,overview.summary,27);
    check('S02','整改状态诚实为空',overview.rectification.available===false && overview.rectification.rectifiedCount===null && overview.rectification.rectificationRate===null,overview.rectification,'available=false，null');
    check('S03','只包含本人的服务器草稿',(await must('GET',p+'/overview'+q+'&includeOwnDrafts=true',null,b)).summary.problemCount===28,{},28);
    check('S04','跨项目统计拒绝',(await api('GET',p+'/overview?projectId='+privateProject.id,null,b)).http===403,{},403);
    const f=await must('GET',p+'/overview'+q+'&spaceLevel=floor',null,b); check('S05','同问题双房间归同楼层只计一次',f.bySpace.rows.find(x=>String(x.id)===String(floor.id))?.problemCount===25,f.bySpace,25);
    const one=await must('GET',p+'/problems'+q+'&pageSize=20',null,b), two=await must('GET',p+'/problems'+q+'&pageSize=20&pageNum=2',null,b);
    check('S06','问题级分页覆盖27条且无重复',one.total===27 && one.list.length===20 && two.list.length===7 && new Set([...one.list,...two.list].map(x=>x.inspectionId+':'+x.problemId)).size===27,{total:one.total,first:one.list.length,second:two.list.length},'20+7');
    const csv=await api('GET',p+'/export'+q+'&scope=details&pageSize=1',null,b), rows=csvRows(csv.bytes), data=rows.filter(r=>r[0]===date);
    check('S07','明细CSV完整、不受页面分页限制',csv.http===200 && data.length===27,evidence('details.csv',csv),27);
    check('S08','CSV中文BOM、公式、引号换行防护',csv.bytes.subarray(0,3).equals(Buffer.from([239,187,191])) && data.every(r=>r.length===13) && data.some(r=>r.includes('\'=1+1,"裂缝"\n渗水')),{dataRows:data.length,columnCounts:[...new Set(data.map(r=>r.length))]},'BOM+13列+公式加前缀');
    const summary=await api('GET',p+'/export'+q+'&scope=summary',null,b); check('S09','汇总CSV可下载并标明规则版本',summary.http===200 && summary.bytes.toString().includes('inspection-keywords-v1'),evidence('summary.csv',summary),200);
    for (const [id,args] of [['S10','&from=2025-01-01&to=2026-12-31'],['S11','&pageSize=101'],['S12','&foundById=1&unknownFinder=true'],['S13','&spaceId='+room1.id+'&locationMode=unlinked']]) {
      const r=await api('GET',p+'/problems?projectId='+project.id+args,null,b); check(id,'非法统计参数明确拒绝 '+args,r.http===400,concise(r),400);
    }
    await must('POST',`/roles/${role.id}/permissions`,[]);
    for (const endpoint of ['options','overview','problems','export']) check('S14-'+endpoint,'撤销统计页面权限后旧JWT立即失效 '+endpoint,(await api('GET',p+'/'+endpoint+q,null,b)).http===403,{},403);
    await must('POST',`/roles/${role.id}/permissions`,[statPermission.id]);
  });
  let photo;
  await group('监理日志与日记', async () => {
    photo=await file('模拟现场.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII=','base64'),'image/png',a);
    for (const [tag,kind,dateField] of [['L','supervision-logs','logDate'],['J','supervision-diaries','diaryDate']]) {
      const body={projectId:project.id,[dateField]:date,weather:'晴',content:'模拟履职',construction:'=1+1,"履职"\n资料',photos:JSON.stringify([photo]),authorId:ub.id};
      let record=await must('POST','/'+kind,body,a,key()); const route='/'+kind+'/'+record.id;
      check(tag+'01','真实填写人由服务器确定',record.authorId===ua.id,{author:record.authorId},ua.id);
      check(tag+'02','其他机构成员不能读私人草稿',(await api('GET',route,null,b)).http===403,{},403);
      record=await must('POST',route+'/submit',null,a,version(record));
      check(tag+'03','无项目审核权不能审批',(await api('POST',route+'/approve',{status:'approved'},b,version(record))).http===403,{},403);
      record=await must('POST',route+'/approve',{status:'rejected',rejectReason:'补充独立复核证据'},reviewer,version(record));
      check(tag+'04','驳回原件冻结',(await api('PUT',route,{content:'覆盖'},a,version(record))).http===409,{},409);
      const revision=await must('POST',route+'/new-version',null,a,version(record));
      check(tag+'05','独立V2且原版保留',revision.id!==record.id && revision.sourceRecordId===record.id && revision.version===2,{old:record.id,new:revision.id,version:revision.version},'独立V2');
      let next=await must('POST','/'+kind+'/'+revision.id+'/submit',null,a,version(revision));
      next=await must('POST','/'+kind+'/'+revision.id+'/approve',{status:'approved'},reviewer,version(next));
      check(tag+'06','跨机构可读已通过版本',ok(await api('GET','/'+kind+'/'+next.id,null,b)),{},200);
      check(tag+'07','其他项目不能读取历史',(await api('GET',route+'/history',null,stranger)).http===403,{},403);
      const history=await must('GET',route+'/history',null,a); check(tag+'08','历史包含服务器快照',history.some(x=>x.action==='rejected') && history.every(x=>!!x.snapshot),{actions:history.map(x=>x.action)},'带快照的历史');
      const privateDraft=await must('POST','/'+kind,{...body,construction:'其他机构私人草稿'},a,key());
      const visible=await must('GET','/records/'+kind+'?projectId='+project.id,null,b);
      check(tag+'09','导出数据源不包含他人私人草稿',!visible.list.some(x=>x.id===privateDraft.id),{privateDraftVisible:visible.list.some(x=>x.id===privateDraft.id)},false);
      const csv=await pcExport(kind,b,{projectId:project.id,status:'approved'}), rows=csvRows(csv);
      fs.writeFileSync(path.join(out,'pc-'+kind+'.csv'),csv);
      check(tag+'10','原导出函数保留真实记录、业务版本和CSV转义',rows.length===2 && csv.subarray(0,3).equals(Buffer.from([239,187,191])) && rows[0].includes('业务版本') && rows[1].includes('\'=1+1,"履职"\n资料'),{rows:rows.length-1,columns:rows[0].length},'一条已通过V2、BOM、公式转义','原导出脚本+真实HTTP');
    }
  });
  await group('照片真实性基础校验', async () => {
    const form=new FormData(); form.append('file',new Blob(['仅为普通文本，并非图片'],{type:'image/jpeg'}),'非图片测试.jpg');
    const upload=await api('POST','/files/upload',form,a); let submitted;
    if(ok(upload)) {
      const record=await must('POST','/supervision-diaries',{projectId:project.id,diaryDate:date,weather:'晴',construction:'仅包含伪装图片的提交探针',photos:JSON.stringify([upload.data])},a,key());
      submitted=await api('POST','/supervision-diaries/'+record.id+'/submit',null,a,version(record));
    }
    check('D09','非图片字节不得作为现场照片满足提交要求',upload.http===400 || (submitted && [400,409].includes(submitted.http)),{upload:upload.http,submit:submitted?.http,status:submitted?.data?.status},'上传或提交时拒绝非图片内容','第三方材料真实性契约');
  });
  await group('安全日志边界', async () => {
    const secret=prefix+'-甲机构未提交风险评估', body={projectId:project.id,code:prefix+'-SAFE',logDate:date,content:secret,inspection:'尚未核对',photos:JSON.stringify(photo?[photo]:[]),attachments:'[]'};
    let record=await must('POST','/safety-logs',body,a), route='/safety-logs/'+record.id;
    const direct=await api('GET',route,null,b); check('D02-detail','外部其他成员不得读取未提交安全日志',direct.http===403,{...concise(direct),containsPrivate:direct.data?.content===secret},403,'第三方草稿隔离契约');
    const list=await must('GET','/records/safety-logs?projectId='+project.id,null,b); check('D02-list','安全日志列表不得包含他人草稿',!list.list.some(x=>x.id===record.id),{ids:list.list.map(x=>x.id)},'不含甲草稿','第三方草稿隔离契约');
    const exp=await api('GET',route+'/export',null,b); check('D02-export','安全日志导出不得绕过草稿隔离',exp.http===403,{...evidence('safety-private.docx',exp),containsPrivate:wordText(exp.bytes).includes(secret)},403,'第三方草稿隔离契约');
    check('K01','不同项目安全日志和导出均拒绝',(await api('GET',route,null,stranger)).http===403 && (await api('GET',route+'/export',null,stranger)).http===403,{},403);
    const initial=record;
    record=await must('PUT',route,{...body,content:'第一编辑会话更新'},a,version(initial));
    const stale=await api('PUT',route,{...body,content:'过期会话覆盖'},a,version(initial)); check('D03','安全日志旧表单不得覆盖新内容',[409,428].includes(stale.http),{...concise(stale),content:stale.data?.content},'409或428','第三方并发完整性契约');
    record=await must('PUT',route,{...body,status:'submitted'},a,version(record));
    record=await must('POST',route+'/approve',{status:'rejected',rejectReason:'需修订'},reviewer);
    check('K02','安全日志驳回版本不能覆盖',(await api('PUT',route,body,a,version(record))).http===409,{},409);
    const rev=await must('POST',route+'/new-version',null,a); check('K03','安全日志支持独立修订和历史',rev.version===2 && (await must('GET','/safety-logs/'+rev.id+'/versions',null,a)).length===2,{version:rev.version},2);
  });
  await group('通知联系单闭环', async () => {
    for (const [tag,kind,df,initial,replied] of [['N','supervision-notices','noticeDate','issued','responded'],['W','work-contacts','contactDate','sent','replied']]) {
      const body={projectId:project.id,code:prefix+'-'+tag,[df]:date,title:'仅甲机构负责的模拟事项',content:'需整改裂缝',deadline:date,photos:'[]',attachments:'[]',status:initial};
      const record=await must('POST','/'+kind,body,a), route='/'+kind+'/'+record.id;
      check(tag+'01','跨项目不能抢答',(await api('POST',route+'/reply',{replyContent:'越权回复'},stranger)).http===403,{},403);
      const reply=await api('POST',route+'/reply',{replyContent:'未指派的乙机构代回复'},b);
      check('D04-'+tag,'未指派外部成员不能代答并改状态',reply.http===403,{...concise(reply),status:reply.data?.status,replyAuthorPresent:!!reply.data?.replyById},403,'第三方责任人契约');
      const authorizedReply=await api('POST',route+'/reply',{replyContent:'授权成员依规回复'},reviewer);
      check(tag+'02','回复状态流转存在',ok(authorizedReply)&&authorizedReply.data.status===replied,{status:authorizedReply.data?.status},replied);
      check(tag+'03','已发送单据的正文覆盖被拒绝',(await api('PUT',route,{...body,content:'覆盖正文'},a)).http===409,{},409);
      const attachment=await file('原始记录.txt','仅模拟原始记录','text/plain',a);
      const changed=await api('PUT',route,{...body,status:replied,photos:'[]',attachments:JSON.stringify([attachment]),title:'替换原件标题'},a);
      check('D05-'+tag,'已发送原件标题附件也须冻结',changed.http===409,{...concise(changed),changedTitle:changed.data?.title,attachments:changed.data?.attachments?'已重写':null},409,'第三方证据完整性契约');
      const latest=await must('GET',route,null,a);
      const verified=await api('PUT',route,{...body,title:latest.title,attachments:latest.attachments,status:'verified'},a);
      check(tag+'04','回复后可以进入已验证状态',ok(verified)&&verified.data.status==='verified',{status:verified.data?.status},'verified');
    }
  });
  await group('安责险巡检', async () => {
    const insProject = await must('POST','/projects',{code:prefix+'-INS',name:prefix+'安责险项目',buildUnit:'模拟建设单位',managerId:1,status:'active',category:'安责险'});
    const permsAll = await must('GET','/permissions?pageSize=100');
    const insPermission = permsAll.list.find(x=>x.code==='page:safety-inspection');
    check('SI01','权限树包含安责险巡检页面权限',!!insPermission,{code:insPermission?.code},'page:safety-inspection');
    const siUser = await user(5,'安责险检查',deptA.id,[insProject.id]);
    const siPeer = await user(6,'安责险同权',deptA.id,[insProject.id]);
    const siRole = await must('POST','/roles',{name:prefix+'安责险巡检',code:prefix+'-ins'});
    await must('POST',`/roles/${siRole.id}/permissions`,[insPermission.id]);
    await must('POST',`/roles/${siRole.id}/users`,[siUser.id,siPeer.id]);
    const si = await login(siUser.phone,password), si2 = await login(siPeer.phone,password);
    const templates = await must('GET','/safety-inspections/templates',null,si);
    check('SI02','受管有权账号可获取四类模板',templates.length===4,{count:templates.length},4);
    const building = await must('GET','/safety-inspections/templates/building',null,si);
    check('SI03','受管无权账号模板与列表403',(await api('GET','/safety-inspections/templates',null,b)).http===403 && (await api('GET','/safety-inspections',null,b)).http===403,{},403);
    check('SI04','无角色旧账号模板放行',ok(await api('GET','/safety-inspections/templates',null,a)),{},200);
    const siPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS9sAAAAASUVORK5CYII=','base64');
    const startPhoto = await file('安责险开始现场.png',siPng,'image/png',si);
    const inspectorSig = await file('检查人签字.png',siPng,'image/png',si);
    const answers = building.questions.map((q,i)=>({questionId:q.id,answer:i===0?'hazard':'na',note:i===0?'模拟隐患说明':''}));
    const input = {projectId:insProject.id,title:prefix+'安责险巡检',categoryCode:'building',inspectionTime:date+'T10:30:00',location:'模拟现场',inspector:'模拟检查人',inspectorSignature:inspectorSig,startEvidence:{photo:startPhoto},answers};
    check('SI05','受管无权账号创建403',(await api('POST','/safety-inspections',input,b)).http===403,{},403);
    const record = await must('POST','/safety-inspections',input,si);
    check('SI06','创建锁定题目快照与隐患计数',record.totalCount===building.questions.length && record.hazardCount===1,{total:record.totalCount,hazard:record.hazardCount},{total:building.questions.length,hazard:1});
    check('SI07','监理类别项目不能创建安责险记录',(await api('POST','/safety-inspections',{...input,projectId:project.id},a)).http===400,{},400);
    const resigned = await must('POST',`/safety-inspections/${record.id}/inspector-signature`,await file('检查人补签.png',siPng,'image/png',si),si);
    check('SI08','检查人签字落库',!!resigned.inspectorSignedAt,{signedAt:resigned.inspectorSignedAt},'非空签字时间');
    const xlsx = await api('GET',`/safety-inspections/${record.id}/export`,null,si);
    check('SI09','检查清单xlsx导出',xlsx.http===200 && (xlsx.headers['content-type']||'').includes('spreadsheetml'),evidence('safety-inspection.xlsx',xlsx),200);
    const notice = await api('GET',`/safety-inspections/${record.id}/service-notice`,null,si);
    check('SI10','服务告知单docx生成',notice.http===200 && wordText(notice.bytes).includes('安责险服务告知单'),evidence('safety-inspection-notice.docx',notice),200);
    const customer = await must('POST',`/safety-inspections/${record.id}/customer-signature`,{customerName:prefix+'模拟企业',signature:await file('客户签字.png',siPng,'image/png',si)},si);
    check('SI11','客户签字落库',customer.customerName===prefix+'模拟企业' && !!customer.customerSignedAt,{name:customer.customerName},'企业名+签字时间');
    check('SI12','受管无权账号详情导出删除403',(await api('GET',`/safety-inspections/${record.id}`,null,b)).http===403 && (await api('GET',`/safety-inspections/${record.id}/export`,null,b)).http===403 && (await api('DELETE',`/safety-inspections/${record.id}`,null,b)).http===403,{},403);
    check('SI13','非创建人即使有权也不能删除',(await api('DELETE',`/safety-inspections/${record.id}`,null,si2)).http===403,{},403);
    await must('DELETE',`/safety-inspections/${record.id}`,null,si);
    check('SI14','创建人删除后详情404',(await api('GET',`/safety-inspections/${record.id}`,null,si)).http===404,{},404);
  });
  await group('附件与离场', async () => {
    const attachment=await file('已发布协作附件.txt','模拟甲机构共享附件','text/plain',a);
    const record=await must('POST','/daily-inspections',{projectId:project.id,inspectionDate:date,content:'共享附件来源',status:'recorded',attachments:JSON.stringify([attachment])},a,key());
    const route='/files/access?url='+encodeURIComponent(attachment.url), signed=await must('GET',route,null,b);
    const url=new URL(signed.url,base);
    if (url.origin!=='http://127.0.0.1:18131') throw new Error('签名下载不在隔离站点');
    check('F01','合法共享附件换签后可读',(await fetch(url)).status===200,{},200);
    check('F02','跨项目附件不能换签',(await api('GET',route,null,stranger)).http===403,{},403);
    check('F03','原始上传URL不能匿名访问',[401,403,404].includes((await fetch(new URL(attachment.url,base))).status),{},'禁止直出');
    await must('PUT',`/projects/${project.id}/members`,{userId:ub.id,enabled:false,canReview:false});
    check('F04','撤销成员后已签发附件链接立即失效',(await fetch(url)).status===403,{},403);
    check('F05','撤销成员后旧JWT不能读取原记录',(await api('GET','/daily-inspections/'+record.id,null,b)).http===403,{},403);
    check('F06','撤销项目后统计导出拒绝',(await api('GET','/statistics/inspection-problems/export?projectId='+project.id,null,b)).http===403,{},403);
    await must('PUT','/users/'+ub.id+'/status?status=inactive'); check('F07','账号离场停用旧JWT立即401',(await api('GET','/auth/info',null,b)).http===401,{},401);
    await must('POST','/auth/logout',null,stranger); check('F08','主动退出后旧JWT不可复用',(await api('GET','/auth/info',null,stranger)).http===401,{},401);
  });
  await group('审计',async()=>{
    const logs=await must('GET','/operation-logs?userName='+encodeURIComponent(ua.name)+'&pageSize=200');
    const all=[]; let total=0;
    for(let page=1;page<=50;page++){const data=await must('GET','/operation-logs?pageSize=100&pageNum='+page);all.push(...data.list);total=data.total;if(all.length>=total)break;}
    if(all.length<total)throw new Error('审计分页未取齐');
    const own=all.filter(x=>x.userId===ua.id);
    check('D06','第三方写入与导出应有统一可检索审计',logs.total>0 && own.length>0,{nameQueryTotal:logs.total,allTotal:total,actorEvents:own.length},'按姓名和操作者ID均能检索事件','第三方统一审计契约');
  });
})().catch(e=>cases.push({id:'BLOCK-setup',title:'环境或夹具前置',result:'受阻',actual:e.message})).finally(()=>{
  const counts={}; for(const row of cases) counts[row.result]=(counts[row.result]||0)+1;
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({time:new Date().toISOString(),base,date,counts,cases},null,2));
  fs.writeFileSync(path.join(out,'requests.json'),JSON.stringify(requests,null,2));
  fs.writeFileSync(path.join(out,'fixtures.json'),JSON.stringify({note:'机构以部门标签模拟，不代表系统已有机构边界；账号密码及JWT不落盘',projectId:project?.id,privateProjectId:privateProject?.id,fixtures},null,2));
  console.log(JSON.stringify({out,counts,requests:requests.length})); process.exitCode=(counts['失败']||counts['受阻'])?1:0;
});
