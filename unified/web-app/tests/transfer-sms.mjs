import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {smsUrl} from '../web/messages.mjs';
import {statusLabel,lastVersion} from '../web/store.mjs';

const source=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8');
const functionSource=(name,next)=>source.slice(source.indexOf('function '+name+'('),source.indexOf('function '+next+'('));
const functions=functionSource('messageLink','setMessageStatus')+functionSource('openSavedMessage','partyLabel')+
 functionSource('partyLabel','statusDialog')+functionSource('personRows','requestCard');
const makeNode=(tag,text='',cls='')=>{
 const node={tag,textContent:text,className:cls,children:[],attributes:{},dataset:{},listeners:{},
  append(...children){this.children.push(...children)},
  setAttribute(key,value){this.attributes[key]=value},
  addEventListener(type,listener){this.listeners[type]=listener}};
 node.classList={add(...classes){node.className+=' '+classes.join(' ')}};
 return node;
};
const native={available:false},updates=[];
let pending=false,nativeSending=false;
const context={el:makeNode,button:(text,cls,click)=>{const n=makeNode('button',text,'button '+cls);n.listeners.click=click;return n;},
 native,account:{pending:()=>pending},appleMobile:false,navigator:{userAgent:'Android'},
 lastVersion,statusLabel,smsUrl,localDigits:String,displayPhone:phone=>makeNode('bdi',phone),
 setMessageStatus:(...args)=>{updates.push(args);return true;},notify:()=>{},setTimeout:()=>{},renderDetail:()=>{},statusDialog:()=>{},sendNative:()=>{}};
Object.defineProperty(context,'nativeSending',{get:()=>nativeSending});
runInNewContext(functions,context);
const linkNodes=(node)=>[...((node.tag==='a')?[node]:[]),...node.children.flatMap(linkNodes)];
const named=(node,cls)=>[...(node.className?.split(' ').includes(cls)?[node]:[]),...node.children.flatMap(child=>named(child,cls))];
const mk=(id,kind='original')=>({id,kind,messages:[
 {name:'A',phone:'09120000000',body:'test A',reply:'confirmed'},
 {name:'self',phone:'',body:'self'},
 {name:'B',phone:'09120000001',body:'test B',reply:'disputed',status:'queued'}]});
const entry={...mk('original'),mode:'transfer',revisions:[mk('correction','correction'),mk('cancel','cancel')]};
for(const version of [entry,...entry.revisions]){
 for(const isNative of [false,true]){
  native.available=isNative;
  const rows=context.personRows(entry,version);
  assert.equal(rows.children.length,2);
  assert.equal(linkNodes(rows).length,1,'queued recipients cannot open SMS');
  assert.equal(named(rows,'sms-open-control').length,1);
  assert.equal(named(rows,'recipient-message-tools').length,0);
  assert.equal(named(rows,'status-control').length,2);
  assert.equal(linkNodes(rows)[0].href,smsUrl(version.messages[0].phone,version.messages[0].body,'Android'));
  assert.equal(linkNodes(rows)[0].textContent,'باز کردن پیامک');
  assert.equal(named(rows,'reply-control').length,0);
  assert.equal(linkNodes(context.personRows(entry,version,true)).length,0,'report is read-only');
 }
}
const first=linkNodes(context.personRows(entry,entry))[0];
let prevented=false;
const click=()=>{prevented=false;first.listeners.click({preventDefault(){prevented=true;}})};
click();assert.equal(prevented,false);assert.equal(updates.at(-1)[3].status,'opened');
pending=true;click();assert.equal(prevented,true);pending=false;
nativeSending=true;click();assert.equal(prevented,true);nativeSending=false;
entry.messages[0].status='delivered';const count=updates.length;click();assert.equal(prevented,false);assert.equal(updates.length,count,'delivered status must not be overwritten');
entry.messages[0].status='sending';click();assert.equal(prevented,true);assert.equal(updates.length,count);
const gold={...mk('gold'),mode:'gold',revisions:[]};
native.available=false;const goldRows=context.personRows(gold,gold);
assert.equal(named(goldRows,'sms-open-control').length,0);
assert.equal(named(goldRows,'recipient-message-tools').length,1);
native.available=true;assert.equal(linkNodes(context.personRows(gold,gold)).length,0);
console.log('PASS: transfer recipient rows, SMS URL, original/correction/cancellation, native mode, queued protection, delivery preservation, read-only report and gold.');
