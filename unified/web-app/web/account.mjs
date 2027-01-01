import { keys, read, loadEntries } from './store.mjs';
import { native } from './native.mjs';
import { latinDigits, phoneNumber, isAppleMobile } from './messages.mjs?v=20270101-permission-first';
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
 downloadBlob(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),name);
}
function downloadBlob(blob,name){
 const url=URL.createObjectURL(blob);const a=create('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function showLogin(text,status) {
 $('shell').hidden=true;$('login').hidden=false;$('login-message').textContent=text;
 $('login-link').hidden=status!==401;
 $('switch-account').hidden=status!==403;
 $('login-retry').hidden=status===401||status===403;
 if(localLogin){
  $('register-form').hidden=true;$('register-toggle').hidden=true;
  if(status===401)void api('/api/auth/registration').then(config=>{
   if(!$('login').hidden&&!$('login-link').hidden)$('register-toggle').hidden=!config.inviteEnabled;
  }).catch(()=>{});
 }
}
function setupInstallGuide(){
 if(!isAppleMobile(navigator)||navigator.standalone===true||matchMedia('(display-mode: standalone)').matches)return;
 const guide=$('install-guide'),trigger=$('install-web-app');
 const openGuide=()=>{if(!guide.open)guide.showModal();};
 trigger.hidden=false;
 trigger.onclick=openGuide;
 const agent=navigator.userAgent;
 if(!/Safari\//.test(agent)||/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(agent))return;
 try{
  if(localStorage.getItem('gp-install-guide-seen'))return;
  localStorage.setItem('gp-install-guide-seen','1');
 }catch{
  try{
   if(sessionStorage.getItem('gp-install-guide-seen'))return;
   sessionStorage.setItem('gp-install-guide-seen','1');
  }catch{return;}
 }
 openGuide();
}
const namesChanged=(a,b)=>JSON.stringify(a.names)!==JSON.stringify(b.names);
function accountAdapter(session) {
 const {user,data,revisions}=session;
 const expired=()=>user.subscription?.kind==='trial'&&(!user.subscription.active||user.subscription.expiresAt<=Date.now());
 const updateTrial=()=>{
  const banner=$('trial-banner');
  if(user.subscription?.kind!=='trial')return;
  banner.hidden=false;
  banner.textContent=expired()?'دوره آزمایشی پایان یافته است؛ مشاهده سوابق و گزارش‌ها همچنان امکان‌پذیر است.':
   'دوره آزمایشی · '+localDigit(Math.max(1,Math.ceil((user.subscription.expiresAt-Date.now())/86400000)))+' روز باقی‌مانده';
 };
 updateTrial();setInterval(updateTrial,30000);
 const queue=[];let busy=false,failed=null,waiters=[],external=false;
 function drawSync() {
  const banner=$('sync-banner');
  banner.hidden=!queue.length&&!busy&&!failed;
  banner.classList.toggle('failed',!!failed);
  $('sync-message').textContent=failed?failed.message+' داده‌های ذخیره‌نشده را می‌توانید خروجی بگیرید.':'در حال ذخیره در حساب…';
  $('sync-retry').hidden=!failed||[400,401,402,403,409,413].includes(failed.status);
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
  window.dispatchEvent(new Event('gp-sync-settled'));
 }
 const adapter={user,data,subscriptionExpired:expired,
  write(key,value,legacy=false) {
   const bucket=accountKeys[key];if(!bucket||failed||external) return false;
   if(expired()&&bucket!=='preferences'){alert("دوره آزمایشی پایان یافته است.");return false;}
   const snapshot=JSON.parse(JSON.stringify(value));
   data[bucket]=snapshot;queue.push({bucket,value:snapshot,legacy});drawSync();void drain();return true;
  },
  pending(){return external||busy||queue.length>0||!!failed;},
  syncFailed(){return !!failed;},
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
   if(fresh.user.subscription){user.subscription=fresh.user.subscription;updateTrial();}
   if(fresh.user.id!==user.id||namesChanged(fresh.user,user)) {location.reload();return;}
   if(fresh.revisions.entries>revisions.entries){data.entries=fresh.data.entries;revisions.entries=fresh.revisions.entries;window.dispatchEvent(new CustomEvent('gp-entries',{detail:data.entries}));}
  }catch(error){if([401,403].includes(error.status))showLogin(error.message,error.status);}
 },15000);
 document.addEventListener('visibilitychange',async()=>{
  if(document.visibilityState!=='visible'||Date.now()-lastCheck<15000||adapter.pending())return;
  lastCheck=Date.now();
  try {
   const fresh=await api('/api/session');
   if(fresh.user.id!==user.id){location.reload();return;}
   if(fresh.user.subscription){user.subscription=fresh.user.subscription;updateTrial();}
   if(namesChanged(fresh.user,user)||Object.keys(revisions).some(k=>fresh.revisions[k]!==revisions[k])) location.reload();
  } catch(error){if([401,403].includes(error.status))showLogin(error.message,error.status);}
 });
 return adapter;
}
let adminUsers=[];
let adminRequest=0;
let adminListRendered=false;
const adminPresenceViews=new Map();

