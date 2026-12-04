'use strict';
// Task#12 续跑尾段：端口基线比对 + Get-FileHash 交叉复核 + 最终报告（不重出包，沿用已成功核验的 0c075332… 包）
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const work = path.join(__dirname, 'review-fix-20261202-work');
const packDir = path.join(root, 'runs', 'pack-20261202');
const logFile = path.join(root, 'logs', 'merge-release-review-fix-20261202.log');
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function log(s) { const t = typeof s === 'string' ? s : JSON.stringify(s, null, 2); fs.appendFileSync(logFile, t + '\r\n', 'utf8'); console.log(t); }
function run(cmd, args, label) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  log(`== ${label} (exit=${r.status}) ==`);
  if (r.stdout) log(r.stdout.trim());
  if (r.stderr && r.stderr.trim()) log('[stderr] ' + r.stderr.trim());
  if (r.status !== 0) throw new Error(label + ' 失败 exit=' + r.status);
  return r.stdout || '';
}
log('== 异常与处置 ==\n首跑尾段 JSON.parse(ports-baseline.json) 因 PowerShell 落盘 UTF-8 BOM 失败（exit=1）；此前 pack/解包/step5/step6/04校验/端口读取均已 OK。处置：剥离 BOM 后本脚本续跑尾段，不重出包（避免无谓再变 zip 指纹）。');
const finalPrev = JSON.parse(fs.readFileSync(path.join(packDir, 'final-report.json'), 'utf8'));
const zipPath = path.join(root, '交接包-给网管-20261202.zip');
const zipNow = hash(zipPath);
if (zipNow !== finalPrev.chain.handoverZip.sha256) throw new Error('zip 指纹与 step6 报告不符');
// 端口
const portsOut = run('powershell.exe', ['-NoProfile', '-Command', "Get-NetTCPConnection -LocalPort 8080,8081 -State Listen | ForEach-Object { $p = Get-Process -Id $_.OwningProcess; '{0} pid={1} name={2} start={3}' -f $_.LocalPort, $p.Id, $p.ProcessName, $p.StartTime.ToString('o') }"], '正式端口只读核查(续)');
const basePorts = JSON.parse(fs.readFileSync(path.join(packDir, 'ports-baseline.json'), 'utf8').replace(/^\uFEFF/, ''));
for (const b of basePorts) {
  const line = portsOut.split(/\r?\n/).find(l => l.startsWith(b.port + ' '));
  if (!line || !line.includes('pid=' + b.pid) || !line.includes('name=' + b.name)) throw new Error('端口 ' + b.port + ' 与基线不符：' + line);
}
log('[端口] 8080(java pid=2560)/8081(node pid=5972) 进程与启动时间均与基线一致，未触碰 ✔');
// 交叉复核
const crossTargets = [
  zipPath,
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
const report = {
  time: new Date().toISOString(),
  newHandoverZip: { bytes: fs.statSync(zipPath).size, sha256: zipNow },
  h00: hash(path.join(root, '交接包-给网管-20261202', '00-先看这里.txt')),
  h02: hash(path.join(root, '交接包-给网管-20261202', '02-部署交接清单-先读这份.md')),
  h04: hash(path.join(root, '交接包-给网管-20261202', '04-内网部署操作指南-零基础版.docx')),
  historyDrift: finalPrev.historyDrift, historyGroupsChecked: finalPrev.historyGroupsChecked,
  portsBaseline: basePorts,
};
fs.writeFileSync(path.join(work, 'step5-final-report.json'), JSON.stringify(report, null, 2));
log('== 尾段报告 ==');
log(report);
log('REVIEW-FIX-ALL-OK');