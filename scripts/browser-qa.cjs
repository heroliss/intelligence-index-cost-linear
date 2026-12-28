// End-to-end tests exercise a nested Pages path in a clean browser profile.
// Run with npm run test:browser [-- --smoke | --url=https://.../].
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile, mkdir, writeFile} = require('node:fs/promises');
const {existsSync} = require('node:fs');
const {join, extname, resolve, sep} = require('node:path');
const assert = require('node:assert/strict');
const {money} = require('../modules/format.mjs');
const {available} = require('../modules/decision.mjs');

const option = name => process.argv.find(p => p.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const root = resolve(__dirname, '..', option('root') || '.');
const origin = option('url');
const out = process.env.QA_OUT;
const smoke = process.argv.includes('--smoke');
const browserPath = [process.env.BROWSER_PATH,
  join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p => p && existsSync(p));
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript',
  '.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
const issues = [], results = [];
let server, browser, base, baseline;
async function sourceData(p) {
  if (!baseline) {
    const response = await p.request.get(new URL('data/current.json',base).href);
    assert.ok(response.ok(), 'source snapshot HTTP ' + response.status());
    baseline = await response.json();
  }
  return baseline;
}
async function serve() {
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url,'http://localhost');
      if (!url.pathname.startsWith('/chart/')) throw new Error('Unknown path');
      const path = resolve(root, decodeURIComponent(url.pathname.slice(7)) || 'index.html');
      if (!path.startsWith(root + sep) || !mime[extname(path)]) throw new Error('Unknown asset');
      const bytes = await readFile(path);
      res.writeHead(200, {'Content-Type': mime[extname(path)], 'Cache-Control':'no-store'});
      res.end(bytes);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done,reject) => server.once('error',reject).listen(0,'127.0.0.1',done));
  return 'http://127.0.0.1:' + server.address().port + '/chart/';
}
async function profile({width=1440,height=900,locale='zh-CN',theme='light',touch=false}={}) {
  const ctx = await browser.newContext({viewport:{width,height}, locale, colorScheme:theme, hasTouch:touch,
    isMobile: touch, reducedMotion:'reduce', acceptDownloads:true});
  const p = await ctx.newPage();
  p.setDefaultTimeout(origin ? 15000 : 5500);
  p.on('pageerror', ex => issues.push('uncaught ' + ex.stack.split('\n').slice(0,3).join(' ')));
  p.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) issues.push('console ' + msg.text().slice(0,190));
  });
  p.on('response', r => {
    if (r.status() >= 400 && !r.url().includes('current.json')) issues.push('HTTP ' + r.status() + ' ' + r.url());
  });
  return p;
}
const click = (p,sel) => p.locator(sel).first().click();
const visible = (p,sel) => p.locator(sel).first().waitFor({state:'visible'});
async function settle(p) {
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
  });
}
async function load(p, suffix = '') {
  await p.goto(base + suffix, {waitUntil:'domcontentloaded',timeout: 35000});
  await visible(p, '#chart[aria-busy=false] circle.point:visible, #orgPanel:visible');
  await settle(p);
}
async function exercise(name, work) {
  try {
    await work();
    console.log('OK  ' + name);
    results.push(name);
  } catch (ex) {
    issues.push(name + ' · ' + ex.message.slice(0,450));
    console.error('FAIL ' + name + ' · ' + ex.message.slice(0,300));
  }
}
async function capture(p, name) {
  if (out) await p.screenshot({path: join(out,name + '.png'),animations:'disabled'});
}
async function checkView(p, name, {plot=false,compact=false}={}) {
  await settle(p);
  const info = await p.evaluate(({plot,compact}) => {
    const issues = [];
    const visible = e => e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
    const check = (sel, x=true, y=true) => {
      for (const el of document.querySelectorAll(sel)) {
        if (!visible(el)) continue;
        const b = el.getBoundingClientRect();
        if ((x && (b.left < -1 || b.right > innerWidth + 1)) || (y && (b.top < -1 || b.bottom > innerHeight + 1))) {
          issues.push('outside ' + (el.id || el.className) + ' ' + [b.left,b.top,b.right,b.bottom].map(Math.round));
        }
      }
    };
    check('.brand,.topbar,.top-actions,.tabs,.workspace-bar,#controlsToggle,#plotWorkspace,#budgetPanel,.app-footer,.chart-summary,#chart-panel');
    if (compact) check('.tabs button,#viewSwitch button,#orgModeSwitch button');
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('document overflow');
    if (document.querySelectorAll('.tabs button[aria-selected=true]').length !== 1) issues.push('selected tab');
    if (plot) {
      const get = selector => Array.from(document.querySelectorAll(selector)).filter(visible).map(node=>node.getBoundingClientRect());
      const labels = get('#svg .label-layer .label');
      // axe cannot resolve all SVG backgrounds or closed-dialog references.
      const rgb = value => (value.match(/[0-9.]+/g) || []).slice(0,3).map(Number);
      const luma = value => rgb(value).reduce((sum,c,i)=>{
        const v = c/255;
        return sum + [.2126,.7152,.0722][i]*(v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
      },0);
      const backgrounds = [getComputedStyle(document.querySelector('#svg .quadrant')).fill];
      for (let n=document.querySelector('#svg');n;n=n.parentElement) {
        const color = getComputedStyle(n).backgroundColor;
        if (!color.endsWith(', 0)') && color!=='transparent') { backgrounds.push(color); break; }
      }
      const fills = new Set([...document.querySelectorAll('#svg .label-layer .label')].map(e=>getComputedStyle(e).fill));
      for (const fill of fills) {
        for (const bg of backgrounds) {
          const a=luma(fill), b=luma(bg);
          if ((Math.max(a,b)+.05)/(Math.min(a,b)+.05)<4.5) issues.push('contrast '+fill+' on '+bg);
        }
      }
      for (const e of document.querySelectorAll('[aria-haspopup][aria-controls]')) {
        if (!document.getElementById(e.getAttribute('aria-controls'))) issues.push('dialog target '+e.id);
      }
      const dots = get('#svg .point');
      const collision = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left)>0.8 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>0.8;
      if (!dots.length) issues.push('no visible points');
      if (!labels.length && dots.length >= 20) issues.push('no visible labels');
      if (labels.some((a,i) => labels.slice(i+1).some(b => collision(a,b)))) issues.push('labels overlap');
      if (labels.some(a => dots.some(b => collision(a,b)))) issues.push('label hides a point');
      if (document.querySelector('#svg').innerHTML.includes('NaN')) issues.push('NaN in SVG');
      const tabStops = document.querySelectorAll('#svg .point[tabindex="0"]').length;
      if (tabStops > 1) issues.push('too many tab stops (' + tabStops + ')');
    }
    return {issues};
  },{plot,compact});
  await capture(p,name);
  assert.deepEqual(info.issues,[], name + ' ' + info.issues.join('; '));
}
async function checkDownload(p, trigger, format) {
  const [file] = await Promise.all([p.waitForEvent('download',{timeout:20000}), click(p,trigger)]);
  const bytes = await readFile(await file.path());
  if (out) await writeFile(join(out,file.suggestedFilename()),bytes);
  if (format === 'png') {
    assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);
    assert.ok(bytes.readUInt32BE(16) >= 300 && bytes.length > 10000);
  } else {
    const csv = bytes.toString('utf8');
    assert.ok(csv.split('\n').length > 1 && !csv.includes('undefined') && !csv.includes('NaN'));
    return csv;
  }
}
async function navigation(p) {
  await load(p);
  await exercise('first paint / live source notes / keyboard',async () => {
    await checkView(p,'desktop',{plot:true});
    await click(p,'#sourceBtn');
    await visible(p,'#sourcesDialog[open] .suite-list');
    assert.ok(await p.locator('.sources-table tbody tr').count() >= 8);
    await capture(p,'methods');
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#sourcesDialog').isVisible(),false);
    await p.locator('#chart').focus();
    await p.keyboard.press('Tab');
    const point = p.locator('#svg .point[tabindex="0"]');
    const first = await point.getAttribute('data-id');
    assert.ok(await point.evaluate(e=>document.activeElement===e));
    await p.keyboard.press('ArrowRight');
    assert.notEqual(await point.getAttribute('data-id'), first);
    await p.keyboard.press('Enter');
    await visible(p,'#pinnedCard');
    await p.keyboard.press('Escape');
    await settle(p);
  });
  await exercise('budget, custom ceiling, shared URL and comparison',async () => {
    await click(p,'#budgetPresets [data-cap="1"]');
    await settle(p);
    assert.equal(await p.inputValue('#budgetAmount'),'1');
    assert.ok(await p.locator('#budgetChoices .budget-entry').count() >= 1);
    await p.fill('#budgetAmount','1.35');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => location.hash.includes('maxc=1.35'));
    const hash = new URL(p.url()).hash;
    await load(p,hash);
    assert.equal(await p.inputValue('#budgetAmount'),'1.35');
    await capture(p,'limited');
    if (!(await p.locator('#budgetCompare').isVisible())) {
      await click(p,'#budgetPresets [data-cap="0"]');
      await settle(p);
    }
    if (!(await p.locator('#budgetCompare').isVisible())) return;
    await click(p,'#budgetCompare');
    await visible(p,'#comparePanel');
    await checkView(p,'budget-compare');
    await click(p,'#chartView');
    await visible(p,'#budgetChoices button');
    await click(p,'#budgetPresets [data-cap="0"]');
    await settle(p);
    await click(p,'#budgetChoices button');
    await visible(p,'#pinnedCard');
    await capture(p,'details');
    await p.keyboard.press('Escape');
  });
  await exercise('ranking tabs and lenses',async () => {
    for (const key of ['frontier','human-arena','coding-agents','decisions','cyber','media','models']) {
      await click(p,'#tab-' + key);
      await p.waitForFunction(k => document.querySelector('#chart').dataset.chart === k,key);
      await checkView(p,key,{plot:true});
    }
    const select = p.locator('#yLensSelect');
    const source = await sourceData(p);
    for (const name of ['arenaAgent','arenaDoc','livebench','']) {
      await select.selectOption(name);
      await settle(p);
      const expected = name ? source.orgLeaderboards[name].matchedCount : source.models.length;
      assert.equal(await p.locator('#svg .point').count(),expected,name);
      if (!expected) await visible(p, '#loading .empty-reset-btn');
      await checkView(p,'lens-' + (name || 'base'),{plot:expected>0});
    }
  });
  await exercise('source boards and independent detail tables', async () => {
    await click(p,'#tab-orgs');
    await visible(p,'.org-grid');
    await checkView(p,'boards');
    const ids = await p.locator('#orgSelectGroup button').evaluateAll(btns=>btns.map(b=>b.dataset.board));
    assert.ok(ids.includes('arenaDoc') && ids.includes('arenaAgent'));
    for (const id of (smoke ? ['arenaAgent'] : ids)) {
      await click(p,'#orgSelectGroup [data-board="' + id + '"]');
      await visible(p,'.org-detail-table tbody tr');
      if (id === 'arenaAgent') await capture(p,'agent-detail');
    }
    for (const mode of ['bump','divergence','all']) {
      await click(p,'#orgModeSwitch [data-org-mode="' + mode + '"]');
      await checkView(p,'org-' + mode);
    }
  });
  await exercise('search, empty search, table sorting, views, theme, language and navigation', async () => {
    await click(p,'#tab-models');
    await click(p,'#chartView');
    await click(p,'#budgetPresets [data-cap="0"]');
    await settle(p);
    const text = await p.locator('#budgetChoices .budget-name').first().innerText();
    await p.fill('#search','example_unmatched_qa_0215');
    await p.waitForFunction(()=>document.querySelectorAll('#svg .point').length===0);
    await visible(p,'.budget-empty');
    await p.fill('#search',text.split(' ')[0]);
    await visible(p,'#svg .point');
    await p.fill('#search','');
    await settle(p);
    await click(p,'#tableToggle');
    await visible(p,'#dataTable tbody tr');
    await click(p,'[data-sort="cost"]');
    await checkView(p,'table');
    if (!smoke) await checkDownload(p,'#exportCsv','csv');
    for (const [button, panel] of [['curveView','curvePanel'], ['subView','subPanel'], ['compareView','comparePanel']]) {
      await click(p,'#' + button);
      await visible(p,'#' + panel);
      await checkView(p,panel);
    }
    await click(p,'#chartView');
    await click(p,'#theme');
    await click(p,'#langToggle');
    await checkView(p,'theme-other',{plot:true});
    await p.keyboard.press('Control+k');
    await visible(p,'#cmdInput');
    await p.fill('#cmdInput',text.split(' ')[0]);
    await visible(p,'#cmdList > *');
    await p.keyboard.press('Escape');
    await click(p,'#pickerBtn');
    await visible(p,'#guideDialog');
    await capture(p,'picker');
    await p.keyboard.press('Escape');
    await click(p,'#updateBadge');
    await visible(p,'#changelogDialog');
    await capture(p,'updates');
    await p.keyboard.press('Escape');
    await click(p,'#tab-frontier');
    await p.goBack({timeout:8000});
    await settle(p);
    assert.equal(await p.locator('.tabs [aria-selected=true]').getAttribute('data-chart'),'models');
    await p.goForward({timeout:8000});
    await settle(p);
    assert.equal(await p.locator('.tabs [aria-selected=true]').getAttribute('data-chart'),'frontier');
    if (!smoke) {
      await click(p,'#viewToolsBtn');
      await checkDownload(p,'#exportPng','png');
    }
  });
}