function fitAdminEditor(dialog,body){
 const viewport=window.visualViewport,events=new AbortController();
 const options={signal:events.signal};
 let frame=0,reveal=false;
 function update(){
  frame=0;
  dialog.style.setProperty('--admin-view-top',(viewport?.offsetTop??0)+'px');
  dialog.style.setProperty('--admin-view-height',(viewport?.height??window.innerHeight)+'px');
  if(!reveal)return;
  reveal=false;
  const focused=document.activeElement;
  if(!body.contains(focused))return;
  const control=focused.getBoundingClientRect(),area=body.getBoundingClientRect();
  if(control.top<area.top+8)body.scrollTop+=control.top-area.top-8;
  else if(control.bottom>area.bottom-8)body.scrollTop+=control.bottom-area.bottom+8;
 }
 function schedule(keepFocusVisible=false){
  reveal||=keepFocusVisible;
  if(!frame)frame=requestAnimationFrame(update);
 }
 body.addEventListener('focusin',()=>schedule(true),options);
 window.addEventListener('resize',()=>schedule(true),options);
 viewport?.addEventListener('resize',()=>schedule(true),options);
 viewport?.addEventListener('scroll',()=>schedule(),options);
 dialog.addEventListener('close',()=>{
  events.abort();cancelAnimationFrame(frame);
  if(!dialog.open){
   dialog.style.removeProperty('--admin-view-top');dialog.style.removeProperty('--admin-view-height');
  }
 },{once:true});
 reveal=true;update();
 return ()=>schedule(true);
}

