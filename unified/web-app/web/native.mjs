// A MessagePort is transferred by the Android app only into the exact trusted HTTPS origin.
// A regular browser never sees a native bridge.
let port=null, counter=0;
const pending=new Map();
export const native={
 get available(){return !!port;},
 get expected(){return /GoldpayamakNative\//.test(navigator.userAgent);},
 call(method,params={}){
  if(!port)return Promise.reject(new Error('امکانات بومی اندروید در دسترس نیست.'));
  return new Promise((resolve,reject)=>{
   const id=String(++counter);
   const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('پاسخی از دستگاه دریافت نشد.'));},["openSmsSettings","requestInitialSmsPermission"].includes(method)?600000:120000);
   pending.set(id,{resolve,reject,timeout});
   port.postMessage(JSON.stringify({id,method,params}));
  });
 }
};
window.addEventListener('message',event=>{
 if(event.data!=='gp-native-v1'||!event.ports?.[0]||port)return;
 port=event.ports[0];
 port.onmessage=event=>{
  try{
   const {id,result,error}=JSON.parse(event.data),p=pending.get(id);
   if(!p)return;
   clearTimeout(p.timeout);pending.delete(id);
   if(error)p.reject(new Error(error));else p.resolve(result);
  }catch{}
 };
 port.start();
 window.dispatchEvent(new Event('gp-native-ready'));
});

