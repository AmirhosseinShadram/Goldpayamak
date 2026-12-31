import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8');
const navigation=app.slice(app.indexOf('function go('),app.indexOf('function render()'));
const previewSend=app.slice(app.indexOf('function handlePreviewSend('),app.indexOf('get("save").addEventListener'));
function harness(nativeAvailable=false){
 const historyStack=[{gp:{page:'home',back:'',depth:0}}];
 let pointer=0,pop=null,rendered=[],calls=[];
 const context={
  route:{...historyStack[0].gp},draft:null,previewExit:null,retiredPreviewFlows:new Map(),formScroll:0,
  history:{
   pushState(state){historyStack.splice(pointer+1);historyStack.push(structuredClone(state));pointer++;},
   replaceState(state){historyStack[pointer]=structuredClone(state);},
   go(delta){let next=pointer+delta;assert.ok(next>=0&&next<historyStack.length,'history target must exist');pointer=next;pop=structuredClone(historyStack[pointer]);},
   back(){this.go(-1);},
  },
  window:{scrollTo(){}},render(){rendered.push(context.route.page);},
  syncPreviewMessages(){},previewRecipients(){return context.draft.messages.flatMap((m,i)=>m.phone?[i]:[]);},
  native:{available:nativeAvailable},nativeSending:false,
  account:nativeAvailable?{pending:()=>false,whenIdle:()=>Promise.resolve(true)}:null,
  storeDraft(){context.draft.saved=true;return true;},notify(){},
  sendNative(...args){calls.push(args);}
 };
 runInNewContext(navigation+'\n'+previewSend,context);
 const flush=()=>{while(pop){const state=pop;pop=null;context.handleRoutePop({state});}};
 const begin=(mode,{fromHome=false,parent=null,cancel=false,saved=true,status='sent'}={})=>{
  if(!fromHome)context.go(mode);
  if(parent)context.go('detail',{id:parent});
  let origin={...context.route},flowId='flow';
  if(!cancel)context.go('form',{flowId});
  context.draft={id:'request',mode,origin,parent,saved,flowId,messages:[{phone:'09120000000',status}]};
  context.go('preview',{flowId});
 };
 const clickDetails=async()=>{context.handlePreviewSend({preventDefault(){},currentTarget:{dataset:{}}});await Promise.resolve();flush();};
 const back=()=>{context.history.back();flush();};
 return {context,begin,clickDetails,back,flush,historyStack,calls,rendered};
}

for(const native of [false,true]){
 for(const mode of ['transfer','gold']){
  for(const option of [{},{fromHome:true},{parent:'original'},{parent:'original',cancel:true},{fromHome:true,parent:'original'}]){
   const h=harness(native);
   h.begin(mode,option);
   await h.clickDetails();
   assert.equal(h.context.route.page,'detail');
   assert.equal(h.context.route.id,option.parent||'request');
   assert.equal(h.context.draft,null);
   assert.equal(h.calls.length,0,'details navigation must never send a message again');
   h.back();
   assert.equal(h.context.route.page,mode,'back from detail must be the corresponding list');
   assert.ok(!h.historyStack.some(s=>['preview','form'].includes(s.gp.page)), 'completed form and preview are removed');
  }
  const unsaved=harness(native);unsaved.begin(mode,{saved:false,status:null});unsaved.back();
  assert.equal(unsaved.context.route.page,'form','before saving, back returns to editable form');
  assert.ok(unsaved.context.draft);
  const direct=harness(native);direct.begin(mode);direct.back();
  assert.equal(direct.context.route.page,mode,'back directly from completed preview must return to list');
  assert.equal(direct.context.draft,null);
  direct.context.history.go(1);direct.flush();
  assert.equal(direct.context.route.page,mode,'forward must not revive retired form');
  const pending=harness(native);pending.begin(mode,{status:null});pending.back();
  assert.equal(pending.context.route.page,'detail','saved but unattempted request is available in details');
  assert.equal(pending.context.route.id,'request');
  pending.back();assert.equal(pending.context.route.page,mode);
 }
}
assert.match(app,/origin: \{ \.\.\.route \}, flowId: crypto.randomUUID\(\)/);
assert.match(app,/origin: route.page === "form" \? \(active.origin/);
assert.match(app,/window.addEventListener\("popstate", handleRoutePop\)/);
console.log('PASS: completed transfer/gold preview navigation, native/web back, correction/cancellation, home origin, unsaved edits, saved unsent requests and forward protection.');
