const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const equal=(a,b)=>{if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0};
export async function onRequest({request,env}){
  if(!env.RAINY_SYNC_KEY||!env.RAINY_DB)return reply({error:'unavailable'},503);
  const method=request.method;
  if(!['GET','PUT','DELETE'].includes(method))return reply({error:'method'},405);
  if(!equal(request.headers.get('Authorization'),'Bearer '+env.RAINY_SYNC_KEY))return reply({error:'unauthorized'},401);
  if(method==='GET'){const row=await env.RAINY_DB.prepare('SELECT revision,updated_at FROM rainy_snapshot WHERE id=1').first();return reply({revision:row?.revision||0,updatedAt:row?.updated_at||null})}
  if(method==='DELETE'){await env.RAINY_DB.prepare("INSERT INTO rainy_snapshot (id,payload,updated_at,revision) VALUES (1,'null',datetime('now'),1) ON CONFLICT(id) DO UPDATE SET payload='null',updated_at=datetime('now'),revision=revision+1").run();return reply({ok:true})}
  if(!request.headers.get('Content-Type')?.includes('application/json'))return reply({error:'format'},415);
  const reader=request.body?.getReader();if(!reader)return reply({error:'empty'},400);let length=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>900000){await reader.cancel();return reply({error:'too_large'},413)}chunks.push(value)}
  const bytes=new Uint8Array(length);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length}
  let body;try{body=JSON.parse(new TextDecoder().decode(bytes))}catch{return reply({error:'format'},400)}
  const rev=body?.revision,payload=body?.snapshot;
  if(!Number.isSafeInteger(rev)||rev<0||payload?.version!==1||!payload.books||!['life','savings'].every(k=>payload.books[k]===null||(Array.isArray(payload.books[k]?.accounts)&&Array.isArray(payload.books[k]?.transactions))))return reply({error:'format'},400);
  const now=new Date().toISOString();
  const result=await env.RAINY_DB.prepare('INSERT INTO rainy_snapshot (id,payload,updated_at,revision) SELECT 1,?,?,1 WHERE ?=0 OR EXISTS(SELECT 1 FROM rainy_snapshot WHERE id=1 AND revision=?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at,revision=rainy_snapshot.revision+1 WHERE rainy_snapshot.revision=?').bind(JSON.stringify(payload),now,rev,rev,rev).run();
  if(result.meta.changes!==1){const existing=await env.RAINY_DB.prepare('SELECT payload,revision,updated_at FROM rainy_snapshot WHERE id=1').first();if(existing?.payload===JSON.stringify(payload))return reply({ok:true,revision:existing.revision,updatedAt:existing.updated_at});return reply({error:'conflict'},409);}
  return reply({ok:true,revision:rev+1,updatedAt:now});
}