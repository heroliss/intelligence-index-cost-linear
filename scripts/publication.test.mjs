import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {stageSite} from './stage-site.cjs';
import {audit, verifyWithRetry} from './verify-deployment.cjs';

test('Pages verifier distinguishes missing, stale, corrupt, unreachable and fully served releases',async t=>{
  const root = mkdtempSync(join(tmpdir(),'chart-live-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const {digest,files,version} = stageSite(root);
  const site = 'https://example.test/chart';
  const local = url => {
    assert.equal(url.origin,'https://example.test');
    assert.ok(url.pathname.startsWith('/chart/'));
    return new Response(readFileSync(join(root,url.pathname.slice(7))));
  };
  const report = await audit(site,digest,{request:local,full:true});
  assert.deepEqual(report,{current:true,version,checked:files.length - 2});
  for (const [status,body] of [[404,'missing'],[200,'{}']]) {
    const missing = await audit(site,digest,{request:()=>new Response(body,{status}),markerOnly:true});
    assert.equal(missing.current,false);
  }
  for (const key of ['app.js','data/current.json','data/history.json','modules/trend-view.mjs','index.html','modules/boards.mjs']) {
    const wrong = await audit(site,digest,{full:true,request:url=>url.pathname.endsWith('/'+key)
      ? new Response('stale') : local(url)});
    assert.ok(!wrong.current && wrong.reason.includes(key));
  }
  let retries = 0;
  const retry = {tries:3,pause:async()=>{retries++;}};
  await assert.rejects(verifyWithRetry(site,digest,{...retry,markerOnly:true,
    request:()=>new Response('',{status:503})}),/HTTP 503/);
  assert.equal(retries,2);
  retries = 0;
  const recovered = await verifyWithRetry(site,digest,{...retry,request:url=>{
    if (!retries) throw new Error('timeout');
    if (retries===1) return new Response('previous release');
    return local(url);
  }});
  assert.equal(recovered.current,true);
  assert.equal(retries,2);
});

test('staged tests, the revision check and upload precede the data commit, live verification follows deployment',()=>{
  const workflow = readFileSync(new URL('../.github/workflows/update-and-deploy.yml',import.meta.url),'utf8');
  const stages = [
    'node scripts/fetch_data.cjs','node scripts/record-history.cjs','node --test','node scripts/stage-site.cjs',
    'node scripts/verify-deployment.cjs --check-latest','node scripts/browser-qa.cjs --smoke --root=_site',
    'git rev-parse FETCH_HEAD','actions/upload-pages-artifact','git add data/current.json data/history.json','git push origin HEAD:main',
    'actions/deploy-pages','EXPECTED_PUBLICATION:','run: node scripts/verify-deployment.cjs'
  ];
  let offset = 0;
  for (const stage of stages) {
    const next = workflow.indexOf(stage, offset);
    assert.ok(next >= offset,stage);
    offset = next + stage.length;
  }
  assert.match(workflow,/steps\.publication\.outputs\.repair/);
});
