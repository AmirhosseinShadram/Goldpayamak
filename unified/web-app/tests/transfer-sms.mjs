import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {smsUrl,isSmsRecipient} from '../web/messages.mjs';
import {statusLabel,lastVersion} from '../web/store.mjs';

const source=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8');
const functionSource=(name,next)=>source.slice(source.indexOf('function '+name+'('),source.indexOf('function '+next+'('));
const functions=functionSource('messageLink','setMessageStatus')+functionSource('openSavedMessage','partyLabel')+
 functionSource('partyLabel','statusDialog')+functionSource('statusDialog','personRows')+functionSource('personRows','requestCard');
const makeNode=(tag,text='',cls='')=>{
 const node={tag,textContent:text,className:cls,children:[],attributes:{},dataset:{},listeners:{},
  append(...children){this.children.push(...children)},
  setAttribute(key,value){this.attributes[key]=value},
  querySelectorAll(selector){if(selector==="[data-choice]")return this.children.filter(n=>Object.hasOwn(n.dataset,"choice"));return [];},
  addEventListener(type,listener){this.listeners[type]=listener}};
 node.classList={add(...classes){node.className+=' '+classes.join(' ')}};
 return node;
};
const native={available:false},updates=[];
let pending=false,nativeSending=false,dialogView,allowOverride=true,confirmCount=0;
const context={el:makeNode,button:(text,cls,click)=>{const n=makeNode('button',text,'button '+cls);n.listeners.click=click;return n;},
 native,account:{pending:()=>pending},appleMobile:false,navigator:{userAgent:'Android'},
 lastVersion,statusLabel,smsUrl,isSmsRecipient,localDigits:String,displayPhone:phone=>makeNode('bdi',phone),
 setMessageStatus:(...args)=>{updates.push(args);return true;},notify:()=>{},setTimeout:()=>{},renderDetail:()=>{},sendNative:()=>{},
 openDialog:(title,body,actions)=>{dialogView={title,body,actions}},closeButton:text=>makeNode("button",text),
 dialog:{close(){}},get:()=>makeNode("div"),confirm:()=>{confirmCount++;return allowOverride;}};
Object.defineProperty(context,'nativeSending',{get:()=>nativeSending});
runInNewContext(functions,context);
const linkNodes=(node)=>[...((node.tag==='a')?[node]:[]),...node.children.flatMap(linkNodes)];
const named=(node,cls)=>[...(node.className?.split(' ').includes(cls)?[node]:[]),...node.children.flatMap(child=>named(child,cls))];
const mk=(id,kind='original')=>({id,kind,messages:[
 {name:'A',phone:'09120000000',body:'test A',reply:'confirmed'},
 {name:'self',phone:'09120000009',body:'self'},
 {name:'B',phone:'09120000001',body:'test B',reply:'disputed',status:'queued'}]});
