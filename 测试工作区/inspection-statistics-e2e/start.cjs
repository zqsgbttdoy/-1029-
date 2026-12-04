// 独立 H2 与测试端口；不读写现有数据库，不覆盖正在使用的后端 JAR。
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const backend = path.join(root, '补后端/backend');
const run = path.join(__dirname, 'runs', String(Date.now()));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function free(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer(); server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
(async () => {
  await free(18120); await free(18121);
  fs.mkdirSync(run, { recursive: true });
  const build = JSON.parse(fs.readFileSync(path.join(__dirname, 'build.json'), 'utf8'));
  const cp = path.join(build.output, 'classes') + ';' + fs.readFileSync(path.join(backend, 'target/cp.txt'), 'utf8').trim();
  const env = { ...process.env, SPRING_DATASOURCE_URL: `jdbc:h2:mem:stats${Date.now()};MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=15000`, LOG_PATH: path.join(run, 'logs'), APP_UPLOAD_DIR: path.join(run, 'uploads') };
  const java = spawn('C:/Program Files/Eclipse Adoptium/jdk-17.0.20.101-hotspot/bin/java.exe', ['-cp', cp, 'com.supervision.SupervisionApplication', '--spring.profiles.active=e2e', '--server.port=18120', '--server.address=127.0.0.1'], { cwd: backend, env, windowsHide: true, stdio: ['ignore', fs.openSync(path.join(run, 'backend.out'), 'a'), fs.openSync(path.join(run, 'backend.err'), 'a')] });
  const web = spawn(process.execPath, [path.join(root, 'e2e-static-server.js')], { cwd: root, env: { ...process.env, E2E_BACKEND_PORT: '18120', E2E_STATIC_PORT: '18121', E2E_STATIC_HOST: '127.0.0.1' }, windowsHide: true, stdio: ['ignore', fs.openSync(path.join(run, 'static.out'), 'a'), fs.openSync(path.join(run, 'static.err'), 'a')] });
  const state = { run, backendPid: java.pid, staticPid: web.pid, supervisorPid: process.pid, backendPort: 18120, staticPort: 18121 };
  fs.writeFileSync(path.join(__dirname, 'runtime.json'), JSON.stringify(state, null, 2));
  console.log(JSON.stringify(state));
  for (let i = 0; i < 90; i++) {
    if (java.exitCode !== null || web.exitCode !== null) throw new Error('隔离进程启动失败，请检查本次运行日志');
    try {
      const response = await fetch('http://127.0.0.1:18121/api/auth/info');
      if (response.status === 401) { console.log('READY http://127.0.0.1:18121'); return; }
    } catch (_) { }
    await sleep(1000);
  }
  throw new Error('隔离环境启动超时');
})().catch(error => { console.error(error); process.exitCode = 1; });