function localAdminForm(adapter,user){
 const dialog=$('dialog');
 if(dialog.open)dialog.close();
 dialog.className='admin-editor';
 $('dialog-title').textContent=user?'ویرایش کاربر':'افزودن کاربر';
 const form=create('form','','admin-form');
 form.id='admin-member-form';form.noValidate=true;
 const account=create('fieldset','','admin-fieldset');
 account.append(create('legend','اطلاعات حساب'));
 const field=(title,key,type,value='')=>{
  const wrapper=create('div','','admin-input-field'),label=create('label',title),input=create('input'),message=create('span','','error');
  input.type=type;input.value=value;input.id='admin-member-'+key;
  label.htmlFor=input.id;
  message.id=input.id+'-error';message.hidden=true;message.setAttribute('aria-live','polite');
  input.setAttribute('aria-describedby',message.id);
  const setError=text=>{
   message.hidden=!text;message.textContent=text;
   if(text)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');
   return !text;
  };
  input.addEventListener('input',()=>setError(''));
  wrapper.append(label,input,message);account.append(wrapper);
  return {input,setError};
 };
 const label=field('نام نمایشی کاربر','label','text',user?.label??'');
 label.input.maxLength=80;
 const phone=field('شماره موبایل','phone','tel',user?.phone??'');
 phone.input.dir='ltr';phone.input.autocomplete='off';phone.input.maxLength=40;phone.input.placeholder='09123456789';
 const password=field(user?'رمز عبور جدید (اختیاری)':'رمز عبور','password','password');
 password.input.autocomplete='new-password';password.input.maxLength=128;
 password.input.autocapitalize='off';password.input.spellcheck=false;
 const passwordRow=create('div','','admin-password-row');
 const togglePassword=btn('نمایش رمز','outline',()=>{
  const start=password.input.selectionStart,end=password.input.selectionEnd;
  const show=password.input.type==='password';
  password.input.type=show?'text':'password';
  password.input.setSelectionRange(start,end);
  togglePassword.textContent=show?'پنهان کردن رمز':'نمایش رمز';
 });
 togglePassword.setAttribute('aria-controls',password.input.id);
 togglePassword.addEventListener('pointerdown',event=>{
  if(document.activeElement===password.input)event.preventDefault();
 });
 password.input.replaceWith(passwordRow);
 passwordRow.append(password.input,togglePassword);
 const hint=create('span','۱۲ تا ۱۲۸ کاراکتر','muted');
 hint.id='admin-password-hint';passwordRow.parentNode.append(hint);
 password.input.setAttribute('aria-describedby',password.input.getAttribute('aria-describedby')+' '+hint.id);

 const access=create('fieldset','','admin-fieldset');
 access.append(create('legend','نام‌های مجاز کاربر (طرف ۲)'));
 const instructions=create('p','هر نام را با Enter اضافه کنید. می‌توانید چند نام را در خط‌های جدا بچسبانید.','muted');
 instructions.id='admin-names-help';
 const row=create('div','','admin-name-entry'),input=create('input');
 input.type='text';input.placeholder='مثلاً امیر رضایی';input.maxLength=8100;input.autocomplete='off';
 input.setAttribute('aria-label','نام مجاز طرف ۲');
 input.setAttribute('aria-describedby','admin-names-help admin-names-error');
 const list=create('ul','','admin-name-list');
 list.setAttribute('aria-label','فهرست نام‌های مجاز');
 const names=[...(user?.names??[])];
 const namesError=create('p','','error');
 namesError.id='admin-names-error';namesError.hidden=true;namesError.setAttribute('aria-live','polite');
 function setNamesError(message=''){
  namesError.textContent=message;namesError.hidden=!message;
  if(message)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');
 }
 function drawNames(){
  list.replaceChildren(...names.map((name,index)=>{
   const item=create('li','', 'admin-name-chip');
   const remove=btn('×','text',()=>{
    names.splice(index,1);drawNames();setNamesError();input.focus();
   });
   remove.setAttribute('aria-label','حذف نام '+name);
   item.append(create('span',name),remove);
   return item;
  }));
  list.hidden=!names.length;
 }
 function addNames(value){
  const additions=value.split(/[\r\n،,]+/).map(n=>n.trim().normalize('NFC')).filter(Boolean);
  const combined=[...new Set([...names,...additions])];
  if(combined.length>100||additions.some(n=>n.length>80)){
   setNamesError('تا ۱۰۰ نام ثبت کنید. هر نام حداکثر ۸۰ کاراکتر باشد.');
   input.focus();return false;
  }
  names.splice(0,names.length,...combined);
  input.value='';setNamesError();drawNames();return true;
 }
 input.addEventListener('input',()=>setNamesError());
 input.addEventListener('keydown',event=>{
  if(event.key!=='Enter'||event.isComposing)return;
  event.preventDefault();addNames(input.value);
 });
 input.addEventListener('paste',event=>{
  const pasted=event.clipboardData?.getData('text');
  if(!pasted||!/[\r\n،,]/.test(pasted))return;
  event.preventDefault();
  addNames([input.value,pasted].filter(Boolean).join('\n'));
 });
 row.append(input,btn('افزودن نام','outline',()=>{if(addNames(input.value))input.focus();}));
 access.append(instructions,row,list,namesError);drawNames();

 const state=create('label','','admin-account-state');
 const enabled=create('input'),stateText=create('span');
 enabled.type='checkbox';enabled.className='switch';enabled.checked=user?.enabled??true;
 enabled.setAttribute('aria-label','فعال بودن حساب');
 const showState=()=>{stateText.textContent=enabled.checked?'حساب فعال':'حساب غیرفعال';};
 enabled.onchange=showState;showState();
 state.append(stateText,enabled);
 const error=create('p','','error');
 error.setAttribute('role','alert');error.tabIndex=-1;
 form.append(account,access,state,error);
 const save=create('button','ذخیره کاربر','button primary');
 save.type='submit';save.setAttribute('form',form.id);
 const cancel=btn('انصراف','outline',()=>dialog.close());
 const progress=create('p','','admin-editor-progress');
 progress.setAttribute('role','status');
 const feedback=$('admin-save-feedback');
 feedback.textContent='';
 let saving=false;
 function setSaving(active){
  saving=active;save.disabled=active;cancel.disabled=active;
  account.disabled=active;access.disabled=active;enabled.disabled=active;
  form.setAttribute('aria-busy',String(active));
  save.textContent=active?'در حال ذخیره…':'ذخیره کاربر';
  progress.textContent=active?'در حال ذخیره اطلاعات کاربر':'';
 }
 const dialogEvents=new AbortController();
 dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();},{signal:dialogEvents.signal});
 dialog.addEventListener('close',()=>dialogEvents.abort(),{once:true});
 let revealFocus;
 form.onsubmit=async event=>{
  event.preventDefault();
  if(saving)return;
  error.textContent='';
  const display=label.input.value.trim(),mobile=phoneNumber(phone.input.value),secret=password.input.value;
  const validLabel=label.setError(display?'':'نام نمایشی را وارد کنید.');
  const validPhone=phone.setError(mobile?'':'شماره موبایل معتبر وارد کنید.');
  const validPassword=password.setError((!user||secret)&&(secret.length<12||secret.length>128)?'رمز باید ۱۲ تا ۱۲۸ کاراکتر باشد.':'');
  if(!validLabel||!validPhone||!validPassword){
   form.querySelector('[aria-invalid="true"]')?.focus();revealFocus();return;
  }
  if(!addNames(input.value))return;
  const details={label:display,phone:mobile,names,enabled:enabled.checked};
  if(user)details.id=user.id;
  if(secret)details.password=secret;
  setSaving(true);
  try{await api('/api/admin/users',{method:'PUT',body:JSON.stringify(details)});}
  catch(failure){
   setSaving(false);
   if(failure.status===409){phone.setError(failure.message);phone.input.focus();}
   else{error.textContent=failure.message;error.focus();}
   revealFocus();return;
  }
  dialog.close();setSaving(false);
  feedback.textContent=user?'تغییرات کاربر ذخیره شد.':'کاربر اضافه شد.';
  await renderAdmin(adapter);
  if(document.activeElement===document.body&&!dialog.open)$('admin-add').focus();
 };
 const body=$('dialog-body');
 body.replaceChildren(form);
 $('dialog-actions').replaceChildren(save,cancel,progress);
 dialog.showModal();
 revealFocus=fitAdminEditor(dialog,body);
}

