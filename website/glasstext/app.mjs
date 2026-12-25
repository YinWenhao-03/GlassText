const repo='https://github.com/YinWenhao-03/GlassText';
try{
 const response=await fetch('latest.json',{cache:'no-store'});if(!response.ok)throw Error();const release=await response.json(),tag=release.tag_name;
 if(release.draft!==false||release.prerelease!==false||typeof tag!=='string'||tag.trim()!==tag||!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)||release.html_url!==`${repo}/releases/tag/${tag}`)throw Error();
 const version=tag.replace(/^v/,''),parts=version.split('.').map(Number),minimum=[0,6,10];if(!parts.every(Number.isSafeInteger))throw Error();for(let i=0;i<3;i++){if(parts[i]<minimum[i])throw Error();if(parts[i]>minimum[i])break;}
 for(const [id,name] of [['downloadMac','GlassText-macOS.zip'],['downloadWindows',`GlassText-Windows-${version}-x64.zip`]]){const url=`${repo}/releases/download/${tag}/${name}`;if(!release.assets?.some(a=>a.name===name&&a.browser_download_url===url&&a.state==='uploaded'&&a.size>0))throw Error();}
 document.getElementById('downloadMac').href=`${repo}/releases/download/${tag}/GlassText-macOS.zip`;document.getElementById('downloadWindows').href=`${repo}/releases/download/${tag}/GlassText-Windows-${version}-x64.zip`;
 document.getElementById('releaseNotes').href=release.html_url;document.getElementById('checksums').href=`${repo}/releases/download/${tag}/SHA256SUMS.txt`;document.querySelectorAll('[data-app-version]').forEach(el=>el.textContent='v'+version);
}catch{/* The verified version links in the document remain available offline. */}