async function shortlist() {
  const p = await profile();
  await exercise('cold shared media link, language, task-specific budgets and comparison', async () => {
    await load(p, '#media?track=video&ylens=vidEdit&lang=zh');
    assert.equal(await p.inputValue('#yLensSelect'), 'vidEdit');
    assert.equal(await p.locator('html').getAttribute('lang'), 'zh-CN');
    assert.ok(p.url().includes('lang=zh') && p.url().includes('vidEdit'));
    await checkView(p, 'video-edit', {plot:true});
    await p.reload();
    await visible(p, '#chart[aria-busy=false] circle.point:visible');
    assert.equal(await p.inputValue('#yLensSelect'), 'vidEdit');
    await click(p,'#pickerBtn');
    assert.equal(await p.inputValue('#pickTask'), 'vidEdit');
    const source = await sourceData(p);
    await p.fill('#pickCap','0.000001');
    if (source.mediaModels.some(r=>available(r) && r.mediaCosts?.vidEdit <= .000001 && r.mediaCosts.vidEdit > 0)) {
      await visible(p,'.picker-card');
    } else {
      await visible(p,'.pick-empty');
      assert.equal(await p.locator('.picker-card').count(),0);
    }
    await p.selectOption('#pickTask','image');
    assert.equal(await p.inputValue('#pickCap'), '');
    await p.selectOption('#pickTask','general');
    // A fixed price must not become a release gate when benchmark costs shift.
    const rows = source.models.filter(available).sort((a,b)=>a.cost-b.cost);
    const cap = Math.min(1e6, Math.max(1e-6,Math.ceil(rows[Math.floor(rows.length/3)].cost*1e6)/1e6));
    await p.fill('#pickCap',String(cap));
    await capture(p,'shortlist-cap');
    const offers = await p.locator('.picker-card').evaluateAll(cards=>cards.map(card=>({
      id:card.dataset.model, price:card.querySelector('.picker-metrics div:last-child b').textContent
    })));
    assert.equal(offers.length>0, rows[0].cost <= cap);
    for (const offer of offers) {
      const chosen = rows.find(r=>r.id===offer.id);
      assert.ok(chosen && chosen.cost <= cap);
      assert.equal(offer.price,money(chosen.cost));
    }
    await p.fill('#pickCap','');
    const all = await p.locator('#pickTask option').evaluateAll(list => list.map(x=>x.value));
    assert.ok(all.length >= 16);
    if (!smoke) {
      await p.selectOption('#pickTask','design');
      await visible(p, '#pickIncludeFamily');
      assert.equal(await p.isChecked('#pickIncludeFamily'),false);
      const count = async()=> Number(await p.getAttribute('.pick-output h3','data-candidates'));
      const exact = await count();
      await p.check('#pickIncludeFamily');
      assert.ok(await count() >= exact);
      await capture(p,'family-prices');
      await p.uncheck('#pickIncludeFamily');
      assert.equal(await count(),exact);
    }
    for (const key of smoke ? ['agent','coding-api','imgEdit'] : all) {
      await p.selectOption('#pickTask',key);
      const hasFamily = await p.isVisible('#pickIncludeFamily');
      if (hasFamily && await p.isVisible('.pick-empty')) await p.check('#pickIncludeFamily');
      const first = p.locator('.picker-card').first();
      await first.waitFor();
      const expected = await first.locator('.picker-metrics b').allTextContents();
      const id = await first.getAttribute('data-model');
      await first.locator('button').click();
      await visible(p, '#pinnedCard');
      await settle(p);
      const url = new URL(p.url());
      assert.equal(new URLSearchParams(url.hash.split('&').slice(1).join('&')).get('pin'), id, key + ' pin');
      const score = await p.locator('#pinnedScore').textContent();
      const price = await p.locator('#pinnedCost').textContent();
      assert.equal(Number(score), Number(expected[0]), key + ' score');
      assert.equal(price, expected[1], key + ' price');
      if (['agent','imgEdit'].includes(key)) await capture(p,'pick-' + key);
      await p.keyboard.press('Escape');
      await click(p,'#pickerBtn');
      assert.equal(await p.inputValue('#pickTask'), key, 'selected lens ' + key);
    }
    await p.selectOption('#pickTask','coding-api');
    const count = await p.locator('.picker-card').count();
    if (count > 1) {
      await click(p,'.pick-output .guide-try-btn');
      await visible(p,'#comparePanel');
      await settle(p);
      assert.equal(await p.inputValue('#yLensSelect'),'codingPair');
      await capture(p, 'shortlist-compare');
    }
  });
  await p.context().close();
}