function adminForm(adapter,user=null) {
 if(localLogin){localAdminForm(adapter,user);return;}
 const dialog=$('dialog');if(dialog.open)dialog.close();dialog.className='';
 $('dialog-title').textContent=user?'ویرایش کاربر':'کاربر جدید';
 const form=create('div','','admin-form');
 const field=(title,tag,type,val)=>{const label=create('label',title);const input=create(tag);if(type)input.type=type;input.value=val;label.append(input);form.append(label);return input;};
 const label=field('نام کاربر','input','text',user?.label??'');label.maxLength=80;
 const identifier=field('ایمیل حساب ChatGPT','input','email',user?.email??'');
 identifier.readOnly=!!user;
 identifier.maxLength=254;
 const names=field('نام‌های مجاز (هر نام در یک خط)','textarea','',(user?.names??[]).join('\n'));
 names.placeholder='هر نام در یک خط';names.maxLength=8100;
 const switchLabel=create('label','','admin-enabled');const enabled=create('input');enabled.type='checkbox';enabled.checked=user?.enabled??true;switchLabel.append(enabled,create('span','حساب فعال باشد'));form.append(switchLabel);
 const error=create('p','','error');error.setAttribute('role','alert');form.append(error);
 const save=btn('ذخیره کاربر','primary',async()=>{
  const normalizeList=field=>[...new Set(field.value.split(/[\n،,]/).map(x=>x.trim().normalize('NFC')).filter(Boolean))];
  const list=normalizeList(names),value=identifier.value.trim();
  if(!label.value.trim()||!value||!identifier.validity.valid||list.length>100||list.some(name=>name.length>80)){
   error.textContent='نام، ایمیل و نام‌های مجاز را بررسی کنید.';
   return;
  }
  const details={label:label.value.trim(),email:value,names:list,enabled:enabled.checked};
  save.disabled=true;
  try {await api('/api/admin/users',{method:'PUT',body:JSON.stringify(details)});dialog.close();await renderAdmin(adapter);}
  catch(e){error.textContent=e.message;}finally{save.disabled=false;}
 });
 $('dialog-body').replaceChildren(form);$('dialog-actions').replaceChildren(save,btn('انصراف','text',()=>dialog.close()));dialog.showModal();
}
function updateAdminPresence(user){
 const view=adminPresenceViews.get(user.id);
 if(!view)return;
 const {badge,time}=view;
 const online=user.online===true,text=online?'آنلاین':'آفلاین';
 if(badge.textContent!==text){
  badge.textContent=text;
  badge.className='badge '+(online?'confirmed':'neutral');
 }
 const showTime=!online&&Number.isFinite(user.lastSeenAt)&&user.lastSeenAt>0;
 if(time.hidden===showTime)time.hidden=!showTime;
 if(showTime){
  const date=new Date(user.lastSeenAt),iso=date.toISOString();
  if(time.dateTime!==iso){
   time.dateTime=iso;
   time.textContent='آخرین فعالیت: '+date.toLocaleString('fa-IR');
  }
 }
}

function adminNameSummary(names){
 const text=names.join('، ');
 if(names.length<=2&&text.length<=34)return create('p','نام‌های طرف ۲: '+(text||'تعیین نشده'));
 const details=create('details','','admin-name-details');
 const summary=create('summary');
 const preview=create('span','نام‌های طرف ۲: '+names.slice(0,2).join('، '),'admin-name-preview');
 const collapsed=names.length>2?'و '+localDigit(names.length-2)+' نام دیگر':'نمایش کامل';
 const action=create('span',collapsed,'admin-name-toggle');
 summary.append(preview,action);
 details.addEventListener('toggle',()=>{action.textContent=details.open?'جمع کردن':collapsed;});
 const full=create('ul','','admin-name-full');
 full.setAttribute('aria-label','همه نام‌های مجاز طرف ۲');
 full.append(...names.map(name=>create('li',name,'badge neutral')));
 details.append(summary,full);
 return details;
}

