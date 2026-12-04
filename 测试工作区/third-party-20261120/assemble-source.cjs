'use strict';
// 干净源码包：只含构建与部署所需源码，排除 target/内置Maven/日志/上传/发布产物；包含当前工作区全部修复。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..'), b = path.join(root, '补后端');
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const dist = path.join(b, 'dist'), staging = path.join(dist, 'source-staging');
fs.rmSync(staging, { recursive: true, force: true });
const files = {};
function copy(src, rel) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (['target', 'node_modules', '.git', 'logs', 'uploads', 'dist', 'apache-maven-3.9.6'].includes(e.name)) continue;
      copy(path.join(src, e.name), rel + '/' + e.name);
    }
  } else {
    const dest = path.join(staging, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    files[rel] = { bytes: st.size, sha256: hash(dest) };
  }
}
// 后端源码 + 构建入口（不含内置Maven发行版/maven.zip/target/logs/uploads）
for (const name of ['src', '.mvn', 'pom.xml', 'mvnw.cmd']) {
  const p = path.join(b, 'backend', name);
  if (fs.existsSync(p)) copy(p, 'backend/' + name);
}
// 前端页面与静态资源
for (const f of fs.readdirSync(b)) if (f.endsWith('.html')) copy(path.join(b, f), f);
copy(path.join(b, 'assets'), 'assets');
// 部署脚本与文档
copy(path.join(b, 'deploy'), 'deploy');
for (const f of fs.readdirSync(b)) if (f.endsWith('.md')) copy(path.join(b, f), f);
copy(path.join(b, '打包发布.bat'), '打包发布.bat');
// 小程序源码
copy(path.join(b, 'miniprogram'), 'miniprogram');
const zip = path.join(dist, 'supervision-source-1.0.0-20261203-r4.zip');
fs.rmSync(zip, { force: true });
const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zip}' -Force`], { encoding: 'utf8' });
if (ps.status !== 0 || !fs.existsSync(zip)) throw new Error('压缩失败：' + (ps.stderr || ps.stdout || '未生成zip'));
const manifest = { time: new Date().toISOString(), zip: { file: path.relative(root, zip), sha256: hash(zip), bytes: fs.statSync(zip).size }, fileCount: Object.keys(files).length, note: '源码取自当前工作区（2026-12-03-r4 系统品牌统一为建筑现场管理系统，包含安责险提交后修改问卷与补填空白题功能）；构建需JDK17，mvnw.cmd会自动下载Maven（离线环境可自备Maven 3.9+）；排除target/内置Maven/日志/上传数据/发布产物', files };
fs.writeFileSync(path.join(dist, 'source-package-manifest.json'), JSON.stringify(manifest, null, 2));
fs.rmSync(staging, { recursive: true, force: true });
console.log(JSON.stringify({ zip: manifest.zip, fileCount: manifest.fileCount }, null, 2));