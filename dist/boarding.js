/* Both the live view and the offline report use only the allowlisted summary. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const archived = $('capture').textContent.trim();
  const names = {
    pass: '검표 통과', pending: '검표 중', conflict: '범위 충돌',
    fail: '검사 실패', stale: '기준판 변경', unconfigured: '검사 미설정',
  };
  const menus = [
    ['all', '전체 세이브', '세이브 기록', 'M4 6h16M4 12h16M4 18h16'],
    ['active', '활성 탑승권', '작업 중인 탑승권', 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 5v3m0 3v2m0 3v3'],
    ['review', '확인 필요', '확인할 세이브', 'M12 3 2 20h20ZM12 9v4m0 3v1'],
    ['ready', '탑승 후보', '배포편 미리보기', 'm3 12 6 6L21 6'],
  ];
  let board, view = 'all', current, shownAt;
  const picked = new Set();
  const phase = {
    sending:'요청 확인 중', queued:'실행 대기 중', running:'배포 절차 진행 중',
    staged:'게시 준비 완료 · 게시 전', uncertain:'결과 확인 필요 · 재실행 보류',
    failed:'배포 실패 · 운영 상태 확인 필요', gates_passed:'서버 검사 통과 · 최종 확인 전',
    verified:'운영 반영 확인'
  };
  const routes = {sites:'Sites',github:'GitHub Actions',local:'Mac 직접 배포'};
  const node = (tag, cls, label) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label !== undefined) el.textContent = String(label);
    return el;
  };
  const icon = path => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', 22);
    svg.setAttribute('height', 22);
    line.setAttribute('d', path);
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1.9');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    line.setAttribute('fill', 'none');
    svg.append(line);
    return svg;
  };
  function timestamp(value) {
    const t = new Date(value);
    if (!Number.isFinite(t.valueOf())) throw new Error('형식을 확인할 수 없는 기록이 있어.');
    const iso = new Date(t.getTime() + 32400000).toISOString();
    return [iso.slice(5, 10).replace('-', '.'), iso.slice(11, 16)];
  }
  function label(row) {
    if (!row.state) return ['작업 중', 'soft'];
    if (row.state === 'pass') {
      if (!row.latest && row.waiting) return ['이전 통과판', 'soft'];
      if (row.attempts > 1) return ['재검표 통과', ''];
      if (!row.files) return ['변경 없음', 'soft'];
    }
    if (row.state === 'stale' && !row.recheckable) return ['검표 종료', 'soft'];
    return [names[row.state], ['pass', 'pending'].includes(row.state) ? (row.state === 'pass' ? '' : 'soft') : 'issue'];
  }
  function describe(row) {
    if (!row.state) return '등록한 작업 범위와 마지막 세이브를 확인할 수 있어.';
    if (row.state === 'stale') return row.recheckable
      ? '검사 중 기준판이 계속 바뀌었어. 담당자가 같은 세이브 ID로 다시 검표할 수 있어.'
      : '다음 세이브가 있거나 탑승권이 종료되어 이 판은 자동 반영되지 않았어.';
    if (row.state === 'conflict') return '저장한 범위와 현재 수정 범위가 맞지 않아. 원본은 남아 있어. 담당자와 범위를 확인해.';
    if (row.state === 'fail') return '검사를 통과하지 못해 이 변경은 반영되지 않았어. 원본은 세이브에 보존돼 있어.';
    if (row.state === 'pending') return '검표 결과가 아직 기록되지 않았어.';
    if (row.state === 'unconfigured') return '작업공간에 검사가 설정되지 않아 변경을 보류했어.';
    if (!row.files) return '검표는 통과했고 파일의 변경 사항은 없어.';
    if (!row.latest && row.waiting) return '이후 제출한 세이브가 있어. 이 판의 변경분을 최신 제출과 대조해.';
    if (!row.heads) return '통과한 이력이야. 현재 이 세이브를 마지막 변경으로 가리키는 파일은 없어.';
    return (row.attempts > 1 ? '기준판이 바뀌어 같은 세이브를 다시 검사했어. ' : '') +
      (row.waiting ? '작업판에 반영됐고 출발을 기다리고 있어.' : '작업판에 반영됐어. 운영 배포 여부는 별도로 확인해야 해.');
  }
  function items(group) {
    if (group === 'active') return board.tickets;
    if (group === 'review') return board.saves.filter(s => s.latest &&
      (s.recheckable || ['conflict', 'fail', 'unconfigured'].includes(s.state)));
    if (group === 'ready') return board.saves.filter(s => s.waiting);
    return board.saves;
  }
  function show(group, id) {
    view = group;
    current = id;
    $('search').value = '';
    draw();
  }
  const editable = () => !archived && board?.can_select === true;
  let sending = false;
  const reasons = {
    edit_dependency: '이 변경은 앞서 수정된 구간을 사용해. 아래 세이브를 함께 검사하니 통과했어.',
    check_dependency: '선택한 변경만으로는 검사가 실패했고, 아래 세이브를 함께 검사하니 통과했어.',
    selection_base_conflict: '선택한 변경을 기준판에 정확히 적용할 수 없어. 같은 구간의 이전 작업을 확인해.',
    selection_no_effect: '선택한 작업을 합치면 기준판과 차이가 없어.',
    checks_failed: '검사가 실패했어. 통과하는 선행 작업 조합을 찾지 못했어.',
    unstable_check: '같은 조합에서 검사 결과가 달라져 선행 작업을 확정하지 않았어.',
    search_limit: '자동 탐색 한도에 도달했어. 필요한 선행 작업을 아직 확인하지 못했어.',
    generation_changed: '작업판이 변경됐어. 반영 전에 다시 검표해.',
  };
  const titleFor = id => {
    const row = board.saves.find(s => s.id === id);
    return [row?.credit || row?.task, id.slice(0,10)].filter(Boolean).join(' · ');
  };
  async function change(action, ids) {
    if (!editable() || sending) return;
    const plan = board.selection;
    const body = {generation:board.generation,expected_revision:plan?.revision || 0};
    if (action === 'apply') body.message = 'P70 선택 반영 · ' + plan.revision + '판 · ' + picked.size + '건';
    else body.ids = ids;
    sending = true;
    $('refresh').disabled = true;
    $('dashboard').inert = true;
    $('summary').textContent = action === 'apply' ? '재검표 후 로컬 Git에 반영하고 있어.' : '선택한 변경을 다시 조합하고 검사하고 있어.';
    let error = '';
    try {
      const res = await fetch('/api/son/boarding/' + action, {
        method:'POST', cache:'no-store', credentials:'same-origin', redirect:'error',
        headers:{'Content-Type':'application/json','X-Son-Boarding':'1'}, body:JSON.stringify(body),
        signal:AbortSignal.timeout(360000),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))).detail;
        error = ({
          selection_changed_refresh:'다른 작업자가 먼저 변경했어. 최신 선택을 확인해.',
          selection_git_base_changed:'Git 기준판이 바뀌었어. 기준 커밋을 다시 확인해.',
          selection_reverification_failed:'마지막 검사에서 실패해 반영하지 않았어.',
          git_staged_changes_require_review:'이미 스테이징한 변경이 있어서 반영을 멈췄어.',
          departure_receipt_pending_requires_readback:'앞선 반영 결과를 먼저 확인해야 해.',
        })[detail] || (res.status === 403 ? '이 작업을 수행할 권한이 없어.' : '요청을 처리하지 못했어. 최신 작업판을 확인해.');
      }
    } catch {
      error = '요청 결과가 불확실해. 중복 요청을 보내지 않고 최신 상태를 다시 읽었어.';
    } finally {
      await refresh();
      sending = false;
      $('dashboard').inert = false;
      if (error && board) {
        $('error').textContent = error;
        $('error').hidden = false;
      }
    }
  }
  function flight() {
    const plan = board.selection;
    const box = $('flight');
    box.replaceChildren();
    box.hidden = !plan;
    if (!plan) return;
    const status = {empty:'선택 해제',blocked:'반영 보류',ready:'검표 통과',applied:'로컬 반영 완료',stale:'다시 검표'};
    const head = node('div','title');
    head.append(node('b','', '선택 ' + plan.revision + '판 · 기준 ' + plan.base_commit.slice(0,8)),
      node('span','badge ' + (['stale','blocked'].includes(plan.status) ? 'issue':''),status[plan.status]));
    box.append(head);
    if (plan.status === 'applied') {
      box.append(node('p','', '로컬 커밋 ' + plan.commit.slice(0,10) + ' · 변경 파일 ' + plan.changed + '개'));
      const release = plan.release;
      const tracked = release && Object.hasOwn(phase,release.status) &&
        Object.hasOwn(routes,release.route) && /^[0-9a-f]{40}$/.test(release.target);
      box.append(node('p','meta', tracked ?
        routes[release.route] + ' · ' + phase[release.status] + ' · ' + release.target.slice(0,10) :
        '이 판의 운영 배포 기록 없음'));
      for (const id of plan.requested) box.append(node('div','meta',titleFor(id)));
    } else if (plan.status === 'ready') {
      box.append(node('p','', '선택한 ' + plan.requested.length + '건을 합쳐 검사했어. 변경 파일 ' + plan.changed + '개.'));
    } else if (plan.status !== 'empty') {
      box.append(node('p','',reasons[plan.reason] || '검표 결과를 확인해.'));
    }
    if (plan.needed.length) {
      box.append(node('strong','meta','함께 통과한 선행 후보 · 아직 선택하지 않음'));
      for (const id of plan.needed) box.append(node('div','meta',titleFor(id)));
    }
    if (!editable()) {
      if (['ready','blocked','stale'].includes(plan.status)) {
        for (const id of plan.requested) box.append(node('div','meta','선택 · ' + titleFor(id)));
      }
      return;
    }
    const action = (label,fn) => {
      const btn = node('button','jump',label);
      btn.onclick = fn;
      box.append(btn);
      return btn;
    };
    if (plan.needed.length) action('선행 후보를 포함해 검표',() => change('select',[...plan.requested,...plan.needed]));
    if (['blocked','stale'].includes(plan.status)) action('현재 선택 다시 검표',() => change('select',plan.requested));
    if (plan.status === 'ready') {
      const commit = action('로컬 Git에 반영',() => {
        commit.textContent = '선택한 ' + plan.requested.length + '건 반영 확정';
        commit.onclick = () => change('apply');
      });
    }
  }
  function preview() {
    $('preview').hidden = view !== 'ready';
    $('flight').hidden = true;
    $('selection').replaceChildren();
    if (view !== 'ready') return;
    flight();
    $('preview-note').textContent = editable() ? '선택과 취소는 작업판에 저장돼. 반영 버튼을 누르기 전까지 로컬 Git은 그대로야.' : '이 목록은 화면 미리보기야. 저장된 선택과 실제 파일은 바뀌지 않아.';
    $('clear').textContent = editable() ? '전체 탑승 취소' : '선택 해제';
    const candidates = items('ready');
    $('picked').textContent = '선택 ' + picked.size + '건 · 제외 ' + (candidates.length - picked.size) + '건';
    $('clear').disabled = !picked.size;
    for (const save of candidates) {
      if (picked.has(save.id)) $('selection').append(node('li','',
        (save.credit || save.task || '제목 없는 작업') + ' · ' + save.id.slice(0,10) +
        (save.latest ? '' : ' · 이전 통과판')));
    }
  }
  function detail(row) {
    const root = $('detail');
    root.replaceChildren();
    if (!row) {
      root.append(node('h2', '', '기록 상세'), node('p', 'empty', '선택한 조건에 해당하는 기록이 없어.'));
      return;
    }
    const [text, tone] = label(row);
    const title = node('div', 'title');
    title.append(node('b', '', row.state ? '세이브 상세' : '탑승권 상세'), node('span', 'badge ' + tone, text));
    root.append(title, node('h3', '', row.credit || row.task || row.id.slice(0, 10)),
      node('div', 'meta', [row.task, row.actor].filter(Boolean).join(' · ')),
      node('p', 'note ' + (tone === 'issue' ? 'problem' : ''), describe(row)));
    const facts = node('dl');
    function fact(k, v) {
      const pair = node('div', 'facts');
      pair.append(node('dt', '', k), node('dd', '', v));
      facts.append(pair);
    }
    const rev = n => Number.isInteger(n) ? n + '판' : '기록 없음';
    if (row.state) {
      fact('저장 시각', timestamp(row.created).join(' ') + ' KST');
      fact('변경 파일', row.files + '개');
      fact('제출 기준', rev(row.base));
      fact('마지막 검표 기준', rev(row.verified));
      if (row.attempts != null) fact('검표 횟수', row.attempts + '회');
      if (row.applied != null) fact('반영된 작업판', rev(row.applied));
      fact('현재 가리키는 파일', row.heads + '개');
    } else {
      fact('작업 범위', row.seats + '개 파일');
      fact('만료 시각', timestamp(row.expires).join(' ') + ' KST');
    }
    root.append(facts);
    if (view === 'ready' && row.waiting) {
      const toggle = node('button', 'choose');
      const sync = () => {
        toggle.setAttribute('aria-pressed', String(picked.has(row.id)));
        toggle.textContent = picked.has(row.id) ? '선택에서 빼기' :
          (row.latest ? '미리보기에 담기' : '이전 통과판을 미리보기에 담기');
      };
      sync();
      if (editable()) toggle.textContent = picked.has(row.id) ? '탑승 취소' :
        (row.latest ? '선택 탑승 · 검표' : '이전 통과판 선택 · 검표');
      toggle.onclick = () => {
        if (editable()) return picked.has(row.id) ? change('cancel',[row.id]) : change('select',[...picked,row.id]);
        if (picked.has(row.id)) picked.delete(row.id);
        else picked.add(row.id);
        sync();
        preview();
      };
      root.append(toggle);
    }
    const related = row.state ? row.last_applied : row.last_save;
    if (related && related !== row.id) {
      const jump = node('button', 'jump', (row.state ? '마지막 반영판 ' : '마지막 세이브 ') + related.slice(0, 10) + ' 보기');
      jump.onclick = () => show('all', related);
      root.append(jump);
    }
    const refs = node('details');
    refs.append(node('summary', '', '전체 ID 확인'), node('div', 'code', row.id));
    if (row.ticket) refs.append(node('div', 'code', row.ticket));
    root.append(refs);
  }
  function drawList() {
    const q = $('search').value.toLowerCase().trim();
    const data = items(view).filter(r => [r.id, r.task, r.actor, r.credit, r.ticket, label(r)[0]]
      .some(v => v && String(v).toLowerCase().includes(q)));
    const chosen = data.find(r => r.id === current) || data[0];
    current = chosen?.id;
    const list = $('rows');
    list.replaceChildren();
    if (!data.length) list.append(node('p', 'empty', q ? '일치하는 기록이 없어.' :
      ({all:'아직 저장한 변경이 없어.',active:'현재 열린 탑승권이 없어.',review:'확인할 최신 세이브가 없어.',ready:'아직 탑승 후보가 없어.'})[view]));
    for (const r of data) {
      const item = node('button', 'record');
      item.setAttribute('aria-pressed', String(r === chosen));
      const [date, time] = timestamp(r.created || r.expires);
      const stamp = node('span', 'when', r.state ? time : '만료 ' + time);
      stamp.append(node('small', '', date));
      const body = node('span', 'body');
      body.append(node('b', '', r.credit || r.task || '제목 없는 작업'),
        node('span', 'meta', [r.actor, r.task, r.id.slice(0, 10)].filter(Boolean).join(' · ')));
      const [name,tone] = label(r);
      const onFlight = view === 'ready' && editable() && picked.has(r.id);
      item.append(stamp, body, node('span', 'badge ' + tone, onFlight ? '선택됨' : name));
      item.onclick = () => {
        current = r.id;
        for (const el of list.children) el.setAttribute('aria-pressed', String(el === item));
        detail(r);
        if (window.matchMedia('(max-width:920px)').matches) $('detail').focus();
      };
      list.append(item);
    }
    detail(chosen);
  }
  function draw() {
    $('dashboard').hidden = false;
    $('project').textContent = board.workspace + ' / 탑승 시스템';
    $('filters').replaceChildren();
    for (const [key, name, title, path] of menus) {
      const btn = node('button', key === 'review' ? 'metric warn' : 'metric');
      const spot = node('span', 'symbol');
      spot.append(icon(path));
      btn.setAttribute('aria-pressed', String(view === key));
      btn.append(spot, node('span', 'caption', name), node('strong', '', items(key).length));
      btn.onclick = () => {
        show(key);
        $('filters').querySelector('[aria-pressed=true]').focus({preventScroll:true});
      };
      $('filters').append(btn);
      if (view === key) $('list-title').textContent = title;
    }
    if (view==='ready' && (editable() || board.selection)) $('list-title').textContent='선택 탑승';
    const review = items('review').length;
    $('summary').textContent = '작업판 ' + board.generation + '판 · ' +
      (review ? '확인이 필요한 세이브가 ' + review + '건 있어.' : '최신 제출에서 확인할 문제는 없어.');
    $('hint').textContent = ({
      all: '최근에 저장한 순서야. 기록을 선택하면 검표 내역을 볼 수 있어.',
      active: '아직 만료되거나 종료되지 않은 작업 범위야.',
      review: '각 탑승권의 마지막 제출 중 조정이 필요한 기록이야.',
      ready: editable() ? '선택과 취소 때마다 기준 커밋에서 변경분만 다시 검사해.' : '후보를 선택하고 상세에서 미리 볼 수 있어.',
    })[view];
    $('stamp').textContent = timestamp(shownAt).join(' ') + ' KST';
    $('footnote').textContent = (archived ? '저장된 검증 기록 · ' : '마지막 조회 · ') + $('stamp').textContent;
    $('scope').textContent = editable() ? '로컬 Git만 반영 · 원격 전송과 운영 배포 없음' : '읽기 전용 · 배포 실행 없음';
    preview();
    drawList();
  }
  // Updating this strip must leave the current search, picks and focus intact.
  let sequence = 0, timer;
  async function readProduction(epoch) {
    const strip = $('production');
    let delay = 60000;
    if (epoch !== sequence || archived || board?.production_view !== true) return;
    try {
      const response = await fetch('/api/son/boarding/production', {
        credentials:'same-origin', cache:'no-store', redirect:'error',
        headers:{Accept:'application/json'}, signal:AbortSignal.timeout(10000),
      });
      if (epoch !== sequence) return;
      if ([401,403,404].includes(response.status)) {
        strip.replaceChildren();
        strip.hidden = true;
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw Error();
      const {release:r} = await response.json();
      if (epoch !== sequence) return;
      if (r === null) {
        strip.replaceChildren();
        strip.hidden = true;
      } else {
        const tracking = {off:'',pending:' · GitHub 기록 미확인',synced:' · GitHub 기록 확인'};
        if (!['local','github'].includes(r.route) || !Object.hasOwn(phase,r.status) || r.status === 'staged' ||
          !Object.hasOwn(tracking,r.tracking) || !/^[0-9a-f]{40}$/.test(r.target) || typeof r.updated !== 'string') throw Error();
        const when = timestamp(r.updated).join(' ');
        if (!['verified','failed'].includes(r.status) || r.tracking === 'pending') delay = 12000;
        const stale = delay === 12000 && Date.now() - Date.parse(r.updated) > 120000;
        const issue = stale || ['uncertain','failed'].includes(r.status);
        const info = routes[r.route] + ' · ' + r.target.slice(0,10) + tracking[r.tracking];
        const label = phase[r.status] + (stale ? ' · 갱신 지연' : '');
        const text = ['본체 최근 배포',label,info,'마지막 기록 ' + when + ' KST'];
        if (strip.textContent !== text.join('')) {
          strip.dataset.issue = String(issue);
          strip.replaceChildren(node('b','',text[0]), node('span',issue ? 'badge issue':'badge',label),
            node('span','info',info), node('time','',text[3]));
        }
        strip.hidden = false;
      }
    } catch {
      if (epoch !== sequence) return;
      strip.dataset.issue = 'true';
      strip.replaceChildren(node('b','','본체 최근 배포'),node('span','info','상태를 불러오지 못했어. 잠시 후 다시 확인할게.'));
      strip.hidden = false;
    }
    timer = setTimeout(() => readProduction(epoch), delay);
  }
  async function refresh() {
    const epoch = ++sequence;
    clearTimeout(timer);
    $('production').hidden = true;
    $('production').replaceChildren();
    picked.clear();
    $('selection').replaceChildren();
    $('picked').textContent = '';
    $('flight').replaceChildren();
    $('refresh').disabled = true;
    $('error').hidden = true;
    $('dashboard').hidden = true;
    $('summary').textContent = '작업공간을 읽고 있어.';
    try {
      let data;
      if (archived) {
        const snapshot = JSON.parse(archived);
        data = snapshot.board;
        shownAt = snapshot.captured_at;
      } else {
        const response = await fetch('/api/son/boarding', {
          credentials:'same-origin', cache:'no-store', redirect:'error',
          headers:{Accept:'application/json'}, signal:AbortSignal.timeout(15000),
        });
        if (response.status === 401) throw new Error('손잡고에 로그인한 후 다시 시도해.');
        if (response.status === 403) throw new Error('이 작업공간을 볼 권한이 없어.');
        if (response.status === 503) throw new Error('작업공간의 연결 또는 초기 검표를 확인해.');
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          throw new Error('이 주소에 탑승 관제 API가 연결되지 않았어.');
        data = await response.json();
        shownAt = new Date().toISOString();
      }
      if (data?.schema !== 'son.boarding.v1' || data.workspace !== 'P70' ||
          !Number.isSafeInteger(data.generation) || data.generation < 1 ||
          !Array.isArray(data.saves) || !Array.isArray(data.tickets) ||
          data.saves.some(s => !Object.hasOwn(names, s.state) || typeof s.id !== 'string'))
        throw new Error('P70 작업판의 응답을 확인할 수 없어.');
      if (data.selection && (!['empty','ready','blocked','stale','applied'].includes(data.selection.status) ||
        !Number.isSafeInteger(data.selection.revision) || typeof data.selection.base_commit !== 'string' ||
        ![data.selection.requested,data.selection.needed].every(ids=>Array.isArray(ids) && ids.every(id=>data.saves.some(s=>s.id===id)))))
        throw new Error('선택한 세이브와 판본을 확인할 수 없어.');
      if (epoch !== sequence) return;
      board = data;
      if (editable() && ['ready','blocked','stale'].includes(board.selection?.status))
        for (const id of board.selection.requested) picked.add(id);
      $('mode').textContent = archived ? '검증 기록' : '서버 연결';
      draw();
      if (!archived && board.production_view === true) void readProduction(epoch);
    } catch (e) {
      if (epoch !== sequence) return;
      board = undefined;
      $('dashboard').hidden = true;
      $('rows').replaceChildren();
      $('filters').replaceChildren();
      $('detail').replaceChildren();
      $('stamp').textContent = '';
      $('project').textContent = '탑승 시스템';
      $('mode').textContent = '조회 불가';
      $('summary').textContent = '작업 내역을 확인할 수 없어.';
      $('error').textContent = e.constructor === Error ? e.message : '연결 상태를 확인한 후 다시 시도해.';
      $('error').hidden = false;
    } finally {
      if (epoch === sequence) $('refresh').disabled = false;
    }
  }
  $('refresh').hidden = Boolean(archived);
  $('clear').onclick = () => {
    if (editable()) return change('cancel',[...picked]);
    picked.clear();
    preview();
    drawList();
  };
  $('refresh').onclick = refresh;
  $('search').oninput = () => { if (board) drawList(); };
  refresh();
})();
