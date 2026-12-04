// Dump the raw bytes of the last commit message so it can be read with a UTF-8
// editor: the Windows terminal decodes UTF-8 output as GBK and shows mojibake,
// which is a display artefact rather than a storage problem.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const softDir = String.fromCharCode(0x8f6f, 0x4ef6, 0x4e0b, 0x8f7d);
const git = path.join('D:', softDir, 'Git', 'cmd', 'git.exe');
const repo = path.resolve(__dirname, '..');

const buf = execFileSync(git, ['-c', 'core.quotepath=false', 'log', '-1', '--format=%B'], { cwd: repo });
const out = path.join(__dirname, 'last-commit-msg.txt');
fs.writeFileSync(out, buf);

const firstLine = buf.toString('utf8').split('\n')[0];
console.log('HEADCOUNT=' + execFileSync(git, ['rev-parse', '--short', 'HEAD'], { cwd: repo }).toString().trim());
console.log('FIRST_LINE_LEN=' + firstLine.length);
console.log('FIRST_LINE_CODEPOINTS=' + [...firstLine].map((c) => c.codePointAt(0).toString(16)).join(' '));