function drawAdmin(adapter) {
 const list=$('admin-list');const rawQuery=$('admin-search').value.trim().toLowerCase();const query=localLogin?(phoneNumber(rawQuery)||latinDigits(rawQuery)):rawQuery;list.replaceChildren();
 adminListRendered=true;
 adminPresenceViews.clear();
 const found=adminUsers.filter(user=>[user.label,accountValue(user),...user.names].join(' ').toLowerCase().includes(query));
 if(!found.length){list.append(create('p',query?'کاربری پیدا نشد.':'هنوز کاربری تعریف نشده است.','empty'));return;}
 for(const user of found) {
  const card=create('article','','record admin-user'),head=create('div','','admin-user-head');
  head.append(create('strong',user.label),create('span',user.enabled?'فعال':'غیرفعال','badge '+(user.enabled?'confirmed':'cancelled')));
  const identifier=create('bdi',accountValue(user),'admin-user-email');
  const status=create('p',user.registered?'حساب متصل شده':'هنوز وارد نشده','muted');
  const names=create('div','','admin-user-names');
  if(localLogin){
   status.className='admin-presence';
   status.setAttribute('aria-live','off');
   const badge=create('span'),time=create('time','','muted');
   status.replaceChildren(badge,time);
   adminPresenceViews.set(user.id,{badge,time});
   updateAdminPresence(user);
   names.append(adminNameSummary(user.names));
  }else names.append(...(user.names.length?user.names.map(n=>create('span',n,'badge')):[create('span','بدون نام مجاز','badge neutral')]));
  const actions=create('div','','actions');
  actions.append(btn('ویرایش','outline',()=>adminForm(adapter,user)));
  if(localLogin){
   const remove=btn('حذف کاربر','outline danger',()=>deleteUserDialog(adapter,user));
   remove.setAttribute('aria-label','حذف کامل کاربر '+user.label);
   actions.append(remove);
  }
  if(!localLogin)actions.append(btn('خروجی سوابق','text',async()=>{
   try{const result=await api('/api/admin/export?'+accountField+'='+encodeURIComponent(accountValue(user)));download(result,'goldpayamak-user-export.json');}
   catch(e){alert(e.message);}
  }));
  card.append(head,identifier,status,names);
  if(user.subscription?.kind==='trial')card.append(create('p',user.subscription.active?
   'آزمایشی تا '+new Date(user.subscription.expiresAt).toLocaleDateString('fa-IR',{timeZone:'Asia/Tehran'}):'دوره آزمایشی پایان یافته','muted'));
  card.append(actions);list.append(card);
 }
}
async function renderAdmin(adapter,quiet=false) {
 if(adapter.user.role!=='superadmin')return;
 const request=++adminRequest;
 if(!quiet&&!adminUsers.length){
  adminListRendered=false;
  $('admin-list').replaceChildren(create('p','در حال دریافت کاربران…','muted'));
 }
 try {
  const result=await api('/api/admin/users');
  if(request!==adminRequest)return;
  const previous=adminUsers;
  adminUsers=result.users;
  if(localLogin){
   const cardData=({id,phone,label,enabled,names,subscription})=>JSON.stringify([id,phone,label,enabled,names,subscription]);
   if(!adminListRendered||previous.length!==adminUsers.length||
      adminUsers.some((user,index)=>cardData(user)!==cardData(previous[index]))){
    drawAdmin(adapter);
   }else{
    for(const [index,user] of adminUsers.entries()){
     if(user.online!==previous[index].online||user.lastSeenAt!==previous[index].lastSeenAt)updateAdminPresence(user);
    }
   }
  }else if(!quiet||JSON.stringify(previous)!==JSON.stringify(adminUsers))drawAdmin(adapter);
 }catch(e){
  if(request!==adminRequest)return;
  if(localLogin&&[401,403].includes(e.status))showLogin(e.message,e.status);
  else if(!quiet){
   adminListRendered=false;
   adminPresenceViews.clear();
   $('admin-list').replaceChildren(create('p',e.message,'error'));
  }
 }
}
function installAdmin(adapter) {
 $('admin-nav').hidden=adapter.user.role!=='superadmin';
 if(adapter.user.role!=='superadmin')return;
 $('admin-add').onclick=()=>adminForm(adapter);
 $('admin-search').oninput=()=>drawAdmin(adapter);
 if(localLogin)return;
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
async function logoutLocal(){
 if(globalThis.gpAccount?.pending())return;
 try{await api('/api/auth/logout',{method:'POST',body:'{}'});location.replace('/login');}
 catch(error){alert(error.message);}
}

function backupPasswordDialog({title,action,warning,run,danger=false,confirmationText="جایگزینی داده‌های جاری را تأیید می‌کنم.",busyText}){
 const dialog=$('dialog'),label=create('label','رمز عبور سوپرادمین'),password=create('input');
 password.type='password';password.autocomplete='current-password';password.required=true;password.maxLength=128;
 label.append(password);
 const error=create('p','','error');error.setAttribute('role','alert');
 const form=create('form','','admin-form');
 dialog.className='admin-editor vps-backup-dialog';
 form.id='backup-password-form';
 const confirmation=create('input');
 if(warning){
  const checked=create('label','','backup-confirm');
  confirmation.type='checkbox';confirmation.required=true;
  checked.append(confirmation,create('span',confirmationText));
  form.append(create('p',warning,'backup-warning'),checked);
 }
 form.append(label,error);
 const save=create('button',action,danger?'button danger solid':'button primary');
 save.type='submit';save.setAttribute('form',form.id);
 const cancel=btn('انصراف','outline',()=>dialog.close());
 const events=new AbortController();
 dialog.addEventListener('cancel',event=>{if(save.disabled)event.preventDefault();},{signal:events.signal});
 dialog.addEventListener('close',()=>events.abort(),{once:true});
 form.onsubmit=async event=>{
  event.preventDefault();
  if(save.disabled)return;
  save.disabled=true;cancel.disabled=true;error.textContent='';
  save.textContent=busyText??(warning?'در حال بازیابی…':'در حال آماده‌سازی…');
  try{
   await run(password.value,confirmation.checked);
   dialog.close();
  }catch(failure){error.textContent=failure.message;}
  finally{password.value='';save.disabled=false;cancel.disabled=false;save.textContent=action;}
 };
 $('dialog-title').textContent=title;
 const body=$('dialog-body');
 body.replaceChildren(form);
 $('dialog-actions').replaceChildren(save,cancel);
 dialog.showModal();
 fitAdminEditor(dialog,body);
}

function deleteUserDialog(adapter,user){
 backupPasswordDialog({
  title:'حذف کامل کاربر',action:'حذف دائمی',danger:true,busyText:'در حال حذف…',
  warning:'حساب «'+user.label+'» ('+user.phone+') و همهٔ سوابق، مخاطبین و تنظیمات آن از سامانهٔ فعال حذف می‌شوند. دسترسی همهٔ نشست‌ها قطع می‌شود. این اقدام قابل بازگشت نیست مگر با بکاپ قبلی. شماره موبایل برای ساخت حساب جدید آزاد خواهد بود.',
  confirmationText:'حذف کامل حساب و سوابق این کاربر را تأیید می‌کنم.',
  async run(password,confirm){
   await api('/api/admin/users/delete',{method:'POST',body:JSON.stringify({id:user.id,phone:user.phone,password,confirm})});
   // Remove the confirmed deleted card immediately, even if reloading the list fails.
   adminUsers=adminUsers.filter(item=>item.id!==user.id);
   adminRequest++;
   drawAdmin(adapter);
   $('admin-save-feedback').textContent='حساب کاربر حذف شد و دسترسی آن قطع شد.';
   void renderAdmin(adapter,true);
  }
 });
}

function backupDownload(id){
 backupPasswordDialog({title:id?'دانلود نسخهٔ ایمنی':'بکاپ کامل اپ',action:'دانلود فایل',
  async run(password){
   const response=await fetch(id?'/api/admin/backup/recovery':'/api/admin/backup',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({password,id})});
   if(!response.ok)throw new Error((await response.json()).error);
   downloadBlob(await response.blob(),id??('goldpayamak-'+new Date().toISOString().slice(0,10)+'.sqlite'));
  }
 });
}

