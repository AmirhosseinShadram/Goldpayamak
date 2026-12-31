import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const app=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8');
const source=app.slice(app.indexOf('function showSmsPermissionGuide('),app.indexOf('window.addEventListener("gp-native-ready"'));
function el(tag,text='',className=''){
 return {tag,textContent:text,className,children:[],append(...children){this.children.push(...children);}};
}
let opened,notices=[],calls=[],claims=0,prepareError=null,infoSupported=true,granted=false,queuedError=null,closed=0,navigations=[];
const native={available:true,async call(method,params){
 calls.push(method);
 if(method==='prepare'){
  if(prepareError)throw new Error(prepareError);
  return {token:'plan'};
 }
 if(method==='smsPermissionInfo'){if(!infoSupported)throw Error('Unsupported');return {canOpenSettings:true,granted,silentPrepare:true};}
 if(method==='enqueue'&&queuedError)throw Error(queuedError);
 return true;
}};
const context={el,native,account:{pending:()=>false,user:{id:'test'},async nativePatch(path){assert.equal(path,'/api/native-sms/claim');claims++;return {jobs:[]};}},
 notify:s=>notices.push(s),route:{page:'preview'},renderPreview(){},renderDetail(){},nativeSending:false,dialog:{close(){closed++;}},go:(page,params)=>navigations.push([page,params.id]),
 button:(label,cls,click)=>({...el('button',label,cls),click}),closeButton:text=>el('button',text),
 openDialog:(title,body,actions,variant)=>{opened={title,body,actions,variant};}};
runInNewContext(source,context);
const DENIED='اجازه ارسال پیامک داده نشد.';
await context.sendNative('e','v',[0]);
await Promise.resolve();
assert.equal(claims,0,'no server claim after denied device permission');
assert.deepEqual(calls,['smsPermissionInfo'],'missing permission must never invoke prepare');
assert.equal(opened.variant,'sms-permission-guide');
assert.equal(opened.body.length,5);
assert.equal(opened.actions[0].hidden,false);
await opened.actions[0].click();
assert.equal(calls.at(-1),'openSmsSettings');
await opened.actions[1].click();
assert.equal(closed,1);assert.deepEqual(navigations,[['detail','e']]);
assert.ok(opened.body.slice(1).flatMap(x=>x.children).filter(x=>x.tag==='details').length===3);
infoSupported=false;calls=[];opened=null;
await context.sendNative('e','v',[0]);await Promise.resolve();
assert.equal(opened.actions[0].hidden,true,'old APK offers manual guide only');
assert.equal(claims,0);assert.deepEqual(calls,['smsPermissionInfo'],'old APK may not invoke the restricted prompt');
infoSupported=true;granted=true;
prepareError=DENIED;opened=null;calls=[];
await context.sendNative('e','v',[0]);
assert.equal(opened.variant,'sms-permission-guide');assert.equal(claims,0);assert.deepEqual(calls,['smsPermissionInfo','prepare']);
prepareError='سیم‌کارت پیدا نشد.';opened=null;
await context.sendNative('e','v',[0]);
assert.equal(opened,null);assert.equal(notices.at(-1),prepareError);
prepareError=null;queuedError=null;calls=[];
await context.sendNative('e','v',[0]);
assert.equal(claims,1);assert.deepEqual(calls,['smsPermissionInfo','prepare','enqueue']);
queuedError=DENIED;opened=null;
await context.sendNative('e','v',[0]);
assert.equal(opened,null,'a claimed enqueue failure never offers a permission retry');
assert.match(notices.at(-1),/وضعیت صف نامشخص/);
const java=readFileSync(new URL('../../android/app/src/main/java/ir/goldpayamak/unified/MainActivity.java',import.meta.url),'utf8');
assert.match(java,/case "openSmsSettings":[\s\S]*?Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.fromParts\("package",getPackageName\(\),null\)/);
assert.match(java,/case "smsPermissionInfo":/);
assert.doesNotMatch(java,/requestPermissions\s*\(/,'native SMS never requests a runtime prompt');
assert.match(java,/case "prepare":[\s\S]*?checkSelfPermission\(Manifest.permission.SEND_SMS\)[\s\S]*?else chooseSim/);
console.log('PASS: denied permission guide, legacy APK compatibility, package-specific settings, no claim before permission and no automatic resend.');
