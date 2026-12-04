'use strict';
// 用已通过验收的同一候选JAR组装正式发布包（不重新编译，保证发布包与验收版本一致）。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..'), b = path.join(root, '补后端');
const s = JSON.parse(fs.readFileSync(path.join(__dirname, 'state.json'), 'utf8'));
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
if (hash(s.releaseJar) !== s.releaseSha256) throw new Error('候选JAR指纹与验收记录不一致，拒绝组装');
const dist = path.join(b, 'dist'), staging = path.join(dist, 'staging');
fs.rmSync(staging, { recursive: true, force: true });
for (const d of ['backend', 'sql', 'frontend', 'deploy', 'docs']) fs.mkdirSync(path.join(staging, d), { recursive: true });
const manifest = { time: new Date().toISOString(), backend: {}, sql: {}, frontend: {}, deploy: {}, docs: {} };
function put(src, group, name) {
  const dest = path.join(staging, group, name || path.basename(src));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  manifest[group][path.relative(staging, dest).replace(/\\/g, '/')] = hash(dest);
}
put(s.releaseJar, 'backend');
for (const f of ['schema.sql', 'schema-indexes.sql', 'schema-field-workflow.sql', 'admin-full-permissions.sql', 'schema-safety-inspection.sql']) put(path.join(b, 'backend/src/main/resources', f), 'sql');
for (const f of fs.readdirSync(b)) if (f.endsWith('.html')) put(path.join(b, f), 'frontend');
function walk(dir, group) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, group); else put(f, group, path.join('assets', path.relative(path.join(b, 'assets'), f)).split(path.sep).join('/'));
  }
}
walk(path.join(b, 'assets'), 'frontend');
for (const f of fs.readdirSync(path.join(b, 'deploy'))) put(path.join(b, 'deploy', f), 'deploy');
for (const f of ['ALIYUN_DEPLOYMENT.md', 'WECHAT_MINIPROGRAM_GUIDE.md', 'OPS_HANDOVER.md', 'DEPLOYMENT.md', 'PRODUCTION_CHECKLIST.md']) put(path.join(b, f), 'docs');
const zip = path.join(dist, 'supervision-release-1.0.0.zip');
fs.rmSync(zip, { force: true });
const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zip}' -Force`], { encoding: 'utf8' });
if (ps.status !== 0 || !fs.existsSync(zip)) throw new Error('压缩失败：' + (ps.stderr || ps.stdout || '未生成zip'));
const verify = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead((Resolve-Path '${zip}')); $n=$z.Entries.Count; $e=$z.Entries | Where-Object FullName -Like '*supervision-site-management-1.0.0.jar'; if(-not $e){throw '发布包缺少JAR'}; $s=$e.Open(); $h=[Security.Cryptography.SHA256]::Create(); $hash=[BitConverter]::ToString($h.ComputeHash($s)).Replace('-','').ToLower(); $s.Dispose(); $z.Dispose(); @{entries=$n; jarSha256=$hash} | ConvertTo-Json -Compress`], { encoding: 'utf8' });
if (verify.status !== 0) throw new Error('发布包压缩内容校验失败：' + (verify.stderr || verify.stdout));
const verified = JSON.parse(verify.stdout.trim());
const expectedEntries = ['backend', 'sql', 'frontend', 'deploy', 'docs'].reduce((n, g) => n + Object.keys(manifest[g]).length, 0);
if (verified.entries !== expectedEntries || verified.jarSha256 !== s.releaseSha256) throw new Error('发布包实际条目或JAR指纹与验收记录不一致');
const jarInZip = manifest.backend['backend/' + path.basename(s.releaseJar)];
if (jarInZip !== s.releaseSha256) throw new Error('包内JAR与验收版本不一致');
manifest.zip = { file: path.relative(root, zip), sha256: hash(zip), bytes: fs.statSync(zip).size };
manifest.acceptance = { priorRun: s.run, priorMysqlRun: s.mysqlRun, current: s.releaseAcceptance, releaseSha256: s.releaseSha256 };
manifest.note = '包内JAR为2026-12-03-r3验收构建产物，r4仅统一前端品牌为建筑现场管理系统并同步交付文档，后端JAR未变；本轮安责险提交后修改功能已通过Maven集成测试14/14与隔离真实浏览器验收7/7。前端/SQL/部署脚本取自当前已核验源码；历史MySQL验收记录仅作前期回归背景，目标服务器实际部署版本一致性仍需在部署时核对JAR指纹';
fs.writeFileSync(path.join(dist, 'release-package-manifest.json'), JSON.stringify(manifest, null, 2));
fs.rmSync(staging, { recursive: true, force: true });
console.log(JSON.stringify({ zip: manifest.zip, jarSha256: jarInZip, files: ['backend', 'sql', 'frontend', 'deploy', 'docs'].reduce((n, g) => n + Object.keys(manifest[g]).length, 0) }, null, 2));