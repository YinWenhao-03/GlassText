// Isolated UI/IPC test: synthetic releases, no real HTTP, notifications or external links.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {_electron}=require('playwright-core');
(async()=>{
 const root=process.env.GLASSTEXT_APP_ROOT||path.resolve(__dirname,'..'),data=await fs.mkdtemp(path.join(os.tmpdir(),'glass-update-ui-')),wrapper=path.join(data,'main.cjs');
 const tag='v999.0.0',base='https://github.com/YinWenhao-03/GlassText',name='GlassText-Windows-999.0.0-x64.zip';
 const release={draft:false,prerelease:false,tag_name:tag,html_url:`${base}/releases/tag/${tag}`,assets:[{name,state:'uploaded',size:123,browser_download_url:`${base}/releases/download/${tag}/${name}`}]};
 await fs.writeFile(wrapper,`process.env.GLASSTEXT_DISABLE_UPDATE_CHECKS='1';globalThis.updateTimeOffset=0;const actualDateNow=Date.now.bind(Date);Date.now=()=>actualDateNow()+globalThis.updateTimeOffset;const e=require('electron');e.app.setPath('userData',${JSON.stringify(data)});globalThis.updateRequests=[];globalThis.externalLinks=[];globalThis.updateFails=false;const realFetch=e.net.fetch.bind(e.net);e.net.fetch=async(url,opts)=>{if(String(url).includes('/releases/latest')||String(url)==='https://yinwenhao.top/glasstext/latest.json'){globalThis.updateRequests.push(String(url));return new Response(JSON.stringify(${JSON.stringify(release)}),{status:globalThis.updateFails?403:200});}throw Error('Unexpected test request');};e.shell.openExternal=async url=>{globalThis.externalLinks.push(url);};require(${JSON.stringify(path.join(root,'main.cjs'))});`);
 let app;
 async function launch(){app=await _electron.launch({executablePath:require('electron'),args:[wrapper],timeout:60000});await app.firstWindow();let control;for(let i=0;i<200&&!control;i++){control=app.windows().find(p=>p.url().endsWith('/control.html'));if(!control)await new Promise(r=>setTimeout(r,50));}assert(control);await control.waitForFunction(async()=>Boolean((await window.glass.ready())?.state.updates));return control;}
 try{
  let control=await launch();const errors=[];control.on('pageerror',e=>errors.push(e.message));
  await control.locator('[data-tab=settings]').click();await control.locator('#notifyUpdates').uncheck();
  await control.waitForFunction(async()=>!(await window.glass.ready()).state.updates.notifications);
  await control.locator('#autoCheckUpdates').uncheck();await control.waitForFunction(async()=>!(await window.glass.ready()).state.updates.autoCheck);
  await control.locator('#updates').click();await control.waitForFunction(()=>!document.getElementById('updateBanner').hidden&&document.getElementById('updateBannerText').textContent.includes('999.0.0'));
  assert.equal((await app.evaluate(()=>globalThis.updateRequests)).length,1);assert(await control.locator('#updateDownload').isVisible());
  await control.locator('#bannerDownload').click();assert.deepEqual(await app.evaluate(()=>globalThis.externalLinks),[release.assets[0].browser_download_url]);
  await app.evaluate(()=>{globalThis.updateTimeOffset=31000;globalThis.updateFails=true;});
  await control.locator('#updates').click();await control.waitForFunction(()=>document.getElementById('updateStatus').textContent.includes('暂时无法检查'));
  assert.equal(await control.locator('#updateBanner').evaluate(el=>el.hidden),false);assert.equal((await app.evaluate(()=>globalThis.updateRequests)).length,3);
  assert.deepEqual(errors,[]);await app.close();app=null;control=await launch();
  const preferences=await control.evaluate(async()=>(await window.glass.ready()).state.updates);assert.equal(preferences.autoCheck,false);assert.equal(preferences.notifications,false);assert.equal(preferences.latest.version,'999.0.0');assert.equal((await app.evaluate(()=>globalThis.updateRequests)).length,0);
  console.log('PASS: update settings persist, manual check, available-version banner, trusted download link, offline fallback/error and isolated restart; no real external effects');
 }finally{await app?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
