import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {packageSite} from '../tools/site-release.mjs';

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'boarding-release-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-C',root,'-c','user.name=local','-c','user.email=local@example.invalid',...args],
    {env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).toString().trim();
  git('init','-q');
  mkdirSync(join(root,'dist'));
  for(const file of ['app.js','boarding.css','boarding.html','boarding.js','data.js','index.html','style.css'])
    writeFileSync(join(root,'dist',file),'reviewed');
  const commit=()=>{git('add','dist');git('commit','-qm','snapshot');return git('rev-parse','HEAD')};
  return {root,commit,sha:commit(),out:join(root,'package')};
}

test('게시 묶음은 검증한 커밋만 읽고 작업 중 변경과 원장을 제외한다',t=>{
  const {root,out,sha}=fixture(t);
  writeFileSync(join(root,'dist','index.html'),'unfinished');
  writeFileSync(join(root,'dist','.env'),'secret');
  writeFileSync(join(root,'.son.json'),'private');
  assert.throws(()=>packageSite(root,out,'0'.repeat(40)),/커밋/);
  const result=packageSite(root,out,sha);
  assert.equal(result.commit,sha);
  assert.equal(Object.keys(result.files).length,7);
  assert.deepEqual(readdirSync(out).sort(),['dist','manifest.json']);
  assert.equal(readFileSync(join(out,'dist','index.html'),'utf8'),'reviewed');
  assert.throws(()=>packageSite(root,out,sha),/EEXIST/);
});

test('추가 파일, 삭제, 심볼릭 링크가 있으면 게시 묶음을 만들지 않는다',t=>{
  const {root,commit,out}=fixture(t);
  const extra=join(root,'dist','backup.txt'), home=join(root,'dist','index.html');
  writeFileSync(extra,'private');
  assert.throws(()=>packageSite(root,out,commit()),/허용/);
  rmSync(extra);
  rmSync(home);
  assert.throws(()=>packageSite(root,out,commit()),/누락/);
  symlinkSync('../secrets',home);
  assert.throws(()=>packageSite(root,out,commit()),/허용/);
});
