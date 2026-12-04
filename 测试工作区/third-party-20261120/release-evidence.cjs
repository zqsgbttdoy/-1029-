'use strict';
// 汇总本轮原始证据；缺少生产环境或浏览器证据时不得生成上线放行结论。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),read=p=>fs.readFileSync(p,'utf8'),json=p=>JSON.parse(read(p));
const s=json(path.join(__dirname,'state.json')),run=s.run;
const http=fs.readdirSync(run).filter(x=>/^http-\d+$/.test(x)).sort().at(-1);
if(!http)throw new Error('缺少本轮HTTP证据');
const api=json(path.join(run,http,'results.json')),mysql=json(path.join(s.mysqlRun,'mysql-acceptance.json'));
const browser=json(path.join(s.mysqlRun,'browser-complete.json')),ops=json(path.join(run,'deployment-probes.json'));
const maven=read(path.join(run,'maven.log')),node=read(path.join(run,'node.log')),pages=read(path.join(run,'pages.log')),session=read(path.join(run,'session.log'));
const parseCount=(text,regex)=>{const m=text.match(regex);if(!m)throw new Error('测试汇总缺失：'+regex);return Number(m[1]);};
const integrity=json(path.join(run,'source-integrity.json'));
const before=json(path.join(run,'source-before.json'));
const sha=crypto.createHash('sha256').update(fs.readFileSync(s.releaseJar)).digest('hex');
const pkgPath=path.join(root,'补后端/dist/release-package-manifest.json');
const pkg=fs.existsSync(pkgPath)?json(pkgPath):null;
const pkgJarMatches=!!(pkg&&pkg.backend&&Object.values(pkg.backend).includes(sha));
const references=['maven.log','node.log','pages.log','session.log','statistics-static.log','space-static.log','release-regression.json','artifact.json','source-integrity.json','deployment-probes.json',path.join(http,'results.json'),path.join(http,'requests.json'),path.relative(run,path.join(s.mysqlRun,'mysql-acceptance.json')),path.relative(run,path.join(s.mysqlRun,'browser-complete.json'))];
const scan=[];for(const name of fs.readdirSync(path.join(run,http)).filter(x=>/\.(json|csv)$/.test(x))){if(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}|[?&](signature|token)=/i.test(read(path.join(run,http,name))))scan.push(name);}
const report={time:new Date().toISOString(),verdict:'不通过，暂缓生产部署',scope:'只做验收，未修复业务代码、未部署、未提交Git；MySQL与HTTP写入均限定本轮新建的隔离实例',gitHead:spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim(),candidate:{jar:s.releaseJar,sha256:sha,matchesBuiltArtifact:sha===s.releaseSha256,frontendManifest:Object.fromEntries(Object.entries(before).filter(([name])=>/^补后端[\\/](assets[\\/]|[^\\/]+\.html$)/.test(name))),note:'同一候选JAR完成MySQL行为验收；发布包由该同一JAR组装（见releasePackage），目标服务器实际部署版本一致性仍需部署时核对指纹'},releasePackage:pkg?{zip:pkg.zip,jarSha256MatchesAcceptance:pkgJarMatches,files:Object.keys(pkg.backend).length+Object.keys(pkg.sql).length+Object.keys(pkg.frontend).length+Object.keys(pkg.deploy).length+Object.keys(pkg.docs).length,note:pkg.note}:null,regression:{maven:{total:parseCount(maven,/Tests run: (\d+), Failures: 0, Errors: 0, Skipped: 0\r?\n\[INFO\] \r?\n\[INFO\] ---/),buildSuccess:maven.includes('BUILD SUCCESS')},node:{total:parseCount(node,/tests (\d+)/),pass:parseCount(node,/pass (\d+)/),fail:parseCount(node,/fail (\d+)/)},pages:{pass:parseCount(pages,/"通过":(\d+)/)},session:{total:parseCount(session,/SESSION TOTAL: (\d+)/),fail:parseCount(session,/FAIL: (\d+)/)}},security:{engine:'MySQL 8.0.27',profile:'prod',total:api.cases.length,counts:api.counts,failures:api.cases.filter(c=>c.result!=='通过')},mysql,browser,operations:ops,integrity,unverified:['实际生产地址、HTTPS证书与续期','实际防火墙、访问限制、备份计划、异机副本、监控告警','所有历史基线升级、目标服务器回滚与RPO/RTO',...(browser.status==='PASS'?[]:['登录后的核心真实浏览器流程']),...(pkgJarMatches?['目标服务器实际部署版本一致性']:['完整正式发布包和实际部署版本一致性'])],evidence:references.map(relative=>({relative,exists:fs.existsSync(path.join(run,relative))})),credentialScan:{scope:'专项JSON和CSV（不包含模拟数据库备份）',filesWithCredentialLikeContent:scan}};
if(!report.candidate.matchesBuiltArtifact||integrity.changed.length||scan.length||report.evidence.some(x=>!x.exists)||(pkg&&!pkgJarMatches))throw new Error('完整性或证据安全检查失败');
fs.writeFileSync(path.join(run,'release-verdict.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({verdict:report.verdict,regression:report.regression,security:api.counts,mysql: mysql.cases.reduce((r,c)=>(r[c.result]=(r[c.result]||0)+1,r),{}),browser:browser.status,operations:ops.cases.reduce((r,c)=>(r[c.result]=(r[c.result]||0)+1,r),{}),integrity,artifactMatches:true,evidence:path.join(run,'release-verdict.json')},null,2));