async function showRecoveryFiles(){
 const section=$('backup-recovery'),list=$('backup-recovery-list');
 try{
  const result=await api('/api/admin/backup/recovery');
  list.replaceChildren(...result.files.map(file=>{
   const row=create('div','','backup-recovery-row');
   const at=new Date(file.at),time=create('time',at.toLocaleString('fa-IR'));time.dateTime=at.toISOString();
   row.append(time,btn('دانلود','outline',()=>backupDownload(file.id)));
   return row;
  }));
  section.hidden=!result.files.length;
 }catch(error){
  list.replaceChildren(create('p',error.message,'error'));section.hidden=false;
 }
}

function setupBackupCenter(){
 const picker=$('backup-file'),preview=$('backup-preview'),submit=$('backup-preview-submit'),status=$('backup-preview-status');
 $('backup-download').onclick=()=>backupDownload();
 picker.onchange=()=>{preview.hidden=true;preview.replaceChildren();status.textContent='';};
 $('backup-preview-form').onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  const file=picker.files[0];
  if(!file)return;
  preview.hidden=true;preview.replaceChildren();
  if(file.size>128*1024*1024){status.textContent='حجم فایل باید حداکثر ۱۲۸ مگابایت باشد.';return;}
  status.textContent='در حال بررسی فایل…';submit.disabled=true;picker.disabled=true;
  try{
   const result=await api('/api/admin/backup/preview',{method:'POST',headers:{'Content-Type':'application/vnd.sqlite3'},body:file});
   const {users,records,contacts}=result.summary;
   const summary=create('p',localDigit(users)+' کاربر، '+localDigit(records)+' درخواست و '+localDigit(contacts)+' مخاطب');
   const name=create('bdi',file.name);
   const next=btn('ادامه به تأیید بازیابی','outline',()=>backupPasswordDialog({
    title:'تأیید نهایی بازیابی',action:'بازیابی بکاپ',
    warning:'حساب‌ها، سوابق، مخاطبین و تنظیمات با داده‌های این فایل جایگزین می‌شوند. پیش از بازیابی یک نسخهٔ ایمنی ساخته می‌شود. با رمز فعلی سوپرادمین دوباره وارد می‌شوید.',
    async run(password,confirm){
     await api('/api/admin/backup/restore',{method:'POST',body:JSON.stringify({password,confirm,id:result.id})});
     try{sessionStorage.setItem('gp-restored','1');}catch{}
     location.replace('/login');
    }
   }));
   preview.replaceChildren(name,summary,next);preview.hidden=false;
   status.textContent='فایل بررسی شد. داده‌های فعلی هنوز برقرارند.';
  }catch(error){status.textContent=error.message;}
  finally{submit.disabled=false;picker.disabled=false;}
 };
}