async function edgeCases() {
  const {parseSimpleCsv} = require('./livebench.cjs');
  const values = async p => {
    const csv = await checkDownload(p,'#exportCsv','csv');
    return parseSimpleCsv(csv.replace(/^\uFEFF/,''),{strict:true});
  };
  const safeScreen = async p => {
    await settle(p);
    assert.ok(!/NaN|undefined|Infinity|\[object Object\]/.test(await p.innerText('body')));
    assert.ok(!await p.locator('#svg [cx="NaN"], #svg [d*="NaN"],#radarSvg [d*="NaN"]').count());
  };
  const p = await profile();
  await exercise('all source projections keep their original cohort, match type and price through CSV',async () => {
    await load(p,'?reference#models&lang=en');
    const source = await sourceData(p);
    for (const key of ['arenaAgent','arenaDoc','arenaWebdev','arenaChat','designArena','aaGdpval','livebench']) {
      await p.selectOption('#yLensSelect',key);
      await safeScreen(p);
      const board = source.orgLeaderboards[key];
      const expected = key === 'aaGdpval'
        ? source.models.filter(r=>Number.isFinite(r.expertElo?.gdpval))
          .map(r=>({modelId:r.id,score:r.expertElo.gdpval,cost:r.cost,matchKind:'direct'})) : board.rows;
      const sourceRows = new Map(expected.filter(r=>r.modelId).map(r=>[r.modelId,r]));
      await click(p,'#tableToggle');
      const list = await values(p);
      assert.equal(list.length,sourceRows.size,key);
      for (const r of list) {
        const row = sourceRows.get(r.ModelID);
        assert.ok(row,key+' unexpected ID '+r.ModelID);
        assert.equal(r.ReferenceMatch,row.matchKind);
        assert.equal(Number(r.ReferenceCount),expected.length);
        assert.equal(Number(r.ReferenceScore),row.score);
        assert.equal(Number(r.CostPerUnitUSD),row.cost);
        if (key==='livebench') assert.equal(Number(r.Score_0_100),row.score);
        else {
          const below = expected.filter(o=>o.score < row.score).length;
          const tied = expected.filter(o=>o.score === row.score).length;
          const pct = expected.length === 1 ? 50 : (below + (tied-1)/2) * 100 / (expected.length-1);
          assert.ok(Math.abs(Number(r.Score_0_100) - pct) <= .0051,key+' wrong denominator');
        }
      }
      await click(p,'#chartView');
    }
    await click(p,'#viewToolsBtn');
    await p.selectOption('#extraFilter','src:direct');
    await p.keyboard.press('Escape');
    await safeScreen(p);
    const direct = source.orgLeaderboards.livebench.rows.filter(r=>r.matchKind==='direct');
    const ids = await p.locator('#svg .point').evaluateAll(list=>list.map(n=>n.getAttribute('data-id')));
    assert.deepEqual(ids.sort(),direct.map(r=>r.modelId).sort());
    await p.reload();
    await visible(p,'#chart[aria-busy=false]');
    assert.equal(await p.inputValue('#extraFilter'),'src:direct');
    await p.selectOption('#yLensSelect','');
    await settle(p);
    assert.equal(await p.inputValue('#extraFilter'),'');
    assert.equal(await p.locator('#svg .point').count(),source.models.length);
    await click(p,'#tab-orgs');
    await click(p,'#orgSelectGroup [data-board="arenaAgent"]');
    await click(p,'#orgJumpScatterBtn');
    await visible(p,'#svg .point');
    assert.equal(await p.inputValue('#yLensSelect'),'arenaAgent');
    await p.locator('#svg .point[tabindex="0"]').focus();
    await p.keyboard.press('Enter');
    await visible(p,'#pinnedCard');
    assert.match(await p.innerText('#pinnedCard'),/n = /);
    await capture(p,'reference-pinned');
  });
  await exercise('auto compare honors a single matching row and price limits',async () => {
    await load(p,'?autopick#models&lang=en&ylens=livebench&xf=src%3Adirect');
    const ids = await p.locator('#svg .point').count();
    assert.ok(ids > 0);
    await click(p,'#tableToggle');
    const costs = (await values(p)).map(r=>Number(r.CostPerUnitUSD));
    const cap = Math.min(...costs);
    await load(p,'?restricted#models&lang=en&ylens=livebench&xf=src%3Adirect&maxc='+cap);
    await click(p,'#compareView');
    await click(p,'#compareAutoBtn');
    await safeScreen(p);
    assert.equal(await p.locator('#compareChips > *').count(),Math.min(4,costs.filter(c=>c<=cap).length));
    await click(p,'#compareFrontierBtn');
    assert.equal(await p.locator('#compareChips > *').count(),1);
  });
  await exercise('preference filters use each board percentile before selecting priced models',async()=>{
    await load(p,'?evidence#human-arena&lang=en');
    const d = await sourceData(p);
    const cohort = new Set(d.humanArenaModels.map(r=>r.id));
    const gdp = d.models.filter(r=>Number.isFinite(r.expertElo?.gdpval))
      .map(r=>({score:r.expertElo.gdpval,modelId:r.id}));
    await click(p,'#viewToolsBtn');
    for (const [filter,rows] of [
      ['vibe:top',d.orgLeaderboards.arenaChat.rows],['design:top',d.orgLeaderboards.designArena.rows],['deliv:top',gdp]
    ]) {
      await p.selectOption('#extraFilter',filter);
      await safeScreen(p);
      const expected = rows.filter(r=>{
        if (!cohort.has(r.modelId) || rows.length < 2) return false;
        const above = rows.filter(o=>o.score>r.score).length;
        const tied = rows.filter(o=>o.score===r.score).length;
        return Number((100 - 100*(above+(tied-1)/2)/(rows.length-1)).toFixed(2)) >= 90;
      }).map(r=>r.modelId).sort();
      const actual = await p.locator('#svg .point').evaluateAll(list=>list.map(e=>e.dataset.id).sort());
      assert.deepEqual(actual,expected,filter);
    }
    await p.keyboard.press('Escape');
  });
  await exercise('agent percentile selection never replaces the measured mean',async()=>{
    await load(p,'?quantiles#coding-agents&lang=en');
    const source = await sourceData(p);
    const byId = new Map(source.codingAgents.map(r=>[r.id,r]));
    for (const field of ['p50','p75','p95']) {
      await click(p,'#viewToolsBtn');
      await p.selectOption('#costProfileSelect',field);
      await p.keyboard.press('Escape');
      await safeScreen(p);
      const label = field.toUpperCase();
      assert.ok((await p.textContent('#costNote')).includes(label));
      const eligible = source.codingAgents.filter(r=>r.costPercentiles?.[field]>0);
      assert.equal(parseInt(await p.textContent('#count')),eligible.length);
      if (!eligible.length) continue;
      await click(p,'#tableToggle');
      const exported = await values(p);
      assert.equal(exported.length,eligible.length);
      for (const r of exported) {
        const raw = byId.get(r.ModelID);
        assert.equal(Number(r.BenchmarkMeanCostUSD),raw.cost);
        assert.equal(Number(r.CostPerUnitUSD),raw.costPercentiles[field]);
        assert.equal(r.CostProfile,field);
        assert.equal(r.CostPerUnitUSD,r['Cost'+label+'_USD']);
      }
      await click(p,'#compareView');
      await safeScreen(p);
      const labels = await p.locator('#anatomyBody .whisker-svg g title').allTextContents();
      assert.ok(labels.length);
      for (const text of labels) {
        const raw = eligible.find(r=>text.startsWith(r.name + ' · Mean '));
        assert.ok(raw && text.includes(' · Mean '+money(raw.cost)+' · '),text);
        assert.ok(text.includes(label+' '+money(raw.costPercentiles[field])),text);
      }
      assert.ok((await p.innerText('#compareMatrix')).includes(label+' cost per task'));
      if(field==='p95') await capture(p,'agent-p95');
      await click(p,'#subView');
      assert.ok((await p.innerText('#subDisclaimer')).includes(label));
      await click(p,'#chartView');
    }
  });
  await exercise('six decision tasks share matching score, price and single-decision seconds',async () => {
    await load(p,'?decisions#decisions&lang=en');
    const choices = await p.locator('#yLensSelect option').evaluateAll(list=>list.map(o=>o.value));
    assert.equal(choices.length,7);
    for (const id of choices) {
      await p.selectOption('#yLensSelect',id);
      await safeScreen(p);
      const count = await p.locator('#svg .point').count();
      assert.ok(count>=1,id);
      await click(p,'#xMetricTime');
      await settle(p);
      const ticks = await p.locator('#svg .x-tick').allTextContents();
      assert.ok(ticks.length>1 && ticks.every(t=>t.endsWith('s')),id+' time axis '+ticks.join());
      assert.equal(await p.getAttribute('#xMetricTime','aria-pressed'),'true');
      if (id==='tools') await capture(p,'decision-time');
      await click(p,'#xMetricCost');
      if (id === 'paperclip') {
        await click(p,'#tableToggle');
        const exported = await values(p);
        assert.equal(exported.length,count);
        for (const r of exported) {
          assert.equal(r.CostUnit,'1000 decisions');
          assert.equal(r.DecisionTask,id);
          assert.equal(r.CostPerUnitUSD,r.paperclip_USDper1k);
          assert.equal(r.TimeSec,r.paperclip_seconds);
          assert.equal(r.Score_0_100,r.paperclip_score);
        }
        await click(p,'#chartView');
      }
    }
    await click(p,'#compareView');
    await visible(p,'#compareMatrix td');
    await safeScreen(p);
  });
  await exercise('custom tokens, scenario controls, deep link and low-price CSV arithmetic',async()=>{
    await load(p,'?volume#models&lang=zh');
    await click(p,'#viewToolsBtn');
    await p.selectOption('#costProfileSelect','custom');
    await visible(p,'#tokenControls');
    await p.fill('#tokenIn','1');
    await p.press('#tokenIn','Enter');
    await p.fill('#tokenOut','0');
    await p.press('#tokenOut','Enter');
    await settle(p);
    assert.equal(await p.inputValue('#tokenIn'),'1');
    assert.equal(await p.inputValue('#tokenOut'),'0');
    await p.keyboard.press('Escape');
    await safeScreen(p);
    await p.waitForURL(/tin=1&.*tout=0/);
    assert.match(await p.textContent('#costNote'),/Token/);
    assert.equal(parseInt(await p.textContent('#count')), await p.locator('#svg .point').count());
    await p.reload();
    await visible(p,'#chart[aria-busy=false] circle.point');
    await click(p,'#tableToggle');
    const data = await values(p);
    assert.ok(data.length>5);
    for (const row of data) {
      assert.equal(row.CostProfile,'custom');
      assert.equal(row.InputTokens,'1');
      assert.equal(row.OutputTokens,'0');
      assert.equal(Number(row.InputUSDper1M)/1e6,Number(row.CostPerUnitUSD));
    }
    await click(p,'#chartView');
    await click(p,'#scenarioBtn');
    const sliders = p.locator('#scenarioSliders input[type=range]');
    assert.equal(await sliders.count(),5);
    await sliders.first().press('End');
    await p.waitForURL(/sw=5/);
    assert.equal(await sliders.first().inputValue(),'5');
    assert.ok(await sliders.first().evaluate(e=>e===document.activeElement),'scenario slider lost focus');
    await sliders.first().press('ArrowLeft');
    assert.equal(await sliders.first().inputValue(),'4');
    await settle(p);
    assert.equal(parseInt(await p.textContent('#count')),await p.locator('#svg .point').count());
    await safeScreen(p);
    await p.keyboard.press('Escape');
    await click(p,'#clearFilters');
  });
  await exercise('empty token scenario, table, monthly route, compare and reset',async()=>{
    await p.goto(base+'?volume2#models&cprof=custom&tin=10000000&tout=10000000');
    await visible(p,'#loading .empty-reset-btn');
    await capture(p,'no-prices');
    await safeScreen(p);
    for (const view of ['table','sub','compare']) {
      await click(p,'[data-view="'+view+'"]');
      await safeScreen(p);
    }
    await click(p,'#compareEmpty .empty-reset-btn');
    await visible(p,'#compareMatrix td');
    await click(p,'#chartView');
    await visible(p,'#svg .point');
    assert.equal(await p.inputValue('#costProfileSelect'),'benchmark');
  });
  await exercise('release cohort, no stale search, clear and keyboard',async()=>{
    await load(p,'?release#models&hist=2026-01-01&lang=zh');
    await visible(p,'#historySettings');
    await p.press('#historySlider','Home');
    await safeScreen(p);
    const first = await p.locator('#svg .point').count();
    assert.ok(first>0);
    await p.press('#historySlider','End');
    await safeScreen(p);
    assert.ok(await p.locator('#svg .point').count()>first);
    await p.fill('#search','no_records_here_17184');
    await visible(p,'#loading .empty-reset-btn');
    await settle(p);
    assert.ok((await p.textContent('#historySummary')).includes('没有'));
    await click(p,'#loading .empty-reset-btn');
    await visible(p,'#svg .point');
    assert.ok(!await p.isVisible('#historySettings'));
  });
  await exercise('agent stars stay independent and are restored after reload',async()=>{
    await load(p,'?starred#coding-agents');
    await click(p,'#tableToggle');
    const count = await p.locator('#tableBody tr').count();
    await click(p,'#tableBody .star-row-btn');
    assert.equal(await p.locator('#tableBody .star-row-btn[aria-pressed=true]').count(),1);
    await click(p,'#starFilterBtn');
    assert.equal(await p.locator('#tableBody tr').count(),1);
    await p.reload();
    await visible(p,'#tableBody .star-row-btn[aria-pressed=true]');
    assert.equal(await p.locator('#tableBody tr').count(),1);
    await click(p,'#tableBody .star-row-btn');
    assert.equal(await p.locator('#tableBody tr').count(),count);
    assert.equal(await p.getAttribute('#starFilterBtn','aria-pressed'),'false');
    await click(p,'#chartView');
    assert.equal(await p.locator('#svg .point').count(),count);
  });
  await exercise('malformed route and incompatible parameters recover',async()=>{
    await load(p,'?invalid#models&ylens=404&x=none&maxc=NaN&min=Infinity&sw=9,-1,a&hist=2024-02-31&vp=1e+309,x,0,NaN&pin=%3Cbad%3E&cprof=invalid');
    await safeScreen(p);
    assert.ok(!await p.isVisible('#historySettings'));
    assert.equal(await p.inputValue('#yLensSelect'),'');
    assert.equal(await p.inputValue('#costProfileSelect'),'benchmark');
    assert.equal(await p.inputValue('#budgetAmount'),'');
  });
  await p.context().close();
}

