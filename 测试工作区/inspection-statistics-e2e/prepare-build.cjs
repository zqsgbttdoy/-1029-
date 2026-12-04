// 从当前 POM 派生一次性验收构建：源代码与依赖不变，输出目录与 IDE 增量编译隔离。
const fs = require('node:fs');
const path = require('node:path');
const backend = path.resolve(__dirname, '../../补后端/backend');
const xml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const dir = value => xml(path.join(backend, value).replace(/\\/g, '/'));
const output = path.join(__dirname, 'build-' + Date.now()).replace(/\\/g, '/');
let pom = fs.readFileSync(path.join(backend, 'pom.xml'), 'utf8');
pom = pom.replace('<build>', `<build>\n<directory>${xml(output)}</directory>\n<sourceDirectory>${dir('src/main/java')}</sourceDirectory>\n<testSourceDirectory>${dir('src/test/java')}</testSourceDirectory>\n<resources><resource><directory>${dir('src/main/resources')}</directory></resource></resources>`);
pom = pom.replace('<reportsDirectory>${qa.reportsDirectory}</reportsDirectory>', `<reportsDirectory>\${qa.reportsDirectory}</reportsDirectory><workingDirectory>${dir('')}</workingDirectory>`);
fs.writeFileSync(path.join(__dirname, 'build-pom.xml'), pom);
fs.writeFileSync(path.join(__dirname, 'build.json'), JSON.stringify({ output }, null, 2));
console.log(output);