function setupRegistrationAdmin(){
 const panel=$('registration-admin'),form=$('registration-settings'),invite=$('registration-invite'),feedback=$('registration-feedback');
 const result=$('invite-code');
 const draw=config=>{
  $('registration-enabled').checked=config.inviteEnabled;$('registration-days').value=config.trialDays;
  invite.hidden=!config.inviteEnabled;result.hidden=true;result.value='';
 };
 panel.hidden=false;
 void api('/api/admin/registration').then(draw).catch(e=>{feedback.textContent=e.message;});
 form.onsubmit=async event=>{
  event.preventDefault();const submit=form.querySelector('button');submit.disabled=true;
  try{draw(await api('/api/admin/registration',{method:'PUT',body:JSON.stringify({inviteEnabled:$('registration-enabled').checked,trialDays:Number($('registration-days').value)})}));feedback.textContent='تنظیمات ذخیره شد.';}
  catch(e){feedback.textContent=e.message;}finally{submit.disabled=false;}
 };
 invite.onsubmit=async event=>{
  event.preventDefault();const submit=invite.querySelector('button');submit.disabled=true;result.hidden=true;result.value='';
  try{
   const {code}=await api('/api/admin/registration/invite',{method:'POST',body:JSON.stringify({phone:$('invite-phone').value})});
   result.value=code;result.hidden=false;result.focus();result.select();
   feedback.textContent='کد دعوت را فقط به صاحب همین شماره بدهید. کد یک‌بارمصرف و تا ۲۴ ساعت معتبر است.';
  }catch(e){feedback.textContent=e.message;}finally{submit.disabled=false;}
 };
}
function openLocalAdmin(user){
 const adapter={user};
 for(const page of $('main').children)page.hidden=page.id!=='admin';
 $('admin').classList.add('vps-panel');
 $('nav').hidden=true;$('header-actions').hidden=true;
 $('page-title').textContent='مدیریت کاربران';
 const controls=$('admin-export-self').parentNode;
 $('admin-backup').hidden=false;
 $('admin-logout').hidden=false;$('admin-logout').onclick=logoutLocal;
 $('app-header').append($('admin-logout'));
 controls.replaceWith($('admin-backup'));
 setupBackupCenter();
 setupRegistrationAdmin();
 $('admin-backup').onclick=()=>{
  $('admin').hidden=true;$('backup-center').hidden=false;
  $('page-title').textContent='پشتیبان‌گیری';
  $('backup-center-title').focus();
  void showRecoveryFiles();
 };
 $('backup-back').onclick=()=>{
  $('backup-center').hidden=true;$('admin').hidden=false;
  $('page-title').textContent='مدیریت کاربران';
  $('admin-backup').focus();
  void renderAdmin(adapter,true);
 };
 installAdmin(adapter);
 $('login').hidden=true;$('shell').hidden=false;
 void renderAdmin(adapter);
 setInterval(()=>{
  if(document.visibilityState==='visible'&&!$('shell').hidden&&!$('dialog').open)void renderAdmin(adapter,true);
 },20000);
}

