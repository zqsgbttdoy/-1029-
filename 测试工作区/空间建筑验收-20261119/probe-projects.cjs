// 探针：隔离后端登录 + 项目分页接口返回结构（只读，不改数据）
const BASE = 'http://127.0.0.1:18120/api';
(async () => {
  const login = await fetch(BASE + '/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: '123456' })
  });
  const lj = await login.json();
  console.log('LOGIN', login.status, JSON.stringify(lj).slice(0, 300));
  const token = (lj.data && (lj.data.token || lj.data.accessToken)) || lj.token;
  const r = await fetch(BASE + '/projects?pageNum=1&pageSize=100', { headers: { Authorization: 'Bearer ' + token } });
  const text = await r.text();
  console.log('PROJECTS', r.status, text.slice(0, 600));
})().catch((e) => { console.log('ERR', e.message); process.exit(1); });