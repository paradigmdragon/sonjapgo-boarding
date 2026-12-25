// Public CI has no site credentials. Read blobs directly, ignoring untracked files.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const assets = ['app.js','boarding.css','boarding.html','boarding.js','data.js','index.html','style.css'];

export function packageSite(root, destination, expected) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects','-C',root,...args], {maxBuffer: 4*1024*1024});
  if (!/^[0-9a-f]{40}$/.test(expected) || git('rev-parse','HEAD').toString().trim() !== expected)
    throw new Error('검증한 커밋과 현재 판이 달라.');
  const blobs = new Map();
  for (const row of git('ls-tree','-rz',expected,'--','dist/').toString().split('\0').filter(Boolean)) {
    const match = /^100644 blob ([a-f0-9]{40})\tdist\/([a-z.]+)$/.exec(row);
    if (!match || !assets.includes(match[2])) throw new Error('허용 목록 밖의 파일이 있어.');
    const data = git('cat-file','blob',match[1]);
    if (!data.length) throw new Error('빈 파일이 있어.');
    blobs.set(match[2],data);
  }
  if (blobs.size !== assets.length) throw new Error('필수 파일이 누락됐어.');
  mkdirSync(destination);
  mkdirSync(join(destination,'dist'));
  const files = {};
  for (const [name,data] of blobs) {
    writeFileSync(join(destination,'dist',name),data,{flag:'wx'});
    files[name] = createHash('sha256').update(data).digest('hex');
  }
  const receipt = {commit:expected, tree:git('rev-parse',expected+'^{tree}').toString().trim(), files};
  writeFileSync(join(destination,'manifest.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(packageSite(process.cwd(),process.argv[2],process.argv[3])));
