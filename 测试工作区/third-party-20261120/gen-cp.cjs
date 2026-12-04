'use strict';
// 重建 backend/target/cp.txt 依赖清单，供 harness start 以 classes+依赖直启隔离后端。
const fs = require('node:fs'), path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../..'), backend = path.join(root, '补后端/backend');
const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'state.json'), 'utf8'));
fs.mkdirSync(path.join(backend, 'target'), { recursive: true });
const cmd = `""${path.join(backend, 'mvnw.cmd')}" -f "${state.pomFile}" -o -B dependency:build-classpath "-Dmdep.outputFile=${path.join(backend, 'target', 'cp.txt')}" "-Dmaven.repo.local=${path.join(root, '.m2-cache')}""`;
const log = path.join(state.run, 'gen-cp.log');
const fd = fs.openSync(log, 'a');
const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmd], { cwd: backend, windowsHide: true, windowsVerbatimArguments: true, stdio: ['ignore', fd, fd] });
child.once('exit', code => { fs.closeSync(fd); console.log('gen-cp exit=' + code); process.exitCode = code; });