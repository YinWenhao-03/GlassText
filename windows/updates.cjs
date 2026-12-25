const API='https://api.github.com/repos/YinWenhao-03/GlassText/releases/latest';
const FEED='https://yinwenhao.top/glasstext/latest.json';
const REPO='https://github.com/YinWenhao-03/GlassText';
const DAY=24*60*60*1000,HOUR=60*60*1000;
function version(value){if(typeof value!=='string'||value.trim()!==value||!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value))return null;const parts=value.replace(/^v/,'').split('.').map(Number);return parts.every(Number.isSafeInteger)?parts:null;}
function compare(a,b){const x=version(a),y=version(b);if(!x||!y)throw Error('Invalid version');for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;return 0;}
function releaseForPlatform(raw,current,platform){
 if(!raw||raw.draft!==false||raw.prerelease!==false||!version(raw.tag_name)||!version(current))throw Error('Invalid release');
 const tag=raw.tag_name,latest=tag.replace(/^v/,''),releaseURL=`${REPO}/releases/tag/${tag}`;
 if(raw.html_url!==releaseURL)throw Error('Invalid release URL');
 if(compare(latest,current)<=0)return null;
 const name=platform==='darwin'?'GlassText-macOS.zip':platform==='win32'?`GlassText-Windows-${latest}-x64.zip`:null;
 if(!name)throw Error('Unsupported platform');
 const downloadURL=`${REPO}/releases/download/${tag}/${name}`;
 if(!Array.isArray(raw.assets)||!raw.assets.some(a=>a.name===name&&a.browser_download_url===downloadURL&&a.size>0&&a.state==='uploaded'))throw Error('No platform asset');
 return {version:latest,releaseURL,downloadURL};
}
async function fetchSource(fetchImpl,url,signal){
 const response=await fetchImpl(url,{signal,redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'GlassText-update-check'}});
 if(!response.ok)throw Error('Update request failed');
 const reader=response.body.getReader(),chunks=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>1024*1024)throw Error('Update response too large');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function fetchLatest(fetchImpl,signal){for(const url of [API,FEED]){const source=new AbortController(),cancel=()=>source.abort();if(signal?.aborted)source.abort();else signal?.addEventListener('abort',cancel,{once:true});const timeout=setTimeout(cancel,8000);timeout.unref?.();try{return await fetchSource(fetchImpl,url,source.signal);}catch(error){if(signal?.aborted||url===FEED)throw error;}finally{clearTimeout(timeout);signal?.removeEventListener('abort',cancel);}}}
function createUpdateChecker({currentVersion,platform,store,fetchRelease,notify=()=>false,onChange=()=>{},now=Date.now}){
 let data={autoCheck:true,notifications:true,lastCheckedAt:0,lastNotifiedVersion:null},latest=null,status='idle',inFlight,timer,startup,attempt=0,stopped=false,abort;
 const view=()=>({currentVersion,...data,latest,status});
 const emit=()=>{if(!stopped)onChange(view());};
 const save=()=>store.write('updates',{...data,latest});
 async function load(){const saved=await store.read('updates');if(saved){for(const key of ['autoCheck','notifications'])if(typeof saved[key]==='boolean')data[key]=saved[key];if(Number.isFinite(saved.lastCheckedAt)&&saved.lastCheckedAt>=0&&saved.lastCheckedAt<=now()+300000)data.lastCheckedAt=saved.lastCheckedAt;if(version(saved.lastNotifiedVersion))data.lastNotifiedVersion=saved.lastNotifiedVersion;const cached=saved.latest;if(cached&&version(cached.version)&&typeof cached.releaseURL==='string'){try{const tag=cached.releaseURL.slice((REPO+'/releases/tag/').length),name=platform==='darwin'?'GlassText-macOS.zip':`GlassText-Windows-${cached.version}-x64.zip`;latest=releaseForPlatform({draft:false,prerelease:false,tag_name:tag,html_url:cached.releaseURL,assets:[{name,state:'uploaded',size:1,browser_download_url:cached.downloadURL}]},currentVersion,platform);if(latest)status='available';}catch{latest=null;}}}emit();}
 async function check({manual=false}={}){
  if(stopped)return view();if(inFlight)return inFlight;
  if(!manual&&(!data.autoCheck||now()-data.lastCheckedAt<DAY||attempt&&now()-attempt<HOUR))return view();
  if(attempt&&now()-attempt<30000)return view();
  attempt=now();status='checking';emit();abort=new AbortController();const timeout=setTimeout(()=>abort.abort(),20000);timeout.unref?.();
  inFlight=Promise.resolve().then(async()=>{try{
   const raw=await fetchRelease(abort.signal);if(stopped)return view();
   latest=releaseForPlatform(raw,currentVersion,platform);data.lastCheckedAt=now();status=latest?'available':'current';await save();emit();
   if(latest&&data.notifications&&data.lastNotifiedVersion!==latest.version){try{if(await notify(latest)){data.lastNotifiedVersion=latest.version;await save();}}catch{/* The in-app update entry remains available when the OS blocks notifications. */}}
  }catch{if(!stopped){status='error';emit();}}finally{clearTimeout(timeout);inFlight=null;}return view();});return inFlight;
 }
 async function preferences(value){const wasAuto=data.autoCheck;for(const key of ['autoCheck','notifications'])if(typeof value?.[key]==='boolean')data[key]=value[key];await save();emit();if(!wasAuto&&data.autoCheck)await check();}
 function start(){if(stopped)return;startup=setTimeout(()=>check(),5000);startup.unref?.();timer=setInterval(()=>check(),HOUR);timer.unref?.();}
 function stop(){stopped=true;clearTimeout(startup);clearInterval(timer);abort?.abort();}
 return {load,check,preferences,start,stop,view};
}
module.exports={version,compare,releaseForPlatform,fetchLatest,createUpdateChecker,API,FEED,REPO};
