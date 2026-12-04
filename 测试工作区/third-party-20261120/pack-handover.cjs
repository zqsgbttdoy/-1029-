'use strict';
// 归拢网管上线所需全部文件为单一交接包。
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const staging = path.join(root, '交接包-给网管-20261203-r4');
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });
const items = [
  ['补后端/dist/supervision-release-1.0.0.zip', '01-发布包-supervision-release-1.0.0.zip'],
  ['部署交接清单-给网管.md', '02-部署交接清单-先读这份.md'],
  ['软件安装操作指南-零基础版.docx', '03-软件安装操作指南-零基础版.docx'],
  ['内网部署操作指南-零基础版.docx', '04-内网部署操作指南-零基础版.docx'],
  ['补后端/生产环境部署指南.md', '05-生产环境部署指南.md'],
  ['补后端/dist/supervision-source-1.0.0-20261203-r4.zip', '06-源码存档-supervision-source-1.0.0-20261203-r4.zip'],
];
const list = [];
for (const [src, name] of items) {
  const p = path.join(root, src);
  if (!fs.existsSync(p)) throw new Error('缺少文件：' + src);
  fs.copyFileSync(p, path.join(staging, name));
  list.push({ name, bytes: fs.statSync(p).size, sha256: hash(p) });
}
const readme = [
  '建筑现场管理系统 · 上线交接包（2026-12-03-r4）',
  '',
  '服务器归属与上线分工：阿里云服务器由系统使用方个人购买并承担费用；公司网管配合完成服务器配置、数据库初始化、Nginx/HTTPS、安全组、备份与上线验证。',
  '',
  '给网管：按编号顺序使用——',
  '01 发布包：系统本体（后端JAR/数据库SQL/全部页面/部署脚本/运维文档），部署只用它',
  '02 交接清单：先读这份！指纹核对、部署步骤、冒烟清单、本地机+外网的安全要求都在里面',
  '03/04 Windows本地机装机与部署指南（Linux服务器可跳过，用01包内docs文档）',
  '05 中文部署补充参考',
  '06 源码存档：可选，部署不需要；用于留存与后续维护',
  '',
  '本版新增：系统品牌统一为“建筑现场管理系统”（登录页、侧边栏、页面标题、欢迎页、启动脚本及交付文档同步更新）；安责险问卷提交后，创建人（或admin）可在后台修改全部选项、补填空白题、更新说明和隐患照片，保存后保留原签字并写入操作日志。',
  '',
  '重要提醒：',
  '1. 部署前后核对02清单中的SHA-256，不一致禁止部署',
  '2. 数据库密码/JWT密钥等由交接方私下提供，不在本包内',
  '3. 外网访问必须HTTPS反向代理，禁止把8081直接暴露公网（见02清单第七节）',
  '4. 上线后立即修改admin初始密码',
  '',
  '文件指纹（SHA-256）：',
  ...list.map(x => x.name + '  ' + x.sha256),
].join('\r\n');
fs.writeFileSync(path.join(staging, '00-先看这里.txt'), readme);
const zip = path.join(root, '交接包-给网管-20261203-r4.zip');
fs.rmSync(zip, { force: true });
const ps = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zip}' -Force`], { encoding: 'utf8' });
if (ps.status !== 0 || !fs.existsSync(zip)) throw new Error('压缩失败：' + (ps.stderr || ps.stdout || '未生成zip'));
console.log(JSON.stringify({ zip, bytes: fs.statSync(zip).size, sha256: hash(zip), files: list.map(x => x.name + ' (' + (x.bytes / 1048576).toFixed(1) + 'MB)') }, null, 2));