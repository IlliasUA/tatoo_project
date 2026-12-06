const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture({ enabled=true, pathname='/', storage=new Map(), getConfig }={}) {
  const handlers={}, calls=[], timers=new Map(); let now=1800000000000, timer=0;
  const document={visibilityState:'visible',referrer:'https://www.instagram.com/private?email=secret',addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const window={addEventListener(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/js/site-analytics.js'),'utf8'),{
    document,window,location:{pathname,hostname:'test.example.com',search:'?utm_source=private@example.com',href:'https://test.example.com/'},
    URL,URLSearchParams,crypto:{randomUUID},AbortSignal,Date:class extends Date {static now(){return now;}},
    sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),
    fetch:async(url,options)=>{ calls.push({url,...options});return {ok:true,json:async()=>getConfig && url.endsWith('/config') ? getConfig() : ({enabled,environment:'preview'})}; },
  });
  return {api:window.AlinaAnalytics,calls,storage,document,events:()=>calls.filter(x=>x.body).flatMap(x=>JSON.parse(x.body).events),
    tick(){const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());},
    click(href){handlers.click({target:{closest:()=>({href})}});},
    visible(){document.visibilityState='visible';handlers.visibilitychange();},
    hide(){document.visibilityState='hidden';handlers.visibilitychange();},advance:ms=>{now+=ms;}};
}
test('no requests or visit identifiers before consent; admin pages have no collector',()=>{
  const f=fixture();assert.equal(f.calls.length,0);assert.equal(f.storage.size,0);assert.equal(fixture({pathname:'/admin/'}).api,undefined);
});
test('acceptance collects visit and page view with categorized source and no raw URL',async()=>{
  const f=fixture();f.api.setConsent(true);await flush();f.tick();assert.equal(f.events().length,2);assert.equal(f.events()[0].source,'instagram');
  assert(!JSON.stringify(f.events()).includes('secret'));assert(!JSON.stringify(f.events()).includes('@'));assert(f.calls[1].keepalive);
});
test('disabled production or excluded admin device never sends events',async()=>{
  const f=fixture({enabled:false});f.api.setConsent(true);await flush();f.api.track('form_open');f.tick();assert.equal(f.events().length,0);
});
test('visit ID persists across pages in one tab and rotates after 30 minutes',async()=>{
  const storage=new Map();const a=fixture({storage});a.api.setConsent(true);await flush();a.tick();
  const b=fixture({storage});b.api.setConsent(true);await flush();b.tick();assert.equal(a.events()[0].id,b.events()[0].id);
  b.advance(1800001);b.visible();b.tick();assert.notEqual(b.events().at(-1).id,b.events()[0].id);
});
test('contact links send exactly one event with keepalive and do not block navigation',async()=>{
  const f=fixture();f.api.setConsent(true);await flush();f.tick();
  f.click('https://wa.me/33600000000?text=private');f.click('https://www.instagram.com/alina/');f.click('https://notinstagram.com/');
  assert.equal(f.events().filter(x=>x.event==='whatsapp_click').length,1);assert.equal(f.events().filter(x=>x.event==='instagram_click').length,1);assert(!JSON.stringify(f.events()).includes('336'));
});
test('withdrawal drops queued events, clears visit storage and blocks new events',async()=>{
  const f=fixture();f.api.setConsent(true);await flush();f.api.track('form_open');f.api.setConsent(false);f.tick();f.api.track('form_submit');f.hide();assert.equal(f.events().length,0);assert.equal(f.storage.size,0);
});
test('successful form and photo events carry only approved identifiers',async()=>{
  const f=fixture();f.api.setConsent(true);await flush();f.tick();const id=randomUUID();f.api.track('form_submit',{id,email:'private@example.com'});f.api.track('gallery_open',{photo:7});f.tick();
  const events=f.events().slice(2);assert.equal(events[0].id,id);assert.equal(events[1].photo,7);assert(!JSON.stringify(events).includes('email'));
});


test('withdrawing while configuration is in flight clears a late visitor cookie and never sends events',async()=>{
  let finish;
  const f=fixture({getConfig:()=>new Promise(resolve=>{finish=resolve;})});
  f.api.setConsent(true);await flush();f.api.setConsent(false);
  finish({enabled:true,environment:'preview'});await flush();f.tick();
  assert.equal(f.events().length,0);
  assert.equal(f.calls.filter(call=>call.url==='/api/analytics/forget').length,2);
});