function startPresence(){
 let pending=false;
 const mark=async()=>{
  if(pending||document.visibilityState!=='visible'||$('shell').hidden)return;
  pending=true;
  try{await api('/api/presence',{method:'POST',body:'{}'});}
  catch(error){if(error.status===401)showLogin(error.message,401);}
  finally{pending=false;}
 };
 void mark();
 setInterval(mark,30000);
 document.addEventListener('visibilitychange',mark);
}
async function boot() {
 try {
  const session=await api('/api/session');
  if(localLogin&&session.user?.role==='superadmin'){openLocalAdmin(session.user);return;}
  if(!session.user || !session.data || !session.revisions) throw new Error("اطلاعات ورود دریافت نشد.");
  const adapter=accountAdapter(session);
  globalThis.gpAccount=adapter;
  $('account-label').textContent=session.user.label;
  $('account-email').textContent=accountValue(session.user);
  installAdmin(adapter);
  await import('./app.mjs?v=20270101-trial');
  $('login').hidden=true;$('shell').hidden=false;
  if(localLogin)startPresence();
 } catch(e){console.error('Goldpayamak startup failed',e);showLogin(e.status?e.message:'بارگذاری برنامه کامل نشد. لطفاً دوباره تلاش کنید.',e.status??503);}
}
$('login-retry').onclick=()=>location.reload();
if(localLogin){
 const registration=$('register-form');
 $('register-toggle').onclick=()=>{
  $('login-link').hidden=true;$('register-toggle').hidden=true;registration.hidden=false;
  $('login-message').textContent='برای ثبت‌نام، کد دعوت مدیر و نام خودتان را وارد کنید.';
 };
 $('register-back').onclick=()=>{registration.reset();showLogin('وارد حساب خود شوید.',401);};
 registration.onsubmit=async event=>{
  event.preventDefault();const submit=registration.querySelector('button[type=submit]');submit.disabled=true;
  try{
   const phone=$('register-phone').value;
   await api('/api/auth/register',{method:'POST',body:JSON.stringify({phone,name:$('register-name').value,password:$('register-password').value,code:$('register-code').value})});
   registration.reset();showLogin('حساب آزمایشی ساخته شد. وارد شوید.',401);$('local-phone').value=phone;
  }catch(e){$('login-message').textContent=e.message;}finally{submit.disabled=false;}
 };
 const phoneInput=$('local-phone'),password=$('local-password'),toggle=$('local-password-toggle'),button=$('local-login-submit');
 toggle.onclick=()=>{
  const show=password.type==='password';
  password.type=show?'text':'password';
  toggle.textContent=show?'پنهان کردن رمز':'نمایش رمز';
 };
 toggle.addEventListener('pointerdown',event=>{if(document.activeElement===password)event.preventDefault();});
 phoneInput.addEventListener('input',()=>phoneInput.removeAttribute('aria-invalid'));
 $('login-link').addEventListener('submit',async event=>{
  event.preventDefault();
  if(button.disabled)return;
  const phone=phoneNumber(phoneInput.value);
  if(!phone){
   phoneInput.setAttribute('aria-invalid','true');phoneInput.focus();
   $('login-message').textContent='شماره موبایل معتبر وارد کنید.';return;
  }
  button.disabled=true;button.textContent='در حال ورود…';
  $('login-message').textContent='در حال بررسی حساب…';
  try{
   await api('/api/auth/login',{method:'POST',body:JSON.stringify({phone,password:password.value})});
   location.reload();
  }catch(error){
   $('login-message').textContent=error.message;
   if(error.status===401){
    password.value='';password.type='password';toggle.textContent='نمایش رمز';password.focus();
   }
  }finally{button.disabled=false;button.textContent='ورود';}
 });
 for(const id of ['logout','switch-account'])$(id).addEventListener('click',event=>{event.preventDefault();void logoutLocal();});
}
setupInstallGuide();
await boot();
if(localLogin&&!$('login-link').hidden){
 try{
  if(sessionStorage.getItem('gp-restored')==='1'){
   sessionStorage.removeItem('gp-restored');
   $('login-message').textContent='بازیابی انجام شد. با رمز فعلی سوپرادمین دوباره وارد شوید.';
  }
 }catch{}
}
