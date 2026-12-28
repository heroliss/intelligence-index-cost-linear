// Publishing and committing are separate operations. If Pages failed after
// a data commit, a healthy subsequent run can repair it even with no new data.
const {createHash} = require('node:crypto');
const {appendFileSync, readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
const DEFAULT_SITE = 'https://heroliss.github.io/intelligence-index-cost-linear/';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const REQUIRED = ['index.html','app.js','styles.css','modules/workspace.css','modules/trend-view.mjs','modules/trends.css','data/current.json','data/history.json'];

async function audit(site, expected, {request = fetch, full = false, markerOnly = false} = {}) {
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('Missing expected publication digest');
  const base = new URL(site);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const nonce = String(Date.now());
  async function download(file) {
    const url = new URL(file,base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw Error('Invalid publication path');
    url.searchParams.set('verify',nonce);
    const response = await request(url,{signal:AbortSignal.timeout(15000),cache:'no-store'});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
    return Buffer.from(await response.arrayBuffer());
  }
  const bytes = await download('publication.json');
  if (!bytes || sha256(bytes) !== expected) return {current:false, reason:bytes ? 'Publication differs' : 'Publication not found'};
  if (markerOnly) return {current:true};
  // Only read paths from the exact bundle built by this run.
  const {version, hashes} = JSON.parse(bytes.toString('utf8'));
  const files = full ? [...new Set([...REQUIRED, ...Object.keys(hashes)])] : REQUIRED;
  for (let i = 0; i < files.length; i += 5) {
    const results = await Promise.all(files.slice(i,i+5).map(async file => {
      const content = await download(file);
      return content && sha256(content) === hashes[file] ? null : file;
    }));
    const bad = results.filter(Boolean);
    if (bad.length) return {current:false, reason:'Mismatched deployed files: ' + bad.join(', ')};
  }
  return {current:true, version, checked:files.length};
}

async function verifyWithRetry(site,expected,{tries=6,delay=5000,pause=wait,...options} = {}) {
  let lastError;
  for (let attempt=1; attempt<=tries; attempt++) {
    try {
      const report = await audit(site,expected,options);
      if (report.current || options.markerOnly) return report;
      lastError = new Error(report.reason);
    } catch (error) { lastError = error; }
    if (attempt < tries) await pause(delay);
  }
  throw lastError;
}

async function main() {
  const site = process.env.PAGES_URL || DEFAULT_SITE;
  const expected = process.env.EXPECTED_PUBLICATION ||
    sha256(readFileSync(resolve(__dirname,'../_site/publication.json')));
  if (process.argv.includes('--check-latest')) {
    let result;
    try {
      result = await verifyWithRetry(site,expected,{markerOnly:true,tries:2,delay:1000});
    } catch (error) {
      // An unavailable probe must not trigger a redeploy loop.
      console.warn('::warning::Unable to verify existing deployment: ' + error.message);
      return;
    }
    const repair = !result.current;
    console.log(repair ? result.reason + '. Re-publishing the verified bundle.' : 'The deployed bundle matches main.');
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'repair=' + repair + '\n');
  } else {
    const full = process.argv.includes('--full');
    const result = await verifyWithRetry(site,expected,{full});
    const message = 'Verified ' + result.checked + ' deployed files at ' + site + ' (' + result.version + ')';
    console.log(message);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n');
  }
}
if (require.main === module) main().catch(error => {console.error(error); process.exitCode = 1;});
module.exports = {audit, verifyWithRetry};
