'use strict';
// Task #5 real-MySQL acceptance runner (isolated only; never touches prod 8080/8081 or prod data).
// ASCII-only source; Chinese test data uses \u escapes. Evidence: run dir + logs/merge-release-mysql-20261202.log
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'),
      crypto = require('node:crypto'), { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const resources = path.join(root, '\u8865\u540e\u7aef', 'backend', 'src', 'main', 'resources');
const thirdParty = path.join(root, '\u6d4b\u8bd5\u5de5\u4f5c\u533a', 'third-party-20261120');
const state = JSON.parse(fs.readFileSync(path.join(thirdParty, 'state.json'), 'utf8'));
const bin = 'C:/tools/mysql-8.0.27-winx64/bin';
const javaExe = 'C:/Program Files/Eclipse Adoptium/jdk-17.0.20.101-hotspot/bin/java.exe';
const stamp = Date.now();
const run = path.join(root, 'runs', 'mysql-task5-' + stamp);
const dataReal = path.join(run, 'data');
const logFile = path.join(root, 'logs', 'merge-release-mysql-20261202.log');
const evidenceFile = path.join(run, 'mysql-task5-acceptance.json');
fs.mkdirSync(run, { recursive: true });
const cases = [], children = [];
let phase = 'preflight', ports = null, drive = null, dataArg = null;
let db = null, app = null, web = null, rootPassword = '', adminToken = null;
const secrets = { root: 'Q9' + crypto.randomBytes(18).toString('hex'), app: 'Q8' + crypto.randomBytes(18).toString('hex'),
                  jwt: crypto.randomBytes(48).toString('hex'), upload: crypto.randomBytes(48).toString('hex') };
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function log(msg) {
  const line = '[' + new Date().toISOString() + '] [' + phase + '] ' + msg;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch {}
}
function flush() {
  fs.writeFileSync(evidenceFile, JSON.stringify({ time: new Date().toISOString(), phase, ports, drive,
    jar: state.releaseJar, sha256: state.releaseSha256, run, cases }, null, 2));
}
function check(id, title, pass, actual) {
  cases.push({ id, title, result: pass ? 'PASS' : 'FAIL', actual });
  flush(); log(id + ' ' + (pass ? 'PASS' : 'FAIL') + ' ' + title + ' ' + JSON.stringify(actual));
}
function child(exe, args, env, logName) {
  const fd = fs.openSync(path.join(run, logName), 'a');
  const p = spawn(exe, args, { cwd: run, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', fd, fd] });
  fs.closeSync(fd); p.on('error', e => log('child spawn error: ' + e.code)); children.push(p); return p;
}
function command(exe, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd: run, env: { ...process.env, ...(opts.env || {}) }, windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    p.stdout.on('data', b => out.push(b)); p.stderr.on('data', b => err.push(b));
    p.on('error', reject);
    p.on('close', code => resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8') }));
    p.stdin.on('error', () => {}); p.stdin.end(opts.input || '');
  });
}
function mysqlArgs(database, user) {
  return ['--no-defaults', '--protocol=TCP', '--host=127.0.0.1', '--port=' + ports.mysql,
    '--connect-timeout=2', '--default-character-set=utf8mb4', '--batch', '--raw', '--skip-column-names',
    '--user=' + user, ...(database ? [database] : [])];
}
function sql(text, database = 'supervision_db', user = 'root') {
  return command(path.join(bin, 'mysql.exe'), mysqlArgs(database, user),
    { input: text, env: { MYSQL_PWD: user === 'root' ? rootPassword : secrets.app } });
}
async function mustSql(text, database = 'supervision_db', user = 'root') {
  const r = await sql(text, database, user);
  if (r.code !== 0) throw new Error('SQL failed (exit=' + r.code + '): ' + r.err.slice(0, 800));
  return r.out.toString('utf8').trim();
}
async function runScript(name, database = 'supervision_db') {
  const text = fs.readFileSync(path.join(resources, name), 'utf8');
  const r = await sql(text, database);
  return { script: name, exitCode: r.code, stderr: r.err.slice(0, 1200), stdoutTail: r.out.toString('utf8').slice(-400) };
}
function free(port) {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}
function portSnapshot() {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-File', path.join(__dirname, 'portcheck.ps1'),
    '-Ports', '13360,13361,13362,18130,18131,18140,18141,18150,18151,8080,8081'], { encoding: 'utf8' });
  return JSON.parse(out.trim() || '[]');
}
async function pickPorts() {
  const sets = [[13360, 18130, 18131], [13361, 18140, 18141], [13362, 18150, 18151]];
  for (const [m, b, w] of sets) {
    if (await free(m) && await free(b) && await free(w)) return { mysql: m, backend: b, web: w };
  }
  throw new Error('no free isolated port set');
}
function pickDrive() {
  for (const letter of ['R', 'S', 'T']) {
    const d = letter + ':';
    if (!fs.existsSync(d + '\\')) {
      execFileSync('subst.exe', [d, root], { windowsHide: true });
      const a = fs.statSync(root), b = fs.statSync(d + '\\');
      if (a.dev !== b.dev || a.ino !== b.ino) throw new Error('subst mapping mismatch for ' + d);
      return d;
    }
  }
  throw new Error('no free drive letter for subst');
}
async function snapshot(database) {
  const tables = (await mustSql('SHOW TABLES', database)).split(/\r?\n/).filter(Boolean).sort();
  const result = {};
  for (const t of tables) {
    if (!/^[a-z_]+$/.test(t)) throw new Error('illegal table name ' + t);
    const order = t === 'sys_token_revocation' ? 'token_id' : 'id';
    const rows = await sql('SELECT * FROM `' + t + '` ORDER BY ' + order, database);
    if (rows.code !== 0) throw new Error('snapshot failed for ' + t + ': ' + rows.err.slice(0, 300));
    result[t] = { rows: Number(await mustSql('SELECT COUNT(*) FROM `' + t + '`', database)), sha256: hash(rows.out) };
  }
  return result;
}
async function metadata(database) {
  const cols = await mustSql("SELECT table_name,column_name,column_type,is_nullable,column_default,extra,character_set_name,collation_name FROM information_schema.columns WHERE table_schema='" + database + "' ORDER BY table_name,ordinal_position", null);
  const idx = await mustSql("SELECT table_name,index_name,seq_in_index,column_name,non_unique,index_type FROM information_schema.statistics WHERE table_schema='" + database + "' ORDER BY table_name,index_name,seq_in_index", null);
  return { columnsSha: hash(Buffer.from(cols)), indexesSha: hash(Buffer.from(idx)), columnsRaw: cols, indexesRaw: idx };
}
async function request(route, method = 'GET', body, token = adminToken) {
  const base = 'http://127.0.0.1:' + ports.web + '/api';
  const r = await fetch(base + route, { method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  let data = {}; try { data = await r.json(); } catch {}
  return { http: r.status, ...data };
}
async function waitApp(p) {
  const base = 'http://127.0.0.1:' + ports.web + '/api';
  for (let i = 0; i < 120; i++) {
    if (p.exitCode !== null) return false;
    try {
      const r = await fetch(base + '/auth/info', { signal: AbortSignal.timeout(1000) });
      if (r.status === 401) { await sleep(1500); return p.exitCode === null; }
    } catch {}
    await sleep(1000);
  }
  return false;
}
function launchApp() {
  const env = {
    SPRING_DATASOURCE_URL: 'jdbc:mysql://127.0.0.1:' + ports.mysql + '/supervision_db?useUnicode=true&characterEncoding=utf-8&sslMode=REQUIRED&serverTimezone=Asia/Shanghai',
    SPRING_DATASOURCE_USERNAME: 'acceptance_app', SPRING_DATASOURCE_PASSWORD: secrets.app,
    APP_JWT_SECRET: secrets.jwt, APP_UPLOAD_SIGNING_SECRET: secrets.upload,
    APP_CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:' + ports.web, APP_DEFAULT_RESET_PASSWORD: secrets.app,
    APP_UPLOAD_DIR: path.join(run, 'uploads'), LOG_PATH: path.join(run, 'logs-prod'), SPRING_SQL_INIT_MODE: 'never'
  };
  app = child(javaExe, ['-jar', state.releaseJar, '--spring.profiles.active=prod',
    '--server.port=' + ports.backend, '--server.address=127.0.0.1'], env, 'backend-prod.log');
  return app;
}
async function stop(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  const closed = new Promise(r => p.once('close', r));
  p.kill(); await Promise.race([closed, sleep(15000)]);
  if (p.exitCode === null && p.signalCode === null) throw new Error('child still running: ' + p.pid);
}
const NEW_COLS = ['project_id', 'start_photo_url', 'start_photo_name', 'latitude', 'longitude',
  'location_accuracy', 'location_captured_at', 'inspector_signature_url', 'inspector_signature_name',
  'inspector_signed_at', 'customer_name', 'customer_signature_url', 'customer_signature_name', 'customer_signed_at'];
const BASE_COLS = ['id', 'title', 'category_code', 'category_name', 'inspection_time', 'location', 'inspector',
  'remark', 'answers_json', 'total_count', 'hazard_count', 'major_count', 'na_count', 'creator_id', 'creator_name'];
(async () => {
  try {
    // ---- P0 preflight ----
    phase = 'preflight';
    const jarBytes = fs.readFileSync(state.releaseJar);
    const jarSha = hash(jarBytes), jarSize = jarBytes.length;
    check('T5-P01', 'candidate jar sha256+size match state.json',
      jarSha === state.releaseSha256 && jarSize === 77150218, { sha256: jarSha, size: jarSize });
    if (jarSha !== state.releaseSha256) throw new Error('jar fingerprint mismatch');
    const prodBefore = portSnapshot().filter(x => x.LocalPort === 8080 || x.LocalPort === 8081);
    fs.writeFileSync(path.join(run, 'prod-ports-before.json'), JSON.stringify(prodBefore, null, 2));
    log('prod 8080/8081 listeners before: ' + JSON.stringify(prodBefore));
    ports = await pickPorts();
    log('isolated ports: ' + JSON.stringify(ports));
    drive = pickDrive(); dataArg = drive + '\\runs\\mysql-task5-' + stamp + '\\data';
    log('subst ' + drive + ' -> workspace; datadir=' + dataArg);
    if (fs.existsSync(dataReal)) throw new Error('refuse to reuse existing data dir');
    fs.mkdirSync(dataReal, { recursive: true });
    fs.mkdirSync(path.join(run, 'uploads'), { recursive: true });

    // ---- P1 init + start isolated MySQL ----
    phase = 'mysql-init';
    const init = await command(path.join(bin, 'mysqld.exe'), ['--no-defaults', '--initialize-insecure',
      '--basedir=C:/tools/mysql-8.0.27-winx64', '--datadir=' + dataArg, '--log-error=' + drive + '\\runs\\mysql-task5-' + stamp + '\\init.log']);
    if (init.code !== 0) throw new Error('mysqld initialize failed exit=' + init.code + ' ' + init.err.slice(0, 500));
    db = child(path.join(bin, 'mysqld.exe'), ['--no-defaults', '--basedir=C:/tools/mysql-8.0.27-winx64',
      '--datadir=' + dataArg, '--port=' + ports.mysql, '--bind-address=127.0.0.1', '--mysqlx=OFF',
      '--character-set-server=utf8mb4', '--collation-server=utf8mb4_unicode_ci',
      '--log-error=' + drive + '\\runs\\mysql-task5-' + stamp + '\\server.log', '--console'], {}, 'mysql-console.log');
    let ready = false;
    for (let i = 0; i < 90; i++) {
      if (db.exitCode !== null) break;
      const r = await sql('SELECT VERSION()', null);
      if (r.code === 0) { ready = true; break; }
      await sleep(1000);
    }
    if (!ready) throw new Error('isolated mysqld not ready, exit=' + db.exitCode + '; see mysql-console.log / server.log');
    const version = await mustSql('SELECT VERSION()', null);
    await mustSql("ALTER USER 'root'@'localhost' IDENTIFIED BY '" + secrets.root + "';", null);
    rootPassword = secrets.root;
    log('MySQL ready: ' + version + ' pid=' + db.pid);

    // ---- Item 1: fresh schema ----
    phase = 'item1-fresh-schema';
    const schemaText = fs.readFileSync(path.join(resources, 'schema.sql'), 'utf8');
    const createCount = (schemaText.match(/^CREATE TABLE IF NOT EXISTS/gm) || []).length;
    const imp1 = await runScript('schema.sql', null);
    const imp2 = await runScript('schema-indexes.sql');
    fs.writeFileSync(path.join(run, 'fresh-import.json'), JSON.stringify([imp1, imp2], null, 2));
    const tableCount = Number(await mustSql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='supervision_db'"));
    const tableList = (await mustSql('SHOW TABLES')).split(/\r?\n/).filter(Boolean).sort();
    check('T5-01a', 'schema.sql + schema-indexes.sql import exit=0', imp1.exitCode === 0 && imp2.exitCode === 0,
      { schemaSqlExit: imp1.exitCode, indexesExit: imp2.exitCode, err1: imp1.stderr, err2: imp2.stderr });
    check('T5-01b', 'fresh database has 31 tables (script CREATE TABLE count = 31)',
      tableCount === 31 && createCount === 31, { tableCount, createCount, version, tables: tableList });
    const colRows = (await mustSql("SELECT column_name FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_safety_inspection' ORDER BY ordinal_position")).split(/\r?\n/).filter(Boolean);
    const required = ['project_id', 'start_photo_url', 'start_photo_name', 'latitude', 'longitude',
      'location_accuracy', 'location_captured_at', 'inspector_signature_url', 'inspector_signature_name',
      'inspector_signed_at', 'customer_name', 'customer_signature_url', 'customer_signature_name', 'customer_signed_at'];
    const missing = required.filter(c => !colRows.includes(c));
    const idxCount = Number(await mustSql("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema='supervision_db' AND table_name='biz_safety_inspection' AND index_name='idx_safety_inspection_project'"));
    check('T5-01c', 'biz_safety_inspection full columns + idx_safety_inspection_project present',
      missing.length === 0 && idxCount >= 1, { columnCount: colRows.length, columns: colRows, missing, indexRows: idxCount });

    // ---- Item 2: legacy simulation + two-round idempotent upgrade ----
    phase = 'item2-legacy-upgrade';
    const legacySql = [
      'DROP TABLE biz_safety_inspection;',
      'CREATE TABLE biz_safety_inspection (',
      ' id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,',
      ' title VARCHAR(100) NOT NULL, category_code VARCHAR(30) NOT NULL, category_name VARCHAR(50) NOT NULL,',
      ' inspection_time DATETIME NOT NULL, location VARCHAR(200), inspector VARCHAR(50) NOT NULL, remark VARCHAR(1000),',
      ' answers_json TEXT NOT NULL, total_count INT NOT NULL, hazard_count INT NOT NULL, major_count INT NOT NULL, na_count INT NOT NULL,',
      ' creator_id BIGINT NOT NULL, creator_name VARCHAR(50) NOT NULL,',
      ' create_time DATETIME DEFAULT CURRENT_TIMESTAMP, update_time DATETIME DEFAULT CURRENT_TIMESTAMP,',
      ' KEY idx_safety_inspection_category_time (category_code, inspection_time),',
      ' KEY idx_safety_inspection_creator (creator_id)',
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;",
      "INSERT INTO biz_safety_inspection (title,category_code,category_name,inspection_time,location,inspector,remark,answers_json,total_count,hazard_count,major_count,na_count,creator_id,creator_name) VALUES",
      "('\u5b89\u8d23\u9669\u5386\u53f2\u95ee\u5377\u7532','safety','\u5b89\u8d23\u9669','2026-10-01 09:00:00','\u5de5\u5730\u7532','\u5f20\u76d1\u7406','\u5347\u7ea7\u524d\u5386\u53f2\u8bb0\u5f55','[]',5,1,0,0,1,'admin'),",
      "('\u5b89\u8d23\u9669\u5386\u53f2\u95ee\u5377\u4e59','safety','\u5b89\u8d23\u9669','2026-10-02 10:00:00','\u5de5\u5730\u4e59','\u674e\u76d1\u7406','\u5347\u7ea7\u524d\u5386\u53f2\u8bb0\u5f55','[]',8,2,1,0,1,'admin');",
      'ALTER TABLE biz_project DROP COLUMN category;',
      'ALTER TABLE biz_supervision_log DROP COLUMN construction;',
      'ALTER TABLE biz_supervision_diary DROP COLUMN other_work;',
      'ALTER TABLE biz_daily_inspection DROP COLUMN checklist;',
      "INSERT INTO biz_project (name,code,build_unit,type,status) VALUES ('\u5386\u53f2\u9879\u76ee\u7532','LEGACY-001','\u5386\u53f2\u5efa\u8bbe\u5355\u4f4d','\u5efa\u7b51','active');"
    ].join('\n');
    await mustSql(legacySql);
    const legacyCols = (await mustSql("SELECT column_name FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_safety_inspection'")).split(/\r?\n/);
    const catGone = Number(await mustSql("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_project' AND column_name='category'")) === 0;
    check('T5-02a', 'legacy schema simulated (old safety table without new cols, category/construction/other_work/checklist dropped)',
      !legacyCols.includes('project_id') && !legacyCols.includes('inspector_signature_url') && catGone,
      { legacySafetyCols: legacyCols.length, categoryDropped: catGone });
    const baseSelect = 'SELECT ' + BASE_COLS.join(',') + ' FROM biz_safety_inspection ORDER BY id';
    const legacyBaseSha = hash(Buffer.from(await mustSql(baseSelect)));
    const snap0 = await snapshot('supervision_db');
    const meta0 = await metadata('supervision_db');
    const rounds = [];
    let snapPrev = snap0, metaPrev = meta0;
    for (let i = 1; i <= 2; i++) {
      const r1 = await runScript('schema-field-workflow.sql');
      const r2 = await runScript('schema-safety-inspection.sql');
      rounds.push({ round: i, fieldWorkflow: r1, safetyInspection: r2 });
      log('upgrade round ' + i + ' exits: ' + r1.exitCode + ',' + r2.exitCode);
      if (r1.exitCode !== 0 || r2.exitCode !== 0) {
        fs.writeFileSync(path.join(run, 'upgrade-rounds.json'), JSON.stringify(rounds, null, 2));
        throw new Error('upgrade round ' + i + ' failed: ' + (r1.stderr || r2.stderr).slice(0, 600));
      }
      const snapNow = await snapshot('supervision_db');
      const metaNow = await metadata('supervision_db');
      if (i === 2) {
        check('T5-02d', 'round2 business snapshot identical to round1 (zero data drift)',
          JSON.stringify(snapNow) === JSON.stringify(snapPrev), { tables: Object.keys(snapNow).length });
        check('T5-02e', 'round2 metadata identical to round1 (zero second-run DDL drift)',
          metaNow.columnsSha === metaPrev.columnsSha && metaNow.indexesSha === metaPrev.indexesSha,
          { columnsSha: metaNow.columnsSha, indexesSha: metaNow.indexesSha });
      }
      snapPrev = snapNow; metaPrev = metaNow;
    }
    fs.writeFileSync(path.join(run, 'upgrade-rounds.json'), JSON.stringify(rounds, null, 2));
    check('T5-02b', 'both upgrade scripts succeeded in two consecutive rounds',
      rounds.every(r => r.fieldWorkflow.exitCode === 0 && r.safetyInspection.exitCode === 0),
      { exits: rounds.map(r => [r.fieldWorkflow.exitCode, r.safetyInspection.exitCode]) });
    const finalCols = (await mustSql("SELECT column_name FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_safety_inspection'")).split(/\r?\n/);
    const missing2 = NEW_COLS.filter(c => !finalCols.includes(c));
    const catBack = Number(await mustSql("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_project' AND column_name='category'")) === 1;
    const idxBack = Number(await mustSql("SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema='supervision_db' AND table_name='biz_safety_inspection' AND index_name='idx_safety_inspection_project'")) >= 1;
    const constructionBack = Number(await mustSql("SELECT COUNT(*) FROM information_schema.columns WHERE table_schema='supervision_db' AND table_name='biz_supervision_log' AND column_name='construction'")) === 1;
    check('T5-02c', 'upgraded columns/index restored (14 safety cols, category, construction, project index)',
      missing2.length === 0 && catBack && idxBack && constructionBack, { missing: missing2, catBack, idxBack, constructionBack });
    const nullRows = (await mustSql('SELECT id,' + NEW_COLS.join(',') + ' FROM biz_safety_inspection ORDER BY id')).split(/\r?\n/).filter(Boolean);
    const allNull = nullRows.length === 2 && nullRows.every(r => r.split('\t').slice(1).every(v => v === 'NULL'));
    const baseAfterSha = hash(Buffer.from(await mustSql(baseSelect)));
    const projNull = await mustSql("SELECT COUNT(*) FROM biz_project WHERE code='LEGACY-001' AND category IS NULL");
    check('T5-02f', 'historical rows kept: new cols all NULL, base columns unchanged, legacy project category NULL',
      allNull && baseAfterSha === legacyBaseSha && projNull === '1',
      { rows: nullRows.length, allNull, baseShaBefore: legacyBaseSha, baseShaAfter: baseAfterSha, projNull });
    const routines = await mustSql("SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema='supervision_db'");
    check('T5-02g', 'no stored procedure residue after upgrades', routines === '0', { routineCount: routines });
    fs.writeFileSync(path.join(run, 'metadata-after.json'), JSON.stringify({ meta0: { columnsSha: meta0.columnsSha, indexesSha: meta0.indexesSha }, metaFinal: { columnsSha: metaPrev.columnsSha, indexesSha: metaPrev.indexesSha } }, null, 2));

    // ---- Item 3: candidate jar prod/validate startup ----
    phase = 'item3-jar-start';
    await mustSql("CREATE USER 'acceptance_app'@'localhost' IDENTIFIED BY '" + secrets.app + "'; GRANT SELECT,INSERT,UPDATE,DELETE ON supervision_db.* TO 'acceptance_app'@'localhost';", null);
    const perm = await runScript('admin-full-permissions.sql');
    log('admin-full-permissions.sql exit=' + perm.exitCode);
    web = child(process.execPath, [path.join(root, 'e2e-static-server.js')],
      { E2E_BACKEND_PORT: String(ports.backend), E2E_STATIC_PORT: String(ports.web), E2E_STATIC_HOST: '127.0.0.1' }, 'static.log');
    const started = await waitApp(launchApp());
    const backendLog = fs.existsSync(path.join(run, 'backend-prod.log')) ? fs.readFileSync(path.join(run, 'backend-prod.log'), 'utf8') : '';
    const schemaError = /Schema-validation|SchemaManagementException/i.test(backendLog);
    check('T5-03a', 'candidate jar started with prod profile (ddl-auto=validate) against real MySQL',
      started && !schemaError, { ready: started, schemaValidationError: schemaError, ports });
    if (!started) throw new Error('jar startup failed; see backend-prod.log');
    let login = await request('/auth/login', 'POST', { username: 'admin', password: '123456' }, null);
    let fixtureNote = null;
    if (!(login.http === 200 && login.code === 200)) {
      const seed = fs.readFileSync(path.join(resources, 'data-e2e.sql'), 'utf8');
      const m = seed.match(/\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/);
      if (!m) throw new Error('seed login failed and no e2e fixture hash available');
      await mustSql("UPDATE sys_user SET password='" + m[0] + "' WHERE id=1");
      login = await request('/auth/login', 'POST', { username: 'admin', password: '123456' }, null);
      fixtureNote = 'isolated-only e2e fixture password injected to continue';
    }
    check('T5-03b', 'admin login on isolated MySQL', login.http === 200 && login.code === 200,
      { http: login.http, code: login.code, fixtureNote });
    if (login.http === 200 && login.code === 200) adminToken = login.data.token;
    const tpl = await request('/safety-inspections/templates');
    const tplOk = tpl.http === 200 && tpl.code === 200 && Array.isArray(tpl.data) && tpl.data.length > 0;
    check('T5-03c', 'safety-inspection templates endpoint accessible (GET /safety-inspections/templates)',
      tplOk, { http: tpl.http, code: tpl.code, templates: Array.isArray(tpl.data) ? tpl.data.length : null });
    await stop(app); app = null; await stop(web); web = null;
    log('app and static server stopped after item3');

    // ---- Item 4: backup / restore ----
    phase = 'item4-backup-restore';
    const before = await snapshot('supervision_db');
    const dumpFile = path.join(run, 'database.sql');
    const dump = await new Promise((resolve, reject) => {
      const fd = fs.openSync(dumpFile, 'w');
      const p = spawn(path.join(bin, 'mysqldump.exe'), ['--no-defaults', '--protocol=TCP', '--host=127.0.0.1',
        '--port=' + ports.mysql, '--user=acceptance_app', '--single-transaction', '--skip-lock-tables',
        '--no-tablespaces', '--set-gtid-purged=OFF', '--default-character-set=utf8mb4', 'supervision_db'],
        { cwd: run, env: { ...process.env, MYSQL_PWD: secrets.app }, windowsHide: true, stdio: ['ignore', fd, 'pipe'] });
      fs.closeSync(fd);
      const err = []; p.stderr.on('data', b => err.push(b));
      p.on('error', reject);
      p.on('close', code => resolve({ code, err: Buffer.concat(err).toString('utf8') }));
    });
    check('T5-04a', 'mysqldump full database with CRUD account exit=0', dump.code === 0,
      { exitCode: dump.code, error: dump.err.slice(0, 400), dumpBytes: fs.statSync(dumpFile).size });
    if (dump.code !== 0) throw new Error('mysqldump failed');
    await mustSql("CREATE DATABASE acceptance_restore DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT SELECT,INSERT,UPDATE,DELETE ON acceptance_restore.* TO 'acceptance_app'@'localhost';", null);
    const restoreImport = await sql(fs.readFileSync(dumpFile, 'utf8'), 'acceptance_restore');
    const after = await snapshot('acceptance_restore');
    const beforeTables = Object.keys(before).length, afterTables = Object.keys(after).length;
    const identical = JSON.stringify(before) === JSON.stringify(after);
    check('T5-04b', 'restore import exit=0', restoreImport.code === 0, { exitCode: restoreImport.code, error: restoreImport.err.slice(0, 400) });
    check('T5-04c', 'restored DB table count and per-table rows+row-hash identical',
      identical && beforeTables === 31 && afterTables === 31,
      { beforeTables, afterTables, identical, totalRows: Object.values(before).reduce((s, t) => s + t.rows, 0) });
    fs.writeFileSync(path.join(run, 'restore-manifest.json'), JSON.stringify({ before, after }, null, 2));

    // ---- Item 5: cleanup ----
    phase = 'item5-cleanup';
    const shutdown = await command(path.join(bin, 'mysqladmin.exe'), ['--no-defaults', '--protocol=TCP',
      '--host=127.0.0.1', '--port=' + ports.mysql, '--user=root', 'shutdown'], { env: { MYSQL_PWD: rootPassword } });
    for (let i = 0; i < 30 && db.exitCode === null; i++) await sleep(1000);
    const dbStopped = db.exitCode !== null;
    check('T5-05a', 'mysqladmin shutdown graceful, mysqld exited', shutdown.code === 0 && dbStopped,
      { shutdownExit: shutdown.code, mysqldExitCode: db.exitCode });
    execFileSync('subst.exe', [drive, '/D'], { windowsHide: true });
    const driveGone = !fs.existsSync(drive + '\\');
    fs.rmSync(dataReal, { recursive: true, force: true });
    const dataGone = !fs.existsSync(dataReal);
    check('T5-05b', 'subst mapping removed and isolated data dir deleted (this run only)',
      driveGone && dataGone, { drive, driveGone, dataDir: dataReal, dataGone });
    await sleep(1500);
    const post = portSnapshot();
    const mysqlGone = !post.some(x => x.LocalPort === ports.mysql);
    const prodAfter = post.filter(x => x.LocalPort === 8080 || x.LocalPort === 8081);
    const prodSame = JSON.stringify(prodBefore.map(x => [x.LocalPort, x.OwningProcess]).sort()) ===
                     JSON.stringify(prodAfter.map(x => [x.LocalPort, x.OwningProcess]).sort());
    check('T5-05c', 'isolated mysql port no longer listening; prod 8080/8081 listeners unchanged',
      mysqlGone && prodSame, { mysqlPort: ports.mysql, mysqlGone, prodBefore, prodAfter });
    phase = 'done'; flush();
    log('ALL_CHECKS ' + cases.filter(c => c.result === 'PASS').length + '/' + cases.length + ' PASS');
  } catch (e) {
    cases.push({ id: 'BLOCK-' + phase, title: phase, result: 'FAIL', actual: String(e.message || e) });
    log('BLOCKED: ' + (e.stack || e));
    flush(); process.exitCode = 1;
  } finally {
    try {
      await stop(app); await stop(web);
      if (db && db.exitCode === null) {
        await command(path.join(bin, 'mysqladmin.exe'), ['--no-defaults', '--protocol=TCP', '--host=127.0.0.1',
          '--port=' + ports.mysql, '--user=root', 'shutdown'], { env: { MYSQL_PWD: rootPassword } });
        for (let i = 0; i < 30 && db.exitCode === null; i++) await sleep(1000);
        if (db.exitCode === null) { db.kill(); log('WARN: mysqld force-killed in cleanup'); }
      }
      if (drive && fs.existsSync(drive + '\\')) { try { execFileSync('subst.exe', [drive, '/D'], { windowsHide: true }); } catch (e) { log('subst /D failed: ' + e.message); } }
      if (fs.existsSync(dataReal)) { try { fs.rmSync(dataReal, { recursive: true, force: true }); } catch (e) { log('data dir removal failed: ' + e.message); } }
      flush(); log('CLEANUP_COMPLETE evidence=' + evidenceFile);
    } catch (e) { log('CLEANUP_ERROR ' + (e.message || e)); process.exitCode = 1; }
    if (cases.some(c => c.result === 'FAIL')) process.exitCode = 1;
  }
})();