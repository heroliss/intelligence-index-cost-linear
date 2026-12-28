import {available, validCap} from './decision.mjs?v=20261228-02';
import {money} from './format.mjs?v=20261228-02';

const tolerances = [0,2,5];

// Always use already-projected rows from the same task and cost basis.
// A lower price alone never overrides an explicit spending or score limit.
export function cheaperPeer(rows, base, {loss=0,cap=0,floor=0}={}) {
  if (!tolerances.includes(loss) || !validCap(cap) || !Number.isFinite(floor) || floor<0)
    throw new RangeError('Invalid alternative criteria');
  if (!base || !Number.isFinite(base.intelligenceIndex) || !Number.isFinite(base.cost) || base.cost<=0) return null;
  const threshold = Math.max(floor,base.intelligenceIndex-loss);
  let best=null;
  for (const row of rows) {
    if (!available(row) || row.id===base.id || !Number.isFinite(row.cost) || row.cost<=0 || row.cost>=base.cost ||
        (cap && row.cost>cap) || !Number.isFinite(row.intelligenceIndex) || row.intelligenceIndex<threshold) continue;
    if (!best || row.cost<best.cost || (row.cost===best.cost && (row.intelligenceIndex>best.intelligenceIndex ||
        (row.intelligenceIndex===best.intelligenceIndex && row.id<best.id)))) best=row;
  }
  return best ? {row:best, saved:base.cost-best.cost, delta:best.intelligenceIndex-base.intelligenceIndex} : null;
}

function percent(saved, cost) {
  const pct=Math.floor(saved/cost*1000)/10;
  return pct<0.1?'<0.1%':pct+'%';
}

export function createSwap({root, onCompare, onResize}) {
  const get = selector=>root.querySelector(selector);
  const toggle=get('#pinSwapBtn'), panel=get('#pinSwap'), group=get('#swapLoss');
  const result=get('#swapResult'), compare=get('#swapCompare');
  let base, peers, lang, options, alternative, last, open=false, loss=0;
  const t=(zh,en)=>lang==='en'?en:zh;

  function update() {
    panel.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.textContent=open?t('收起替代','Hide options'):t('找更省的','Cheaper options');
    if (!open) return;
    for(const button of group.children) button.setAttribute('aria-pressed',String(Number(button.dataset.loss)===loss));
    alternative=cheaperPeer(peers,base,{...options,loss});
    compare.hidden=!alternative;
    if (!alternative) {
      result.textContent=t('当前范围没有更便宜且符合分数要求的配置。','No lower-priced match in the current selection.');
      return;
    }
    const {row,delta,saved}=alternative;
    const gap=Math.abs(delta)<0.01?'<0.01':Math.abs(delta).toFixed(2);
    const scoreDelta=delta===0?t('同分','Equal score'):delta>0?t('高 '+gap+' 分','+'+gap+' pts'):t('低 '+gap+' 分','−'+gap+' pts');
    const name=document.createElement('b');
    name.textContent=row.shortName||row.name;
    const stats=document.createElement('span');
    stats.textContent=money(row.cost)+' · '+scoreDelta+' · '+t('省 ','Save ')+money(saved)+' ('+percent(saved,base.cost)+')';
    const reference=row.axisEvidence?.matchKind==='family' || base.axisEvidence?.matchKind==='family';
    if(reference) stats.textContent+=' · '+t('同系列参考','Family price reference');
    result.replaceChildren(name,stats);
    compare.textContent=t('对比这两项 →','Compare these two →');
  }

  function adjust() {
    update();
    onResize();
    const details=get('#pinnedDetails');
    const scroller=details.scrollHeight>details.clientHeight?details:root;
    if (open) {
      const inside=panel.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom;
      if (inside>0) scroller.scrollTop+=inside+4;
    } else scroller.scrollTop=0;
  }
  toggle.addEventListener('click',()=>{open=!open;adjust();});
  group.addEventListener('click',e=>{
    const button=e.target.closest('[data-loss]');
    if (!button) return;
    loss=Number(button.dataset.loss);
    adjust();
  });
  compare.addEventListener('click',()=>{
    if (alternative) onCompare([base.id,alternative.row.id]);
  });

  return {
    reset(){base=null;last=null;open=false;},
    render(row,rows,language,criteria) {
      const key=[language,criteria.cap,criteria.floor];
      if(base===row && last && last.every((v,i)=>v===key[i]) && peers.length===rows.length &&
        rows.every((p,i)=>p===peers[i])) return;
      const changed=base?.id!==row.id;
      if (changed) {open=false;root.scrollTop=0;get('#pinnedDetails').scrollTop=0;}
      base=row; peers=rows; lang=language; options=criteria; last=key;
      toggle.hidden=!rows.some(r=>r.id!==row.id && available(r) && r.cost>0 && r.cost<row.cost);
      if (toggle.hidden) open=false;
      if (changed) loss=tolerances.find(n=>cheaperPeer(peers,base,{...options,loss:n})) ?? 0;
      group.setAttribute('aria-label',t('可接受的最大降分','Maximum score loss'));
      group.replaceChildren(...tolerances.map(n=>{
        const btn=document.createElement('button');
        btn.type='button';
        btn.dataset.loss=n;
        btn.textContent=n?t('最多低 '+n+' 分','Up to −'+n+' pts'):t('不降分','No loss');
        return btn;
      }));
      update();
    }
  };
}
