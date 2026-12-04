// 仅在 start.cjs 创建的 18120/18121 隔离 H2 实例中准备浏览器数据。
const fs = require('node:fs');
const path = require('node:path');
const BASE = 'http://127.0.0.1:18121/api';
const assert = require('node:assert/strict');
const password = '123456'; // e2e 种子测试密码，不用于生产。
async function api(endpoint, method = 'GET', body, token) {
  const response = await fetch(BASE + endpoint, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method === 'POST' && endpoint === '/daily-inspections' ? { 'Idempotency-Key': require('node:crypto').randomUUID() } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok || result.code !== 200) throw new Error(endpoint + ': ' + JSON.stringify(result));
  return result.data;
}
(async () => {
  const runtime = JSON.parse(fs.readFileSync(path.join(__dirname, 'runtime.json'), 'utf8'));
  assert.equal(runtime.backendPort, 18120); assert.equal(runtime.staticPort, 18121);
  const admin = (await api('/auth/login', 'POST', { username: 'admin', password })).token;
  const key = Date.now().toString(36);
  const project = await api('/projects', 'POST', { name: '问题分析验收甲', code: 'STAT-A-' + key, buildUnit: '隔离测试单位', status: 'active', managerId: 1 }, admin);
  const other = await api('/projects', 'POST', { name: '问题分析验收乙', code: 'STAT-B-' + key, buildUnit: '隔离测试单位', status: 'active', managerId: 1 }, admin);
  const reader = await api('/users', 'POST', { name: '统计授权人员', phone: '13910000001', password, status: 'active', projectIds: [project.id] }, admin);
  const denied = await api('/users', 'POST', { name: '统计未授权人员', phone: '13910000002', password, status: 'active', projectIds: [project.id] }, admin);
  const role = await api('/roles', 'POST', { name: '问题分析验收角色', code: 'stat-' + key, status: 'active' }, admin);
  const permissions = await api('/permissions?pageSize=100', 'GET', undefined, admin);
  const permission = permissions.list.find(p => p.code === 'page:inspection-problem-statistics');
  assert.ok(permission);
  await api(`/roles/${role.id}/permissions`, 'POST', [permission.id], admin);
  await api(`/roles/${role.id}/users`, 'POST', [reader.id], admin);
  const readerToken = (await api('/auth/login', 'POST', { username: reader.phone, password })).token;
  const node = (nodeType, code, parentId) => api('/project-spaces', 'POST', { projectId: project.id, parentId, nodeType, code, name: code }, admin);
  const building = await node('building', '1号楼'), floor = await node('floor', '1层', building.id), floor2 = await node('floor', '2层', building.id);
  const room1 = await node('room', '101', floor.id), room2 = await node('room', '102', floor.id), room3 = await node('room', '201', floor2.id);
  for (let i = 2; i <= 22; i++) await node('building', `${i}号楼`);
  const form = new FormData();
  form.append('file', new Blob(['问题分析隔离验收附件\n仅供本机测试。'], { type: 'text/plain' }), '巡检问题说明.txt');
  const uploaded = await fetch(BASE + '/files/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + admin }, body: form });
  const file = (await uploaded.json()).data; assert.ok(file.url);
  const photoForm = new FormData();
  photoForm.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), '检查项照片.png');
  const photo = (await (await fetch(BASE + '/files/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + admin }, body: photoForm })).json()).data;
  const today = new Date(), date = days => { const d = new Date(today); d.setDate(d.getDate() - days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const make = async (count, pid, locations, ago, token, status = 'recorded', attached = false) => {
    const items = Array.from({ length: Math.ceil(count / 10) }, (_, i) => ({ id: 'item-' + i, content: '检查墙面及现场安全 ' + (i + 1), result: 'noncompliant', spaceIds: locations, spaceSnapshots: [], photos: attached && i === 0 ? [photo] : [], problems: Array.from({ length: Math.min(10, count - i * 10) }, (_, n) => ({ id: 'problem-' + (i * 10 + n), description: ['墙面裂缝与渗水', '模板支撑不足，临边洞口防护缺失', '临时用电与安全帽检查', '<script>不存在执行</script> 文明施工堆料', ''][n % 5], attachments: attached && n === 0 && i === 0 ? [file] : [] })) }));
    return api('/daily-inspections', 'POST', { projectId: pid, inspectionDate: date(ago), status, content: '统计浏览器隔离验收', checklist: JSON.stringify({ version: 2, items }) }, token);
  };
  const first = await make(25, project.id, [room1.id, room2.id, room3.id], 0, admin, 'recorded', true);
  await make(3, project.id, [], 2, readerToken);
  await make(2, other.id, [], 4, admin);
  await make(1, project.id, [building.id], 1, admin);
  await make(1, project.id, [], 0, readerToken, 'draft');
  await make(2, project.id, [], 0, admin, 'draft');
  await api(`/project-spaces/${floor.id}/status`, 'PUT', { status: 'disabled', lockVersion: floor.lockVersion }, admin);
  const overview = await api('/statistics/inspection-problems/overview', 'GET', undefined, admin);
  assert.equal(overview.summary.problemCount, 31);
  const readerOverview = await api('/statistics/inspection-problems/overview', 'GET', undefined, readerToken);
  assert.equal(readerOverview.summary.problemCount, 29);
  const state = { projectId: project.id, otherProjectId: other.id, readerId: reader.id, deniedId: denied.id, roleId: role.id, permissionId: permission.id, buildingId: building.id, floorId: floor.id, floor2Id: floor2.id, roomId: room1.id, inspectionId: first.id, date: date(0), expectedAdminCount: 31, expectedReaderCount: 29, expectedReaderWithDrafts: 30 };
  fs.writeFileSync(path.join(__dirname, 'fixtures.json'), JSON.stringify(state, null, 2));
  console.log('FIXTURES_READY ' + JSON.stringify(state));
})().catch(error => { console.error(error); process.exitCode = 1; });