async function examples() {
  const {GUIDE_TAB_META} = await import('../modules/guide-content.mjs');
  const p = await profile();
  await load(p,'#models&lang=zh');
  for (const [source,profile] of Object.entries(GUIDE_TAB_META)) {
    await exercise('guide examples · ' + source,async () => {
      for (const {id,settings} of profile.recipes) {
        const tab = source.split(':')[0];
        await click(p,'#guideBtn');
        await click(p,'#guideBody [data-profile="'+ source +'"]');
        await click(p,'#guideBody [data-example="'+id+'"]');
        await settle(p);
        assert.equal(await p.isVisible('#guideDialog'),false,id);
        assert.equal(await p.locator('.tabs [aria-selected=true]').getAttribute('data-chart'),tab,id);
        if (settings.board) {
          assert.equal(await p.getAttribute('[data-board="'+settings.board+'"],[data-org-mode="'+settings.board+'"]','aria-pressed'),'true',id);
          continue;
        }
        assert.equal(await p.getAttribute('#viewSwitch [aria-pressed=true]','data-view'),settings.view || 'chart',id);
        if (settings.lens) assert.equal(await p.inputValue('#yLensSelect'),settings.lens,id);
        if (settings.filter) assert.equal(await p.inputValue('#extraFilter'),settings.filter,id);
        if (settings.cost) assert.equal(await p.inputValue('#costProfileSelect'),settings.cost,id);
        if (settings.metric) assert.equal(await p.getAttribute('#xMetricTime','aria-pressed'),'true',id);
        if (settings.history) assert.ok(await p.isVisible('#historySettings'), id);
        if (settings.view === 'trend') {
          await visible(p,'#trendGraph');
          assert.equal(await p.inputValue('#trendAmount'),String(settings.query[settings.query.question]),id);
        }
        if (settings.view === 'compare') assert.ok(await p.locator('#compareChips > *').count() >= 2,id);
        if (!settings.view) assert.ok(await p.locator('#svg .point:visible').count() > 0, id + ' has no points');
        assert.ok(!/NaN|undefined|Infinity/.test(await p.innerText('body')),id + ' invalid values');
      }
    });
    await p.keyboard.press('Escape');
  }
  await p.context().close();
}

