const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const TopicDictionary=require('../assets/topic-dictionary.js');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {parseHTML}=require('linkedom');
const StudioCore=require('../assets/studio-core.js');
const StudioPrint=require('../assets/print-layout.js');
const root=path.join(__dirname,'..');
function launch({failLetterOnce=''}={}){
  const {window,document}=parseHTML(fs.readFileSync(path.join(root,'index.html'),'utf8'));
  // Linkedom does not implement browser-only dialog, select setters, or layout.
  document.querySelectorAll('dialog').forEach(d=>{d.showModal=()=>d.setAttribute('open','');d.close=()=>d.removeAttribute('open');});
  document.querySelectorAll('select').forEach(s=>Object.defineProperty(s,'value',{get(){return [...this.options].find(o=>o.selected)?.value||this.options[0]?.value||'';},set(v){for(const o of this.options)o.selected=o.value===v;},configurable:true}));
  let app=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
  app=app.replace('window.addEventListener("DOMContentLoaded", init);',`
    persistState = async () => true;
    persistHistory = () => {};
    confirmModal = async () => true;
    stateChanged = () => {renderBooks();renderTopics();};
    window.__studio = {emptyBoard,commitBoard,openTopicInConstructor,switchTab,autoSaveMetaOnly,moveHistory,
      generateAllBookGrids,boardQuality,parseWords,findOccurrences,validCells,openExport,renderExport,exportData,
      performExport, newGame, exportBookXLSX, openBook, importBackup, withPrintDensity,
      getGame:()=>game, state:()=>state, current:()=>currentBoardEntity().value,
      setGenerator:fn=>generateGrid=fn, attachBook:(book)=>state.books[book.id]=book,
      copyText,parseBatchInput,renderAnswerPaths,createTypographySVG,setAnswers:v=>{showAnswers=v;renderConstructor()},
      stable,restoreAcknowledgement,validateState,getSync:()=>Sync,setState:next=>{state=next;},
      restoreHistory:()=>{editorHistory=new StudioCore.History(editorHistory.serialize());},
      initialize:()=>{bindEvents();bindStudioEvents();Reverse.init();renderConstructor(true);renderBooks();renderTopics();}
    };
  `);
  const fetch=async url=>{
    if(!url.includes('lexicon/'))return {ok:true,text:async()=>"apple\t/ˈæpəl/\nzebra\t/ˈzibɹə/"};
    if(failLetterOnce && url.endsWith('/'+failLetterOnce+'.json.gz')){
      failLetterOnce='';return new Response(null,{status:503});
    }
    return new Response(fs.readFileSync(path.join(root,url)));
  };
  const context={window,document,fetch,TopicDictionary,Response,DecompressionStream,StudioCore,StudioPrint,crypto:webcrypto,console,navigator:{},performance:{now:()=>Date.now()},setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,10)),clearTimeout,setInterval:()=>0,Uint8Array,TextEncoder,TextDecoder,Blob,URL};
  vm.runInNewContext(app,context);
  const api=window.__studio;api.initialize();
  return {api,window,document,navigator:context.navigator,$:id=>document.getElementById(id)};
}
async function waitFor(fn){
  for(let i=0;i<200;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.fail('Timed out waiting for dictionary');
}
function board(api,name='Космос',word='ОРБИТА'){
  const b=api.emptyBoard();b.id=name;b.name=name;b.raw=word;b.words=[word];b.grid=Array(225).fill('Х');for(let i=0;i<word.length;i++)b.grid[i]=word[i];b.placements=[{word,cells:[...word].map((_,i)=>i)}];return b;
}
function book(api){const a=board(api,'Первая','ЛУНА'),b=board(api,'Вторая','КОМЕТА');return {id:'book-one',title:'Книга',settings:a.settings,topics:[{...a,id:'topic-a'},{...b,id:'topic-b'}],updatedAt:1};}

test('actual HTML initializes all controls and has unique IDs',()=>{
  const {document,$}=launch();
  const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.equal($('constructorGrid').children.length,225);
  assert.equal(document.querySelectorAll('nav [data-tab]').length,3);
  assert.equal($('undoButton').disabled,true);
  assert.match($('qualityDetails').textContent,/Добавьте слова/);
  for(const m of fs.readFileSync(path.join(root,'assets/app.js'),'utf8').matchAll(/\$\(["']([^"']+)["']\)/g))assert.ok(document.getElementById(m[1]),`missing element ${m[1]}`);
});
test('undo and redo restore grids and metadata, isolated per book topic and free draft',async()=>{
  const {api,$}=launch();
  api.commitBoard(board(api,'Свободная','СОЛНЦЕ'));
  api.attachBook(book(api));api.openTopicInConstructor('book-one',0);
  $('topicName').value='Новое название';$('wordsInput').value='ЛУНА';api.autoSaveMetaOnly();
  assert.equal(api.state().books['book-one'].topics[0].name,'Новое название');
  api.moveHistory(-1);assert.equal(api.current().name,'Первая');
  api.moveHistory(1);assert.equal(api.current().name,'Новое название');
  api.openTopicInConstructor('book-one',1);api.commitBoard(board(api,'Другая','МАРС'));
  api.openTopicInConstructor('book-one',0);api.moveHistory(-1);assert.equal(api.current().name,'Первая');
  assert.equal(api.state().books['book-one'].topics[1].name,'Другая');
  await api.switchTab('constructor');assert.equal(api.current().name,'Свободная');
  api.restoreHistory();api.moveHistory(-1);assert.equal(api.current().words.length,0);
  api.moveHistory(1);assert.equal(api.current().name,'Свободная');
});
test('safe batch generation preserves existing layouts and generates only missing ones',async()=>{
  const {api}=launch();const b=book(api);b.topics[1].grid=null;b.topics[1].placements=[];api.attachBook(b);
  api.openTopicInConstructor(b.id,0);await api.switchTab('books');
  const before=JSON.stringify(b.topics[0]);let calls=0;
  api.setGenerator(async()=>{calls++;const x=board(api,'Вторая','КОМЕТА');return {grid:x.grid,placements:x.placements};});
  await api.generateAllBookGrids(false);
  assert.equal(calls,1);assert.equal(JSON.stringify(b.topics[0]),before);assert.equal(b.topics[1].placements.length,1);
  await api.generateAllBookGrids(false);assert.equal(calls,1);
  await api.generateAllBookGrids(true);assert.equal(calls,3);
});
test('quality catches edited words, ambiguous occurrences, mixed alphabets and stale answers',()=>{
  const {api}=launch();const b=board(api);
  assert.equal(api.boardQuality(b).ready,true);
  b.raw='ОРБИТА ЗВЕЗДА';assert.equal(api.boardQuality(b).ready,false);
  assert.ok(api.boardQuality(b).issues.some(i=>i.title==='Слова изменились'));
  b.raw='ОРБИТА';b.grid[30]='О';b.grid[31]='Р';b.grid[32]='Б';b.grid[33]='И';b.grid[34]='Т';b.grid[35]='А';
  assert.ok(api.boardQuality(b).issues.some(i=>i.title.startsWith('Несколько')));
  b.raw='ОРБИTА';assert.ok(api.boardQuality(b).issues.some(i=>i.title==='Смешаны алфавиты'));
  b.raw='ОРБИТА';b.placements[0].cells=[100,101,102,103,104,105];assert.equal(api.boardQuality(b).ready,false);
});
test('export preview does not modify data and blocks incomplete print output',()=>{
  const {api,$}=launch();api.commitBoard(board(api));const before=JSON.stringify(api.state());api.openExport();
  assert.equal($('performExportButton').disabled,false);assert.match($('printPreview').srcdoc,/ОРБИТА/);
  assert.equal(JSON.stringify(api.state()),before);
  $('wordsInput').value='ОРБИТА НЕПТУН';api.autoSaveMetaOnly();api.renderExport();assert.equal($('performExportButton').disabled,true);
  $('exportFormat').value='json';api.renderExport();assert.equal($('performExportButton').disabled,false);
  assert.equal(JSON.stringify(api.current().words),JSON.stringify(['ОРБИТА']));
});
test('contextual play and audit use the book grid; main Constructor still returns free work',async()=>{
  const {api,$,window}=launch();api.commitBoard(board(api,'Свободная','СОЛНЦЕ'));api.attachBook(book(api));api.openTopicInConstructor('book-one',0);
  $('editorPlayButton').click();assert.equal(api.getGame().board.name,'Первая');
  await api.switchTab('constructor',{bookEditor:true});$('editorAuditButton').click();assert.equal($('reverseWords').value,'ЛУНА');
  assert.equal(api.current().name,'Первая');await api.switchTab('constructor');assert.equal(api.current().name,'Свободная');
  const settings=$('dirH');settings.checked=false;settings.dispatchEvent(new window.Event('change'));assert.equal(api.current().settings.h,false);api.moveHistory(-1);assert.equal(api.current().settings.h,true);
});
test('print pagination handles 58 topics with separate answer pages and escapes content',()=>{
  const {api}=launch();const boards=Array.from({length:58},(_,i)=>board(api,`Тема ${i+1}`));boards[0].name='<script>alert(1)</script>';
  const pages=StudioPrint.pages({title:'Книга',boards,book:true,sheets:'both'});
  assert.equal(pages.length,120); // cover + three contents + 58 puzzles + 58 answers
  assert.match(pages[1],/<span>5<\/span>/);assert.match(pages[2],/<span>29<\/span>/);
  const html=StudioPrint.documentHTML('Книга',pages.join(''));
  assert.equal(html.includes('<script>alert'),false);assert.match(html,/&lt;script&gt;/);
  assert.equal(StudioPrint.pages({title:'x',boards,sheets:'answers'}).length,58);
  assert.equal(StudioPrint.pages({title:'x',boards:[boards[0]],sheets:'puzzle'}).length,1);
});
test('history truncates redo branches, caps versions, and restores serialization',()=>{
  const h=new StudioCore.History();let old={name:'0',grid:Array(225).fill('А')};
  for(let i=1;i<=40;i++){const next={...old,name:String(i)};h.record('free',old,next);old=next;}
  assert.equal(h.get('free',old).entries.length,30);const back=h.move('free',old,-1);assert.equal(back.name,'39');
  h.record('free',back,{...back,name:'new'});assert.equal(h.move('free',{...back,name:'new'},1),null);
  const restored=new StudioCore.History(h.serialize());assert.equal(restored.move('free',{...back,name:'new'},-1).name,'39');
});


test('clipboard confirms success only after Clipboard API writes actual text',async()=>{
  const {api,window,navigator,$}=launch();
  window.isSecureContext=true;
  const copied=[];
  navigator.clipboard={writeText:async text=>{copied.push(text);}};
  assert.equal(await api.copyText('A\tB\nC'),true);
  assert.deepEqual(copied,['A\tB\nC']);
  assert.match($('toasts').textContent,/Скопировано/);
});

test('clipboard denial never reports a successful export',async()=>{
  const {api,window,navigator,$}=launch();
  window.isSecureContext=true;
  navigator.clipboard={writeText:async()=>{throw Error('denied');}};
  assert.equal(await api.copyText('private'),false);
  assert.match($('toasts').textContent,/Не удалось скопировать/);
  api.commitBoard(board(api));
  api.openExport();
  Object.defineProperty($('exportFormat'),'value',{get:()=> 'tsv',configurable:true});
  api.renderExport();
  await api.performExport();
  assert.match($('exportStatus').textContent,/Копирование не выполнено/);
  assert.doesNotMatch($('exportStatus').textContent,/Готово/);
});

test('visible answers show directional strokes, a start marker and an end arrow',()=>{
  const {api,$}=launch();
  api.commitBoard(board(api));
  api.setAnswers(true);
  const grid=$('constructorGrid');
  grid.getBoundingClientRect=()=>({left:0,top:0,width:300,height:300});
  [...grid.children].filter(el=>el.classList.contains('cell')).forEach((el,index)=>{
    el.getBoundingClientRect=()=>({left:(index%15)*20,top:Math.floor(index/15)*20,width:20,height:20});
  });
  api.renderAnswerPaths();
  const overlay=grid.querySelector('.answer-routes');
  assert.ok(overlay);
  assert.equal(overlay.querySelectorAll('line').length,2);
  assert.equal(overlay.querySelectorAll('circle').length,1);
  assert.equal(overlay.querySelectorAll('polygon').length,1);
  assert.ok($('constructorWords').querySelector('.route-chip'));
});

test('batch import retains newline-separated words and splits large topics into groups of 20',()=>{
  const {api}=launch();
  const multi=api.parseBatchInput('# Animals\nCAT\nDOG\nFOX\n\n# Fruits\nPEAR\nAPPLE');
  assert.equal(multi.topics.length,2);
  assert.deepEqual(Array.from(multi.topics[0].words),['CAT','DOG','FOX']);
  const adjacent=api.parseBatchInput('Mythical Creatures\nDRAGON, UNICORN, MERMAID\nDinosaurs (Jurassic Park)\nTREX, RAPTOR, FOSSIL');
  assert.equal(adjacent.topics.length,2);
  assert.equal(adjacent.topics[1].name,'Dinosaurs (Jurassic Park)');
  const words=Array.from({length:47},(_,i)=>String.fromCharCode(65+Math.floor(i/26))+String.fromCharCode(65+i%26));
  const large=api.parseBatchInput('# Large\n'+words.join(', '),true);
  assert.deepEqual(Array.from(large.topics,t=>t.words.length),[20,20,7]);
});

test('printed answer pages contain visible word routes and arrows',()=>{
  const {api}=launch();
  const html=StudioPrint.pages({title:'Answers',boards:[board(api)],sheets:'answers'}).join('');
  assert.match(html,/answer-routes-print/);
  assert.match(html,/<polygon points=/);
  assert.match(StudioPrint.documentHTML('Answers',html),/answer-routes-print/);
});

test('real export action puts the entire TSV grid in the clipboard',async()=>{
  const {api,$,window,navigator}=launch();
  window.isSecureContext=true;
  let copied='';
  navigator.clipboard={writeText:async text=>{copied=text;}};
  api.commitBoard(board(api));
  api.openExport();
  Object.defineProperty($('exportFormat'),'value',{get:()=> 'tsv',configurable:true});
  await api.performExport();
  assert.equal(copied.split('\n').length,15);
  assert.equal(copied.split('\n')[0].split('\t').length,15);
  assert.equal($('exportStatus').textContent,'Готово.');
});

test('typography SVG answer uses slim routes and end arrows, not opaque blocks',()=>{
  const {api}=launch();
  const svg=api.createTypographySVG(board(api),true);
  assert.match(svg,/<polygon points=/);
  assert.doesNotMatch(svg,/stroke-width="30"/);
  assert.match(svg,/stroke-width="6"/);
});


function legacyStable(value){
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(legacyStable).join(',')+']';
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+legacyStable(value[key])).join(',')+'}';
}

