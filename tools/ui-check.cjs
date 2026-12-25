// Optional interface regression test. Uses an existing jsdom installation.
const {JSDOM} = require('jsdom');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const asset = name => readFileSync(join(__dirname,'../dist',name),'utf8');
const time = '2026-12-25T15:00:00Z';
const common = {actor:'검증자',task:'T416',ticket:'T-1',created:time,files:1,attempts:1,
  base:1,verified:1,applied:null,heads:0,waiting:false,recheckable:false,latest:true,last_applied:'S-1'};
const board = {schema:'son.boarding.v1',workspace:'P70',generation:2,
  tickets:[{id:'T-1',actor:'검증자',task:'T416',credit:'관제',seats:1,expires:time,last_save:'S-2'}],
  saves:[{...common,id:'S-2',credit:'<img src=x onerror=alert(1)>',state:'fail'},
    {...common,id:'S-1',state:'pass',credit:'화면 검증',attempts:2,latest:false,waiting:true,applied:2,heads:1}]};
function load() {
  const dom = new JSDOM(asset('boarding.html'),{runScripts:'outside-only',url:'https://example.invalid/'});
  const window=dom.window, doc=window.document;
  window.matchMedia=()=>({matches:false});
  let response=new Response(JSON.stringify(board),{headers:{'Content-Type':'application/json'}});
  window.fetch=async(url,options)=>{
    assert.equal(url,'/api/son/boarding');
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'same-origin');
    return response;
  };
  window.eval(asset('boarding.js'));
  return {dom,window,doc, $:id=>doc.getElementById(id), async update(value) {
    response=value;
    await doc.getElementById('refresh').onclick();
  }};
}
test('실패 상세에서 이전 통과판을 찾고 검색·탑승권·후보를 확인한다',async()=>{
  const {dom,doc,window,$}=load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal($('dashboard').hidden,false);
  assert.equal(doc.querySelector('img'),null);
  assert.match($('detail').textContent,/검사 실패/);
  doc.querySelector('.jump').click();
  assert.match($('detail').textContent,/이전 통과판/);
  $('filters').children[1].click();
  assert.match($('list-title').textContent,/탑승권/);
  doc.querySelector('.jump').click();
  assert.match($('detail').textContent,/검사 실패/);
  $('filters').children[3].click();
  assert.equal(doc.querySelectorAll('.record').length,1);
  $('search').value='없음';
  $('search').dispatchEvent(new window.Event('input'));
  assert.match($('rows').textContent,/일치하는 기록이 없어/);
  $('filters').children[2].click();
  assert.equal(doc.querySelectorAll('.record').length,1);
  assert.equal($('search').value,'');
  dom.window.close();
});
test('빈 목록, 잘못된 응답, 권한 만료와 단절을 구분하며 이전 기록을 지운다',async()=>{
  const {dom,window,$,update}=load();
  await new Promise(resolve=>setImmediate(resolve));
  for (const [status,message] of [[403,/권한/],[401,/로그인/],[503,/초기 검표/],[404,/연결되지/]]) {
    await update(new Response('',{status}));
    assert.match($('error').textContent,message);
    assert.equal($('dashboard').hidden,true);
    assert.equal($('detail').textContent,'');
    assert.equal($('rows').textContent,'');
  }
  await update(Response.json({...board,workspace:'P1'}));
  assert.match($('error').textContent,/P70/);
  await update(Response.json({...board,saves:[],tickets:[]}));
  assert.equal($('error').hidden,true);
  assert.match($('rows').textContent,/아직 저장한 변경이 없어/);
  window.fetch=async()=>{throw new TypeError('network')};
  await $('refresh').onclick();
  assert.match($('error').textContent,/연결 상태/);
  dom.window.close();
});
test('후보 선택과 해제는 현재 화면에만 남고 이전 통과판을 구분한다',async()=>{
  const {dom,doc,$,update}=load();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(doc.querySelector('.choose'),null);
  $('filters').children[3].click();
  assert.equal($('preview').hidden,false);
  assert.match($('picked').textContent,/선택 0건 · 제외 1건/);
  assert.match(doc.querySelector('.choose').textContent,/이전 통과판/);
  doc.querySelector('.choose').click();
  assert.match($('selection').textContent,/화면 검증 · S-1 · 이전 통과판/);
  assert.match($('picked').textContent,/선택 1건 · 제외 0건/);
  doc.querySelector('.choose').click();
  assert.equal($('selection').textContent,'');
  doc.querySelector('.choose').click();
  $('clear').click();
  assert.equal($('selection').textContent,'');
  doc.querySelector('.choose').click();
  await update(Response.json(board));
  assert.equal($('selection').textContent,'');
  assert.equal(board.saves[1].waiting,true);
  dom.window.close();
});
test('저장된 검증 기록은 외부 요청 없이 열린다',async()=>{
  const {exportBoard}=await import('./export-board.mjs');
  const html=exportBoard(board);
  const dom=new JSDOM(html,{runScripts:'dangerously'});
  assert.match(dom.window.document.getElementById('mode').textContent,/검증 기록/);
  assert.equal(dom.window.document.querySelectorAll('.record').length,2);
  assert.equal(dom.window.document.getElementById('refresh').hidden,true);
  dom.window.close();
});
test('작업판 선택, 선행 후보 검표, 취소와 로컬 커밋은 서버의 새 판을 읽는다',async()=>{
  const {dom,window,doc,$}=load();
  await new Promise(done=>setImmediate(done));
  const active={...board,can_select:true,selection:null,saves:[
    {...board.saves[1],id:'S-2',latest:true,credit:'호출부'},
    {...board.saves[1],id:'S-1',latest:true,credit:'서비스'},
  ]};
  const log=[];
  window.fetch=async(url,options)=>{
    if(!options.method) return Response.json(active);
    const body=JSON.parse(options.body), action=url.split('/').at(-1);
    assert.equal(options.headers['X-Son-Boarding'],'1');
    assert.equal(body.generation,2);
    assert.equal(body.expected_revision,active.selection?.revision||0);
    assert.equal(options.credentials,'same-origin');
    log.push(action);
    const selected=action==='apply'?active.selection.requested:action==='cancel'?
      active.selection.requested.filter(id=>!body.ids.includes(id)):body.ids;
    const blocked=selected.includes('S-2')&&!selected.includes('S-1');
    active.selection={revision:body.expected_revision+1,base_commit:'abcde12345',generation:2,changed:1,
      requested:selected,needed:blocked?['S-1']:[],reason:blocked?'check_dependency':'ready',
      status:action==='apply'?'applied':blocked?'blocked':'ready',commit:action==='apply'?'decd12345678':null};
    if(action==='apply') active.saves.forEach(row=>row.waiting=false);
    return Response.json(active.selection);
  };
  await $('refresh').onclick();
  $('filters').children[3].click();
  await doc.querySelector('.choose').onclick();
  assert.match($('flight').textContent,/반영 보류/);
  assert.match($('flight').textContent,/서비스/);
  assert.doesNotMatch($('flight').textContent,/로컬 Git에 반영/);
  await $('flight').querySelector('button').onclick();
  assert.match($('picked').textContent,/선택 2건/);
  await $('refresh').onclick();
  assert.match($('picked').textContent,/선택 2건/);
  await doc.querySelector('.choose').onclick();
  assert.match($('picked').textContent,/선택 1건/);
  await doc.querySelector('.choose').onclick();
  const commit=$('flight').querySelector('button');
  commit.click();
  assert.equal(log.includes('apply'),false);
  await commit.onclick();
  assert.deepEqual(log,['select','select','cancel','select','apply']);
  assert.match($('flight').textContent,/로컬 반영 완료/);
  assert.match($('flight').textContent,/decd123456/);
  assert.match($('flight').textContent,/배포 기록 없음/);
  for (const [status,label] of [['staged','게시 전'],['uncertain','재실행 보류'],['verified','운영 반영 확인']]) {
    active.selection.release={status,route:'sites',target:'d'.repeat(40)};
    await $('refresh').onclick();
    assert.ok($('flight').textContent.includes(label),$('flight').textContent);
    assert.equal($('flight').querySelector('button'),null);
  }
  assert.equal(doc.querySelector('.choose'),null);
  dom.window.close();
});

