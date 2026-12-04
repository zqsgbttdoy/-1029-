'use strict';
// 仅执行原脚本的纯条件与替身命令，不运行部署、恢复、删库或系统服务操作。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),state=JSON.parse(fs.readFileSync(path.join(__dirname,'state.json'),'utf8'));
const deploy=fs.readFileSync(path.join(root,'补后端/deploy/deploy.sh'),'utf8');
const restore=fs.readFileSync(path.join(root,'补后端/deploy/restore.sh'),'utf8');
const packaging=fs.readFileSync(path.join(root,'补后端/打包发布.bat'),'utf8');
const bash='D:/软件下载/Git/bin/bash.exe',cases=[];
function check(id,title,valid,actual){cases.push({id,title,result:valid?'通过':'失败',actual});}
const condition=deploy.match(/if (\[ "\$HTTP_CODE" = "200" \] \|\| \[ "\$HTTP_CODE" = "400" \] \|\| \[ "\$HTTP_CODE" = "401" \]); then/);
if(!condition)throw new Error('就绪条件已变化，需要重新核验');
for(const code of ['000','200','400','401','500','503']){
 const r=spawnSync(bash,['--noprofile','--norc','-c',`HTTP_CODE=${code}; if ${condition[1]}; then printf ACCEPT; else printf REJECT; fi`],{encoding:'utf8',windowsHide:true});
 if(r.error||r.status!==0)throw new Error('无法执行只读Shell条件探针：'+(r.error?.message||r.stderr));
 const bad=['500','503','000'].includes(code);
 check('OPS-READY-'+code,'部署探活状态 '+code,bad?r.stdout==='REJECT':r.stdout==='ACCEPT',{http:code,decision:r.stdout,note:'仅执行原条件，未执行部署脚本'});
}
const setLine=restore.match(/^set -[^\r\n]+/m)?.[0],pipeline=restore.match(/^\s*(gunzip -c "\$BACKUP_FILE" \| mysql[^\r\n]+)/m)?.[1];
if(!setLine||!pipeline)throw new Error('恢复管道已变化');
const shell=`${setLine}\nBACKUP_FILE=mock.sql.gz\nDB_NAME=mock\ngunzip(){ printf 'mock partial sql\\n'; return 1; }\nmysql(){ while IFS= read -r line; do :; done; return 0; }\n${pipeline}\nprintf RESTORE_CONTINUED`;
const recovered=spawnSync(bash,['--noprofile','--norc','-c',shell],{encoding:'utf8',windowsHide:true});
if(recovered.error)throw recovered.error;
check('OPS-RESTORE','解压失败必须阻止恢复成功路径',recovered.status!==0&&!recovered.stdout.includes('RESTORE_CONTINUED'),{exitCode:recovered.status,continued:recovered.stdout.includes('RESTORE_CONTINUED'),note:'原管道配合gunzip失败/mysql成功替身；不连接数据库'});
check('OPS-PACKAGE','标准发布包包含现场工作流升级SQL',/copy[^\r\n]+schema-field-workflow\.sql/i.test(packaging),{included: /copy[^\r\n]+schema-field-workflow\.sql/i.test(packaging),note:'仅静态核对打包命令，未运行有清理动作的打包bat'});
const backup=fs.readFileSync(path.join(root,'补后端/deploy/backup.sh'),'utf8');
check('OPS-BACKUP-SCOPE','标准备份任务包含附件实体',/APP_UPLOAD_DIR|tar .*uploads|rsync .*uploads/.test(backup),{databaseOnly:!backup.includes('APP_UPLOAD_DIR'),note:'数据库备份脚本之外是否另有实际附件备份任务，仍需目标服务器核验'});
const report={time:new Date().toISOString(),cases,sourceSha256:Object.fromEntries([['deploy.sh',deploy],['restore.sh',restore],['打包发布.bat',packaging]].map(([k,v])=>[k,crypto.createHash('sha256').update(v).digest('hex')])),unverified:['实际生产网址与HTTPS证书','实际服务器防火墙和访问限制','备份计划、异机副本与告警','目标服务器监控及回滚演练','所有历史版本的真实数据库升级路径']};
fs.writeFileSync(path.join(state.run,'deployment-probes.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));process.exitCode=cases.some(x=>x.result==='失败')?1:0;
