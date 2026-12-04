const BASE='http://127.0.0.1:18241';
(async()=>{
const login=await (await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'123456'})})).json();
const t=login.data.token;const h={Authorization:'Bearer '+t};
const list=await (await fetch(BASE+'/api/daily-inspections?pageNum=1&pageSize=100',{headers:h})).json();
console.log('LIST',JSON.stringify(list.data.list));
const ids=[...new Set([...(list.data.list||[]).map(r=>r.id),1,2,3,4,5])];
for(const id of ids){
  const d=await (await fetch(BASE+'/api/daily-inspections/'+id,{headers:h})).json();
  if(!d.data){console.log('DETAIL',id,'->',JSON.stringify(d));continue;}
  console.log('DETAIL',id,JSON.stringify({version:d.data?.version,lockVersion:d.data?.lockVersion,status:d.data?.status,projectId:d.data?.projectId,inspectorId:d.data?.inspectorId}));
  const del=await fetch(BASE+'/api/daily-inspections/'+id,{method:'DELETE',headers:{...h,'X-Record-Version':String(d.data?.lockVersion)}});
  const j=await del.json().catch(()=>null);
  console.log('DELETE',id,'with lockVersion',d.data?.lockVersion,'->',del.status,JSON.stringify(j));
}
})().catch(e=>{console.error(e);process.exit(1)});
