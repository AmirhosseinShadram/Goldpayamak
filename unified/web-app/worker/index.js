/* Platform-authenticated API. Owner identity comes from the trusted Sites dispatch. */
const JSON_HEADERS = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json = (data,status=200) => new Response(JSON.stringify(data),{status,headers:JSON_HEADERS});
const fail = (status,message) => json({error:message},status);
const normalizeEmail = value => String(value??'').trim().toLowerCase();
export const cleanNames = list => Array.isArray(list) ? [...new Set(list.map(x=>typeof x==='string'?x.trim().normalize('NFC'):'').filter(x=>x && x.length<=80))].slice(0,100) : [];
const defaults = {entries:[],contacts:[],preferences:{dark:false,size:'normal',names:[]}};
const eq = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const versionList = e => [e,...(e.revisions??[])];
const validStatus = s => s==null || ['opened','queued','sending','sent','delivered','failed'].includes(s);
const isString = (s,n) => typeof s==='string' && s.length<=n;
const validId = s => isString(s,100) && /^[A-Za-z0-9_-]+$/.test(s);
async function identity(request,env) {
 if(env.localActor)return env.localActor;
 const id=request.headers.get('oai-authenticated-user-id');
 const email=normalizeEmail(request.headers.get('oai-authenticated-user-email'));
 if(!id || !email) return {error:401};
 if(!env.GP_OWNER_EMAIL) return {error:503};
 if(email===normalizeEmail(env.GP_OWNER_EMAIL)) return {id,email,role:'superadmin',label:'مدیر کل',names:[],enabled:true};
 const account=await env.DB.prepare('SELECT email,user_id,label,names_json,enabled FROM gp_accounts WHERE email=?').bind(email).first();
 if(!account || account.enabled!==1 || (account.user_id && account.user_id!==id)) return {error:403};
 if(!account.user_id) {
  await env.DB.prepare('UPDATE gp_accounts SET user_id=? WHERE email=? AND user_id IS NULL AND enabled=1').bind(id,email).run();
  const latest=await env.DB.prepare('SELECT user_id,enabled FROM gp_accounts WHERE email=?').bind(email).first();
  if(latest?.user_id!==id || latest?.enabled!==1) return {error:403};
 }
 return {id,email,role:'user',label:account.label,names:cleanNames(JSON.parse(account.names_json)),enabled:true};
}
export async function buckets(env,id) {
 const result=await env.DB.prepare('SELECT bucket,value_json,revision FROM gp_data WHERE user_id=?').bind(id).all();
 const data={entries:[],contacts:[],preferences:{...defaults.preferences}}, revisions={entries:0,contacts:0,preferences:0};
 for(const row of result.results??[]) {
  if(Object.hasOwn(defaults,row.bucket)) {data[row.bucket]=JSON.parse(row.value_json);revisions[row.bucket]=row.revision;}
 }
 return {data,revisions};
}
const visibleAccount = row => ({email:row.email,label:row.label,names:cleanNames(JSON.parse(row.names_json)),enabled:row.enabled===1,registered:!!row.user_id,createdAt:row.created_at});
function requestOk(r,mode) {
 if(!r || r.mode!==mode || !isString(r.sender,80)|| !isString(r.note,500)||!isString(r.amount,32)) return false;
 if(mode==='gold') return ['buy','sell'].includes(r.side)&&isString(r.rate,32)&&isString(r.name,80)&&isString(r.phone,32);
 return ['toman','grams'].includes(r.unit)&&Array.isArray(r.parties)&&r.parties.length>=2&&r.parties.length<=9&&r.parties.every(p=>p&&isString(p.name,80)&&isString(p.phone,32));
}
function messagesOk(m) {
 return Array.isArray(m)&&m.length>0&&m.length<=10&&m.every(x=>x&&isString(x.name,80)&&isString(x.phone,11)&&/^(?:09\d{9})?$/.test(x.phone)&&isString(x.body,2500)&&validStatus(x.status)&&(x.nativeAttempt==null||validId(x.nativeAttempt))&&(x.statusSource==null||["native","manual"].includes(x.statusSource)));
}
function immutableVersion(old,v) {
 return old.id===v.id&&old.at===v.at&&old.mode===v.mode&&old.kind===v.kind&&eq(old.request,v.request)&&old.messages.length===v.messages.length&&old.messages.every((m,i)=>m.name===v.messages[i].name&&m.phone===v.messages[i].phone&&m.body===v.messages[i].body);
}
function validateEntries(next,old,actor,{legacy,local}) {
 if(!Array.isArray(next)||next.length>5000) return false;
 const prior=new Map(old.map(e=>[e.id,e])); const ids=new Set();
 for(const entry of next) {
  if(!entry || !validId(entry.id)||ids.has(entry.id)||!['transfer','gold'].includes(entry.mode)||!Array.isArray(entry.revisions)||entry.revisions.length>100) return false;
  ids.add(entry.id);
  const previous=prior.get(entry.id); const oldVersions=previous?versionList(previous):[];
  if(previous && entry.revisions.length<previous.revisions.length) return false;
  const list=versionList(entry), versionIds=new Set();
  for(let i=0;i<list.length;i++) {
   const v=list[i];
   if(!v||!validId(v.id)||versionIds.has(v.id)||!Number.isFinite(v.at)||v.mode!==entry.mode||!messagesOk(v.messages)) return false;
   versionIds.add(v.id);
   if(i<oldVersions.length) {
    if(!immutableVersion(oldVersions[i],v)) return false;
    for(let j=0;j<v.messages.length;j++){
     const a=oldVersions[i].messages[j],b=v.messages[j];
     if((a.nativeAttempt??null)!==(b.nativeAttempt??null) && !(a.nativeAttempt && b.nativeAttempt==null && b.statusSource==='manual'))return false;
     if(b.nativeAttempt && (b.status!==a.status||b.statusSource!=='native'))return false;
    }
    continue;
   }
   if(v.messages.some(m=>m.nativeAttempt||m.statusSource==='native'||['queued','sending'].includes(m.status)))return false;
   if(legacy && actor.role==='superadmin') continue;
   if(i&&list[i-1].messages.some(m=>['queued','sending'].includes(m.status)))return false;
   if(v.kind!==(i? (v.kind==='cancel'?'cancel':'correction'):'original') || (i&&list[i-1].kind==='cancel')) return false;
   if(!requestOk(v.request,entry.mode)) return false;
   if(local&&v.kind==='cancel'){
    const previousRequest=list[i-1].request;
    if(!eq(v.request,{...previousRequest,note:v.request.note}))return false;
   }else if(actor.role!=='superadmin'&&!actor.names.includes(v.request.sender.trim().normalize('NFC'))){
    return false;
   }
   try {
    const generated=prepare(v.request,v.kind,i?list[i-1].request:null);
    if(generated.length!==v.messages.length||generated.some((m,j)=>m.name!==v.messages[j].name||m.phone!==v.messages[j].phone||m.body!==v.messages[j].body)) return false;
   } catch {return false;}
  }
 }
 return true;
}
function validateContacts(value) {return Array.isArray(value)&&value.length<=5000&&value.every(c=>c&&validId(c.id)&&isString(c.name,80)&&/^(09\d{9})$/.test(c.phone))}
function validatePreferences(value) {return value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.dark==='boolean'&&['small','normal','large'].includes(value.size)&&Array.isArray(value.names)&&value.names.length<=100&&value.names.every(n=>isString(n,80))}
async function saveBucket(env,actor,body) {
 const {bucket,value,revision,legacy}=body??{};
 if(!Object.hasOwn(defaults,bucket)||!Number.isSafeInteger(revision)||revision<0) return fail(400,'درخواست نامعتبر است.');
 let encoded=JSON.stringify(value);
 if(!encoded||new TextEncoder().encode(encoded).length>1000000) return fail(413,'حجم اطلاعات بیش از ظرفیت فعلی است. ابتدا خروجی بگیرید.');
 const prior=await env.DB.prepare('SELECT value_json,revision FROM gp_data WHERE user_id=? AND bucket=?').bind(actor.id,bucket).first();
 if((prior?.revision??0)!==revision) return fail(409,'اطلاعات در دستگاه دیگری تغییر کرده است. صفحه را تازه کنید.');
 const old=prior?JSON.parse(prior.value_json):defaults[bucket];
 const valid=bucket==='entries'?validateEntries(value,old,actor,{legacy:legacy===true&&old.length===0,local:!!env.localActor}):bucket==='contacts'?validateContacts(value):validatePreferences(value);
 if(!valid) return fail(400,'اطلاعات یا نام فرستنده مجاز نیست.');
 // Obsolete response metadata is read-only legacy history: ignore new values
 // without deleting any previous records or interfering with delivery statuses.
 if(bucket==='entries'){
  const previous=new Map(old.map(entry=>[entry.id,versionList(entry)]));
  for(const entry of value){
   const versions=previous.get(entry.id)??[];
   versionList(entry).forEach((version,i)=>version.messages.forEach((message,j)=>{
    const priorMessage=versions[i]?.id===version.id?versions[i].messages[j]:null;
    if(priorMessage&&Object.hasOwn(priorMessage,'reply'))message.reply=priorMessage.reply;
    else delete message.reply;
   }));
  }
  encoded=JSON.stringify(value);
 }

 const result=prior
  ? await env.DB.prepare('UPDATE gp_data SET value_json=?,revision=revision+1 WHERE user_id=? AND bucket=? AND revision=?').bind(encoded,actor.id,bucket,revision).run()
  : await env.DB.prepare('INSERT OR IGNORE INTO gp_data(user_id,bucket,value_json,revision) VALUES(?,?,?,1)').bind(actor.id,bucket,encoded).run();
 if(result.meta?.changes!==1) return fail(409,'اطلاعات همزمان تغییر کرده است. صفحه را تازه کنید.');
 return json({revision:revision+1});
}
// The web and Android clients share the same rows; Android sends only after an authenticated claim.
async function nativeSms(env,actor,body,claim) {
 const {entryId,versionId,indices,events}=body??{};
 if(!validId(entryId)||!validId(versionId)) return fail(400,'شناسه درخواست نامعتبر است.');
 if(claim && (!Array.isArray(indices)||!indices.length||indices.length>10||new Set(indices).size!==indices.length||indices.some(i=>!Number.isInteger(i)||i<0))) return fail(400,'طرف‌های پیامک نامعتبرند.');
 if(!claim && (!Array.isArray(events)||!events.length||events.length>10||events.some(e=>!e||!Number.isInteger(e.index)||e.index<0||!validId(e.attempt)||!['sending','sent','delivered','failed'].includes(e.status)))) return fail(400,'وضعیت ارسال نامعتبر است.');
 for(let tries=0;tries<5;tries++){
  const row=await env.DB.prepare('SELECT value_json,revision FROM gp_data WHERE user_id=? AND bucket=?').bind(actor.id,'entries').first();
  if(!row) return fail(404,'درخواست پیدا نشد.');
  const entries=JSON.parse(row.value_json), entry=entries.find(e=>e.id===entryId);
  const version=entry&&versionList(entry).find(v=>v.id===versionId);
  if(!version) return fail(404,'درخواست پیدا نشد.');
  const jobs=[];let changed=false;
  if(claim){
   if(versionList(entry).at(-1)!==version) return fail(409,'فقط آخرین نسخه درخواست قابل ارسال است.');
   if(actor.role!=='superadmin'&&!actor.names.includes(version.request?.sender?.trim().normalize('NFC'))) return fail(403,'نام فرستنده دیگر مجاز نیست.');
   if(indices.some(i=>!isSmsRecipient(entry.mode,version.messages[i],i)||!['opened','failed',null,undefined].includes(version.messages[i].status))) return fail(409,'پیامک قبلاً ارسال یا در صف ثبت شده است. وضعیت را بررسی کنید.');
   for(const index of indices){
    const m=version.messages[index];const attempt=crypto.randomUUID();
    m.status='queued';m.statusSource='native';m.nativeAttempt=attempt;
    jobs.push({entryId,versionId,index,attempt,phone:m.phone,body:m.body});changed=true;
   }
  }else{
   for(const e of events){
    const m=version.messages[e.index];
    if(!m||m.nativeAttempt!==e.attempt||m.statusSource!=='native')continue;
    const next=({queued:['sending','sent','delivered','failed'],sending:['sent','delivered','failed'],sent:['delivered'],delivered:[],failed:[]})[m.status]??[];
    if(next.includes(e.status)){m.status=e.status;changed=true;}
   }
  }
  if(!changed) return json({entries,revision:row.revision,jobs});
  const result=await env.DB.prepare('UPDATE gp_data SET value_json=?,revision=revision+1 WHERE user_id=? AND bucket=? AND revision=?').bind(JSON.stringify(entries),actor.id,'entries',row.revision).run();
  if(result.meta?.changes===1)return json({entries,revision:row.revision+1,jobs});
 }
 return fail(409,'اطلاعات همزمان تغییر کرد. دوباره تلاش کنید.');
}
async function routeApi(request,env,url) {
 const who=await identity(request,env);
 if(who.error) return fail(who.error,who.error===401?'ابتدا وارد حساب شوید.':who.error===403?'حساب شما هنوز فعال نشده است.':'تنظیمات ورود کامل نیست.');
 if(request.method!=='GET') {
  if(request.headers.get('Origin')!==url.origin) return fail(403,'درخواست از مبدأ نامعتبر است.');
  if(!request.headers.get('Content-Type')?.startsWith('application/json')) return fail(415,'نوع درخواست نامعتبر است.');
 }
 if(url.pathname==='/api/native-sms/claim'&&request.method==='POST')return nativeSms(env,who,await request.json(),true);
 if(url.pathname==='/api/native-sms/events'&&request.method==='POST')return nativeSms(env,who,await request.json(),false);
 if(url.pathname==='/api/session'&&request.method==='GET') return json({user:who,...await buckets(env,who.id)});
 if(url.pathname==='/api/data'&&request.method==='PUT') {
  const text=await request.text(); if(text.length>1100000) return fail(413,'حجم اطلاعات بیش از حد است.');
  return saveBucket(env,who,JSON.parse(text));
 }
 if(url.pathname.startsWith('/api/admin/')) {
  if(who.role!=='superadmin') return fail(403,'دسترسی مدیریت ندارید.');
  if(url.pathname==='/api/admin/users'&&request.method==='GET') {
   const rows=await env.DB.prepare('SELECT email,user_id,label,names_json,enabled,created_at FROM gp_accounts ORDER BY created_at DESC').all();
   return json({users:(rows.results??[]).map(visibleAccount)});
  }
  if(url.pathname==='/api/admin/users'&&request.method==='PUT') {
   const b=await request.json(); const email=normalizeEmail(b.email);
   const names=cleanNames(b.names);const label=typeof b.label==='string'?b.label.trim():'';
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||email===who.email||!label||label.length>80||typeof b.enabled!=='boolean') return fail(400,'مشخصات کاربر معتبر نیست.');
   if(!Array.isArray(b.names)||b.names.length!==names.length) return fail(400,'نام‌های مجاز باید یکتا و معتبر باشند.');
   await env.DB.prepare('INSERT INTO gp_accounts(email,label,names_json,enabled,created_at) VALUES(?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET label=excluded.label,names_json=excluded.names_json,enabled=excluded.enabled').bind(email,label,JSON.stringify(names),b.enabled?1:0,Date.now()).run();
   return json({ok:true});
  }
  if(url.pathname==='/api/admin/export'&&request.method==='GET') {
   const email=normalizeEmail(url.searchParams.get('email'));
   let id=who.id;
   if(email!==who.email) {const row=await env.DB.prepare('SELECT user_id FROM gp_accounts WHERE email=?').bind(email).first();if(!row) return fail(404,'کاربر پیدا نشد.');id=row.user_id;}
   return json({email,exportedAt:new Date().toISOString(),data:id?(await buckets(env,id)).data:{...defaults}});
  }
 }
 return fail(404,'مسیر پیدا نشد.');
}
export default {async fetch(request,env) {
 try {
  const url=new URL(request.url);
  if(url.pathname.startsWith('/api/')) return await routeApi(request,env,url);
  if(request.method!=='GET'&&request.method!=='HEAD') return fail(405,'روش درخواست نامعتبر است.');
  const key=url.pathname==='/'||url.pathname==='/login'?'/index.html':url.pathname;
  const asset=ASSETS[key]; if(!asset) return new Response('Not found',{status:404});
  const bytes=Uint8Array.from(atob(asset[1]),c=>c.charCodeAt(0));
  return new Response(request.method==='HEAD'?null:bytes,{headers:{'Content-Type':asset[0],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'}});
 } catch(e) {return fail(500,'خطای سرور؛ دوباره تلاش کنید.');}
}};

