'use strict';
// 保留历史测试器原件，只在本进程内适配明确过时的文案/页数及 DOM 接口。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const mode = process.argv[2], base = path.resolve(__dirname, '..');
const file = path.join(base, mode === 'pages' ? 'qa22-page-checks.cjs' : 'session-regression.cjs');
let source = fs.readFileSync(file, 'utf8');
function replace(oldText, newText) {
  if (source.split(oldText).length !== 2) throw new Error('历史测试器已变化，需重新核验适配位置');
  source = source.replace(oldText, newText);
}
if (mode === 'pages') {
  replace("setAttribute(name, v) { if (name === 'disabled') this.disabled = v !== 'false'; },", "getAttribute(name) { return this.attrs?.[name] ?? null; }, setAttribute(name, v) { (this.attrs ||= {})[name] = String(v); if (name === 'disabled') this.disabled = v !== 'false'; },");
  process.argv = [process.execPath, file, process.argv[3], '--security'];
} else if (mode === 'session') {
  // 2026-12-02 基线已直接更新为 28 个业务页，无需再做页数适配；保留入口以兼容 harness legacy/release 调用。
  process.argv = [process.execPath, file];
} else throw new Error('模式必须是 pages 或 session');
const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(base); mod._compile(source, file);