test('canonical sync JSON omits undefined settings and always round-trips',()=>{
  const {api}=launch();
  const b=book(api);
  b.topics.forEach(topic=>delete topic.settings);
  api.attachBook(b);
  const validated=api.validateState(api.state());
  const serialized=api.stable(validated);
  assert.ok(!serialized.includes('":undefined'));
  assert.doesNotThrow(()=>JSON.parse(serialized));
  assert.equal(JSON.parse(serialized).books['book-one'].topics[0].settings,undefined);
  assert.deepEqual(JSON.parse(serialized),JSON.parse(api.stable(JSON.parse(serialized))));
});

test('legacy corrupted sync acknowledgement is repaired without discarding books',()=>{
  const {api}=launch();
  const b=book(api);
  b.topics.forEach(topic=>delete topic.settings);
  api.attachBook(b);
  const validated=api.validateState(api.state());
  const broken=legacyStable(validated);
  assert.match(broken,/"settings":undefined/);
  const restored=api.restoreAcknowledgement(broken);
  assert.equal(restored.uncertain,false);
  assert.equal(restored.ack,api.stable(validated));
  assert.deepEqual(JSON.parse(restored.ack).books['book-one'].topics.map(t=>t.name),['Первая','Вторая']);
});

test('restored legacy acknowledgement synchronizes without overwriting cloud books',async()=>{
  const {api,$}=launch();
  const b=book(api);b.topics.forEach(topic=>delete topic.settings);api.attachBook(b);
  const remote=api.validateState(api.state());
  // Actual page startup also validates the local persisted state first.
  api.setState(remote);
  const sync=api.getSync(),calls=[];
  sync.request=async method=>{calls.push(method);return {data:{revision:11,state:remote}}};
  await sync.init({base:11,ack:legacyStable(remote)});
  assert.deepEqual(calls,['GET']);
  assert.equal(sync.uncertainAck,false);
  assert.equal(sync.conflict,null);
  assert.match($('syncButton').textContent,/Облако: сохранено/);
  assert.equal(api.state().books['book-one'].topics.length,2);
});

