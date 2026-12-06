const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function fixture(saved = null, blocked = false) {
  const text = value => ({ nodeType:3,nodeValue:value });
  class Element {
    nodeType=1; childNodes=[]; attributes={}; dataset={}; events={};
    constructor(tag,...children){this.tag=tag;children.forEach(child=>this.append(child));}
    append(child){this.childNodes.push(child);child.parentElement=this;}
    matches(selectors){return selectors.split(',').some(raw=>{const s=raw.trim();return s.startsWith('[')?this.hasAttribute(s.slice(1,-1)):this.tag===s;});}
    closest(selectors){return this.matches(selectors)?this:this.parentElement?.closest(selectors);}
    hasAttribute(key){return Object.hasOwn(this.attributes,key);}
    getAttribute(key){return this.attributes[key]??null;}
    setAttribute(key,value){this.attributes[key]=value;}
    addEventListener(name,fn){this.events[name]=fn;}
    set textContent(value){this.childNodes=[];this.append(text(value));}
    get textContent(){return this.childNodes.map(n=>n.nodeValue||n.textContent).join('');}
  }
  const heading=new Element('h2',text('Statistiques')), greeting=new Element('h1',text('Bienvenue, Alina ♡'));
  greeting.setAttribute('data-no-i18n','');
  const customer=new Element('p',text('Supprimer'));customer.setAttribute('data-no-i18n','');
  const input=new Element('input');input.value='client@example.com';input.setAttribute('placeholder','Adresse e-mail');
  const controls=[new Element('select'),new Element('select')];controls.forEach(n=>n.setAttribute('data-admin-language',''));
  const date=new Element('span');date.setAttribute('data-no-i18n','');date.setAttribute('data-admin-date','');date.dataset.adminDate='2026-12-05T10:00:00Z';
  const body=new Element('body',greeting,heading,customer,input,...controls,date),html=new Element('html',body);
  const all=()=>{const list=[];function visit(n){if(n.nodeType===1){list.push(n);n.childNodes.forEach(visit);}}visit(html);return list;};
  const events={},windowEvents={},storage=new Map(saved?[['alina-admin-language',saved]]:[]);
  const document={documentElement:html,querySelectorAll:s=>all().filter(n=>n.matches(s)),addEventListener:(name,fn)=>{(events[name]||=[]).push(fn);},dispatchEvent:event=>{for(const fn of events[event.type]||[])fn(event);}};
  const storageApi={getItem:key=>{if(blocked)throw Error('blocked');return storage.get(key);},setItem:(key,value)=>{if(blocked)throw Error('blocked');storage.set(key,value);}};
  const window={addEventListener:(name,fn)=>{windowEvents[name]=fn;}};let mutation;
  const context={window,document,Node:{ELEMENT_NODE:1,TEXT_NODE:3},localStorage:storageApi,sessionStorage:storageApi,
    CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},
    MutationObserver:class{constructor(fn){mutation=fn;}observe(){}disconnect(){}}};
  vm.createContext(context);
  for(const file of ['admin-locales.js','admin-i18n.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/js',file),'utf8'),context);
  document.dispatchEvent({type:'DOMContentLoaded'});
  return {api:window.AlinaAdminI18n,html,body,heading,greeting,customer,input,controls,date,storage,text,Element,mutate:()=>mutation(),dictionary:window.AlinaAdminLocales};
}
test('FR → EN → RU → FR translates controls and attributes while preserving French greeting and customer data',()=>{
  const f=fixture();f.api.setLanguage('en');
  assert.equal(f.heading.textContent,'Statistics');assert.equal(f.html.lang,'en');assert.equal(f.input.getAttribute('placeholder'),'Email address');
  assert.equal(f.greeting.textContent,'Bienvenue, Alina ♡');assert.equal(f.customer.textContent,'Supprimer');assert.equal(f.input.value,'client@example.com');
  f.api.setLanguage('ru');assert.equal(f.heading.textContent,'Статистика');assert.equal(f.input.getAttribute('placeholder'),'Электронная почта');
  assert.equal(f.greeting.textContent,'Bienvenue, Alina ♡');assert(f.controls.every(c=>c.value==='ru'));
  assert.equal(f.storage.get('alina-admin-language'),'ru');assert.match(f.date.textContent,/дек/);
  f.api.setLanguage('fr');assert.equal(f.heading.textContent,'Statistiques');assert.equal(f.input.getAttribute('placeholder'),'Adresse e-mail');
});
test('saved language is restored and blocked browser storage does not break switching',()=>{
  const f=fixture('ru');assert.equal(f.heading.textContent,'Статистика');f.controls[0].value='en';f.controls[0].events.change();assert.equal(f.heading.textContent,'Statistics');
  const blocked=fixture(null,true);blocked.api.setLanguage('ru');assert.equal(blocked.heading.textContent,'Статистика');
});
test('new async labels, API errors and notifications translate and switch back without copying customer content',()=>{
  const f=fixture('en');const status=new f.Element('p',f.text('Photo ajoutée à la galerie.'));f.body.append(status);f.mutate();assert.equal(status.textContent,'Photo added to the gallery.');
  status.textContent='E-mail ou mot de passe incorrect.';f.mutate();assert.equal(status.textContent,'Incorrect email or password.');
  f.api.setLanguage('ru');assert.equal(status.textContent,'Неверная почта или пароль.');f.api.setLanguage('fr');assert.equal(status.textContent,'E-mail ou mot de passe incorrect.');
});
test('numeric and date-based UI strings translate without translating values',()=>{
  const f=fixture('ru');assert.equal(f.api.translate('4 ouvertures · 1 envois confirmés sur le site'),'Открытия: 4 · успешные отправки: 1');
  assert.equal(f.api.translate('Référence 2'),'Пример 2');assert.equal(f.api.translate('3 consultation(s)'),'Просмотры: 3');
  assert.match(f.api.translate('Visites par mois.'),/месяцам/);assert.match(f.api.translate('Uniques par jour · le total de la période est dédupliqué.'),/за день/);
  assert.match(f.api.translate('Le service e-mail n’a pas confirmé l’envoi. Nouvelle tentative : 05 дек. 2026 г. à 12:00.'),/Следующая попытка/);
});
test('all static interface texts have both translations; selectors precede theme controls and greeting is excluded',()=>{
  const f=fixture();const ignored=new Set(['FR','EN','RU','ALINA','TATTOO ARTIST','×','—','↗','☀','♡','＋']);
  for(const page of ['index','reset-password']){
    const html=fs.readFileSync(path.join(__dirname,`../public/admin/${page}.html`),'utf8');
    const stripped=html.replace(/<svg[\s\S]*?<\/svg>/g,'');
    for(const match of stripped.matchAll(/>([^<>]+)</g)){
      const source=match[1].replace(/\s+/g,' ').trim();if(!source||source.startsWith('Bienvenue')||ignored.has(source)||/^\d+$/.test(source))continue;
      assert(f.dictionary[source]?.en&&f.dictionary[source]?.ru,source);
    }
    assert(html.indexOf('admin-locales.js')<html.indexOf('admin-i18n.js'));
    assert.match(html,/data-admin-language/);
  }
  const html=fs.readFileSync(path.join(__dirname,'../public/admin/index.html'),'utf8');
  assert.match(html,/<h1 id="login-title" data-no-i18n>/);assert.match(html,/<span id="welcome" data-no-i18n>/);
  const header=html.match(/<div class="header-actions">([\s\S]*?)<\/header>/)[0];assert(header.indexOf('data-admin-language')<header.indexOf('id="theme-toggle"'));
});
