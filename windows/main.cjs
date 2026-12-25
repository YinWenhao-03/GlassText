const {app,BrowserWindow,ipcMain,dialog,globalShortcut,Menu,Tray,nativeImage,screen,shell,net,Notification} = require('electron');
const fs=require('node:fs/promises'),path=require('node:path');
const mammoth=require('mammoth'); const {defaults,reduce}=require('./model.cjs');
const {clampBounds,createStore}=require('./storage.cjs');const {convertWord}=require('./convert.cjs');
const {createUpdateChecker,fetchLatest}=require('./updates.cjs');let updateChecker;
const updateNotifications=new Set();
function notifyUpdate(release){
 if(!Notification.isSupported())return false;
 return new Promise(resolve=>{let settled=false;const finish=result=>{if(!settled){settled=true;clearTimeout(timeout);resolve(result);}};const notification=new Notification({title:`GlassText ${release.version} 可更新`,body:'发现新版本，点击查看下载与更新说明。',silent:true});updateNotifications.add(notification);const timeout=setTimeout(()=>finish(false),5000);timeout.unref?.();notification.once('show',()=>finish(true));notification.once('failed',()=>{updateNotifications.delete(notification);finish(false);});notification.once('close',()=>updateNotifications.delete(notification));notification.once('click',()=>shell.openExternal(release.releaseURL));try{notification.show();}catch{updateNotifications.delete(notification);finish(false);}});
}
const snapshots=new Set();
const primaryInstance=app.requestSingleInstanceLock();
if(!primaryInstance)app.quit();
let store,savedSession,saveTimer,importController;
function saveSession(){if(quitting)return;clearTimeout(saveTimer);saveTimer=setTimeout(()=>{store.write('session',{state:{...state,prompting:false,locked:false},bounds:overlay.getBounds()}).catch(()=>control.webContents.send('notice','阅读位置保存失败，请检查磁盘空间。'));},250);}
function saveDocument(){return store.write('document',{...doc,bytes:doc.bytes?Buffer.from(doc.bytes).toString('base64'):undefined}).catch(()=>control.webContents.send('notice','阅读内容保存失败，请检查磁盘空间。'));}
let control,overlay,unlock,tray,state={...defaults},doc={kind:'text',text:'透明文字\n\n打开文件，或输入自己的文字。\n调整好位置后，点击锁定展示。',name:'示例'},quitting=false,sequence=0;
const windows=()=>[control,overlay].filter(w=>w&&!w.isDestroyed());
function readerState(){return {...state,documentKind:doc.kind};}
function send(){for(const w of [...windows(),unlock].filter(w=>w&&!w.isDestroyed()))w.webContents.send('state',readerState());}
function controlDocument(){return doc.kind==='text'?doc:{kind:doc.kind,name:doc.name};}
function deliver(){overlay.webContents.send('document',doc);control.webContents.send('document',controlDocument());}
function updateUnlock(){
 if(!unlock||unlock.isDestroyed())return;
 const b=overlay.getBounds(),area=screen.getDisplayMatching(b).workArea,width=Math.min(760,b.width-24,area.width),height=width<440?168:width<760?136:104;
 state.toolbarHeight=height;
 if(!state.visible||!overlay.isVisible()){unlock.hide();return;}
 unlock.setBounds({x:Math.max(area.x,Math.min(b.x+12,area.x+area.width-width)),y:Math.max(area.y,Math.min(b.y+46,area.y+area.height-height)),width,height});
 unlock.setIgnoreMouseEvents(false);
 unlock.setAlwaysOnTop(state.topmost,state.topmost?'floating':'normal');
 unlock.showInactive();
 if(state.topmost)unlock.moveTop();
}
function applyReaderWindow(win){
 // Changing focusability on every page/zoom update can deactivate the foreground
 // fullscreen window on Windows. Only change it when entering/leaving lock mode.
 if(win.isFocusable()===state.locked)win.setFocusable(!state.locked);
 win.setIgnoreMouseEvents(state.locked);
 if(state.visible)win.showInactive();else win.hide();
 win.setAlwaysOnTop(state.topmost,state.topmost?'floating':'normal');
}
let slideshowTimer;
let slideshowAvailable=true;
function updateSlideshowWatch(){
 if(slideshowAvailable && state.visible && state.topmost){
  if(!slideshowTimer)slideshowTimer=setInterval(()=>{
   try{
    require('./slideshow.cjs').restoreAboveShow([...snapshots,overlay,unlock]);
   }catch(error){
    clearInterval(slideshowTimer);
    slideshowTimer=null;
    slideshowAvailable=false;
    console.error('Slide show window check failed:',error);
    control.webContents.send('notice','放映置顶组件未能运行，请完整解压 Windows 版后重新打开。');
   }
  },750).unref();
 }else{clearInterval(slideshowTimer);slideshowTimer=null;}
}
app.on('before-quit',()=>{clearInterval(slideshowTimer);updateChecker?.stop();});
function apply(){for(const win of snapshots)applyReaderWindow(win);applyReaderWindow(overlay);updateUnlock();updateSlideshowWatch();send();}
function recover(){for(const win of snapshots)win.setBounds(clampBounds(win.getBounds(),screen.getAllDisplays().map(d=>d.workArea)));overlay.setBounds(clampBounds(overlay.getBounds(),screen.getAllDisplays().map(d=>d.workArea)));state=reduce(state,'recover');apply();control.show();control.focus();}
function secure(win){win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));}
function allowed(event,role){return event.sender=== ({control,overlay,unlock}[role])?.webContents;}
async function importFile(file){
 importController?.abort();importController=new AbortController();const signal=importController.signal;const id=++sequence;pending=null;control.webContents.send('notice','正在读取…');
 try{
  const info=await fs.stat(file);if(info.size>50*1024*1024)throw new Error('文件超过 50 MB，请拆分后打开。');
  const ext=path.extname(file).toLowerCase();let next;
  if(ext==='.pdf')next={kind:'pdf',bytes:new Uint8Array(await fs.readFile(file)),name:path.basename(file)};
  else if(['.doc','.rtf'].includes(ext)||(ext==='.docx'&&state.preserveLayout))next={kind:'pdf',bytes:await convertWord(file,signal),name:path.basename(file)};
  else if(ext==='.docx'){const result=await mammoth.extractRawText({path:file});next={kind:'text',text:result.value,name:path.basename(file)};}
  else if(['.txt','.md'].includes(ext))next={kind:'text',text:await fs.readFile(file,'utf8'),name:path.basename(file)};
  else throw new Error('支持 PDF、DOCX、TXT、Markdown。旧版 DOC 请先另存为 DOCX 或 PDF。');
  if(next.kind==='text'&&(!next.text.trim()||next.text.length>2000000))throw new Error('文字为空或超过 200 万字符，请拆分文档。');
  if(id!==sequence)return;
  // PDF is validated in the isolated renderer before replacing the current document.
  if(next.kind==='pdf'){control.webContents.send('notice','正在验证 PDF…');pending=next;overlay.webContents.send('candidate',{...next,id});return;}
  commit(next);
 }catch(error){if(id===sequence)control.webContents.send('notice',error.message+' 原内容已保留。');}
}
let pending;
function commit(next){pending=null;doc=next;state.page=0;state.pages=1;state.prompting=false;state.promptOffset=0;state.pan=[0,0];state.visible=true;apply();deliver();saveDocument();saveSession();control.webContents.send('notice',doc.name);}
app.on('second-instance',()=>{if(overlay&&control&&!overlay.isDestroyed()&&!control.isDestroyed())recover();});
if(primaryInstance)app.whenReady().then(async()=>{
 if(process.platform==='win32')app.setAppUserModelId('com.yinwenhao.glasstext.windows');
 store=createStore(app.getPath('userData'));savedSession=await store.read('session');
 const saved=savedSession?.state||await store.read('settings');
 if(saved){for(const k of ['zoom','font','color','outline','topmost','lockPaging','lockZoom','removeWhite','preserveLayout','promptMode','speed','whiteStrength','opacity','backdrop','spacing','weight','alignment'])state=reduce(state,k,saved[k]);state.page=Math.max(0,Math.trunc(saved.page)||0);state.pages=Math.max(1,state.page+1);state.promptOffset=Math.max(0,Number(saved.promptOffset)||0);state.pan=Array.isArray(saved.pan)?saved.pan:[0,0];state.shortcut=saved.shortcut;}
 const restored=await store.read('document');if(restored?.kind==='text'&&typeof restored.text==='string'&&restored.text.length<=2000000)doc=restored;
 else if(restored?.kind==='pdf'&&typeof restored.bytes==='string'&&restored.bytes.length<70000000)doc={...restored,bytes:new Uint8Array(Buffer.from(restored.bytes,'base64'))};
 const area=screen.getPrimaryDisplay().workArea;
 const prefs={preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false};
 control=new BrowserWindow({...clampBounds({width:460,height:670,x:area.x+20,y:area.y+30},[area]),minWidth:Math.min(360,area.width),minHeight:Math.min(460,area.height),title:'透明文字',alwaysOnTop:true,webPreferences:prefs,icon:path.join(__dirname,'assets/icon.png')});
 overlay=new BrowserWindow({width:Math.min(850,area.width-60),height:Math.min(600,area.height-60),x:area.x+Math.max(30,area.width-900),y:area.y+40,transparent:true,frame:false,hasShadow:false,resizable:true,alwaysOnTop:true,webPreferences:prefs});
 // An owned toolbar stays above its transparent owner in Windows' native z-order.
 // Windows can pass physical clicks through a non-activating Chromium toolbar.
 // showInactive avoids stealing focus on updates; actual clicks can activate it.
 unlock=new BrowserWindow({parent:overlay,width:760,height:104,title:'透明文字工具栏',show:false,frame:false,resizable:false,skipTaskbar:true,focusable:true,alwaysOnTop:true,webPreferences:prefs});secure(unlock);unlock.loadFile(path.join(__dirname,'unlock.html'));
 unlock.on('close',event=>{if(!quitting){event.preventDefault();recover();}});
 if(savedSession?.bounds)overlay.setBounds(clampBounds(savedSession.bounds,screen.getAllDisplays().map(d=>d.workArea)));
 overlay.on('move',saveSession);overlay.on('resize',saveSession);
 for(const win of windows())secure(win);
 control.loadFile(path.join(__dirname,'control.html'));overlay.loadFile(path.join(__dirname,'overlay.html'));
 control.on('close',event=>{if(!quitting){event.preventDefault();control.hide();}});
 overlay.on('close',event=>{if(!quitting){event.preventDefault();state.visible=false;state.prompting=false;apply();saveSession();}});
 const icon=nativeImage.createFromPath(path.join(__dirname,'assets/icon.png')).resize({width:24,height:24});tray=new Tray(icon);tray.setToolTip('透明文字');tray.setContextMenu(Menu.buildFromTemplate([{label:'恢复操作',click:recover},{label:'显示控制面板',click:()=>control.show()},{label:'退出',click:()=>{quitting=true;app.quit();}}]));tray.on('double-click',recover);
 try{state.hotkeyAvailable=globalShortcut.register(state.shortcut||'Control+Alt+G',recover);}catch{state.hotkeyAvailable=false;}apply();
 screen.on('display-removed',()=>{const work=screen.getPrimaryDisplay().workArea;for(const win of [...windows(),...snapshots]){let b=win.getBounds();win.setBounds({x:work.x+20,y:work.y+20,width:Math.min(b.width,work.width-40),height:Math.min(b.height,work.height-40)});}});
 function displayList(){state.displays=screen.getAllDisplays().map((d,i)=>({id:d.id,label:d.label||`屏幕 ${i+1} (${d.size.width} × ${d.size.height})`}));state.bounds=overlay.getBounds();state.displayId=screen.getDisplayMatching(state.bounds).id;updateUnlock();send();}
 screen.on('display-added',displayList);screen.on('display-removed',displayList);screen.on('display-metrics-changed',displayList);overlay.on('move',displayList);overlay.on('resize',displayList);overlay.on('hide',()=>unlock.hide());displayList();
 Menu.setApplicationMenu(null);
 updateChecker=createUpdateChecker({currentVersion:app.isPackaged?app.getVersion():require('./package.json').version,platform:process.platform,store,fetchRelease:signal=>fetchLatest(net.fetch.bind(net),signal),notify:notifyUpdate,onChange:updates=>{state.updates=updates;send();}});
 await updateChecker.load();if(process.env.GLASSTEXT_DISABLE_UPDATE_CHECKS!=='1')updateChecker.start();
});
ipcMain.handle('capture',async event=>{if(!allowed(event,'control'))return;return(await control.webContents.capturePage()).toDataURL();});
ipcMain.handle('ready',event=>{if(allowed(event,'overlay'))return{state:readerState(),doc};if(allowed(event,'control'))return{state:readerState(),doc:controlDocument()};if(allowed(event,'unlock'))return{state:readerState()};});
ipcMain.handle('action',async(event,command,value)=>{
 if(allowed(event,'unlock')&&!['recover','locked','page','zoom','topmost','visible','showSettings','showContent','togglePrompt'].includes(command))return;
 if(!allowed(event,'control')&&!allowed(event,'overlay')&&!allowed(event,'unlock'))return;
 if(allowed(event,'overlay')&&!['recover','page','zoom'].includes(command))return;
 if(command==='togglePrompt'){
  if(doc.kind!=='text'||!state.visible||(state.locked&&state.lockPaging))return;
  const running=state.prompting;
  state=reduce(state,'promptMode',true);state=reduce(state,'prompting',!running);
  apply();saveSession();return;
 }
 if(command==='bounds'){if(state.locked&&state.lockZoom)return;if(!value||!['x','y','width','height'].every(k=>Number.isFinite(value[k])))return;overlay.setBounds(clampBounds(Object.fromEntries(['x','y','width','height'].map(k=>[k,Math.round(value[k])])),screen.getAllDisplays().map(d=>d.workArea)));saveSession();return;}
 if(command==='resetPosition'){const area=screen.getDisplayMatching(overlay.getBounds()).workArea;const width=Math.min(850,area.width),height=Math.min(600,area.height);overlay.setBounds({x:area.x+Math.round((area.width-width)/2),y:area.y+Math.round((area.height-height)/2),width,height});recover();saveSession();return;}
 if(command==='display'){const target=screen.getAllDisplays().find(d=>d.id===value);if(target){overlay.setBounds(clampBounds({...overlay.getBounds(),x:target.workArea.x+30,y:target.workArea.y+30},[target.workArea]));saveSession();}return;}
 if(command==='clearSnapshots'){for(const win of snapshots)win.close();return;}
 if(command==='snapshot'){
  if(snapshots.size>=8){control.webContents.send('notice','最多固定 8 个画面，请先关闭部分画面。');return;}
  const rect=await overlay.webContents.executeJavaScript("(()=>{const r=document.getElementById('viewport').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};})()");
  const image=await overlay.webContents.capturePage(rect),b=overlay.getBounds();
  const win=new BrowserWindow({...clampBounds({x:b.x+30,y:b.y+30,width:rect.width,height:rect.height},screen.getAllDisplays().map(d=>d.workArea)),transparent:true,frame:false,hasShadow:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  secure(win);snapshots.add(win);win.webContents.on('context-menu',()=>Menu.buildFromTemplate([{label:'关闭此画面',click:()=>win.close()}]).popup({window:win}));win.on('closed',()=>snapshots.delete(win));
  await win.loadFile(path.join(__dirname,'snapshot.html'));await win.webContents.executeJavaScript('document.getElementById("image").src='+JSON.stringify(image.toDataURL()));apply();control.webContents.send('notice','已固定当前画面；随主窗口一起锁定或恢复，右键关闭。');return;
 }
 if(command==='recover'){recover();return;}
 if(command==='showSettings'||command==='showContent'){control.show();control.focus();control.webContents.send('select-tab',command==='showContent'?'content':value==='settings'?'settings':'appearance');return;}
 if(command==='updates'){await updateChecker?.check({manual:true});return;}
 if(command==='updatePreferences'){try{await updateChecker?.preferences(value);}catch{control.webContents.send('notice','更新设置保存失败，请检查磁盘空间。');}return;}
 if(command==='downloadUpdate'){const latest=updateChecker?.view().latest;if(latest)await shell.openExternal(latest.downloadURL);return;}
 if(command==='releasePage'){await shell.openExternal('https://github.com/YinWenhao-03/GlassText/releases');return;}
 if(command==='shortcut'&&typeof value==='string'){
  if(!/^(?:(?:Control|Alt|Shift|Super)\+){1,3}[A-Z0-9]$/i.test(value)){control.webContents.send('notice','格式示例：Control+Alt+G，至少包含一个修饰键。');return;}
  if(value===(state.shortcut||'Control+Alt+G')&&state.hotkeyAvailable)return;
  let ok=false;try{ok=globalShortcut.register(value,recover);}catch{}
  if(!ok){control.webContents.send('notice','快捷键无效或被占用，原快捷键保持可用。');return;}
  globalShortcut.unregister(state.shortcut||'Control+Alt+G');state.shortcut=value;state.hotkeyAvailable=true;send();saveSession();return;
 }
 if(command==='forget'){importController?.abort();sequence++;commit({kind:'text',text:'',name:'已清除阅读记录'});return;}
 if(command==='promptMode'&&state.locked&&state.lockPaging)return;
 if(command==='prompting'&&doc.kind!=='text')return;
 if(command==='promptReset'&&(!state.locked||!state.lockPaging)){state.promptOffset=0;overlay.webContents.send('prompt-reset');saveSession();return;}
 if(command==='quit'&&allowed(event,'control')){quitting=true;app.quit();return;}
 if(command==='pan' && (!state.locked||!state.lockZoom)&&Array.isArray(value)&&value.length===2&&value.every(Number.isFinite)){overlay.webContents.send('pan',value);return;}
 if(command==='showControl'){control.show();return;}
 state=reduce(state,command,value);apply();
 saveSession();
});
ipcMain.handle('open',async event=>{if(!allowed(event,'control'))return;const result=await dialog.showOpenDialog(control,{filters:[{name:'文档',extensions:['pdf','docx','doc','rtf','txt','md']}],properties:['openFile']});if(!result.canceled)await importFile(result.filePaths[0]);});
ipcMain.handle('drop',(event,file)=>{if(allowed(event,'control')&&typeof file==='string')return importFile(file);});
ipcMain.handle('text',(event,text)=>{if(!allowed(event,'control')||typeof text!=='string'||text.length>2000000)return;importController?.abort();sequence++;commit({kind:'text',text,name:'输入文字'});});
ipcMain.handle('cancel',event=>{if(allowed(event,'control')){importController?.abort();sequence++;pending=null;control.webContents.send('notice','读取已取消，原内容保留。');}});
ipcMain.handle('pdf-result',(event,id,error)=>{if(!allowed(event,'overlay')||id!==sequence||!pending)return;if(error){pending=null;control.webContents.send('notice',String(error)+' 原内容保留。');}else commit(pending);});
ipcMain.handle('pages',(event,count)=>{if(!allowed(event,'overlay'))return;const next=reduce(state,'pages',count);if(next.pages!==state.pages||next.page!==state.page){state=next;send();saveSession();}});
ipcMain.handle('render-error',(event,message)=>{if(allowed(event,'overlay')&&typeof message==='string')control.webContents.send('notice',message.slice(0,200));});
ipcMain.handle('progress',(event,value)=>{if(!allowed(event,'overlay')||!value)return;if(Number.isFinite(value.promptOffset))state.promptOffset=Math.max(0,value.promptOffset);if(Array.isArray(value.pan)&&value.pan.length===2&&value.pan.every(Number.isFinite))state.pan=value.pan;saveSession();});
ipcMain.handle('prompt-status',(event,message)=>{if(allowed(event,'overlay')&&typeof message==='string'){control.webContents.send('prompt-status',message.slice(0,120));if(message==='已到结尾'){state.prompting=false;send();}}});
let flushed=false;app.on('before-quit',event=>{quitting=true;sequence++;importController?.abort();if(!flushed&&store){event.preventDefault();clearTimeout(saveTimer);store.write('session',{state:{...state,prompting:false,locked:false},bounds:overlay.getBounds()}).catch(()=>{}).finally(()=>{flushed=true;app.quit();});}});app.on('will-quit',()=>globalShortcut.unregisterAll());

module.exports={importFile};