test('irreparable legacy sync acknowledgement requires explicit conflict choice',async()=>{
  const {api,$}=launch();
  const remote=api.validateState(api.state());
  api.attachBook(book(api));
  const calls=[],sync=api.getSync();
  sync.request=async method=>{calls.push(method);return {data:{revision:11,state:remote}}};
  await sync.init({base:11,ack:'{"settings":undefined,"corrupted"'});
  assert.equal(sync.uncertainAck,true);
  assert.ok(sync.conflict);
  assert.deepEqual(calls,['GET']);
  assert.ok($('syncConflict').hasAttribute('open'));
  assert.ok(api.state().books['book-one']);
});


test('export preview survives closing and reopening without refreshing the page',()=>{
  const {api,$}=launch();
  api.commitBoard(board(api,'Космос','ОРБИТА'));
  $('editorExportButton').click();
  const original=$('printPreview');
  assert.match(original.srcdoc,/ОРБИТА/);
  assert.equal($('exportDialog').hasAttribute('open'),true);
  $('closeExportButton').click();
  // Simulate Chromium discarding the hidden iframe's previous rendering context.
  original.srcdoc='';
  $('editorExportButton').click();
  const reopened=$('printPreview');
  assert.notStrictEqual(reopened,original);
  assert.match(reopened.srcdoc,/ОРБИТА/);
  assert.equal($('exportDialog').hasAttribute('open'),true);
  $('closeExportButton').click();
  api.commitBoard(board(api,'Новая сетка','КОМЕТА'));
  $('editorExportButton').click();
  const third=$('printPreview');
  assert.notStrictEqual(third,reopened);
  assert.match(third.srcdoc,/КОМЕТА/);
  assert.doesNotMatch(third.srcdoc,/ОРБИТА/);
});

