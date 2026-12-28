// Append the prior day's last committed snapshot only after a real refresh.
// Rebuilding from Git is an explicit maintenance command, not an online API.
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {snapshotDay, dayNumber, packDays, unpackDays} = require('../modules/timeline.mjs');
const ROOT = path.resolve(__dirname,'..');
const FILE = path.join(ROOT,'data','history.json');
const CURRENT = path.join(ROOT,'data','current.json');
const WINDOW = 180;

function priorDays(existing, snapshots, live) {
  const limit = dayNumber(live.at);
  const byDay = new Map();
  for (const day of [...existing,...snapshots]) {
    const date = dayNumber(day.at);
    if (!(date < limit && date >= limit-WINDOW) || !Object.keys(day.boards).length) continue;
    const other = byDay.get(date);
    if (!other || day.at > other.at) byDay.set(date, day);
  }
  return [...byDay.values()].sort((a,b)=>a.at.localeCompare(b.at));
}

const git = (args, input) => execFileSync('git',args,{cwd:ROOT,windowsHide:true,input,maxBuffer:64*1024*1024});
function *fromCommits(hashes) {
  for (let i=0;i<hashes.length;i+=6) {
    const chunk = hashes.slice(i,i+6);
    const out = git(['cat-file','--batch'],chunk.map(h=>h+':data/current.json\n').join(''));
    let start = 0;
    for (const commit of chunk) {
      const head = out.indexOf(10,start);
      const match = out.toString('ascii',start,head).match(/^[0-9a-f]+ blob (\d+)$/);
      if (!match || head < 0) throw Error('Missing snapshot at '+commit);
      const end = head+1+Number(match[1]);
      const data = JSON.parse(out.toString('utf8',head+1,end));
      start = end+1;
      // Old unversioned snapshots do not identify a comparable test suite.
      if (data.schemaVersion >= 2) yield snapshotDay(data,commit);
    }
  }
}

function serialize(days) {
  const packed = packDays(days);
  unpackDays(packed);
  const lines = list => list.map(r=>JSON.stringify(r)).join(',\n');
  return '{"schema":1,"samples":[\n'+lines(packed.samples)+'\n],"frames":[\n'+lines(packed.frames)+'\n]}\n';
}

function main(seed) {
  if (!seed && process.env.DATA_OUTPUT && path.resolve(process.env.DATA_OUTPUT)!==CURRENT) {
    console.log('Isolated refresh. Production history unchanged.');
    return;
  }
  const live = snapshotDay(JSON.parse(fs.readFileSync(CURRENT,'utf8')));
  const previous = fs.existsSync(FILE) ? fs.readFileSync(FILE,'utf8') : '';
  if (!seed && !previous) throw Error('History archive missing');
  const archive = previous ? unpackDays(JSON.parse(previous)) : [];
  if (archive.some(d=>dayNumber(d.at)>=dayNumber(live.at))) throw Error('History would regress');
  if (seed && git(['rev-parse','--is-shallow-repository']).toString().trim() !== 'false')
    throw Error('Rebuild needs a full checkout');
  const hashes = git(seed ? ['log','--first-parent','--format=%H','--since='+new Date((dayNumber(live.at)-WINDOW-1)*86400000).toISOString(),'--','data/current.json']
    : ['rev-parse','HEAD']).toString().trim().split(/\r?\n/).filter(Boolean);
  if (!hashes.length || !hashes.every(h=>/^[0-9a-f]{40}$/.test(h))) throw Error('No history available');
  const snapshots=seed ? fromCommits(hashes) : Array.from(fromCommits(hashes));
  if (!seed && (!snapshots.length || snapshots[0].at>live.at))
    throw Error('Current snapshot precedes the last publication');
  const days = priorDays(seed?[]:archive,snapshots,live);
  if (!days.length || (seed && archive.some(d=>dayNumber(d.at)>=dayNumber(live.at)-WINDOW &&
      !days.some(a=>dayNumber(a.at)===dayNumber(d.at))))) throw Error('Refusing to drop recorded history');
  const next = serialize(days);
  if (next !== previous.replaceAll('\r\n','\n')) {
    const tmp = FILE+'.'+process.pid+'.tmp';
    fs.writeFileSync(tmp,next,{encoding:'utf8',flag:'wx'});
    try {
      fs.renameSync(tmp,FILE);
    } finally { fs.rmSync(tmp,{force:true}); }
  }
  console.log('History: '+days.length+' dated snapshots, '+days[0].at.slice(0,10)+' to '+days.at(-1).at.slice(0,10));
}
module.exports = {priorDays,serialize};
if (require.main === module) main(process.argv.includes('--seed'));
