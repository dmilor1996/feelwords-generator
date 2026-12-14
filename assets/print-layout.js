/* Shared A4 layout: the preview is an actual page of the exported document. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.StudioPrint=api;})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const coord=i=>String.fromCharCode(65+i%15)+(Math.floor(i/15)+1);
  function rules(s={}){const dirs=[];if(s.h)dirs.push('по горизонтали');if(s.v)dirs.push('по вертикали');if(s.d)dirs.push('по диагонали');return `Найдите слова ${dirs.join(', ')}${s.reverse?', в том числе в обратном направлении':''}. ${s.overlap===false?'Слова не пересекаются.':'Слова могут пересекаться.'}`;}
  // Reserve extra lines for long titles, IPA variants and translations.
  // Pagination must stay deterministic in a sandboxed preview and in print.
  function splitBySpace(items,capacity,cost){
    const groups=[];
    let remaining=0;
    for(const item of items){
      const size=cost(item);
      if(size>remaining){groups.push([]);remaining=capacity;}
      groups[groups.length-1].push(item);
      remaining-=size;
    }
    return groups;
  }
  function glossarySpace([word,ipa,,details]){
    const length=(details?.ru?.length||0)+(details?.disambiguate?details.topics[0].name.length+3:0);
    return Math.max(1,Math.ceil((word.length+(ipa||'').length)/25))+
      Math.max(1,Math.ceil(length/24))+1;
  }
  function pages({title,author='',boards,book=false,sheets='both',glossary=[],answerLayout='single'}){
    const result=[];
    const puzzlePages=sheets==='answers'?[]:boards.map((b,i)=>puzzle(b,i,false));
    if(book&&sheets!=='answers'){
      result.push(`<div class="cover"><div class="eyebrow">WORDVAULT / КОЛЛЕКЦИЯ</div><h1>${esc(title)}</h1><p>${boards.length} филвордов · 15 × 15</p><div class="author">${esc(author)}</div></div>`);
      const contents=splitBySpace(boards.map((b,i)=>({name:b.name,i})),24,
        ({name})=>Math.max(1,Math.ceil((name||"").length/46)));
      let pageNumber=2+contents.length;
      const pageNumbers=puzzlePages.map(group=>{const first=pageNumber;pageNumber+=group.length;return first;});
      for(const group of contents){
        const rows=group.map(({name,i})=>`<div><span>${i+1}. ${esc(name)}</span><span>${pageNumbers[i]}</span></div>`);
        result.push(`<div class="eyebrow">СОДЕРЖАНИЕ</div><h1>Темы книги</h1><div class="toc">${rows.join('')}</div>`);
      }
    }
    if(sheets!=='answers')puzzlePages.forEach(group=>result.push(...group));
    if(sheets!=='puzzle' && answerLayout==='four'){
      for(let start=0;start<boards.length;start+=4){
        const cards=boards.slice(start,start+4).map((board,i)=>answerCard(board,start+i+1));
        result.push(`<div class="answer-sheet">${cards.join('')}</div>`);
      }
    }else if(sheets!=='puzzle'){
      boards.forEach((board,i)=>result.push(...puzzle(board,i,true)));
    }
    const columns=book?splitBySpace(glossary,24,glossarySpace):[];
    for(let i=0;i<columns.length;i+=2){
      const left=columns[i], right=columns[i+1]||[];
      const rows=[...left,...right];
      const column=items=>items.map(([word,ipa,source,details])=>`<div class="entry"><b>${esc(word)}</b><span>${esc(ipa||'Нет транскрипции')}${source==='Ручная запись'?' *':''}</span>${details?.english?`<small>${esc(details.ru||'Перевод не выбран')}${details.disambiguate?' · '+esc(details.topics[0].name):''}</small>`:''}</div>`).join('');
      result.push(`<div class="eyebrow">СЛОВАРЬ / ENGLISH (US)</div><h1>Словарь</h1><p class="rules">Американское произношение · IPA${rows.some(row=>row[2]==='Ручная запись')?' · * ручная запись':''}</p><div class="glossary"><div>${column(left)}</div><div>${column(right)}</div></div>`);
    }
    return result.map((content,i)=>`<section class="page">${content}<footer><span>${esc(title)}</span><span>${i+1} / ${result.length}</span></footer></section>`);
  }
  const titleKey=name=>name.normalize('NFKC').toLowerCase().replace(/&/gu,' and ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  function orderLabels(topics){
    const counts=new Map();
    for(const {name} of topics)counts.set(titleKey(name),(counts.get(titleKey(name))||0)+1);
    return topics.map(({name},i)=>counts.get(titleKey(name))>1?`@${i+1} ${name}`:name);
  }
  function parsePrintOrder(text,topics){
    const rows=text.trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    if(!rows.length)return {error:'Добавьте хотя бы одну тему.'};
    const byName=new Map();
    for(const topic of topics){
      const key=titleKey(topic.name);
      if(!byName.has(key))byName.set(key,[]);
      byName.get(key).push(topic);
    }
    const ids=[], used=new Set();
    for(const [i,row] of rows.entries()){
      const numbered=!byName.has(titleKey(row)) && row.match(/^(?:№\s*)?(\d+)[.)\s]+(.+)$/u);
      if(numbered && Number(numbered[1])!==i+1)return {error:`Строка ${i+1}: ожидается номер ${i+1}. Исправьте нумерацию или уберите номера.`};
      const name=(numbered?numbered[2]:row).trim();
      const indexed=name.match(/^@(\d+)\s+(.+)$/u);
      const indexedTopic=indexed && topics[Number(indexed[1])-1];
      const matches=indexed?(indexedTopic && titleKey(indexedTopic.name)===titleKey(indexed[2])?[indexedTopic]:[]):byName.get(titleKey(name))||[];
      if(matches.length!==1){
        const reason=matches.length?'есть несколько одноимённых тем':'тема не найдена';
        return {error:`Строка ${i+1}, «${name}»: ${reason}. Выберите нужную тему из книги.`};
      }
      const id=matches[0].id;
      if(used.has(id))return {error:`Строка ${i+1}: «${name}» уже есть в списке.`};
      ids.push(id);used.add(id);
    }
    return {ids};
  }
  function answerCard(board,number){
    const x=i=>(i%15+.5)*50;
    const y=i=>(Math.floor(i/15)+.5)*60;
    const inks=['#a9cdac','#b3c9df','#ddc2a2','#ceb9d1'];
    const bands=(board.placements||[]).map(({cells},i)=>{
      if(!cells?.length || !cells.every(n=>Number.isInteger(n)&&n>=0&&n<225))return '';
      const first=cells[0],last=cells[cells.length-1];
      return `<line x1="${x(first)}" y1="${y(first)}" x2="${x(last)}" y2="${y(last)}" stroke="${inks[i%inks.length]}"/>`;
    }).join('');
    const letters=(board.grid||[]).map((ch,i)=>
      `<text x="${x(i)}" y="${y(i)+10}">${esc(ch)}</text>`).join('');
    return `<article class="answer-card"><header><h2>${esc(board.name)}</h2><b>№ ${number}</b></header><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 750 900" role="img" aria-label="Ответ № ${number}"><g stroke-width="37" stroke-linecap="round" stroke-opacity=".72">${bands}</g><g text-anchor="middle" fill="#202521" font-family="Arial, sans-serif" font-size="29">${letters}</g></svg></article>`;
  }
  function answerRoutes(b){
    const paths=(b.placements||[]).map((placement,index)=>{
      const cells=placement.cells||[];
      if(cells.length<2||!cells.every(n=>Number.isInteger(n)&&n>=0&&n<225))return '';
      const a=cells[0],z=cells[cells.length-1];
      const x1=(a%15+.5)*100,y1=(Math.floor(a/15)+.5)*100;
      const x2=(z%15+.5)*100,y2=(Math.floor(z/15)+.5)*100;
      const colors=['#376854','#526c9b','#946532','#905c83','#507d78','#826eaa'];
      const c=colors[index%colors.length];
      const angle=Math.atan2(y2-y1,x2-x1),back=23,wing=13;
      const ax=x2-back*Math.cos(angle)+wing*Math.sin(angle);
      const ay=y2-back*Math.sin(angle)-wing*Math.cos(angle);
      const bx=x2-back*Math.cos(angle)-wing*Math.sin(angle);
      const by=y2-back*Math.sin(angle)+wing*Math.cos(angle);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="white" stroke-width="16" stroke-linecap="round"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="10" stroke-linecap="round"/><circle cx="${x1}" cy="${y1}" r="14" fill="${c}" stroke="white" stroke-width="4"/><polygon points="${x2},${y2} ${ax},${ay} ${bx},${by}" fill="${c}" stroke="white" stroke-width="2"/>`;
    }).join('');
    return `<svg class="answer-routes-print" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1500 1500" preserveAspectRatio="none" aria-hidden="true">${paths}</svg>`;
  }
  function puzzle(b,i,answer){
    const occupied=new Set((b.placements||[]).flatMap(p=>p.cells));
    const entries=answer?(b.placements||[]).map(p=>`<span>${esc(p.word)} <small>${coord(p.cells[0])}–${coord(p.cells.at(-1))}</small></span>`):b.words.map(w=>`<span>□ ${esc(w)}</span>`);
    const head=`<div class="eyebrow">${answer?'ОТВЕТЫ':'ФИЛВОРД'} / ${String(i+1).padStart(2,'0')}</div><h1${(b.name||"").length>48?' class="long-name"':''}>${esc(b.name)}</h1>`;
    const result=[`<div class="puzzle-heading">${head}<p class="rules">${esc(answer?'Сетка ответов и координаты слов.':rules(b.settings))}</p></div><div class="grid">${(b.grid||Array(225).fill('·')).map((ch,n)=>`<span>${answer&&!occupied.has(n)?'':esc(ch)}</span>`).join('')}${answer?answerRoutes(b):''}</div><h2>${answer?'Координаты':`Найдите ${b.words.length} слов`}${entries.length>24?' · список продолжается на следующей странице':''}</h2><div class="words">${entries.slice(0,24).join('')}</div>`];
    for(let start=24;start<entries.length;start+=90)result.push(`${head}<h2>${answer?'Координаты':'Список слов'} · продолжение</h2><div class="words continuation">${entries.slice(start,start+90).join('')}</div>`);
    return result;
  }
  function documentHTML(title,content,preview=false){return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
    @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#e9eae4;color:#222;font-family:Arial,sans-serif}.page{position:relative;width:210mm;height:297mm;padding:16mm 20mm 22mm;background:white;margin:0 auto 8mm;break-after:page;page-break-after:always;overflow-wrap:anywhere}.page:last-child{break-after:auto;page-break-after:auto}.eyebrow{font-size:8pt;letter-spacing:1.3pt;color:#777;margin-bottom:6mm}h1{font-size:20pt;line-height:1.15;font-weight:500;margin:0 0 4mm}h2{font-size:10pt;font-weight:500;margin:7mm 0 3mm}.rules{font-size:9pt;line-height:1.5;margin:0 0 8mm}.puzzle-heading{height:46mm}.long-name{font-size:13pt;line-height:1.1;margin-bottom:2mm}.grid{width:145mm;height:145mm;display:grid;grid-template-columns:repeat(15,1fr);grid-template-rows:repeat(15,1fr);border-top:.25mm solid #bbb;border-left:.25mm solid #bbb;margin:0 auto}.grid span{display:flex;align-items:center;justify-content:center;border-right:.25mm solid #bbb;border-bottom:.25mm solid #bbb;font:12pt monospace}.grid{position:relative}.answer-routes-print{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1}.words{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2mm 5mm;font-size:8pt}.words span{break-inside:avoid}.words small{white-space:nowrap}.words.continuation{margin-top:10mm;row-gap:4mm}.words small{color:#666;font-size:6.5pt}footer{position:absolute;bottom:12mm;left:20mm;right:20mm;border-top:.2mm solid #ddd;padding-top:3mm;display:flex;justify-content:space-between;gap:5mm;font-size:7pt;color:#888}footer span:first-child{max-width:85%}.cover{min-height:247mm;display:flex;flex-direction:column;justify-content:center}.cover h1{font-size:42pt;line-height:1.12}.cover p{font-size:12pt;color:#777}.author{margin-top:20mm;font-size:11pt}.toc{font-size:9pt}.toc>div>span:last-child{flex:none}.toc>div{min-height:7mm;display:flex;justify-content:space-between;border-bottom:.2mm solid #eee;padding:1.5mm 0;gap:6mm}.glossary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9mm}.entry{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:0 2mm;border-bottom:.2mm solid #ddd;padding:1.2mm 0;font:9pt/1.2 Arial,sans-serif}.entry span{color:#444;min-width:0}.entry small{flex:1 0 100%;font-size:8pt}.controls{position:fixed;top:10px;right:10px;z-index:2;padding:10px;background:#fff;border:1px solid #ddd}.controls button{padding:8px 12px;cursor:pointer}@media print{body{background:#fff}.page{margin:0}.controls{display:none}}
    .answer-sheet{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));column-gap:10mm;row-gap:9mm;height:253mm}.answer-card{display:grid;grid-template-rows:15mm minmax(0,1fr);align-content:start;min-width:0}.answer-card header{display:flex;align-items:flex-end;justify-content:space-between;gap:2mm;padding-bottom:2mm;border-bottom:.22mm solid #b8c3b8}.answer-card h2{margin:0;font:700 10pt/1.15 Arial,sans-serif;letter-spacing:.25pt}.answer-card b{flex:none;font:700 9pt Arial,sans-serif}.answer-card svg{display:block;width:100%;height:auto;margin-top:3mm}
    ${preview?'.page{margin:0;transform-origin:top left}html{overflow-x:hidden}body{background:white}@supports (zoom:calc(100vw / 210mm)){.page{zoom:min(1,calc(99vw / 210mm))}}@supports not (zoom:calc(100vw / 210mm)){@media(max-width:794px){.page{zoom:.62}}@media(max-width:500px){.page{zoom:.43}}@media(max-width:350px){.page{zoom:.29}}}':''}
    </style></head><body>${content}</body></html>`;}
  return {pages,documentHTML,rules,esc,orderLabels,parsePrintOrder};
});
