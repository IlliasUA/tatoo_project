const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture({ ios = false, standalone = false, supported = true, permission = 'default', subscribed = false } = {}) {
  const nodes = new Map(), calls = [], events = [];
  const node = id => { if (!nodes.has(id)) nodes.set(id, { hidden:false, disabled:false, textContent:'', events:{}, addEventListener(name,fn){this.events[name]=fn;}, click(){if(!this.disabled)return this.events.click?.();} });return nodes.get(id); };
  let current = null, subscriptions = 0, permissions = permission;
  const sub = { endpoint:'https://web.push.apple.com/private-endpoint', toJSON(){return {endpoint:this.endpoint,keys:{auth:'secret',p256dh:'key'}};}, async unsubscribe(){events.push('unsubscribe');current=null;return true;} };
  if(subscribed) current=sub;
  const registration = { pushManager:{ async getSubscription(){return current;}, subscribe(options){events.push('subscribe');subscriptions++;assert.equal(options.userVisibleOnly,true);current=sub;permissions='granted';return Promise.resolve(sub);} } };
  const navigator = {userAgent:ios?'iPhone':'Desktop',platform:'',maxTouchPoints:0};
  if(supported) navigator.serviceWorker={ready:Promise.resolve(registration),async register(url,options){events.push('register');assert.equal(url,'/admin/sw.js');assert.equal(options.scope,'/admin/');return registration;}, async getRegistration(){return registration;} };
  const context = {navigator, document:{getElementById:node}, Uint8Array, atob, setTimeout, clearTimeout};
  context.window=context;context.isSecureContext=true;context.matchMedia=()=>({matches:standalone});
  if(supported){context.PushManager=function(){};context.Notification={get permission(){return permissions;}};}
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/admin/push.js'),'utf8'),context);
  let transport=async name=>name==='push/config'?{enabled:true,publicKey:'BA'.repeat(43)+'A'}:{subscribed:true};
  const api=context.AlinaAdminPush.create({request:async(name,body)=>{calls.push({name,body});events.push(name);return transport(name,body);}});
  return {api,node,calls,events,get subscriptions(){return subscriptions;},transport(fn){transport=fn;}};
}
test('login prepares the worker but requests permission only from the enable tap',async()=>{
  const f=fixture({ios:true,standalone:true});f.api.setAuthenticated(true);await flush();
  assert.equal(f.subscriptions,0);assert(f.events.includes('register'));
  f.node('push-enable').click();assert.equal(f.subscriptions,1);
  assert.equal(f.events.at(-1),'subscribe');await flush();
  assert(f.calls.some(c=>c.name==='push/subscribe'&&c.body.subscription.endpoint));
  assert.equal(f.node('push-test').hidden,false);
});
test('iPhone browser explains installation; unsupported browsers never request permission or throw',async()=>{
  for(const options of [{ios:true,standalone:false},{supported:false}]){
    const f=fixture(options);f.api.setAuthenticated(true);await flush();
    assert.equal(f.subscriptions,0);assert.equal(f.calls.length,0);assert.equal(f.node('push-enable').hidden,true);
    assert(f.node('push-status').textContent.length>0);
  }
});
test('existing consent resyncs without a prompt; disable removes server and browser subscription',async()=>{
  const f=fixture({subscribed:true,permission:'granted'});f.api.setAuthenticated(true);await flush();
  assert.equal(f.subscriptions,0);assert(f.calls.some(c=>c.name==='push/subscribe'));
  f.node('push-disable').click();await flush();
  assert(f.calls.some(c=>c.name==='push/unsubscribe'));
  assert(f.events.includes('unsubscribe'));assert.equal(await f.api.endpointForLogout(),null);
});
test('test action and logout use only the current device endpoint',async()=>{
  const f=fixture({subscribed:true,permission:'granted'});f.api.setAuthenticated(true);await flush();
  f.node('push-test').click();await flush();assert(f.calls.some(c=>c.name==='push/test'));
  assert.equal(await f.api.endpointForLogout(),'https://web.push.apple.com/private-endpoint');
  await f.api.clearAfterLogout();f.api.setAuthenticated(false);assert.equal(f.node('push-settings').hidden,true);
});
test('blocked permission does not trigger a new prompt and a subscription failure clears local consent',async()=>{
  const denied=fixture({permission:'denied'});denied.api.setAuthenticated(true);await flush();
  assert.equal(denied.node('push-enable').disabled,true);assert.equal(denied.subscriptions,0);
  const failed=fixture();failed.transport(async name=>{if(name==='push/config')return {enabled:true,publicKey:'BA'.repeat(43)+'A'};throw new Error('Failure');});
  failed.api.setAuthenticated(true);await flush();failed.node('push-enable').click();await flush();
  assert(failed.events.includes('unsubscribe'));assert.equal(failed.node('push-test').hidden,true);
});
function workerFixture(){
  const handlers={},shown=[],opened=[],navigated=[];
  let windows=[];
  const self={location:{origin:'https://preview.example.com'},addEventListener(name,handler){handlers[name]=handler;},
    registration:{async showNotification(title,options){shown.push({title,options});}},
    clients:{async claim(){},async matchAll(){return windows;},async openWindow(url){opened.push(url);}},async skipWaiting(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/admin/sw.js'),'utf8'),{self,URL});
  return {handlers,shown,opened,navigated,windows(value){windows=value;},async fire(name,body){let promise;handlers[name]({...body,waitUntil(p){promise=p;}});await promise;}};
}
test('push always shows a visible generic notification and limits worker scope without caching',async()=>{
  const f=workerFixture(),id='12345678-1234-1234-1234-123456789abc';
  await f.fire('push',{data:{json(){return {type:'request',requestId:id,email:'private@example.com',url:'https://evil.example'};}}});
  assert.equal(f.shown[0].options.data.url,`https://preview.example.com/admin/#request=${id}`);
  assert(!JSON.stringify(f.shown).includes('private@example.com'));
  await f.fire('push',{data:{json(){throw new Error('Bad JSON');}}});assert.equal(f.shown.length,2);
  assert(!('fetch' in f.handlers));
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../public/admin/manifest.json'),'utf8'));
  assert.equal(manifest.scope,'/admin/');assert.equal(manifest.display,'standalone');
});
test('notification click focuses the installed admin window and rejects external destinations',async()=>{
  const f=workerFixture(),target='https://preview.example.com/admin/#request=123';let focused=false;
  f.windows([{url:'https://preview.example.com/admin/',async navigate(url){f.navigated.push(url);return {async focus(){focused=true;}};}}]);
  await f.fire('notificationclick',{notification:{data:{url:target},close(){}}});
  assert.deepEqual(f.navigated,[target]);assert(focused);assert.equal(f.opened.length,0);
  await f.fire('notificationclick',{notification:{data:{url:'https://evil.example/admin/'},close(){}}});assert.equal(f.opened.length,0);
  f.windows([]);await f.fire('notificationclick',{notification:{data:{url:target},close(){}}});assert.deepEqual(f.opened,[target]);
});