async function screens() {
  for (const [width,height,locale,theme] of (smoke ? [[390,844,'zh-CN','dark']] : [
    [320,650,'en-US','light'],[375,667,'zh-CN','dark'],[390,844,'zh-CN','light'],
    [844,390,'en-US','dark'],[768,1024,'en-US','dark'],[1024,768,'zh-CN','light'],
    [1280,720,'en-US','light'],[1366,768,'zh-CN','dark'],[1680,1050,'en-US','light']
  ])) {
    const compact = width <= 760 || height <= 500;
    const p = await profile({width,height,locale,theme,touch:compact});
    await exercise(width + 'x' + height + ' ' + locale + ' ' + theme,async () => {
      await load(p);
      if ((await p.locator('html').getAttribute('lang')).startsWith('en') !== (locale === 'en-US')) await click(p,'#langToggle');
      await checkView(p,'width-' + width,{plot:true,compact});
      if (compact) {
        await click(p,'#budgetToggle');
        await click(p,'#budgetPresets [data-cap="1"]');
        await checkView(p,'sheet-' + width,{compact});
        await click(p,'#budgetToggle');
        await click(p,'#controlsToggle');
        await visible(p,'#controlPanel');
        await capture(p,'controls-' + width);
        await click(p,'#controlsToggle');
        await click(p,'#tab-orgs');
        await visible(p,'.org-card-list');
        await checkView(p,'mobile-boards-' + width,{compact});
        await p.locator('#orgJumpSelect').selectOption('arenaAgent');
        await visible(p,'.org-detail-table');
        await capture(p,'mobile-org-' + width);
        await settle(p);
        const one = await p.locator('.org-detail-table tbody tr:first-child td.is-primary').first().boundingBox();
        assert.ok(one && one.x + one.width <= width, 'the first source score should fit without horizontal scrolling');
      }
    });
    await p.context().close();
  }
}

