import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exportBoard} from '../tools/export-board.mjs';

const empty = {schema:'son.boarding.v1',workspace:'P70',generation:1,saves:[],tickets:[]};

test('실제 P70 요약만 허용하고 원본 상태와 다른 프로젝트는 거절한다', () => {
  for (const invalid of [{heads:{}, tickets:[], saves:[]}, {...empty,workspace:'P1'}, {...empty,generation:0}])
    assert.throws(() => exportBoard(invalid));
  const html = exportBoard(empty);
  assert.ok(!html.includes('src="boarding.js"') && !html.includes('href="boarding.css"'));
});

test('본문·경로·로그를 제거하고 크레딧은 텍스트로 보존한다', () => {
  const credit = '</script><b>본문</b> $&';
  const html = exportBoard({...empty, heads:{'sensitive.txt':'hidden-content'},
    tickets:[{id:'T-1',actor:'A',task:null,credit,seats:1,expires:'2030-01-01',last_save:null,last_snapshot:'hidden-content'}]});
  assert.doesNotMatch(html,/sensitive\.txt|hidden-content|<b>본문/);
  const saved = JSON.parse(html.match(/<script id="capture" type="application\/json">(.+?)<\/script>/)[1]);
  assert.equal(saved.board.tickets[0].credit, credit);
  assert.throws(() => exportBoard({...empty,tickets:[{...saved.board.tickets[0],actor:{secret:'hidden-content'}}]}));
});
test('선택 검표 보고서는 후보 목록과 상태만 포함하고 쓰기 권한과 검사 로그를 버린다',()=>{
  const row={id:'S-1',ticket:'T-1',actor:'A',task:'T416',credit:'작업',created:'2030-01-01',state:'pass',
    latest:true,last_applied:'S-1',files:1,heads:1,attempts:1,base:1,verified:1,applied:2,recheckable:false,waiting:true};
  const selection={revision:1,generation:2,requested:['S-1'],needed:[],status:'ready',reason:'ready',probes:1,
    base_commit:'abcd1234',changed:1,verification_result:{stderr:'secret-result'},hashes:{'private.md':'hidden'}};
  const html=exportBoard({...empty,generation:2,can_select:true,saves:[row],selection});
  const capture=JSON.parse(html.match(/<script id="capture" type="application\/json">(.+?)<\/script>/)[1]);
  assert.deepEqual(capture.board.selection.requested,['S-1']);
  assert.equal(capture.board.can_select,undefined);
  assert.doesNotMatch(html,/secret-result|private\.md/);
  assert.throws(()=>exportBoard({...empty,selection}));
});

test('배포 결과는 선택한 판본만 표시하고 실행자와 근거 원문은 제외한다',()=>{
  const release={status:'staged',route:'sites',target:'b'.repeat(40),request:'private-id',token:'raw-secret'};
  const plan={revision:3,generation:2,requested:[],needed:[],status:'applied',reason:'local_commit',probes:1,
    base_commit:'a'.repeat(40),commit:'c'.repeat(40),changed:1,release};
  const html=exportBoard({...empty,generation:2,selection:plan});
  const saved=JSON.parse(html.match(/<script id="capture" type="application\/json">(.+?)<\/script>/)[1]);
  assert.deepEqual(saved.board.selection.release,{status:'staged',route:'sites',target:'b'.repeat(40)});
  assert.doesNotMatch(html,/private-id|raw-secret/);
});

test('본체 관제 권한과 배포 정보는 오프라인 보고서에서 제거한다',()=>{
  const html=exportBoard({...empty,production_view:true,production:{target:'private-target',request:'internal-request'}});
  const saved=JSON.parse(html.match(/<script id="capture" type="application\/json">(.+?)<\/script>/)[1]);
  assert.equal(saved.board.production_view,undefined);
  assert.equal(saved.board.production,undefined);
  assert.doesNotMatch(html,/private-target|internal-request/);
});
