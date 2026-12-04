'use strict';
// 本轮调研只生成测试产物；源码、历史报告和既有服务均保持不动。
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..'), backend = path.join(root, '补后端/backend');
const stateFile = path.join(__dirname, 'state.json');
const read = f => fs.readFileSync(f, 'utf8');
const save = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
function fingerprint() {
  const result = {};
  function walk(p) {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      if (['target', 'node_modules', 'uploads', 'local-data', 'logs', '.git'].includes(entry.name)) continue;
      const f = path.join(p, entry.name);
      if (entry.isDirectory()) walk(f);
      else if (/\.(java|xml|yml|yaml|sql|html|js|css|cjs|md)$/.test(f)) result[path.relative(root, f)] = createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    }
  }
  walk(path.join(root, '补后端'));
  for (const name of ['03-22模块系统测试与数据模拟报告.md', '07-全面测试与质量验证报告-20261021.md']) {
    const f = path.join(root, '调研与测试报告', name);
    result[path.relative(root, f)] = createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  }
  return result;
}
const state = () => JSON.parse(read(stateFile));
function job(command, args, cwd, log, env = process.env) {
  return new Promise((resolve, reject) => {
    const fd = fs.openSync(log, 'a');
    const child = spawn(command, args, { cwd, env, windowsHide: true, windowsVerbatimArguments: /cmd\.exe$/i.test(command), stdio: ['ignore', fd, fd] });
    child.once('error', reject);
    child.once('exit', code => { fs.closeSync(fd); resolve(code); });
  });
}
async function free(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer(); server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
(async () => {
  const mode = process.argv[2];
  if (mode === 'prepare') {
    const run = path.join(__dirname, 'runs', String(Date.now())); fs.mkdirSync(run, { recursive: true });
    const output = path.join(run, 'build');
    const xml = p => p.replace(/\\/g, '/').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    let pom = read(path.join(backend, 'pom.xml')).replace('<build>', `<build><directory>${xml(output)}</directory><sourceDirectory>${xml(path.join(backend, 'src/main/java'))}</sourceDirectory><testSourceDirectory>${xml(path.join(backend, 'src/test/java'))}</testSourceDirectory><resources><resource><directory>${xml(path.join(backend, 'src/main/resources'))}</directory></resource></resources>`);
    pom = pom.replace('<reportsDirectory>${qa.reportsDirectory}</reportsDirectory>', `<reportsDirectory>\${qa.reportsDirectory}</reportsDirectory><workingDirectory>${xml(backend)}</workingDirectory>`);
    const pomFile = path.join(run, 'pom.xml'); fs.writeFileSync(pomFile, pom);
    save(stateFile, { run, output, pomFile, backendPort: 18130, staticPort: 18131 });
    save(path.join(run, 'source-before.json'), fingerprint()); console.log(run);
  } else if (mode === 'regression' || mode === 'maven' || mode === 'release') {
    const s = state(), results = [];
    const cmd = `""${path.join(backend, 'mvnw.cmd')}" -f "${s.pomFile}" -o -B ${mode === 'release' ? 'package' : 'test'} "-Dmaven.repo.local=${path.join(root, '.m2-cache')}""`;
    const jobs = [
      ['maven', process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmd]],
      ['node', process.execPath, ['--test', path.join(root, '测试工作区/inspection-statistics.test.cjs'), ...fs.readdirSync(path.join(root, '补后端/miniprogram/tests')).filter(x => x.endsWith('.test.cjs')).map(x => path.join(root, '补后端/miniprogram/tests', x))]],
      ['pages', process.execPath, mode === 'release' ? [path.join(__dirname, 'legacy-adapter.cjs'), 'pages', path.join(s.run, 'pages')] : [path.join(root, '测试工作区/qa22-page-checks.cjs'), path.join(s.run, 'pages'), '--security']],
      ['session', process.execPath, mode === 'release' ? [path.join(__dirname, 'legacy-adapter.cjs'), 'session'] : [path.join(root, '测试工作区/session-regression.cjs')]],
      ['statistics-static', process.execPath, [path.join(root, '测试工作区/inspection-statistics-static.cjs')]],
      ['space-static', process.execPath, [path.join(root, '测试工作区/space-static-regression.cjs')]]
    ];
    for (const [name, exe, args] of jobs.filter(j => mode !== 'maven' || j[0] === 'maven')) {
      const log = path.join(s.run, name + (mode === 'maven' ? '-retry' : '') + '.log'); const code = await job(exe, args, root, log);
      results.push({ name, code, log }); console.log(name + ': exit=' + code);
      save(path.join(s.run, mode === 'maven' ? 'maven-retry.json' : mode === 'release' ? 'release-regression.json' : 'regression.json'), results);
    }
    process.exitCode = results.some(x => x.code !== 0) ? 1 : 0;
    if (mode === 'release' && process.exitCode === 0) {
      s.releaseJar = path.join(s.output, 'supervision-site-management-1.0.0.jar');
      s.releaseSha256 = createHash('sha256').update(fs.readFileSync(s.releaseJar)).digest('hex');
      save(stateFile, s);
      save(path.join(s.run, 'artifact.json'), { jar: s.releaseJar, sha256: s.releaseSha256, scope: '隔离验收候选包，未放行或部署' });
    }
  } else if (mode === 'legacy') {
    const s = state(), stamp = Date.now(), results = [];
    for (const name of ['pages', 'session']) {
      const log = path.join(s.run, name + '-adapted-' + stamp + '.log');
      const code = await job(process.execPath, [path.join(__dirname, 'legacy-adapter.cjs'), name, path.join(s.run, name + '-adapted-' + stamp)], root, log);
      results.push({ name, code, log }); console.log(name + ': exit=' + code);
    }
    save(path.join(s.run, 'legacy-' + stamp + '.json'), results);
    process.exitCode = results.some(x => x.code !== 0) ? 1 : 0;
  } else if (mode === 'start') {
    await free(18130); await free(18131);
    const s = state(), cp = path.join(s.output, 'classes') + ';' + read(path.join(backend, 'target/cp.txt')).trim();
    const env = { ...process.env, SPRING_DATASOURCE_URL: `jdbc:h2:mem:thirdparty${Date.now()};MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=15000`, LOG_PATH: path.join(s.run, 'logs'), APP_UPLOAD_DIR: path.join(s.run, 'uploads') };
    const java = spawn('C:/Program Files/Eclipse Adoptium/jdk-17.0.20.101-hotspot/bin/java.exe', ['-cp', cp, 'com.supervision.SupervisionApplication', '--spring.profiles.active=e2e', '--server.port=18130', '--server.address=127.0.0.1'], { cwd: backend, env, windowsHide: true, stdio: ['ignore', fs.openSync(path.join(s.run, 'backend.log'), 'a'), fs.openSync(path.join(s.run, 'backend.err'), 'a')] });
    const web = spawn(process.execPath, [path.join(root, 'e2e-static-server.js')], { cwd: root, env: { ...process.env, E2E_BACKEND_PORT: '18130', E2E_STATIC_PORT: '18131', E2E_STATIC_HOST: '127.0.0.1' }, windowsHide: true, stdio: ['ignore', fs.openSync(path.join(s.run, 'static.log'), 'a'), fs.openSync(path.join(s.run, 'static.err'), 'a')] });
    Object.assign(s, { backendPid: java.pid, staticPid: web.pid, supervisorPid: process.pid }); save(stateFile, s); console.log(JSON.stringify(s));
    for (let i = 0; i < 90; i++) {
      if (java.exitCode !== null || web.exitCode !== null) throw new Error('隔离进程启动失败');
      try { if ((await fetch('http://127.0.0.1:18131/api/auth/info')).status === 401) { console.log('READY'); return; } } catch (_) { }
      await new Promise(r => setTimeout(r, 1000));
    }
    throw new Error('隔离环境启动超时');
  } else if (mode === 'summary') {
    const s = state(), names = fs.readdirSync(s.run);
    const legacy = names.filter(n => /^legacy-\d+\.json$/.test(n)).sort().at(-1);
    const http = names.filter(n => /^http-\d+$/.test(n)).sort().at(-1);
    const detail = JSON.parse(read(path.join(s.run, http, 'results.json')));
    const legacyRuns = JSON.parse(read(path.join(s.run, legacy)));
    const report = { run: s.run, http, counts: detail.counts, assertions: detail.cases.length,
      requestHelperCount: JSON.parse(read(path.join(s.run, http, 'requests.json'))).length,
      directAttachmentFetches: 3, note: '请求计数不含独立启动探活；三次附件直读未记入辅助函数日志；浏览器未执行',
      failures: detail.cases.filter(c => c.result !== '通过'),
      maven: read(path.join(s.run, 'maven-retry.log')).split(/\r?\n/).filter(l => /Tests run: 444|BUILD SUCCESS/.test(l)),
      node: read(path.join(s.run, 'node.log')).split(/\r?\n/).filter(l => /tests 203|pass 203|fail 0/.test(l)),
      legacy: legacyRuns.map(r => ({ ...r, summary: read(r.log).split(/\r?\n/).filter(l => /SESSION TOTAL|\{"通过":/.test(l)) })),
      integrity: JSON.parse(read(path.join(s.run, 'source-integrity.json'))) };
    const scan=[];
    for(const name of fs.readdirSync(path.join(s.run,http)).filter(n=>/\.(json|csv)$/.test(n))) {
      const text=read(path.join(s.run,http,name));
      if(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}|[?&](signature|token)=/i.test(text))scan.push(name);
    }
    report.secretScan={filesWithCredentialLikeContent:scan};
    const document=path.join(root,'调研与测试报告/第三方服务机构场景调研与系统测试报告-20261120.md');
    if(fs.existsSync(document)) {
      const text=read(document), links=[...text.matchAll(/^\[[^\]]+\]: (\.\.\/[^\r\n]+)/gm)];
      const missing=links.map(m=>m[1]).filter(p=>!fs.existsSync(path.resolve(path.dirname(document),p)));
      const dIds=[...new Set(text.match(/D-TP\d{2}/g)||[])], uIds=[...new Set(text.match(/U-TP\d{2}/g)||[])];
      report.reportValidation={referenceLinks:links.length,missing,defectGroups:dIds.length,unimplementedItems:uIds.length,countsMatch:text.includes('88 项：74 通过、14 失败、0 受阻')};
      if(missing.length || !report.reportValidation.countsMatch)process.exitCode=1;
    }
    save(path.join(s.run,'evidence-summary.json'),report); console.log(JSON.stringify(report,null,2));
    if(scan.length)process.exitCode=1;
  } else if (mode === 'integrity') {
    const s = state(), before = JSON.parse(read(path.join(s.run, 'source-before.json'))), after = fingerprint();
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]);
    save(path.join(s.run, 'source-integrity.json'), { checked: Object.keys(before).length, changed });
    console.log(JSON.stringify({ checked: Object.keys(before).length, changed })); process.exitCode = changed.length ? 1 : 0;
  } else throw new Error('模式：prepare / regression / maven / release / legacy / start / integrity / summary');
})().catch(e => { console.error(e.message); process.exitCode = 1; });
