'use strict';
// Task#12 步骤6/7：重出交接包 + 终核（B1/B2/B3 不变、00哈希链、02/04一致、历史drift=0、端口未触碰）
// 全程日志落盘 logs\merge-release-review-fix-20261202.log
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const work = path.join(__dirname, 'review-fix-20261202-work');
const packDir = path.join(root, 'runs', 'pack-20261202');
const logFile = path.join(root, 'logs', 'merge-release-review-fix-20261202.log');
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const lines = [];
function log(s) { const t = typeof s === 'string' ? s : JSON.stringify(s, null, 2); lines.push(t); fs.appendFileSync(logFile, t + '\r\n', 'utf8'); console.log(t); }
function run(cmd, args, label) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  log(`== ${label} (exit=${r.status}) ==`);
  if (r.stdout) log(r.stdout.trim());
  if (r.stderr && r.stderr.trim()) log('[stderr] ' + r.stderr.trim());
  if (r.status !== 0) throw new Error(label + ' 失败 exit=' + r.status);
  return r.stdout || '';
}
const EXPECT = {
  B1: '31bb3151b67ab0a043452690e1fc2796a21facece6bb6060e5e59b40710407fd',
  B2: '0322ea71de793763d258a749eb4f6bfbeaadfeb9b38b9981953613e9198d7b0a',
  B3: '78bdb094582c854622959d8c1bedb21e726b19ea81e768835dcbcd6685938aec',
};
const state = JSON.parse(fs.readFileSync(path.join(root, '测试工作区', 'third-party-20261120', 'state.json'), 'utf8'));
const chainFiles = {
  B1: path.join(root, '补后端', 'dist', 'supervision-release-1.0.0.zip'),
  B2: path.join(root, '补后端', 'dist', 'supervision-source-1.0.0-20261202.zip'),
  B3: state.releaseJar,
};
function checkChain(tag) {
  const out = {};
  for (const [k, f] of Object.entries(chainFiles)) {
    const h = hash(f);
    out[k] = { file: f, bytes: fs.statSync(f).size, sha256: h, unchanged: h === EXPECT[k] };
    if (h !== EXPECT[k]) throw new Error(`${tag} ${k} 指纹变化！${h}`);
  }
  log(`[${tag}] B1/B2/B3 指纹全部与基线一致`);
  return out;
}
log('======== Task#12 评审 M1/m1 修复重出包 ' + new Date().toISOString() + ' ========');
// 前序步骤报告归档进日志
for (const n of ['step1-report.json', 'step3-docx-report.json']) {
  log('== 前序报告 ' + n + ' ==');
  log(fs.readFileSync(path.join(work, n), 'utf8'));
}
log('== step4 m1 披露 ==\n部署交接清单-给网管.md：068f785a… → b80076a485f24a9fa87ff3aaba31cd305449df5ff82a5c53ae295b055e23c67c（12548→12640 字节，UTF-8 无 BOM、CRLF=104，IDE 待审锁按任务指令 node fs 直写，写前备份 .bak-20261202-reviewfix）');
log('== 步骤5 只读扫描结论 ==\n软件安装操作指南-零基础版.docx（交接包03号）：全文 353 段无“30 张表/30 行/老库升级脚本清单”同类过时口径（仅装机权限提示命中），按任务指令不动。');

const pre = checkChain('重出包前');
// 重出交接包（当日包允许替换；历史包不触碰）
run('node', [path.join(root, '测试工作区', 'third-party-20261120', 'pack-handover.cjs')], 'pack-handover 重出交接包');
const post = checkChain('重出包后');

// 重新解包新 zip 供 step5 比对（handover-extract 为临时工作目录）
const ex = path.join(packDir, 'handover-extract');
fs.rmSync(ex, { recursive: true, force: true });
run('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${path.join(root, '交接包-给网管-20261202.zip')}' -DestinationPath '${ex}' -Force`], '解包新交接包zip');
run('node', [path.join(packDir, 'step5-handover-verify.cjs')], 'step5 交接包三方一致性核验');
run('node', [path.join(packDir, 'step6-final.cjs')], 'step6 历史drift+指纹链终核');

// 04 必须为修复后版本
const h04 = hash(path.join(root, '交接包-给网管-20261202', '04-内网部署操作指南-零基础版.docx'));
if (h04 !== '9d2ff4963721a4f9c2d307d7ad8f1ebaeb6426d099f3411a028437b0d0f4f4c5') throw new Error('包内04不是修复后版本：' + h04);
log('[04校验] 包内 04 docx = 修复后版本 9d2ff496… ✔');

// 端口未触碰（只读）
const portsOut = run('powershell.exe', ['-NoProfile', '-Command', "Get-NetTCPConnection -LocalPort 8080,8081 -State Listen | ForEach-Object { $p = Get-Process -Id $_.OwningProcess; '{0} pid={1} name={2} start={3}' -f $_.LocalPort, $p.Id, $p.ProcessName, $p.StartTime.ToString('o') }"], '正式端口只读核查');
const basePorts = JSON.parse(fs.readFileSync(path.join(packDir, 'ports-baseline.json'), 'utf8').replace(/^\uFEFF/, ''));
for (const b of basePorts) {
  const line = portsOut.split(/\r?\n/).find(l => l.startsWith(b.port + ' '));
  if (!line || !line.includes('pid=' + b.pid) || !line.includes('name=' + b.name)) throw new Error('端口 ' + b.port + ' 监听进程与基线不符：' + line);
}
log('[端口] 8080(java pid=2560)/8081(node pid=5972) 与基线一致，未触碰 ✔');

// Get-FileHash 独立交叉复核（新 zip / 00 / 02 / 04）
const crossTargets = [
  path.join(root, '交接包-给网管-20261202.zip'),
  path.join(root, '交接包-给网管-20261202', '00-先看这里.txt'),
  path.join(root, '交接包-给网管-20261202', '02-部署交接清单-先读这份.md'),
  path.join(root, '交接包-给网管-20261202', '04-内网部署操作指南-零基础版.docx'),
];
const crossOut = run('powershell.exe', ['-NoProfile', '-Command', "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " + crossTargets.map(f => `(Get-FileHash -LiteralPath '${f}' -Algorithm SHA256).Hash + '  ' + '${path.basename(f)}'`).join('; ')], 'Get-FileHash 独立交叉复核');
for (const l of crossOut.split(/\r?\n/).filter(Boolean)) {
  const [h, name] = l.trim().split(/\s{2}/);
  const node = hash(path.join(root, name === '交接包-给网管-20261202.zip' ? name : path.join('交接包-给网管-20261202', name)));
  if (h.toLowerCase() !== node) throw new Error('交叉复核不一致：' + name);
}
log('[交叉复核] Get-FileHash 与 node 独立重算全部一致 ✔');

const finalReport = {
  time: new Date().toISOString(), pre, post,
  newHandoverZip: { bytes: fs.statSync(path.join(root, '交接包-给网管-20261202.zip')).size, sha256: hash(path.join(root, '交接包-给网管-20261202.zip')) },
  h04, portsBaseline: basePorts,
};
fs.writeFileSync(path.join(work, 'step5-final-report.json'), JSON.stringify(finalReport, null, 2));
log('== 最终指纹链 ==');
log(fs.readFileSync(path.join(packDir, 'final-report.json'), 'utf8'));
log('REVIEW-FIX-ALL-OK');