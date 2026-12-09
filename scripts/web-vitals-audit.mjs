// Laboratory audit only: Node 22+, installed Chrome, and a local web-vitals IIFE.
// node scripts/web-vitals-audit.mjs URL /tmp/web-vitals.js /tmp/audit.json [runs-per-device]
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const [url, libraryPath, output, repetitions = '3'] = process.argv.slice(2);
if (!url || !libraryPath || !output || !/^\d+$/.test(repetitions) || +repetitions < 1 || +repetitions > 10) throw Error('Usage: node scripts/web-vitals-audit.mjs URL web-vitals.iife.js report.json [1..10]');
new URL(url);
const library = await readFile(libraryPath, 'utf8');
const profile = await mkdtemp(join(tmpdir(), 'alina-vitals-'));
const chrome = spawn(process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--disable-background-networking', '--disable-extensions', '--remote-debugging-port=0', '--user-data-dir=' + profile], { stdio: 'ignore' });
let launchError; chrome.on('error', error => { launchError = error; });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws; const reports = [];
try {
 let port;
 for (let i=0;i<100;i++) { if(launchError) throw launchError; try { port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n'); break; } catch { await pause(100); } }
 if(!port) throw Error('Chrome did not start');
 ws=new WebSocket('ws://127.0.0.1:'+port[0]+port[1]);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 let sequence=0; const pending=new Map(), listeners=new Map();
 ws.onmessage=event=>{const message=JSON.parse(event.data);if(message.id){const p=pending.get(message.id);if(!p)return;pending.delete(message.id);clearTimeout(p.timer);message.error?p.reject(Error(JSON.stringify(message.error))):p.resolve(message.result);}else listeners.get(message.sessionId)?.(message);};
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},20000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
 const browser = await call('Browser.getVersion');
 for (const device of ['mobile','desktop']) for(let run=1;run<=+repetitions;run++) {
  const mobile=device==='mobile', width=mobile?390:1440, height=mobile?844:1000;
  const {browserContextId}=await call('Target.createBrowserContext');
  const {targetId}=await call('Target.createTarget',{url:'about:blank',browserContextId});
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params)=>call(method,params,sessionId);
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
  const errors=[],httpErrors=[]; const actions=[];
  listeners.set(sessionId,message=>{if(message.method==='Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);if(message.method==='Network.responseReceived'&&message.params.response.status>=400) httpErrors.push({url:message.params.response.url,status:message.params.response.status});});
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Network.setCacheDisabled',{cacheDisabled:true});
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:mobile?3:1,mobile});
  await send('Emulation.setTouchEmulationEnabled',{enabled:mobile});
  await send('Emulation.setCPUThrottlingRate',{rate:mobile?4:1});
  await send('Network.emulateNetworkConditions',{offline:false,latency:80,downloadThroughput:200000,uploadThroughput:100000,connectionType:'cellular4g'});
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:library+`;window.__audit={vitals:{},lcpElement:null,longTasks:[],events:[]};for(const name of ['LCP','CLS','INP'])webVitals['on'+name](m=>{__audit.vitals[name]={value:m.value,rating:m.rating};},{reportAllChanges:true});new PerformanceObserver(l=>{for(const e of l.getEntries())__audit.lcpElement=e.element?.currentSrc||e.element?.tagName;}).observe({type:'largest-contentful-paint',buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())__audit.longTasks.push({start:e.startTime,duration:e.duration});}).observe({type:'longtask',buffered:true});new PerformanceObserver(l=>{for(const e of l.getEntries())if(e.interactionId)__audit.events.push({name:e.name,duration:e.duration,interactionId:e.interactionId,target:e.target?.id||e.target?.tagName});}).observe({type:'event',buffered:true,durationThreshold:16});`});
  const nav=await send('Page.navigate',{url});if(nav.errorText)throw Error(nav.errorText);
  // Wait for a complete load and at least 15s observation, at most 60s.
  const start=Date.now(); let loaded=false;
  while(Date.now()-start<60000) {await pause(500);loaded=await evaluate(`document.readyState==='complete' && Boolean(document.querySelector('.hero-slideshow img')?.naturalWidth)`);if(loaded&&Date.now()-start>=15000)break;}
  if(!loaded)throw Error('Homepage did not finish loading: '+url);
  const before=await evaluate('JSON.parse(JSON.stringify(window.__audit))');
  async function click(selector,label) {
   const exists=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView({block:'center',behavior:'instant'});return true;})()`);
   if(!exists){actions.push({label,skipped:'missing'});return;}
   await pause(300);
   const point=await evaluate(`(()=>{const choices=[...document.querySelectorAll(${JSON.stringify(selector)})].map(e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,visible:r.width>0&&r.height>0&&x>0&&x<innerWidth&&y>0&&y<innerHeight,hit:e.contains(document.elementFromPoint(x,y))};});return choices.find(p=>p.visible&&p.hit)||choices[0];})()`);
   if(!point.visible||!point.hit){actions.push({label,skipped:'not visible or obscured'});return;}
   await send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
   await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
   await pause(600);actions.push({label,clicked:true});
  }
  await click('[data-analytics-choice="denied"]','decline analytics');
  if(mobile){await click('#burger','open menu');await click('#close','close menu');}
  await click('#languageTrigger','open language selector');await click('[data-lang="ENG"]','switch to English');await click('#languageTrigger','reopen language selector');await click('[data-lang="FR"]','switch to French');
  await evaluate(`document.querySelector('#portfolio').scrollIntoView({block:'center',behavior:'instant'})`);await pause(500);await click('.gallery-card','open gallery');
  const viewerOpen=await evaluate('Boolean(document.querySelector("#portfolio-viewer")?.open || document.querySelector(".portfolio-viewer")?.open)');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await pause(600);
  await click('.contact-social-link--email[data-contact-form]','open contact form');
  const formOpen=await evaluate('Boolean(document.querySelector("#contact-dialog")?.open)');
  await click('#contact-dialog input[name="name"]','focus name field');
  if(formOpen) { await send('Input.dispatchKeyEvent',{type:'keyDown',key:'A',code:'KeyA',text:'A',windowsVirtualKeyCode:65});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'A',code:'KeyA',windowsVirtualKeyCode:65});await pause(500); }
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await pause(1500);
  // Hiding the tested document flushes final web-vitals reports.
  const other=await call('Target.createTarget',{url:'about:blank',browserContextId});await call('Target.activateTarget',{targetId:other.targetId});await pause(500);
  const metric=await evaluate(`JSON.parse(JSON.stringify({...window.__audit,visibility:document.visibilityState,interactionCount:performance.interactionCount,title:document.title,overflow:document.documentElement.scrollWidth>innerWidth}))`);
  if(!viewerOpen||!formOpen)throw Error('Interaction scenario incomplete: gallery='+viewerOpen+', form='+formOpen);
  if(!metric.vitals.LCP||!metric.vitals.CLS||!metric.vitals.INP)throw Error('Incomplete vitals: '+JSON.stringify(metric.vitals));
  const report={device,run,width,height,cpuSlowdown:mobile?4:1,network:{latencyMs:80,downloadBytesPerSec:200000},coldCache:true,loaded,beforeInteractions:before.vitals,...metric,actions,viewerOpen,formOpen,errors,httpErrors};
  reports.push(report);await writeFile(output,JSON.stringify({measuredAt:new Date().toISOString(),url,browser:browser.product,librarySha256:createHash('sha256').update(library).digest('hex'),method:'Chrome lab; web-vitals; scripted trusted interactions; not field p75',reports},null,2));
  console.log(JSON.stringify({device,run,vitals:metric.vitals,viewerOpen,formOpen,actions,errors,httpErrors}));
  listeners.delete(sessionId);await call('Target.disposeBrowserContext',{browserContextId});
 }
 await call('Browser.close');
} finally { ws?.close();chrome.kill('SIGTERM');await pause(500);await rm(profile,{recursive:true,force:true,maxRetries:3}); }