async function touchFlow() {
  for (const [width,height,locale] of [[320,650,'en-US'],[390,844,'zh-CN'],[844,390,'en-US']]) {
    const p = await profile({width,height,locale,touch:true});
    await exercise('touch shortlist, guide, filters and closing gestures ' + width, async()=>{
      await load(p);
      assert.equal(await p.getAttribute('html','lang'),locale === 'en-US' ? 'en' : 'zh-CN');
      await p.tap('#pickerBtn');
      await visible(p,'#pickTask');
      await p.selectOption('#pickTask','general');
      await visible(p,'.picker-card');
      await p.fill('#pickCap','0.000001');
      const source = await sourceData(p);
      await visible(p,source.models.some(r=>available(r) && r.cost <= 1e-6) ? '.picker-card' : '.pick-empty');
      await p.fill('#pickCap','');
      await visible(p,'.picker-card');
      await settle(p);
      await capture(p,'touch-pick-' + width);
      assert.ok(await p.locator('#guideBody').evaluate(b=>b.scrollWidth<=b.clientWidth+1),'picker overflow ' + width);
      assert.ok(await p.locator('#guideTabs').evaluate(t=>t.scrollWidth<=t.clientWidth + 1),'hidden guide tab');
      await p.tap('#gtabCurrent');
      await visible(p,'#guideBody .guide-try-btn');
      await capture(p,'touch-guide-' + width);
      await p.tap('#gtabOrgs');
      await visible(p,'#guideBody .guide-org-row');
      await p.tap('#gtabGlossary');
      await visible(p,'#guideBody .guide-gloss-item');
      await p.tap('#guideCloseBtn');
      await p.tap('#sourceBtn');
      await visible(p,'#sourcesDialog[open]');
      await capture(p,'touch-sources-' + width);
      await p.locator('#sourcesDialog button').first().tap();
      await p.tap('#controlsToggle');
      await visible(p,'#controlPanel');
      await p.selectOption('#yLensSelect','livebench');
      await p.tap('#controlsToggle');
      assert.equal(await p.inputValue('#yLensSelect'),'livebench');
      await settle(p);
      assert.ok(await p.locator('#svg .point').count()>0);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    });
    await p.context().close();
  }
}

async function recovery() {
  await exercise('failed versioned module import offers reload and keeps the deep link',async () => {
    const ctx = await browser.newContext({locale:'en-US'});
    try {
      const q = await ctx.newPage();
      q.setDefaultTimeout(6500);
      const module = '**/modules/workload.mjs*';
      await q.route(module, route=>route.abort());
      await q.goto(base + '?boot#decisions&lang=en&ylens=tools');
      await visible(q,'#loading[role=alert] button');
      assert.ok(await q.locator('#loading').isVisible());
      await q.unroute(module);
      await click(q,'#loading button');
      await visible(q,'#chart[data-chart=decisions] .point');
      await settle(q);
      assert.equal(await q.inputValue('#yLensSelect'),'tools');
      assert.equal(await q.getAttribute('#chart','data-chart'),'decisions');
    } finally {
      await ctx.close();
    }
  });
  const p = await profile();
  const pattern = '**/data/current.json*';
  await exercise('recorded prices and current task stay distinct in update navigation',async()=>{
    const q = await profile({locale:'en-US'});
    try {
      const snapshot = JSON.parse(await readFile(join(root,'data/current.json'),'utf8'));
      const image = snapshot.mediaModels.find(r=>r.mediaCosts.imgEdit && r.mediaCosts.t2i);
      assert.ok(image);
      snapshot.diffEvents = [
        {id:image.id, name:image.name, mediaTask:'imgEdit', mediaKind:'image', tab:'media', date:'2026-11-10',
          kind:'price-drop', oldCost:12.5, cost:6.25, pct:-50},
        {id:snapshot.decisionModels[0].id, name:snapshot.decisionModels[0].name, tab:'decisions', date:'2026-11-09',
          kind:'price-up', oldCost:2.25,cost:4.5,pct:100}
      ];
      await q.route(pattern,route=>route.fulfill({json:snapshot}));
      await load(q,'?events#media&lang=en&track=image&ylens=t2i');
      await click(q,'#updateBadge');
      await click(q,'.upd-item[data-key*=":imgEdit"]');
      assert.match(await q.innerText('#updatesDetailPane'),/6\.25/);
      await click(q,'.upd-actions .upd-btn-primary');
      await visible(q,'#pinnedCard');
      assert.equal(await q.inputValue('#yLensSelect'),'imgEdit');
      await click(q,'#updateBadge');
      await click(q,'.upd-item[data-key*=":decisions:"]');
      assert.match(await q.innerText('#updatesDetailPane'),/1k decisions/i);
      await click(q,'.upd-actions .upd-btn-primary');
      await visible(q,'#pinnedCard');
      assert.equal(await q.getAttribute('#chart','data-chart'),'decisions');
      assert.equal(await q.inputValue('#yLensSelect'),'');
    } finally { await q.context().close(); }
  });
  await exercise('expensive future prices, missing percentile ranges and a board without price matches',async()=>{
    const q = await profile({locale:'en-US'});
    try {
      const data = structuredClone(await sourceData(q));
      for (const list of [data.models,data.frontierModels,data.humanArenaModels]) {
        for (const r of list) { r.cost += 100; delete r.costBreakdown; }
      }
      for (const [key,b] of Object.entries(data.orgLeaderboards)) {
        for (const r of b.rows) {
          if (key === 'arenaDoc') {
            delete r.modelId; delete r.cost; delete r.matchKind;
          } else if (r.modelId) r.cost += 100;
        }
      }
      data.orgLeaderboards.arenaDoc.matchedCount = 0;
      for (const r of data.codingAgents) r.costPercentiles = {p50:r.cost/2, p95:r.cost*3};
      await q.route(pattern,route=>route.fulfill({json:data}));
      await q.goto(base+'?nojoin#models&lang=en&ylens=arenaDoc');
      await visible(q,'#loading .empty-reset-btn');
      assert.equal(await q.inputValue('#yLensSelect'),'arenaDoc');
      assert.equal(await q.locator('#svg .point').count(),0);
      await click(q,'#loading .empty-reset-btn');
      await visible(q,'#svg .point');
      await click(q,'#budgetPresets [data-cap="1"]');
      await visible(q,'.budget-empty');
      assert.equal(await q.locator('#budgetChoices .budget-entry.min').count(),1);
      assert.equal(await q.locator('#budgetChoices .budget-entry.best').count(),0);
      await click(q,'#tab-orgs');
      await click(q,'#orgSelectGroup [data-board="arenaDoc"]');
      await visible(q,'.org-detail-table tbody tr');
      assert.ok(await q.isDisabled('#orgJumpScatterBtn'));
      await click(q,'#tab-coding-agents');
      await click(q,'#compareView');
      await visible(q,'#anatomyBody .whisker-svg g polygon');
      assert.equal(await q.locator('#anatomyBody .whisker-svg g rect').count(),0);
      assert.equal(await q.locator('#anatomyBody .whisker-svg g line').count(),await q.locator('#anatomyBody .whisker-svg g polygon').count());
      await capture(q,'incomplete-ranges');
    } finally {await q.context().close();}
  });
  await exercise('cold failure, retry, corrupt response and saved copy',async () => {
    await p.route(pattern, route => route.fulfill({status:503,body:'offline'}));
    await p.goto(base);
    await visible(p,'#loading button');
    await p.unroute(pattern);
    await click(p,'#loading button');
    await visible(p,'#svg .point');
    await p.waitForFunction(async()=>!!(await caches.match('data/current.json')));
    await p.route(pattern, route => route.fulfill({status:200,contentType:'application/json',body:'{"schemaVersion":1}'}));
    await p.reload();
    await visible(p,'#sourceBtn.has-warning');
    await click(p,'#sourceBtn');
    await visible(p,'#sourceRetryBar');
    await p.unroute(pattern);
    await click(p,'#sourceRetry');
    await visible(p,'#svg .point');
    await settle(p);
    assert.equal(await p.locator('#sourceBtn.has-warning').count(),0);
  });
  await p.context().close();
}

