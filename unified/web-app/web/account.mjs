import { keys, read, loadEntries } from './store.mjs';
import { native } from './native.mjs';
import { latinDigits, phoneNumber } from './messages.mjs';
const $=id=>document.getElementById(id);
const localLogin=$('login-link')?.tagName==='FORM';
const accountField=localLogin?'phone':'email';
const accountValue=user=>user[accountField];
const create=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
const btn=(label,cls,fn)=>{const e=create('button',label,'button '+cls);e.type='button';e.addEventListener('click',fn);return e;};
const accountKeys = Object.fromEntries(Object.entries(keys).map(([name,key])=>[key,name]));
const localDigit=n=>String(n).replace(/\d/g,d=>'۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
async function api(path, options={}) {
 const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers??{})}});
 let result;try{result=await response.json()}catch{result={error:'ارتباط با سرور برقرار نشد.'}}
 if(!response.ok) {const error=new Error(result.error??'خطا در ارتباط با سرور.');error.status=response.status;throw error;}
 return result;
}
function download(data,name) {
 const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
 const url=URL.createObjectURL(blob);const a=create('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function showLogin(text,status) {
 $('shell').hidden=true;$('login').hidden=false;$('login-message').textContent=text;
 $('login-link').hidden=status!==401;
 $('switch-account').hidden=status!==403;
 $('login-retry').hidden=status===401||status===403;
}
function accountAdapter(session) {
 const {user,data,revisions}=session;
 const queue=[];let busy=false,failed=null,waiters=[],external=false;
 function drawSync() {
  const banner=$('sync-banner');
  banner.hidden=!queue.length&&!busy&&!failed;
  banner.classList.toggle('failed',!!failed);
  $('sync-message').textContent=failed?failed.message+' داده‌های ذخیره‌نشده را می‌توانید خروجی بگیرید.':'در حال ذخیره در حساب…';
  $('sync-retry').hidden=!failed||[400,401,403,409,413].includes(failed.status);
  $('sync-backup').hidden=!failed;
 }
 async function drain() {
  if(busy||failed) return;
  busy=true;drawSync();
  while(queue.length) {
   const item=queue[0];
   try {
    const body=JSON.stringify({bucket:item.bucket,value:item.value,revision:revisions[item.bucket],legacy:item.legacy});
    const result=await api('/api/data',{method:'PUT',body,keepalive:new TextEncoder().encode(body).length<45000});
    revisions[item.bucket]=result.revision;queue.shift();
   } catch(error) {
    failed=error;
    if(error.status===401||error.status===403) showLogin(error.message,error.status);
    break;
   }
  }
  busy=false;drawSync();
  if(!queue.length) {const pending=waiters;waiters=[];for(const resolve of pending) resolve(true);}
  if(failed) {const pending=waiters;waiters=[];for(const resolve of pending) resolve(false);}
 }
 const adapter={user,data,
  write(key,value,legacy=false) {
   const bucket=accountKeys[key];if(!bucket||failed||external) return false;
   const snapshot=JSON.parse(JSON.stringify(value));
   data[bucket]=snapshot;queue.push({bucket,value:snapshot,legacy});drawSync();void drain();return true;
  },
  pending(){return external||busy||queue.length>0||!!failed;},
  async nativePatch(path,body) {
   if(external||busy||queue.length||failed)throw new Error('ابتدا منتظر ذخیره اطلاعات بمانید.');
   external=true;
   try{
    const result=await api(path,{method:'POST',body:JSON.stringify(body)});
    data.entries=result.entries;revisions.entries=result.revision;
    window.dispatchEvent(new CustomEvent('gp-entries',{detail:result.entries}));
    return result;
   }finally{external=false;}
  },
  whenIdle(){return failed?Promise.resolve(false):!queue.length&&!busy?Promise.resolve(true):new Promise(resolve=>waiters.push(resolve));},
  renderAdmin:()=>void renderAdmin(adapter),
 };
 $('sync-retry').onclick=()=>{failed=null;void drain()};
 $('sync-backup').onclick=()=>download({[accountField]:accountValue(user),data},'goldpayamak-unsaved-backup.json');
 window.addEventListener('beforeunload',event=>{if(adapter.pending()){event.preventDefault();event.returnValue='';}});
 $('logout').addEventListener('click',event=>{if(adapter.pending()){event.preventDefault();alert('ابتدا ذخیره اطلاعات را کامل کنید یا از داده‌ها خروجی بگیرید.');}});
 // Revalidate on return from the system SMS app or a long background period.
 let lastCheck=Date.now();
 async function syncEvents(){
  if(!native.available||adapter.pending())return;
  try{
   const events=await native.call('events',{user:user.id});
   for(const e of events){
    if(adapter.pending())break;
    try{
     await adapter.nativePatch('/api/native-sms/events',{entryId:e.entryId,versionId:e.versionId,events:[{index:e.index,attempt:e.attempt,status:e.status}]});
     await native.call('ack',{user:user.id,attempt:e.attempt,status:e.status});
    }catch(error){if(error.status===404)await native.call('ack',{user:user.id,attempt:e.attempt,status:e.status});else break;}
   }
  }catch{}
 }
 let syncing=false;
 const tick=async()=>{if(syncing||document.visibilityState!=='visible')return;syncing=true;try{await syncEvents();}finally{syncing=false;}};
 window.addEventListener('gp-native-ready',tick);
 setInterval(tick,2200);
 // Refresh just the shared history without destroying a draft or restarting navigation.
 setInterval(async()=>{
  if(document.visibilityState!=='visible'||adapter.pending()||syncing)return;
  try{
   const fresh=await api('/api/session');
   if(adapter.pending()||syncing)return;
   if(fresh.user.id!==user.id||JSON.stringify(fresh.user.names)!==JSON.stringify(user.names)) {location.reload();return;}
   if(fresh.revisions.entries>revisions.entries){data.entries=fresh.data.entries;revisions.entries=fresh.revisions.entries;window.dispatchEvent(new CustomEvent('gp-entries',{detail:data.entries}));}
  }catch(error){if([401,403].includes(error.status))showLogin(error.message,error.status);}
 },15000);
 document.addEventListener('visibilitychange',async()=>{
  if(document.visibilityState!=='visible'||Date.now()-lastCheck<15000||adapter.pending())return;
  lastCheck=Date.now();
  try {
   const fresh=await api('/api/session');
   if(fresh.user.id!==user.id){location.reload();return;}
   if(JSON.stringify(fresh.user.names)!==JSON.stringify(user.names)||Object.keys(revisions).some(k=>fresh.revisions[k]!==revisions[k])) location.reload();
  } catch(error){if([401,403].includes(error.status))showLogin(error.message,error.status);}
 });
 return adapter;
}
let adminUsers=[];
function adminForm(adapter,user=null) {
 const dialog=$('dialog');if(dialog.open)dialog.close();dialog.className='';
 $('dialog-title').textContent=user?'ویرایش کاربر':'کاربر جدید';
 const form=create('div','','admin-form');
 const field=(title,tag,type,val)=>{const label=create('label',title);const input=create(tag);if(type)input.type=type;input.value=val;label.append(input);form.append(label);return input;};
 const label=field('نام کاربر','input','text',user?.label??'');label.maxLength=80;
 const identifier=field(localLogin?'شماره موبایل':'ایمیل حساب ChatGPT','input',localLogin?'tel':'email',user?accountValue(user):'');
 identifier.readOnly=!!user&&!localLogin;
 identifier.maxLength=localLogin?40:254;
 let password;
 if(localLogin){
  identifier.dir='ltr';
  identifier.autocomplete='off';
  password=field(user?'رمز عبور جدید (اختیاری)':'رمز عبور (حداقل ۱۲ کاراکتر)','input','password','');
  password.autocomplete='new-password';
  password.minLength=12;
  password.maxLength=128;
 }
 const names=field('نام‌های مجاز (هر نام در یک خط)','textarea','',(user?.names??[]).join('\n'));names.placeholder='امیر\nعلی';names.maxLength=8100;
 const switchLabel=create('label','','admin-enabled');const enabled=create('input');enabled.type='checkbox';enabled.checked=user?.enabled??true;switchLabel.append(enabled,create('span','حساب فعال باشد'));form.append(switchLabel);
 const error=create('p','','error');error.setAttribute('role','alert');form.append(error);
 const save=btn('ذخیره کاربر','primary',async()=>{
  const list=[...new Set(names.value.split(/[\n،,]/).map(x=>x.trim().normalize('NFC')).filter(Boolean))];
  const value=localLogin?phoneNumber(identifier.value):identifier.value.trim();
  if(!label.value.trim()||!value||!identifier.validity.valid||list.some(x=>x.length>80)||list.length>100){
   error.textContent=localLogin?'نام، شماره موبایل و نام‌های مجاز را بررسی کنید.':'نام، ایمیل و نام‌های مجاز را بررسی کنید.';
   return;
  }
  if(localLogin&&(!user||password.value)&&(password.value.length<12||password.value.length>128)){
   error.textContent='رمز باید بین ۱۲ تا ۱۲۸ کاراکتر باشد.';
   return;
  }
  const details={label:label.value.trim(),[accountField]:value,names:list,enabled:enabled.checked};
  if(localLogin&&user)details.id=user.id;
  if(localLogin&&password.value)details.password=password.value;
  save.disabled=true;
  try {await api('/api/admin/users',{method:'PUT',body:JSON.stringify(details)});dialog.close();await renderAdmin(adapter);}
  catch(e){error.textContent=e.message;}finally{save.disabled=false;}
 });
 $('dialog-body').replaceChildren(form);$('dialog-actions').replaceChildren(save,btn('انصراف','text',()=>dialog.close()));dialog.showModal();
}
function drawAdmin(adapter) {
 const list=$('admin-list');const rawQuery=$('admin-search').value.trim().toLowerCase();const query=localLogin?(phoneNumber(rawQuery)||latinDigits(rawQuery)):rawQuery;list.replaceChildren();
 const found=adminUsers.filter(u=>(u.label+' '+accountValue(u)+' '+u.names.join(' ')).toLowerCase().includes(query));
 if(!found.length){list.append(create('p',query?'کاربری پیدا نشد.':'هنوز کاربری تعریف نشده است.','empty'));return;}
 for(const user of found) {
  const card=create('article','','record admin-user'),head=create('div','','admin-user-head');
  head.append(create('strong',user.label),create('span',user.enabled?'فعال':'غیرفعال','badge '+(user.enabled?'confirmed':'cancelled')));
  const identifier=create('bdi',accountValue(user),'admin-user-email');
  const status=create('p',user.registered?'حساب متصل شده':'هنوز وارد نشده','muted');
  const names=create('div','','admin-user-names');
  names.append(...(user.names.length?user.names.map(n=>create('span',n,'badge')):[create('span','بدون نام مجاز','badge neutral')]));
  const actions=create('div','','actions');
  actions.append(btn('ویرایش','outline',()=>adminForm(adapter,user)),btn('خروجی سوابق','text',async()=>{
   try{const result=await api('/api/admin/export?'+accountField+'='+encodeURIComponent(accountValue(user)));download(result,'goldpayamak-user-export.json');}
   catch(e){alert(e.message);}
  }));
  card.append(head,identifier,status,names,actions);list.append(card);
 }
}
async function renderAdmin(adapter) {
 if(adapter.user.role!=='superadmin')return;
 $('admin-list').replaceChildren(create('p','در حال دریافت کاربران…','muted'));
 try {const result=await api('/api/admin/users');adminUsers=result.users;drawAdmin(adapter);}
 catch(e){$('admin-list').replaceChildren(create('p',e.message,'error'));}
}
function installAdmin(adapter) {
 $('admin-nav').hidden=adapter.user.role!=='superadmin';
 if(adapter.user.role!=='superadmin')return;
 $('admin-add').onclick=()=>adminForm(adapter);
 $('admin-search').oninput=()=>drawAdmin(adapter);
 $('admin-export-users').onclick=async()=>{try{download(await api('/api/admin/users'),'goldpayamak-accounts-export.json')}catch(e){alert(e.message)}};
 $('admin-export-self').onclick=async()=>{try{download(await api('/api/admin/export?'+accountField+'='+encodeURIComponent(accountValue(adapter.user))),'goldpayamak-admin-export.json')}catch(e){alert(e.message)}};
 // Never upload local history automatically. Offer an explicit owner-only migration.
 const local={entries:loadEntries(read(keys.entries,[])),contacts:read(keys.contacts,[]),preferences:read(keys.preferences,null)};
 const importEntries=local.entries.length>0&&adapter.data.entries.length===0;
 const importContacts=Array.isArray(local.contacts)&&local.contacts.length>0&&adapter.data.contacts.length===0;
 const canImport=importEntries||importContacts;
 const button=$('legacy-import');
 button.hidden=!canImport;
 button.onclick=async()=>{
  if(adapter.pending()||!confirm('سوابق '+localDigit(importEntries?local.entries.length:0)+' درخواست و مخاطبین قبلی این مرورگر به حساب مدیر منتقل شوند؟ اطلاعات اولیه از مرورگر حذف نمی‌شود.'))return;
  button.disabled=true;
  if(importEntries)adapter.write(keys.entries,local.entries,true);
  if(importContacts)adapter.write(keys.contacts,local.contacts,true);
  if(local.preferences&&typeof local.preferences.dark==='boolean'&&['small','normal','large'].includes(local.preferences.size)) adapter.write(keys.preferences,{...local.preferences,names:Array.isArray(local.preferences.names)?local.preferences.names:[]},true);
  if(await adapter.whenIdle())location.reload();else button.disabled=false;
 };
}
async function boot() {
 try {
  const session=await api('/api/session');
  if(!session.user || !session.data || !session.revisions) throw new Error("اطلاعات ورود دریافت نشد.");
  const adapter=accountAdapter(session);
  globalThis.gpAccount=adapter;
  $('account-label').textContent=session.user.label;
  $('account-email').textContent=accountValue(session.user);
  $('account-names').textContent=session.user.role==='superadmin'?'سوپرادمین · دسترسی کامل به مدیریت':session.user.names.length?'نام‌های مجاز: '+session.user.names.join('، '):'هنوز نام مجازی تعیین نشده است.';
  installAdmin(adapter);
  await import('./app.mjs?v=20261229-about-support');
  $('login').hidden=true;$('shell').hidden=false;
 } catch(e){console.error('Goldpayamak startup failed',e);showLogin(e.status?e.message:'بارگذاری برنامه کامل نشد. لطفاً دوباره تلاش کنید.',e.status??503);}
}
$('login-retry').onclick=()=>location.reload();
if(localLogin){
 $('login-link').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  const phone=phoneNumber($('local-phone').value);
  if(!phone){$('login-message').textContent='شماره موبایل معتبر وارد کنید.';return;}
  button.disabled=true;
  try{
   await api('/api/auth/login',{method:'POST',body:JSON.stringify({phone,password:$('local-password').value})});
   location.reload();
  }catch(error){$('login-message').textContent=error.message;}
  finally{button.disabled=false;$('local-password').value='';}
 });
 for(const id of ['logout','switch-account'])$(id).addEventListener('click',async event=>{
  event.preventDefault();
  if(globalThis.gpAccount?.pending())return;
  try{await api('/api/auth/logout',{method:'POST',body:'{}'});location.replace('/login');}
  catch(error){alert(error.message);}
 });
}
await boot();
