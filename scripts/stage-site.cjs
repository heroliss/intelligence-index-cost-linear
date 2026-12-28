// Compute one deterministic cache key for the whole static import graph.
// Refreshing only the JSON will not evict the user's working JS/CSS cache.
const {createHash} = require('node:crypto');
const {appendFileSync, readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, statSync} = require('node:fs');
const {resolve, join, dirname, posix} = require('node:path');

const ROOT = resolve(__dirname, '..');
const textAssets = ['index.html','app.js','styles.css','chart-math.mjs',
  ...readdirSync(join(ROOT,'modules')).filter(f=>/\.(?:mjs|css)$/.test(f)).sort().map(f=>'modules/'+f)];
const copies = ['favicon.svg','manifest.webmanifest','.nojekyll','data/current.json','data/history.json',
  ...readdirSync(join(ROOT,'assets/fonts')).filter(f=>/\.(?:woff2?|txt|md)$|^LICENSE/i.test(f)).sort().map(f=>'assets/fonts/'+f)];

function buildAssets(read = file => readFileSync(join(ROOT, file),'utf8')) {
  const hash = createHash('sha256');
  const sources = new Map();
  for (const file of textAssets) {
    const source = read(file).replace(/\r\n/g,'\n');
    const refs = file === 'index.html' ? /["']((?:\.\/)?(?:modules\/)?[\w.-]+\.(?:js|css)(?:\?[^"']*)?)["']/g
      : /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g;
    for (const [,ref] of source.matchAll(refs)) {
      const dest = posix.normalize(posix.join(posix.dirname(file),ref.split('?')[0]));
      if (!textAssets.includes(dest) || !/\?v=[\w.-]+$/.test(ref)) {
        throw Error('Missing or unversioned dependency in ' + file + ': ' + ref);
      }
    }
    sources.set(file, source);
    hash.update(file + '\0' + source + '\0');
  }
  const version = hash.digest('hex').slice(0,16);
  for (const [file,source] of sources) {
    sources.set(file, source.replace(/(\.(?:js|mjs|css)\?v=)[\w.-]+/g, '$1' + version));
  }
  return {version, sources};
}

function stageSite(out = join(ROOT,'_site')) {
  const {version, sources} = buildAssets();
  for (const file of [...textAssets, ...copies]) {
    const dest = join(out, file);
    mkdirSync(dirname(dest),{recursive:true});
    if (sources.has(file)) writeFileSync(dest, sources.get(file));
    else copyFileSync(join(ROOT,file),dest);
  }
  if (!statSync(join(out,'data/current.json')).size) throw Error('Missing snapshot');
  const files = [...textAssets,...copies];
  const hashes = Object.fromEntries(files.filter(f => f !== '.nojekyll').map(f =>
    [f,createHash('sha256').update(readFileSync(join(out,f))).digest('hex')]
  ));
  const marker = JSON.stringify({version, hashes}) + '\n';
  writeFileSync(join(out,'publication.json'), marker, 'utf8');
  const digest = createHash('sha256').update(marker).digest('hex');
  return {version, files:[...files,'publication.json'], digest};
}

if (require.main === module) {
  const {version,files,digest} = stageSite();
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,'digest='+digest+'\n');
  console.log('Staged ' + files.length + ' files for Pages, asset version ' + version);
}
module.exports = {stageSite, buildAssets};
