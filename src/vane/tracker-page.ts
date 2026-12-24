// What a page load says about itself, limited to what Vane can keep, so that no part of it costs the page load.
// A referrer is a web page or an Android app. Anything else a browser names there, such as about:client, is no source.
// Up to 30 properties travel. One Vane cannot keep stays in the browser, and an empty stand-in lets coverage count it.
export const pageFields = String.raw`
const referring=()=>{
 const app=document.referrer.match(/^android-app:\/\/([a-z0-9._]{1,200})(?:[\/?#]|$)/i);
 if(app)return ['android-app://'+app[1].toLowerCase(),'android-app://'+app[1].toLowerCase()+'/'];
 try{const r=new URL(document.referrer);if(/^https?:$/.test(r.protocol))return [r.hostname,r.origin+r.pathname]}catch{}
 return ['',''];
};
const keepable=(name,value)=>/^[a-z0-9_-]{1,40}$/.test(name)&&(typeof value==='number'?Number.isFinite(value):typeof value==='string'&&value.trim().length>0&&value.length<=100&&!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(value));
const pageProperties=props=>{
 const out={};let kept=0,lost=0;
 for(const [name,value] of Object.entries(props)){
  if(kept<30&&keepable(name,value)){kept++;out[name]=value}
  else if(lost<10)out[' '+lost++]='';
 }
 return out;
};
`