const entry={...mk('original'),mode:'transfer',revisions:[mk('correction','correction'),mk('cancel','cancel')]};
for(const version of [entry,...entry.revisions]){
 for(const isNative of [false,true]){
  native.available=isNative;
  const rows=context.personRows(entry,version);
  assert.equal(rows.children.length,2);
  assert.equal(linkNodes(rows).length,isNative?0:1,'native and queued recipients cannot open SMS');
  assert.equal(named(rows,'sms-open-control').length,isNative?0:1);
  assert.equal(named(rows,'recipient-message-tools').length,0);
  assert.equal(named(rows,'status-control').length,2);
  if(!isNative){assert.equal(linkNodes(rows)[0].href,smsUrl(version.messages[0].phone,version.messages[0].body,'Android'));
  assert.equal(linkNodes(rows)[0].textContent,'باز کردن پیامک');}
  assert.equal(named(rows,'reply-control').length,0);
  assert.equal(linkNodes(context.personRows(entry,version,true)).length,0,'report is read-only');
 }
}
native.available=false;
const first=linkNodes(context.personRows(entry,entry))[0];
let prevented=false;
const click=()=>{prevented=false;first.listeners.click({preventDefault(){prevented=true;}})};
click();assert.equal(prevented,false);assert.equal(updates.at(-1)[3].status,'opened');
pending=true;click();assert.equal(prevented,true);pending=false;
nativeSending=true;click();assert.equal(prevented,true);nativeSending=false;
entry.messages[0].status='delivered';const count=updates.length;click();assert.equal(prevented,false);assert.equal(updates.length,count,'delivered status must not be overwritten');
entry.messages[0].status='sending';click();assert.equal(prevented,true);assert.equal(updates.length,count);
const goldVersion=(id,kind,status)=>({id,kind,messages:[{name:'Gold',phone:'09120000002',body:'gold '+kind,status}]});
const gold={...goldVersion('gold','original','opened'),mode:'gold',revisions:[goldVersion('gold-correction','correction','delivered'),goldVersion('gold-cancel','cancel',null)]};
for(const version of [gold,...gold.revisions]){
 for(const isNative of [false,true]){
  native.available=isNative;
  const rows=context.personRows(gold,version);
  assert.equal(rows.children.length,1);
  const actions=named(rows,'person-actions')[0];
  assert.equal(actions.children[0].className.includes(isNative?'status-control':'sms-open-control'),true);
  assert.equal(named(rows,'status-control').length,1);
  assert.equal(named(rows,'recipient-message-tools').length,0);
  assert.equal(linkNodes(rows).length,isNative?0:1);
  if(!isNative){assert.equal(linkNodes(rows)[0].href,smsUrl(version.messages[0].phone,version.messages[0].body,'Android'));
  assert.equal(linkNodes(rows)[0].textContent,'باز کردن پیامک');}
  assert.equal(actions.children.filter(x=>x.textContent==='ارسال پیامک').length,isNative&&version===lastVersion(gold)?1:0);
  assert.equal(linkNodes(context.personRows(gold,version,true)).length,0);
  for(const status of ['queued','sending']){
   const previous=version.messages[0].status;
   version.messages[0].status=status;
   assert.equal(linkNodes(context.personRows(gold,version)).length,0);
   version.messages[0].status=previous;
  }
 }
}
native.available=false;
const goldLink=linkNodes(context.personRows(gold,gold))[0];
goldLink.listeners.click({preventDefault(){assert.fail('gold link should open');}});
assert.equal(updates.at(-1)[0],gold.id);
assert.equal(updates.at(-1)[3].status,'opened');
native.expected=true;assert.equal(linkNodes(context.personRows(gold,gold)).length,0,'native shell before bridge connection cannot open composer');native.expected=false;
assert.equal(context.openSavedMessage(entry,entry,1),false,'own party cannot open composer even if historical phone exists');
console.log('PASS: transfer and gold inline recipient rows, SMS URL, original/correction/cancellation, native mode, queued protection, delivery preservation and read-only report.');

for(const mode of ['gold','transfer']){
 for(const initial of [null,'sent','delivered','failed','opened','queued','sending']){
  const m={name:'Test',phone:'09120000000',body:'test',status:initial};
  const v={id:'manual-status',messages:[m]}, e={...v,mode,revisions:[]};
  context.statusDialog(e,v,0);
  const choices=dialogView.body[3].children,save=dialogView.actions[0];
  assert.deepEqual(Array.from(choices,c=>c.children[1].textContent),['ارسال شد','ارسال ناموفق','آماده ارسال']);
  assert.deepEqual(Array.from(choices,c=>c.dataset.choice),['sent','failed','']);
  assert.ok(choices[0].className.includes('confirmed'));
  assert.ok(choices[1].className.includes('cancelled'));
  assert.ok(choices[2].className.includes('neutral'));
  assert.equal(save.disabled,true);
  const selected=choices.filter(c=>c.attributes['aria-pressed']==='true');
  assert.equal(selected.length,[null,'sent','delivered','failed'].includes(initial)?1:0);
  if(initial==='delivered'){
   assert.equal(selected[0].dataset.choice,'sent');
   choices[0].listeners.click();
   assert.equal(save.disabled,true,'do not downgrade a verified delivery');
  }
  const next=initial==='failed'?choices[2]:choices[1];
  next.listeners.click();assert.equal(save.disabled,false);
  const n=updates.length;
  if(['queued','sending'].includes(initial)){
   allowOverride=false;const c=confirmCount;save.listeners.click();
   assert.equal(updates.length,n);assert.equal(confirmCount,c+1);
   allowOverride=true;
  }
  save.listeners.click();assert.equal(updates.length,n+1);
  assert.equal(updates.at(-1)[3].status,initial==='failed'?null:'failed');
 }
}
for(const [status,tone] of [['sent','confirmed'],['delivered','confirmed'],['failed','cancelled'],[null,'neutral'],['opened','pending-status']]){
 const v={id:'color',messages:[{name:'A',phone:'09120000000',body:'a',status}]};
 const e={...v,mode:'gold',revisions:[]};
 assert.equal(context.deliveryTone(v.messages[0]),tone);
 assert.ok(named(context.personRows(e,v),'status-control')[0].className.split(' ').includes(tone));
}
console.log('PASS: three choices, delivery preservation, queued override confirmation, reset, and green sent status in both modes.');
