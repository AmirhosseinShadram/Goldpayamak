import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {isSmsRecipient} from '../web/messages.mjs';
const read=p=>readFileSync(new URL('../web/'+p,import.meta.url),'utf8');
const app=read('app.mjs'),css=read('style.css');
const source=app.slice(app.indexOf('function printReport('),app.indexOf('get("back").addEventListener'));
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function el(tag,text='',className=''){
 const node={tag,textContent:text,className,attributes:{},children:[],hidden:false,
  append(...children){this.children.push(...children);},
  setAttribute(k,v){this.attributes[k]=v;},
  replaceChildren(...children){this.children=children;},
  get childElementCount(){return this.children.length;},
  get innerHTML(){return this.children.map(c=>c.outerHTML).join('');},
  get outerHTML(){const attrs={...this.attributes,...(this.className?{class:this.className}:{})};return '<'+this.tag+Object.entries(attrs).map(([k,v])=>' '+k+'="'+escape(v)+'"').join('')+'>'+escape(this.textContent)+this.innerHTML+'</'+this.tag+'>';},
  createTHead(){const n=el('thead');this.append(n);return n;},
  createTBody(){const n=el('tbody');this.append(n);return n;},
  insertRow(){const n=el('tr');this.append(n);return n;},
  insertCell(){const n=el('td');this.append(n);return n;}
 };
 return node;
}
const node=el('div');node.hidden=true;
const native={available:false,call(method,payload){this.payload=payload;this.method=method;return Promise.resolve();}};
let entries=[],mode='transfer',afterPrint,webPrints=0;
const doc={title:'Goldpayamak'};
const context={el,native,isSmsRecipient,document:doc,window:{addEventListener(type,fn){assert.equal(type,'afterprint');afterPrint=fn;},print(){webPrints++;}},
 get:id=>{assert.equal(id,'print');return node;},selectedReport:()=>({from:'1405/10/01',to:'1405/10/10',matches:entries}),
 reportMode:'transfer',localDigits:String,versions:e=>[e,...e.revisions],versionTitle:(v,i)=>i?'revision '+i:'original',
 dateLabel:String,entryState:()=>['active'],entryText:v=>v.text,displayPhone:p=>el('bdi',p),statusLabel:m=>m.status,
 notify:()=>assert.fail('unexpected notification')};
Object.defineProperty(context,'reportMode',{get:()=>mode});
runInNewContext(source,context);
const message=(phone,status)=>({name:'test <&>',phone,status});
const version=(id,count)=>({id,at:123,text:'text '+id,messages:Array.from({length:count},(_,i)=>message('0912000000'+i,i?'ready':'sent'))});
const request=(id,count,revisions)=>{const mode=id.startsWith('g')?'gold':'transfer';const make=id=>{const v=version(id,count);if(mode==='transfer')v.messages.splice(1,0,message('09120000999','self'));return v;};return {...make(id),mode,revisions:Array.from({length:revisions},(_,i)=>make(id+'-'+i))};};
const together=n=>{assert.match(n.attributes.style,/page-break-inside: avoid;/);assert.match(n.attributes.style,/break-inside: avoid;/);};
const next=n=>{assert.match(n.attributes.style,/page-break-after: avoid;/);assert.match(n.attributes.style,/break-after: avoid;/);};
for(const scenario of [
 {mode:'transfer',entries:[request('t1',2,1),request('t2',2,0)]},
 {mode:'transfer',entries:[request('long',9,12),request('next',2,0)]},
 {mode:'gold',entries:[request('g1',1,2),request('g2',1,0)]}
]){
 mode=scenario.mode;entries=scenario.entries;
 for(const isNative of [false,true]){
  native.available=isNative;
  const prints=webPrints;
  context.printReport();
  assert.equal(node.children.length,entries.length+1);
  together(node.children[0]);next(node.children[0]);
  node.children.slice(1).forEach((group,i)=>{
   assert.equal(group.className,'print-request');together(group);
   const versions=context.versions(entries[i]);
   assert.equal(group.children.length,versions.length,'never omit revisions');
   group.children.forEach((block,j)=>{
    assert.equal(block.className,'print-entry');together(block);
    const [heading,text,table]=block.children;
    together(heading);next(heading);next(text);together(table);
    assert.equal(text.textContent,versions[j].text);
    const [thead,tbody]=table.children;
    assert.match(thead.attributes.style,/display: table-header-group;/);together(thead);next(thead);
    together(thead.children[0]);next(thead.children[0]);
    assert.equal(thead.children[0].children.length,3);
    assert.equal(tbody.children.length,versions[j].messages.filter((m,index)=>isSmsRecipient(entries[i].mode,m,index)).length);
    for(const row of tbody.children)together(row);
   });
  });
  if(isNative){
   assert.equal(native.method,'print');
   assert.equal(native.payload.html,node.innerHTML,'same protected markup for existing Android bridge');
   assert.ok(native.payload.html.includes('page-break-inside: avoid;'));
   assert.equal(doc.title,'Goldpayamak');
   assert.equal(node.hidden,true);
  } else {
   assert.equal(webPrints,prints+1);
   assert.equal(node.hidden,false);
   afterPrint();assert.equal(node.hidden,true);assert.equal(doc.title,'Goldpayamak');
  }
 }
}
assert.match(css,/\.print-request, \.print-entry, \.print-entry table, [^{}]+\{\s*page-break-inside: avoid;\s*break-inside: avoid;/);
assert.match(css,/thead \{ display: table-header-group; \}/);
assert.doesNotMatch(css,/\.print-entry\s*\{[^}]*page-break-before:\s*always/);
console.log('PASS: complete report groups, individual message blocks, headings, repeatable table headers, intact rows, long history, both report modes and existing Android markup.');