test('선택 변경 충돌은 새 판을 다시 불러오고 재시도하지 않는다',async()=>{
  const {dom,window,doc,$}=load();
  await new Promise(done=>setImmediate(done));
  let writes=0;
  window.fetch=async(url,o)=>{
    if(o.method) {writes++;return Response.json({detail:'selection_changed_refresh'},{status:409});}
    return Response.json({...board,can_select:true});
  };
  await $('refresh').onclick();
  $('filters').children[3].click();
  await doc.querySelector('.choose').onclick();
  assert.equal(writes,1);
  assert.match($('error').textContent,/다른 작업자/);
  assert.match($('picked').textContent,/선택 0건/);
  dom.window.close();
});

test('본체 상태만 갱신하며 선택을 유지하고 권한이 사라지면 앞선 상태를 지운다',async t=>{
  const {dom,window,doc,$}=load();
  t.after(()=>dom.window.close());
  await new Promise(done=>setImmediate(done));
  assert.equal($('production').hidden,true);
  const release={route:'github',target:'a'.repeat(40),status:'running',tracking:'pending',updated:'2000-01-01T00:00:00Z'};
  let code=200, polls=0, next;
  // jsdom also uses this scheduler for AbortSignal.timeout.
  window.setTimeout=(cb,ms)=>{if(ms===12000 || ms===60000) next={cb,ms};};
  window.fetch=async(url,o)=>{
    assert.equal(o.method,undefined);
    if(url==='/api/son/boarding') return Response.json({...board,production_view:true});
    assert.equal(url,'/api/son/boarding/production');
    assert.equal(o.cache,'no-store');
    assert.equal(o.credentials,'same-origin');
    assert.equal(o.redirect,'error');
    polls++;
    return Response.json({release},{status:code});
  };
  await $('refresh').onclick();
  await new Promise(done=>setImmediate(done));
  assert.equal($('production').hidden,false);
  assert.match($('production').textContent,/진행 중.*갱신 지연.*aaaaaaaaaa.*기록 미확인/);
  $('filters').children[3].click();
  doc.querySelector('.choose').click();
  const selection=$('picked').textContent;
  assert.match(selection,/선택 1건/);
  assert.equal(next.ms,12000);
  Object.assign(release,{status:'verified',tracking:'synced',updated:new Date().toISOString()});
  await next.cb();
  assert.match($('production').textContent,/운영 반영 확인.*GitHub 기록 확인/);
  assert.equal(next.ms,60000);
  assert.equal($('picked').textContent,selection);
  code=503;
  await next.cb();
  assert.doesNotMatch($('production').textContent,/aaaaaaaaaa|반영 확인/);
  assert.equal($('dashboard').hidden,false);
  code=403;
  const last=next;
  await next.cb();
  assert.equal(next,last);
  assert.equal(polls,4);
  assert.equal($('production').hidden,true);
  assert.equal($('production').textContent,'');
});

test('앞선 상태 조회가 늦게 끝나도 권한 변경 후 화면에 남지 않는다',async()=>{
  const {dom,window,$}=load();
  await new Promise(done=>setImmediate(done));
  let show=true, finish;
  window.fetch=async url=>url==='/api/son/boarding' ? Response.json({...board,production_view:show}) :
    new Promise(resolve=>{finish=resolve;});
  await $('refresh').onclick();
  show=false;
  await $('refresh').onclick();
  finish(Response.json({release:{route:'local',target:'a'.repeat(40),status:'verified',tracking:'off',updated:time}}));
  await new Promise(done=>setImmediate(done));
  assert.equal($('production').hidden,true);
  assert.equal($('production').textContent,'');
  dom.window.close();
});
