const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const nodes = new Map(), calls = [], timers = new Map(); let next = 0, closed = false, unauthorized = 0, managed = 0;
  const $ = id => { if (!nodes.has(id)) nodes.set(id, { hidden: true, disabled: false, textContent: '', dataset: {}, open: false, events: {}, addEventListener(name,fn){this.events[name]=fn;}, click(){return this.events.click?.();}, focus(){}, showModal(){this.open=true;}, close(){this.open=false;} }); return nodes.get(id); };
  let transport = async (route,data,method) => { if(method==='PUT')closed=data.enabled; return { maintenance: { enabled: closed } }; };
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/admin/maintenance.js'),'utf8'), { globalThis: window, document: { getElementById: $ }, setTimeout(fn,delay){const id=++next;timers.set(id,{fn,delay});return id;}, clearTimeout(id){timers.delete(id);} });
  const api=window.AlinaAdminMaintenance.create({ request: async (...args)=>{calls.push(args);return transport(...args);}, onUnauthorized(){unauthorized++;api.setAuthenticated(false);},onSettings(){managed++;} });
  return { $,api,calls,timers,setTransport(fn){transport=fn;},get unauthorized(){return unauthorized;},get managed(){return managed;} };
}
test('closing and reopening require confirmation and the banner reflects server state',async()=>{
 const f=fixture();f.api.setAuthenticated(true);await flush();
 assert.equal(f.$('maintenance-toggle').disabled,false);assert.equal(f.$('maintenance-banner').hidden,true);
 f.$('maintenance-toggle').click();assert.equal(f.$('maintenance-dialog').open,true);assert.equal(f.calls.length,1);
 f.$('maintenance-cancel').click();assert.equal(f.calls.length,1);
 f.$('maintenance-toggle').click();await f.$('maintenance-confirm').click();
 assert.equal(f.calls[1][2],'PUT');assert.equal(f.calls[1][1].enabled,true);assert.equal(f.calls[1][1].confirmation,'close-site');
 assert.equal(f.$('maintenance-banner').hidden,false);assert.equal(f.$('maintenance-dialog').open,false);
 f.$('maintenance-manage').click();assert.equal(f.managed,1);
 f.$('maintenance-toggle').click();await f.$('maintenance-confirm').click();
 assert.equal(f.calls[2][1].enabled,false);assert.equal(f.calls[2][1].confirmation,'open-site');assert.equal(f.$('maintenance-banner').hidden,true);
});
test('unknown or failed state is not presented as an open site and prevents toggling',async()=>{
 const f=fixture();f.setTransport(async()=>{throw Error('offline');});f.api.setAuthenticated(true);await flush();
 assert.equal(f.$('maintenance-toggle').disabled,true);assert.equal(f.$('maintenance-status').textContent,'offline');
 f.setTransport(async()=>({maintenance:{enabled:true}}));await f.api.refresh();
 assert.equal(f.$('maintenance-banner').hidden,false);assert.equal(f.$('maintenance-toggle').disabled,false);
});
test('duplicate confirmation cannot send two updates; logout discards late results',async()=>{
 const f=fixture();f.api.setAuthenticated(true);await flush();let finish;
 f.setTransport(()=>new Promise(resolve=>{finish=resolve;}));f.$('maintenance-toggle').click();
 const pending=f.$('maintenance-confirm').click();f.$('maintenance-confirm').click();assert.equal(f.calls.length,2);
 let prevented=false;f.$('maintenance-dialog').events.cancel({preventDefault(){prevented=true;}});assert.equal(prevented,true);
 f.api.setAuthenticated(false);finish({maintenance:{enabled:true}});await pending;
 assert.equal(f.$('maintenance-banner').hidden,true);assert.equal(f.$('maintenance-toggle').disabled,true);assert.equal(f.timers.size,0);
});
test('revoked session closes the dialog and clears private controls',async()=>{
 const f=fixture();f.api.setAuthenticated(true);await flush();f.setTransport(async()=>{throw Object.assign(Error('expired'),{status:401});});
 f.$('maintenance-toggle').click();await f.$('maintenance-confirm').click();assert.equal(f.unauthorized,1);assert.equal(f.$('maintenance-dialog').open,false);assert.equal(f.$('maintenance-toggle').disabled,true);
});