async function optionChecks() {
  const p=await profile({width:1366,height:768});
  await exercise('score-first pricing, combined limits, history link and Back restore',async()=>{
    await load(p,'#models&lang=zh');
    const data=await sourceData(p);
    const rows=data.models.filter(available);
    await click(p,'#budgetGoal [data-goal=target]');
    await visible(p,'#budgetChoices button.lowest');
    const floor=Number(await p.inputValue('#budgetScore'));
    await p.fill('#budgetScore','999');
    await p.locator('#budgetScore').press('Tab');
    await visible(p,'#budgetValidation');
    assert.equal(await p.inputValue('#budgetScore'),String(floor));
    const expected=rows.filter(r=>r.intelligenceIndex>=floor).sort((a,b)=>a.cost-b.cost || b.intelligenceIndex-a.intelligenceIndex)[0];
    assert.equal(await p.getAttribute('#budgetChoices button.lowest','data-select'),expected.id);
    assert.ok(p.url().includes('goal=target'));
    assert.ok(await p.isVisible('#budgetHistory'));
    await click(p,'#budgetHistory');
    await visible(p,'#trendGraph');
    assert.equal(await p.inputValue('#trendAmount'),String(floor));
    assert.equal(await p.innerText('#trendCost'),money(expected.cost));
    await p.goBack();
    await visible(p,'#budgetChoices button.lowest');
    assert.equal(await p.inputValue('#budgetScore'),String(floor));
    await click(p,'#budgetGoal [data-goal=budget]');
    await visible(p,'#budgetLimit');
    await p.fill('#budgetAmount','-2');
    await p.locator('#budgetAmount').press('Tab');
    await visible(p,'#budgetValidation');
    assert.equal(await p.inputValue('#budgetAmount'),'');
    await p.fill('#budgetAmount','0.000001');
    await p.locator('#budgetAmount').press('Enter');
    await visible(p,'#budgetChoices button.min');
    assert.equal(await p.getAttribute('#budgetChoices button.min','data-select'),expected.id);
    await click(p,'#budgetGoal [data-goal=target]');
    await visible(p,'#budgetScore');
    await click(p,'#budgetLimit');
    await visible(p,'#budgetChoices button.lowest');
    assert.ok(!p.url().includes('maxc='));
    assert.equal(await p.locator('#svg .pick-layer circle').count(),2);
    await checkView(p,'score-first',{plot:true});
  });
  await p.context().close();
  if (smoke) return;
  for (const [width,height] of [[320,640],[844,390],[1440,900]]) {
    await exercise('pinned alternatives, exact compare and card bounds '+width,async()=>{
      const page=await profile({width,height,touch:width<900});
      try {
        const source=await sourceData(page);
        const {cheaperPeer}=require('../modules/alternatives.mjs');
        const baseRow=source.models.filter(available).sort((a,b)=>b.cost-a.cost)
          .find(row=>cheaperPeer(source.models,row,{loss:5}));
        if (!baseRow) return;
        const expected=cheaperPeer(source.models,baseRow,{loss:5});
        await load(page,'#models&pin='+encodeURIComponent(baseRow.id)+'&lang=en');
        await visible(page,'#pinnedCard');
        await click(page,'#pinSwapBtn');
        await click(page,'#swapLoss button[data-loss="5"]');
        await visible(page,'#swapCompare');
        assert.ok((await page.innerText('#swapResult')).includes(expected.row.shortName||expected.row.name));
        const visibleCard=await page.evaluate(()=>{
          const card=document.querySelector('#pinnedCard'), plot=document.querySelector('#chart');
          const a=card.getBoundingClientRect(), b=plot.getBoundingClientRect();
          const actions=document.querySelector('#swapCompare').getBoundingClientRect();
          return a.left>=b.left && a.right<=b.right && a.top>=b.top && a.bottom<=b.bottom &&
            card.scrollWidth<=card.clientWidth+1 && actions.bottom<=a.bottom+1 && actions.top>=a.top;
        });
        assert.ok(visibleCard,'pin or compare action clipped');
        await capture(page,'pinned-swap-'+width);
        await click(page,'#swapCompare');
        await visible(page,'#comparePanel');
        const ids=new URLSearchParams(page.url().split('&').slice(1).join('&')).get('cmp');
        assert.equal(ids,[baseRow.id,expected.row.id].join(','));
        await page.goBack();
        await visible(page,'#pinnedCard');
        assert.ok(decodeURIComponent(page.url()).includes('pin='+baseRow.id));
      } finally {await page.context().close();}
    });
  }
}

