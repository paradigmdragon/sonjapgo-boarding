// CLI: son board --json | node tools/export-board.mjs > report.html
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

function asset(name) {
  return readFileSync(new URL('../dist/' + name, import.meta.url), 'utf8');
}

function pick(input, keys) {
  const result = {};
  for (const key of keys.split(' ')) {
    const value = input[key];
    if (value !== null && !['boolean','string','number'].includes(typeof value)) {
      throw new Error('Invalid summary field ' + key);
    }
    result[key] = value;
  }
  return result;
}

export function exportBoard(input) {
  if (input.schema !== 'son.boarding.v1' || input.workspace !== 'P70' ||
      !Number.isSafeInteger(input.generation) || input.generation < 1 ||
      !Array.isArray(input.saves) || !Array.isArray(input.tickets)) {
    throw new Error('P70 작업공간에서 son board --json 결과를 입력해.');
  }
  // A CLI status response contains code. Never serialize objects from the input wholesale.
  const board = {
    ...pick(input, 'schema workspace generation'),
    tickets: input.tickets.map(t => pick(t, 'id actor task credit seats expires last_save')),
    saves: input.saves.map(s => pick(s,
      'id ticket actor task credit created state latest last_applied files heads attempts base verified applied recheckable waiting')),
  };
  if (input.selection) {
    const plan = input.selection;
    board.selection = pick(plan,'revision generation status reason probes base_commit changed');
    for (const key of ['requested','needed']) {
      if (!Array.isArray(plan[key]) || !plan[key].every(id => typeof id === 'string' && board.saves.some(s => s.id === id)))
        throw new Error('선택 판본에 없는 세이브가 있어.');
      board.selection[key] = [...plan[key]];
    }
    if (plan.status === 'applied') {
      Object.assign(board.selection,pick(plan,'commit'));
      if (plan.release && ['local','github','sites'].includes(plan.release.route) &&
          ['sending','queued','running','staged','uncertain','failed','gates_passed','verified'].includes(plan.release.status) &&
          /^[0-9a-f]{40}$/.test(plan.release.target))
        board.selection.release = pick(plan.release,'route status target');
    }
  }
  const data = JSON.stringify({captured_at:new Date().toISOString(), board}).replaceAll('<', '\\u003c');
  return asset('boarding.html')
    .replace('<link rel="stylesheet" href="boarding.css">', () => '<style>' + asset('boarding.css') + '</style>')
    .replace('<script src="boarding.js" defer></script>', () => '<script>' + asset('boarding.js') + '</script>')
    .replace('<script id="capture" type="application/json"></script>', () =>
      '<script id="capture" type="application/json">' + data + '</script>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(exportBoard(JSON.parse(readFileSync(0, 'utf8'))));
}