test('reopened export preview still switches PDF pages and SVG formats',()=>{
  const {api,$}=launch();
  api.commitBoard(board(api,'Галактика','ПЛАНЕТА'));
  api.openExport();
  $('exportDialog').close();
  api.openExport();
  const preview=$('printPreview');
  assert.match(preview.srcdoc,/ПЛАНЕТА/);
  assert.match($('previewPageCount').textContent,/1 \/ 2/);
  $('previewNext').click();
  assert.equal($('previewPageCount').textContent,'2 / 2');
  // Linkedom's select value emulation does not reliably reflect option updates.
  Object.defineProperty($('exportFormat'),'value',{get:()=> 'svg',configurable:true});
  api.renderExport();
  assert.match($('printPreview').srcdoc,/<svg/);
  $('exportDialog').close();
  api.openExport();
  assert.notStrictEqual($('printPreview'),preview);
  assert.match($('printPreview').srcdoc,/<svg/);
});
test('book glossary deduplicates, sorts, prints last and preserves manual IPA on restore',async()=>{
  const {api,$}=launch();
  const b=book(api);b.topics[0].words=['ZEBRA','Apple'];b.topics[1].words=['APPLE','OOV'];
  for(const t of b.topics)t.raw=t.words.join(' ');
  api.attachBook(b);api.openTopicInConstructor(b.id,0);
  const original=JSON.stringify(b.topics);
  api.openExport('book');await new Promise(resolve=>setTimeout(resolve,10));
  $('editGlossary').click();
  assert.match($('glossaryCount').textContent,/Слов: 3 · без транскрипции: 1/);
  $('glossaryCorrections').value='oov /u/';$('saveGlossary').click();
  assert.equal(api.validateState(api.state()).books[b.id].pronunciations.oov,'/u/');
  $('closeGlossary').click();$('previewGlossary').click();
  const html=$('printPreview').srcdoc;
  assert.ok(html.indexOf('<b>apple')<html.indexOf('<b>oov'));
  assert.ok(html.indexOf('<b>oov')<html.indexOf('<b>zebra'));
  assert.match(html,/ˈæpəl/);assert.match(html,/\/u\//);
  assert.equal(JSON.stringify(b.topics),original);
});
test('copy book or selected topics, marking missing and manual entries, without changing book',async()=>{
  const {api,$,navigator,window}=launch();
  const b=book(api);
  b.topics[0].words=['APPLE','XXQZZ'];b.topics[1].words=['APPLE','ZEBRA'];
  for(const t of b.topics)t.raw=t.words.join(' ');
  b.pronunciations={zebra:'/example/'};api.attachBook(b);api.openTopicInConstructor(b.id,0);
  const old=JSON.stringify(b);const copied=[];window.isSecureContext=true;
  navigator.clipboard={writeText:async text=>copied.push(text)};
  await waitFor(()=>$('topicIpaList').textContent.includes('Нет перевода'));
  assert.match($('topicIpaList').textContent,/xxqzzНет транскрипции/);
  await $('copyTopicIpa').onclick();
  assert.match(copied[0],/apple\t\/ˈæpəl\/\t[^\n]*Первая\tСловарь/);
  assert.match(copied[0],/xxqzz\t/);
  $('glossaryButton').click();await $('copyGlossary').onclick();
  assert.match(copied[1],/Первая \/ Вторая/);
  assert.match(copied[1],/zebra\t\/example\/[^\n]+Ручная запись/);
  $('clearGlossary').click();assert.ok($('copyGlossary').disabled);
  const boxes=$('glossaryTopics').querySelectorAll('input');boxes[1].checked=true;boxes[1].onchange();
  await $('copyGlossary').onclick();assert.doesNotMatch(copied[2],/xxqzz/);
  $('selectAllGlossary').click();$('onlyMissing').checked=true;$('onlyMissing').onchange();
  await $('copyGlossary').onclick();assert.match(copied[3],/^xxqzz\tНет транскрипции\tНет перевода\tПервая\t$/);
  assert.equal(JSON.stringify(b),old);
});

test('dictionary uses attested US IPA, keeps spelling alternatives pending and scopes senses to a topic',async()=>{
  const {api,$,navigator,window}=launch();
  const b=book(api);
  Object.assign(b.topics[0],{name:'Бейсбол',words:['BAT','HOODIE','BLACKHOLE'],raw:'BAT HOODIE BLACKHOLE'});
  Object.assign(b.topics[1],{name:'Животные',words:['BAT'],raw:'BAT'});
  api.attachBook(b);api.openTopicInConstructor(b.id,0);
  await waitFor(()=>$('topicIpaList').textContent.includes('/ˈhʊdi/'));
  const entry=(id,w)=>[...$(id).querySelectorAll('p')].find(p=>p.querySelector('b').textContent===w);
  assert.match(entry('topicIpaList','bat').textContent,/По теме: би́та/);
  const hole=entry('topicIpaList','blackhole');
  assert.match(hole.textContent,/Нет транскрипции/);
  hole.querySelector('button').click();
  assert.match($('senseIpa').textContent,/black hole · \/blæk ˈhoʊl\//);
  Object.defineProperty($('senseIpa'),'value',{get:()=> '0',configurable:true});
  $('senseRu').value='чёрная дыра';$('saveSense').click();
  assert.match(entry('topicIpaList','blackhole').textContent,/Wiktionary · US · выбрано/);
  Object.defineProperty($('senseIpa'),'value',{get:()=> '',configurable:true});
  for(const [index,translation] of [[0,'бита'],[1,'летучая мышь']]){
    api.openTopicInConstructor(b.id,index);
    const bat=entry('topicIpaList','bat');
    if(index)assert.match(bat.textContent,/По теме: лету́чая мышь/);
    bat.querySelector('button').click();
    $('senseRu').value=translation;$('saveSense').click();
  }
  $('glossaryButton').click();
  const copied=[];window.isSecureContext=true;navigator.clipboard={writeText:async t=>copied.push(t)};
  await $('copyGlossary').onclick();
  assert.match(copied[0],/bat\t[^\n]*бита\tБейсбол/);
  assert.match(copied[0],/bat\t[^\n]*летучая мышь\tЖивотные/);
  const restored=api.validateState(api.state()).books[b.id];
  assert.equal(restored.topics[0].wordNotes.words.blackhole.head,'black hole');
  assert.equal(restored.topics[1].wordNotes.words.bat.ru,'летучая мышь');
});

test('failed lexical shard can be retried and an unconfirmed sense never passes glossary print validation',async()=>{
  const {api,$}=launch({failLetterOnce:'b'});
  const b=book(api);
  b.topics=[board(api,'Бейсбол','BAT')];
  api.attachBook(b);api.openTopicInConstructor(b.id,0);
  await waitFor(()=>$('topicIpaStatus').textContent.includes('Словарь недоступен'));
  $('findTopicWords').click();
  await waitFor(()=>$('topicIpaList').textContent.includes('По теме: би́та'));
  api.openExport('book');
  assert.match($('glossarySummary').textContent,/Без перевода: 1/);
  assert.equal($('performExportButton').disabled,true);
  $('editGlossary').click();$('glossaryList').querySelector('button').click();
  $('saveSense').click();$('closeGlossary').click();api.renderExport();
  assert.equal($('performExportButton').disabled,false);
  $('previewGlossary').click();assert.match($('printPreview').srcdoc,/би́та/);
});

test('pause blocks keyboard selection, restart resets the same puzzle and a new version loads separately',async()=>{
  const {api,$,window}=launch();
  api.commitBoard(board(api,'Питомцы','КОТ'));
  $('editorPlayButton').click();
  function solve(){
    for(const key of ['Enter','ArrowRight','ArrowRight','Enter']){
      const event = new window.Event('keydown');
      event.key=key;
      $('playGrid').dispatchEvent(event);
    }
  }
  $('playPause').click();
  assert.equal(api.getGame().manualPaused,true);
  solve();
  assert.equal(api.getGame().completed,false);
  $('playPause').click();
  solve();
  assert.equal(api.getGame().completed,true);
  assert.ok($('victoryDialog').hasAttribute('open'));
  $('victoryClose').click();
  api.commitBoard(board(api,'Птицы','СОВА'));
  await $('playRestart').onclick();
  assert.equal(api.getGame().board.name,'Питомцы');
  assert.equal(api.getGame().completed,false);
  assert.equal($('playCounter').textContent,'0 / 1');
  await $('playLoadNew').onclick();
  assert.equal(api.getGame().board.name,'Птицы');
  assert.ok($('playNewBoard').hidden);
});

test('book filters use the edited list, moving a filtered topic reorders every export without changing grids',async()=>{
  const {api,$,window}=launch();
  const b=book(api);
  api.attachBook(b);
  api.openTopicInConstructor(b.id,0);
  $('wordsInput').value='НЕБО';
  api.autoSaveMetaOnly();
  $('backToBookBtn').click();
  const rows=$('bookTopicsTableBody').children;
  assert.equal(rows[0].querySelector('.col-words').textContent,'НЕБО');
  assert.equal(rows[0].dataset.status,'errors');
  assert.equal(rows[1].dataset.status,'ready');
  $('bookSearch').value='небо';
  $('bookSearch').oninput();
  assert.ok(!rows[0].hidden && rows[1].hidden);
  const topic=b.topics[0],before=JSON.stringify(topic);
  rows[0].querySelector('.order-button').click();
  $('movePosition').value='2';
  $('moveForm').onsubmit(new window.Event('submit'));
  assert.strictEqual(b.topics[1],topic);
  assert.equal(JSON.stringify(topic),before);
  $('resetBookSearch').click();
  api.openExport('book');
  assert.deepEqual(Array.from(api.exportData().boards,x=>x.id),['topic-b','topic-a']);
  assert.equal($('exportFix').textContent,'К теме № 2 →');
  $('exportFix').click();
  assert.equal(api.current().raw,'НЕБО');
  assert.equal(api.current().words[0],'ЛУНА');
});

test('export does not auto-generate a missing grid when navigating to a problem',()=>{
  const {api,$}=launch();
  const b=book(api);
  b.topics[1].grid=null;b.topics[1].placements=[];
  api.attachBook(b);
  api.openBook(b.id);
  let calls=0;
  api.setGenerator(async()=>{calls++;});
  api.openExport('book');
  $('exportFix').click();
  assert.equal(calls,0);
  assert.equal(api.current().name,'Вторая');
  assert.equal(b.topics[1].grid,null);
});

test('cleared input stays empty across book navigation and cannot overwrite a saved grid',()=>{
  const {api,$}=launch();
  const b=book(api);
  api.attachBook(b);
  api.openTopicInConstructor(b.id,0);
  $('saveTopicButton').click();
  const original=JSON.stringify(api.state().topics);
  $('wordsInput').value='ПЛАНЕТА';api.autoSaveMetaOnly();
  $('saveTopicButton').click();
  assert.equal(JSON.stringify(api.state().topics),original);
  assert.ok($('editorPlayButton').disabled);
  $('wordsInput').value='';api.autoSaveMetaOnly();
  api.openTopicInConstructor(b.id,1);
  api.openTopicInConstructor(b.id,0);
  assert.equal($('wordsInput').value,'');
  assert.equal(api.boardQuality(api.current()).ready,false);
});

test('import validates every topic before changing any data and preserves duplicate books as copies',async()=>{
  const {api}=launch();
  const b=book(api);api.attachBook(b);
  const snapshot=JSON.stringify(api.state());
  const file=data=>({text:async()=>JSON.stringify(data)});
  await api.importBackup(file({topics:[{name:'OK',words:['CAT']},{name:'bad',words:['DOG'],board:{grid:[]}}]}));
  assert.equal(JSON.stringify(api.state()),snapshot);
  await api.importBackup(file({format:'WordVaultBackup',version:4,state:api.state()}));
  assert.equal(Object.keys(api.state().books).length,2);
  assert.strictEqual(api.state().books[b.id],b);
});

test('mass import uses latest text even while preview is pending and reports skipped words',()=>{
  const {api,$,window}=launch();
  const b=book(api);api.attachBook(b);api.openBook(b.id);
  $('openBatchImportBtn').click();
  $('batchSampleBtn').click();
  $('batchImportText').value='Птицы:\nСОВА, ОРЁЛ, СОВА, Я';
  $('batchImportText').dispatchEvent(new window.Event('input'));
  $('batchImportApply').click();
  assert.equal(b.topics.length,3);
  assert.equal(b.topics[2].name,'Птицы');
  assert.deepEqual(Array.from(b.topics[2].words),['СОВА','ОРЕЛ']);
  assert.match($('batchWarnings').textContent,/повторов/);
  assert.match($('batchWarnings').textContent,/пропущено/);
});

test('glossary can find missing translations and search Russian text even without an accent',async()=>{
  const {api,$}=launch();
  const b=book(api);
  b.topics=[board(api,'Дом','CAT'),board(api,'Звери','BAT')];
  b.topics[0].wordNotes={theme:'Дом',words:{cat:{ru:'ко́т'}}};
  api.attachBook(b);api.openBook(b.id);
  $('glossaryButton').click();
  await waitFor(()=>$('glossaryList').textContent.includes('ко́т')&&!$('copyGlossary').disabled);
  $('onlyUntranslated').checked=true;$('onlyUntranslated').onchange();
  assert.doesNotMatch($('glossaryList').textContent,/ко́т/);
  assert.match($('glossaryList').textContent,/bat/);
  $('onlyUntranslated').checked=false;$('onlyUntranslated').onchange();
  $('glossarySearch').value='КОТ';$('glossarySearch').oninput();
  $('glossaryList').querySelector('button').click();
  assert.equal($('senseHeading').textContent,'cat');
  assert.equal($('senseRu').value,'ко́т');
});

test('blocked popup reports an actionable error and page jump stays in range',async()=>{
  const {api,$,window}=launch();
  api.commitBoard(board(api));
  api.openExport();
  $('previewPage').value='200';
  $('previewPage').onchange();
  assert.equal($('previewPageCount').textContent,'2 / 2');
  assert.match($('printPreview').srcdoc,/ОТВЕТЫ/);
  window.open=()=>null;
  await api.performExport();
  assert.match($('exportStatus').textContent,/заблокировал/);
  assert.equal($('performExportButton').disabled,false);
});

test('PNG output contains a single 300 dpi physical pixel density chunk',async()=>{
  const {api}=launch();
  const original=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')]);
  const first=await api.withPrintDensity(original);
  const bytes=Buffer.from(await (await api.withPrintDensity(first)).arrayBuffer());
  const pos=bytes.indexOf('pHYs');
  assert.ok(pos>0);
  assert.equal(bytes.lastIndexOf('pHYs'),pos);
  assert.equal(bytes.readUInt32BE(pos+4),11811);
  assert.equal(bytes.readUInt32BE(pos+8),11811);
  assert.equal(bytes[pos+12],1);
});

test('long entries reserve space on A4 and the contents preserve correct page numbers',()=>{
  const {api}=launch();
  const title='Длинная тема '.repeat(9).trim();
  const boards=Array.from({length:24},()=>board(api,title));
  const glossary=Array.from({length:16},(_,i)=>[
    'term'+i,'/'+ 'a'.repeat(110) +'/', 'Ручная запись',
    {english:true,ru:'а'.repeat(120),disambiguate:true,topics:[boards[0]]}
  ]);
  const pages=StudioPrint.pages({title,book:true,boards,glossary});
  const contents=pages.filter(p=>p.includes('class="toc"'));
  const dictionary=pages.filter(p=>p.includes('class="glossary"'));
  assert.ok(contents.length>1 && dictionary.length>1);
  assert.match(contents[0],new RegExp('<span>'+(2+contents.length)+'</span>'));
  assert.equal(dictionary.join('').match(/class="entry"/g).length,16);
  assert.equal(pages.length,1+contents.length+48+dictionary.length);
});

test('compact PDF preserves all letters, routes and row-major numbering for 50 boards',()=>{
  const {api}=launch();
  const boards=Array.from({length:50},(_,i)=>board(api,'Тема '+(i+1)));
  boards[0].placements.push({word:'ЛУНА',cells:[47,32,17,2]});
  const before=JSON.stringify(boards);
  const pages=StudioPrint.pages({title:'Печать',book:true,boards,sheets:'answers',answerLayout:'four'});
  assert.equal(pages.length,13);
  const numbers=[];
  for(const [i,page] of pages.entries()){
    const {document}=parseHTML(page);
    const cards=document.querySelectorAll('.answer-card');
    assert.equal(cards.length,i===12?2:4);
    for(const card of cards){
      numbers.push(Number(card.querySelector('header b').textContent.replace('№ ','')));
      assert.equal(card.querySelectorAll('svg text').length,225);
    }
  }
  assert.deepEqual(numbers,Array.from({length:50},(_,i)=>i+1));
  assert.match(pages[0],/x1="125" y1="210" x2="125" y2="30"/);
  assert.equal(JSON.stringify(boards),before);
});

test('print order resolves titles strictly, reports ambiguous or missing rows and numbers',()=>{
  const topics=['A & B','K-Pop','School','School','100 Years'].map((name,i)=>({name,id:String(i)}));
  const parse=text=>StudioPrint.parsePrintOrder(text,topics);
  assert.deepEqual(parse('1. k–pop\n2. A and B').ids,['1','0']);
  assert.deepEqual(parse('@4 School\n100 Years').ids,['3','4']);
  for(const input of ['School','@1 School','Missing','1. K-pop\n3. A & B','K-pop\nK–pop',''])assert.ok(parse(input).error,input);
});

test('book PDF selection and layout have independent undo, preserve grids, and keep JSON complete',()=>{
  const {api,$}=launch();
  const b=book(api);
  b.topics.push({...board(api,'Третья','ВЕНЕРА'),id:'c'});
  api.attachBook(b);api.openBook(b.id);api.openExport('book');
  const before=JSON.stringify(b);
  $('editPrintOrder').click();
  $('printOrderText').value='1. Третья\n2. Первая';
  $('printOrderText').oninput();$('applyPrintOrder').click();
  const ids=()=>Array.from(api.exportData().boards,t=>t.id);
  assert.deepEqual(ids(),['c','topic-a']);
  Object.defineProperty($('answerLayout'),'value',{configurable:true,writable:true,value:'single'});
  $('answerLayout').onchange();
  $('undoPrintOrder').click();assert.deepEqual(ids(),['topic-a','topic-b','c']);
  assert.equal(api.exportData().answerLayout,'single');
  $('redoPrintOrder').click();$('undoAnswerLayout').click();
  assert.deepEqual(ids(),['c','topic-a']);assert.equal(api.exportData().answerLayout,'four');
  $('redoAnswerLayout').click();assert.equal(api.exportData().answerLayout,'single');
  $('exportDialog').close();api.openExport('book');assert.deepEqual(ids(),['c','topic-a']);
  assert.equal(JSON.stringify(b),before);
  Object.defineProperty($('exportFormat'),'value',{configurable:true,writable:true,value:'json'});
  api.renderExport();assert.equal(ids().length,3);assert.equal($('printTopicsOption').hidden,true);
  $('exportFormat').value='pdf';b.topics.pop();api.renderExport();
  assert.equal($('performExportButton').disabled,true);
  assert.equal($('previewPageCount').textContent,'0 / 0');
  $('editPrintOrder').click();assert.equal($('applyPrintOrder').disabled,true);
  $('allPrintTopics').click();$('applyPrintOrder').click();
  assert.deepEqual(ids(),['topic-a','topic-b']);
});