async function historyChecks() {
  const p = await profile();
  await exercise('lazy history, price queries, selected dates, CSV and navigation restoration',async()=>{
    const requests=[];
    p.on('request',req=>{if(req.url().includes('/data/history.json'))requests.push(req.url());});
    await load(p,'#models&lang=zh&maxc=2.17&min=20');
    assert.equal(requests.length,0);
    await click(p,'#trendView');
    await visible(p,'#trendGraph');
    await checkView(p,'history-desktop');
    assert.equal(requests.length,1);
    await click(p,'#trendPanel [data-amount="2"]');
    const snapshot=await sourceData(p);
    const candidates=snapshot.models.filter(r=>available(r) && r.cost<=2);
    if (candidates.length) {
      const win=candidates.sort((a,b)=>b.intelligenceIndex-a.intelligenceIndex || a.cost-b.cost)[0];
      assert.equal(await p.innerText('#trendScore'),win.intelligenceIndex.toFixed(2));
      assert.equal(await p.innerText('#trendCost'),money(win.cost));
      assert.equal(await p.innerText('#trendRank'),'#'+(snapshot.models.filter(r=>available(r)&&r.intelligenceIndex>win.intelligenceIndex).length+1));
    }
    const days=await p.locator('#trendPanel tbody tr').count();
    assert.ok(days>=2 && days<=30);
    await p.locator('#trendGraph').focus();
    await p.keyboard.press('ArrowLeft');
    const day=await p.innerText('#trendDay');
    assert.ok(p.url().includes('day='+day));
    await click(p,'#trendPanel [data-question="target"]');
    await click(p,'#trendPanel [data-amount="50"]');
    assert.equal(await p.innerText('#trendDay'),day);
    assert.ok(p.url().includes('target=50') && !p.url().includes('maxc=') && !p.url().includes('&min='));
    const csv=await checkDownload(p,'#trendExport','csv');
    assert.ok(csv.includes('USDperTask') && csv.includes('target,50,,cost'));
    await click(p,'#chartView');
    await visible(p,'#budgetAmount');
    assert.equal(await p.inputValue('#budgetAmount'),'2.17');
    assert.equal(await p.inputValue('#minScore'),'20');
    await p.goBack();
    await visible(p,'#trendGraph');
    assert.equal(await p.innerText('#trendDay'),day);
    assert.equal(await p.inputValue('#trendAmount'),'50');
    await click(p,'#trendLatest');
    if (await p.isVisible('#trendTrack')) await click(p,'#trendTrack');
    else await click(p,'#trendPanel [data-question="model"]');
    await click(p,'#trendPanel [data-metric="rank"]');
    assert.ok(p.url().includes('follow=')&&p.url().includes('metric=rank'));
    const activeId=new URLSearchParams(p.url().split('&').slice(1).join('&')).get('follow');
    await click(p,'#trendLocate');
    await visible(p,'#pinnedCard');
    assert.ok(decodeURIComponent(p.url()).includes('pin='+activeId));
    await click(p,'#pinTrendBtn');
    await visible(p,'#trendGraph');
    assert.equal(await p.inputValue('#trendModel'),activeId);
    assert.equal(requests.length,1);
    await click(p,'#tab-frontier');
    await visible(p,'#chart .point');
    assert.ok(await p.isHidden('#trendView') && await p.isHidden('#trendPanel'));
  });
  await p.context().close();
  const phone=await profile({width:390,height:844,touch:true,theme:'dark'});
  await exercise('mobile history link, changes of benchmark, translation and missing scores',async()=>{
    await phone.goto(base+'#models&view=trend&question=target&target=47&days=all&lang=en');
    await visible(phone,'#trendGraph');
    await checkView(phone,'history-touch',{compact:true});
    assert.equal(await phone.inputValue('#trendAmount'),'47');
    await click(phone,'#langToggle');
    await visible(phone,'#trendGraph');
    assert.equal(await phone.innerText('#trendPanel [data-question="target"]'),'达标最低价');
    await click(phone,'#tab-coding-agents');
    await visible(phone,'#trendGraph');
    await phone.fill('#trendAmount','1000001');
    await visible(phone,'#trendNotice');
    assert.equal(await phone.getAttribute('#trendAmount','aria-invalid'),'true');
    await phone.fill('#trendAmount','0.000001');
    await visible(phone,'#trendNoData');
    assert.equal(await phone.innerText('#trendScore'),'—');
    await click(phone,'#tab-decisions');
    await visible(phone,'#trendGraph');
    assert.ok((await phone.innerText('#trendBounds label')).includes('千次'));
    await checkView(phone,'history-decisions-touch',{compact:true});
    await click(phone,'#trendPanel [data-question="model"]');
    await click(phone,'#trendPanel [data-metric="cost"]');
    assert.ok(await phone.locator('#trendPanel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  });
  await phone.context().close();
  if (origin || smoke) return;
  const broken=await profile({width:320,height:670,locale:'en-US',touch:true});
  await exercise('history survives damaged archive, retry and switching views while loading',async()=>{
    let n=0;
    await broken.route('**/data/history.json',async route=>{
      if (++n===1) await route.fulfill({status:200,json:{frames:[],samples:[],schema:999}});
      else await route.continue();
    });
    await broken.goto(base+'#models&lang=en&view=trend&budget=2');
    await visible(broken,'#trendRetry');
    assert.equal(await broken.locator('#trendPanel tbody tr').count(),1);
    await click(broken,'#trendRetry');
    await visible(broken,'#trendGraph');
    assert.ok(await broken.isHidden('#trendRetry'));
    assert.ok(await broken.locator('#trendPanel tbody tr').count()>1);
    await checkView(broken,'history-narrow',{compact:true});
    assert.ok(await broken.locator('#trendPanel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await click(broken,'#trendPanel [data-range="0"]');
    const dates=await broken.locator('#trendPanel tbody button').evaluateAll(buttons=>buttons.map(b=>b.getAttribute('aria-label').slice(-10)));
    if (dates.length>7) {
      const older=dates.at(-1);
      await broken.goto(base+'#models&lang=en&view=trend&budget=2&day='+older+'&days=7');
      await visible(broken,'#trendNotice');
      assert.equal(await broken.innerText('#trendDay'),older);
      assert.ok(broken.url().includes('days=all'));
      await click(broken,'#trendLatest');
      await click(broken,'#trendPanel [data-question=model]');
      const retired=broken.locator('#trendModel optgroup[label="Archived"] option').first();
      if (await retired.count()) {
        const id=await retired.getAttribute('value');
        await broken.selectOption('#trendModel',id);
        await click(broken,'#trendLastMatch');
        assert.notEqual(await broken.innerText('#trendCost'),'—');
        assert.ok(await broken.isHidden('#trendLocate'));
      }
    }
    await broken.unroute('**/data/history.json');
    let release;
    const delay=new Promise(resolve=>{release=resolve;});
    await broken.route('**/data/history.json',async route=>{await delay;await route.continue();});
    await broken.reload({waitUntil:'domcontentloaded'});
    try {
      await visible(broken,'#trendPanel');
      await click(broken,'#chartView');
    } finally {release();}
    await visible(broken,'#svg .point');
    await click(broken,'#tab-decisions');
    await click(broken,'#trendView');
    await visible(broken,'#trendGraph');
    assert.ok((await broken.innerText('#trendBounds label')).includes('1k'));
  });
  await broken.context().close();
}

async function run() {
  if (out) await mkdir(out,{recursive:true});
  base = origin || await serve();
  browser = await chromium.launch({executablePath:browserPath,headless:true});
  console.log('QA',browser.version(),base);
  const suite = option('suite');
  if (!suite || suite === 'core') {
    const p = await profile();
    await navigation(p);
    await p.context().close();
    await shortlist();
    await screens();
  }
  if (!suite || suite === 'history') await historyChecks();
  if (!suite || suite === 'selection') await optionChecks();
  if (!origin && !smoke && (!suite || suite === 'recovery' || suite === 'core')) await recovery();
  if (!smoke && (!suite || suite === 'edgeCases')) await edgeCases();
  if (!smoke && (!suite || suite === 'touch')) await touchFlow();
  if (!smoke && (!suite || suite === 'examples')) await examples();
  assert.ok(results.length || issues.length, 'No matching test suite');
  console.log('Completed',results.length,'scenarios;',issues.length,'issues');
  if (out) await writeFile(join(out, 'browser.json'), JSON.stringify({version:browser.version(),base,results,issues},null,2));
  if (issues.length) throw new Error([...new Set(issues)].join('\n'));
}

run().catch(e=> { console.error(e); process.exitCode = 1; }).finally(async()=>{
  await browser?.close();
  server?.close();
});
