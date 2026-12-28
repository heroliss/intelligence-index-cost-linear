import {TRACKS, snapshotDay, timelineFor, trendCatalog, queryTimeline, changeSince, unpackDays, trendMetric} from './timeline.mjs?v=20261228-02';
import {drawHistory} from './trend-plot.mjs?v=20261228-02';
import {money} from './format.mjs?v=20261228-02';
import {escapeCsv} from './csv.mjs?v=20261228-02';

const snapshotUrl = day => day.commit ? 'https://github.com/heroliss/intelligence-index-cost-linear/blob/'+day.commit+'/data/current.json' : 'data/current.json';
const dayLabel = day => day.date.slice(5).replace('-','/');
const score = v => v.toFixed(2);
const cell = s => {
  const td=document.createElement('td');
  td.textContent=s;
  return td;
};
function sourceLink(day,text) {
  const a = document.createElement('a');
  a.href = snapshotUrl(day);
  a.textContent=text+' ↗';
  a.target='_blank';
  a.rel='noopener noreferrer';
  return a;
}

export function trendCsv(points, q, key) {
  const header=['DateUTC','Benchmark','Version','Question','Threshold','FollowID','Statistic','Value','ID','Configuration',
    'Score',key==='decisions'?'USDper1000':'USDperTask','ScoreRank','Matches','ActivePriced','SnapshotUTC','Commit'];
  const lines=points.map(d=>[d.date,key,d.version,q.question,q.question==='model'?null:q[q.question],
    q.question==='model'?q.id:null,trendMetric(q),d.value,d.row?.id,d.row?.name,d.row?.intelligenceIndex,
    d.row?.cost,d.rank,d.total?d.count:null,d.total||null,d.at,d.commit]);
  return [header,...lines].map(line=>line.map(escapeCsv).join(',')).join('\r\n')+'\r\n';
}

function exportHistory(points,q,key) {
  const link = document.createElement('a');
  const blob = new Blob(['\ufeff',trendCsv(points,q,key)],{type:'text/csv;charset=utf-8;'});
  link.href=URL.createObjectURL(blob);
  link.download=key+'-'+q.question+'-'+points[0].date+'-'+points.at(-1).date+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}

let request;
async function getArchive() {
  if (!request) request = (async()=>{
    const ctl=new AbortController();
    const timeout=setTimeout(()=>ctl.abort(),12000);
    try {
      const res=await fetch('data/history.json',{cache:'no-cache',signal:ctl.signal});
      if (!res.ok) throw Error('History HTTP '+res.status);
      return unpackDays(await res.json());
    } finally {
      clearTimeout(timeout);
    }
  })().catch(error=>{ request=null; throw error; });
  return request;
}

export function createTrendView({root,onChange,onLocate}) {
  const $=s=>root.querySelector(s), all=s=>root.querySelectorAll(s);
  let current=null, query, series, catalog, points, pick, shown, plot, key, t, chart, hasError;
  let generation=0;
  const labels = () => ({
    score:t('综合分','Score'), cost:key==='decisions'?t('每千次成本','Cost per 1k'):t('单次成本','Cost per task'),
    rank:t('得分排名','Score rank')
  });
  const observer = new ResizeObserver(()=>{
    if (!root.hidden && chart?.isConnected && points?.length) paintPlot();
  });
  const commit = () => {
    current.query={...query};
    onChange(current.query);
  };
  const set=(part, resetDate=false)=>{
    Object.assign(query,part);
    if (resetDate) query.day='';
    update();
  };
  const choices=(list,field)=>list.map(([value,label])=>
    '<button type="button" data-'+field+'="'+value+'">'+label+'</button>').join('');
  const pressed=(field,value)=>{
    for(const el of all('[data-'+field+']')) el.setAttribute('aria-pressed',String(el.dataset[field]===String(value)));
  };

  function build() {
    const names=labels();
    // This scaffold contains only local translations. Upstream/user data is
    // always written with textContent, property setters or text nodes.
    root.innerHTML=`
      <div class="th-notice" role="status" hidden>
        <span>${t('历史文件暂时不可用，目前只显示本期快照。','History is unavailable. Only the active snapshot is shown.')}</span>
        <button type="button" id="trendRetry">${t('重新加载','Retry')}</button>
      </div>
      <p id="trendNotice" role="status" hidden></p>
      <div class="th-top">
        <div class="th-seg th-questions" role="group" aria-label="${t('查询方式','History query')}">
          ${choices([['budget',t('预算内最高分','Best in budget')],['target',t('达标最低价','Lowest cost')],['model',t('单个配置','One model')]],'question')}
        </div>
        <div class="th-seg th-range" role="group" aria-label="${t('回看范围','Time window')}">
          ${choices([[7,t('7 天','7D')],[30,t('30 天','30D')],[90,t('90 天','90D')],[0,t('全部','All')]],'range')}
        </div>
        <button type="button" class="th-export" id="trendExport" aria-label="${t('导出每日记录 CSV','Export daily results as CSV')}">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 1v9m-4-4 4 4 4-4M2 10v4h12v-4"/></svg> CSV
        </button>
      </div>
      <div class="th-entry" id="trendBounds">
        <label for="trendAmount"></label>
        <div class="th-amount"><span>$</span><input id="trendAmount" type="number" step="any" min="0.000001" inputmode="decimal" autocomplete="off"></div>
        <div class="th-presets" role="group"></div>
      </div>
      <div class="th-entry" id="trendFollow" hidden>
        <select id="trendModel" aria-label="${t('跟踪配置','Track configuration')}"></select>
        <div class="th-seg th-metrics" role="group" aria-label="${t('历史指标','Trend metric')}">
          ${choices([['score',t('分数','Score')],['cost',t('成本','Cost')],['rank',t('排名','Rank')]],'metric')}
        </div>
      </div>
      <div class="th-main">
        <div class="th-graph">
          <div class="th-caption"><h2></h2><span class="th-count"></span></div>
          <div class="th-stage">
            <svg id="trendGraph" role="slider" tabindex="0" aria-orientation="horizontal" aria-valuemin="0" aria-label="${t('选择快照日期，左右方向键切换','Choose snapshot date with left and right arrows')}"></svg>
            <p id="trendNoData" hidden></p>
          </div>
          <div class="th-scrub">
            <button type="button" id="trendPrev" aria-label="${t('前一天','Previous day')}">‹</button>
            <output id="trendDay"></output>
            <button type="button" id="trendNext" aria-label="${t('后一天','Next day')}">›</button>
            <button type="button" id="trendLatest">${t('最新','Latest')}</button>
            <span>${t('点选日期查看详情','Select a date to inspect')}</span>
          </div>
        </div>
        <aside class="th-card" aria-label="${t('当日详情','Daily details')}">
          <div class="th-when"><time></time><span class="th-ver"></span></div>
          <h3 id="trendName"></h3>
          <div class="th-stats">
            <div><span>${names.score}</span><b id="trendScore"></b></div>
            <div><span>${names.cost}</span><b id="trendCost"></b></div>
            <div><span>${names.rank}</span><b id="trendRank"></b></div>
          </div>
          <p id="trendDelta"></p>
          <p id="trendCount"></p>
          <div class="th-actions">
            <button type="button" id="trendTrack">${t('跟踪这项','Track pick')}</button>
            <button type="button" id="trendLastMatch" hidden></button>
            <button type="button" id="trendLocate">${t('定位当前','Open on plot')} →</button>
            <span id="trendSource"></span>
          </div>
        </aside>
      </div>
      <section class="th-daily">
        <div class="th-caption">
          <h3>${t('每日记录','Daily observations')}</h3>
          <small>${t('按 UTC 日期，保留当日最后一份已发布快照','Latest published snapshot of each UTC day')}</small>
        </div>
        <div class="th-scroll">
          <table aria-label="${t('每日查询结果','Daily query results')}">
            <thead><tr>
              ${[t('日期','Date'),t('配置','Configuration'),names.score,names.cost,names.rank,t('符合 / 在榜','In range / total'),t('版本','Version'),t('快照','Snapshot')].map(n=>'<th scope="col">'+n+'</th>').join('')}
            </tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </section>
      <p class="th-note">${t('采用各期综合分和基准均价，仅统计当时可用且有报价的配置。排名在当期全榜内计算。换版、缺报或无匹配时断线。当前筛选与自定义用量不影响历史。','Uses original scores and mean benchmark costs for active, priced configurations. Ranks cover all such entries each day. New versions, missing data or no matches break the line. Chart filters and token estimates do not apply.')}</p>
    `;
    $('.th-notice').hidden=!hasError;
    chart=$('#trendGraph');
    const amount=$('#trendAmount');
    $('#trendRetry').onclick=()=>render({...current},true);
    $('#trendExport').onclick=()=>exportHistory(points,query,key);
    for(const el of all('[data-question]')) el.onclick=()=>set({question:el.dataset.question});
    for(const el of all('[data-range]')) el.onclick=()=>set({days:Number(el.dataset.range)},true);
    for(const el of all('[data-metric]')) el.onclick=()=>set({metric:el.dataset.metric});
    $('#trendModel').onchange=e=>set({id:e.target.value});
    amount.required=true;
    amount.setAttribute('aria-describedby','trendNotice');
    amount.oninput=()=>{
      const v=amount.valueAsNumber;
      $('#trendNotice').hidden=true;
      if (Number.isFinite(v) && amount.validity.valid) set({[query.question]:v});
      else {
        amount.setAttribute('aria-invalid','true');
        $('#trendNotice').hidden=false;
        $('#trendNotice').textContent=t('请输入大于 0 且不超过 '+amount.max+' 的数值。下方保留上一次结果。',
          'Enter a positive value up to '+amount.max+'. The last valid results are shown.');
      }
    };
    amount.onkeydown=e=>{
      if (e.key==='Enter') amount.blur();
      if (e.key==='Escape') {e.stopPropagation();amount.value=query[query.question];amount.blur();}
    };
    amount.onblur=()=>{
      if (query.question!=='model') amount.value=query[query.question];
      amount.removeAttribute('aria-invalid');
      $('#trendNotice').hidden=true;
    };
    const select=$('#trendModel');
    for (const present of [true,false]) {
      const items=catalog.filter(r=>(r.last===series.at(-1).date)===present);
      if (!items.length) continue;
      const group=document.createElement('optgroup');
      group.label=present?t('当前在榜','In current snapshot'):t('仅历史可见','Archived');
      const names=new Set(), duplicates=new Set();
      for (const item of items) {
        if (names.has(item.name)) duplicates.add(item.name);
        names.add(item.name);
      }
      for (const item of items) {
        const label=item.name+(duplicates.has(item.name)?' · '+item.id.slice(-8):'')+(present?'':' · '+item.last);
        group.append(new Option(label,item.id));
      }
      select.append(group);
    }
    if (query.id && !catalog.some(r=>r.id===query.id)) select.prepend(new Option(t('未收录此配置','Unknown configuration'),query.id));
    $('#trendPrev').onclick=()=>choose(pick-1);
    $('#trendNext').onclick=()=>choose(pick+1);
    $('#trendLatest').onclick=()=>choose(points.length-1,true);
    $('#trendTrack').onclick=()=>{
      const r=points[pick].row;
      if (!r) return;
      set({question:'model',id:r.id,metric:trendMetric(query)});
      $('#trendModel').focus({preventScroll:true});
    };
    $('#trendLastMatch').onclick=()=>{
      const day=$('#trendLastMatch').dataset.day;
      if (!day) return;
      set({day,days:points.some(p=>p.date===day)?query.days:0});
    };
    $('#trendLocate').onclick=()=>{ if (points[pick].row) onLocate(points[pick].row.id); };
    chart.onkeydown=e=>{
      const target={ArrowLeft:pick-1,ArrowRight:pick+1,ArrowDown:pick-1,ArrowUp:pick+1,
        PageUp:pick+7,PageDown:pick-7,Home:0,End:points.length-1}[e.key];
      if (Number.isFinite(target)) { e.preventDefault();e.stopPropagation();choose(target); }
    };
    chart.onpointermove=e=>{ if (plot && e.pointerType==='mouse') preview(plot.indexAt(e.clientX)); };
    chart.onpointerleave=()=>preview(pick);
    chart.onclick=e=>{ if (plot) choose(plot.indexAt(e.clientX)); };
    observer.observe(chart);
  }

  function controls() {
    const kind=query.question, model=kind==='model';
    pressed('question',kind);
    pressed('range',query.days);
    $('#trendBounds').hidden=model;
    $('#trendFollow').hidden=!model;
    if (model) {
      if (!query.id) query.id=series.at(-1).rows.slice().sort((a,b)=>b.intelligenceIndex-a.intelligenceIndex || a.cost-b.cost)[0]?.id || catalog[0]?.id || '';
      $('#trendModel').value=query.id;
      pressed('metric',query.metric);
      return;
    }
    const budget=kind==='budget', amount=$('#trendAmount'), bar=$('.th-presets');
    if (bar.dataset.kind!==kind) {
      bar.dataset.kind=kind;
      const title=budget ? key==='decisions'? t('每千次预算','Budget per 1k') : t('单次预算','Budget per task') : t('最低分数','Score floor');
      $('#trendBounds label').textContent=title;
      $('.th-amount span').hidden=!budget;
      amount.max=budget?'1000000':'100';
      bar.setAttribute('aria-label',title);
      const presets=budget?TRACKS[key].presets:key==='decisions'?[50,60,65,70,80]:[40,45,50,55,60];
      bar.innerHTML=choices(presets.map(n=>[n,budget?money(n):n]),'amount');
      for (const el of all('[data-amount]')) el.onclick=()=>set({[kind]:Number(el.dataset.amount)});
    }
    if (document.activeElement!==amount) amount.value=query[kind];
    amount.removeAttribute('aria-invalid');
    pressed('amount',query[kind]);
  }

  function message(day) {
    if (!day.version) return day.at?t('未收录当期报价','No fresh prices'):t('当天没有快照','No snapshot');
    if (query.question==='model') return t('当天未收录此配置','Model not listed');
    return query.question==='target'?t('当天没有配置达标','No qualifying score'):t('当天没有报价符合预算','None within budget');
  }

  function renderRows() {
    const frag=document.createDocumentFragment();
    for (let i=points.length-1;i>=0;i--) {
      const d=points[i], r=d.row;
      const tr=document.createElement('tr');
      tr.dataset.index=i;
      const selectDay=document.createElement('button');
      selectDay.type='button';
      selectDay.textContent=dayLabel(d);
      selectDay.setAttribute('aria-label',t('查看 ','Inspect ')+d.date);
      const date=cell('');
      date.append(selectDay);
      const count = d.total ? (query.question==='model'?String(d.total):d.count+' / '+d.total) : '—';
      tr.append(date,cell(r?r.name:message(d)),cell(r?score(r.intelligenceIndex):'—'),cell(r?money(r.cost):'—'),
        cell(r?'#'+d.rank:'—'),cell(count),cell(d.version?'v'+d.version:'—'));
      const source=cell('—');
      if (d.at && (d.commit || !current.saved)) source.replaceChildren(sourceLink(d,d.at.slice(11,16)));
      tr.append(source);
      tr.onclick=e=>{
        if (e.target.closest('a') || window.getSelection()?.type==='Range') return;
        choose(i);
        $('.th-main').scrollIntoView({behavior:'instant',block:'nearest'});
        chart.focus({preventScroll:true});
      };
      frag.append(tr);
    }
    $('tbody').replaceChildren(frag);
    const title=$('th:nth-child(6)');
    title.textContent=query.question==='model'?t('在榜数','Total'):t('符合 / 在榜','In range / total');
  }

  function describeDelta(index) {
    const metric=trendMetric(query), d=changeSince(points,index);
    if(!d) {
      if(!points[index].row) return t('缺少可比较的记录','No comparable observations');
      if(points.length===1) return t('目前只有一期记录','Only one snapshot so far');
      if(index>0 && points[index-1].version && points[index-1].version!==points[index].version)
        return t('评测换版，从本期重新计算','Version change. New baseline.');
      return t('本段起点','Start of this segment');
    }
    const {delta,first}=d, abs=Math.abs(delta);
    const metricName=metric==='score'?t('分数','score'):metric==='rank'?t('排名','rank'):t('成本','cost');
    const value=metric==='cost'?money(abs):metric==='rank'?String(abs):abs<0.01?String(+abs.toPrecision(2)):score(abs);
    const change=!delta ? t('不变','unchanged') : metric==='rank' ?
      (delta<0?t('上升 ','up '):t('下降 ','down '))+value+(t(' 位','')) : (delta>0?'+':'−')+value;
    return t('较 '+dayLabel(first)+'，'+metricName+' '+change,metricName+' '+change+' vs '+dayLabel(first));
  }

  function preview(i) {
    if (shown===i || !points?.[i]) return;
    shown=i;
    const d=points[i], r=d.row, metric=trendMetric(query);
    plot?.mark(i);
    const summary=r?r.name+' · '+score(r.intelligenceIndex)+' · '+money(r.cost)+' · #'+d.rank:message(d);
    chart.setAttribute('aria-valuenow',i);
    chart.setAttribute('aria-valuetext',d.date+' · '+summary);
    $('#trendDay').textContent=d.date;
    $('.th-when time').textContent=d.date+(d.at?' · '+d.at.slice(11,16)+' UTC':'');
    $('.th-ver').textContent=d.version?'v'+d.version:'';
    $('#trendName').textContent=r?r.name:message(d);
    $('#trendScore').textContent=r?score(r.intelligenceIndex):'—';
    $('#trendRank').textContent=r?'#'+d.rank:'—';
    $('#trendCost').textContent=r?money(r.cost):'—';
    $('.th-stats').dataset.metric=metric;
    $('#trendDelta').textContent=describeDelta(i);
    $('#trendCount').textContent=!d.total?'':query.question==='model'?
      t('以当日 '+d.total+' 个可用配置排名','Ranked among '+d.total+' priced entries'):
      t('当日 '+d.total+' 个配置中有 '+d.count+' 个符合条件',d.count+' of '+d.total+' priced entries qualified');
    $('#trendLocate').hidden=!r || !series.at(-1).rows.some(item=>item.id===r.id);
    $('#trendTrack').hidden=!r || query.question==='model';
    const last=$('#trendLastMatch');
    last.hidden=true;
    if (!r && query.question==='model') {
      const item=catalog.find(m=>m.id===query.id);
      if (item) {
        last.dataset.day=item.last;
        last.textContent=t('查看末次记录 ','Last entry ')+item.last;
        last.hidden=false;
      }
    }
    $('#trendSource').replaceChildren(...(d.at && (d.commit || !current.saved) ? [sourceLink(d,t('原始快照','Source'))] : []));
    const row=$('tbody tr[data-index="'+i+'"]');
    $('tbody tr[aria-current]')?.removeAttribute('aria-current');
    row?.setAttribute('aria-current','true');
  }

  function choose(i,followLatest=false) {
    pick=Math.max(0,Math.min(points.length-1,i));
    query.day=followLatest?'':points[pick].date;
    $('#trendPrev').disabled=pick===0;
    $('#trendNext').disabled=pick===points.length-1;
    $('#trendLatest').disabled=!query.day;
    preview(pick);
    commit();
  }
  function paintPlot() {
    plot=drawHistory(chart,points,query,shown ?? pick);
  }

  function update() {
    controls();
    points=queryTimeline(series,query);
    const named=points.findIndex(d=>d.date===query.day);
    const total=points.filter(p=>p.row).length;
    const metric=trendMetric(query);
    const label=query.question==='budget'?t('预算内最高分','Best score in budget'):
      query.question==='target'?t('达标最低成本','Lowest qualifying cost'):labels()[metric];
    $('.th-caption h2').textContent=label;
    $('.th-count').textContent=t('有结果 '+total+' / '+points.length+' 天',total+' / '+points.length+' days with results');
    const empty=$('#trendNoData');
    empty.hidden=!!total && points.length!==1;
    empty.textContent=!total ? (query.question==='model' ? t('这段时间没有该配置的有效记录','No observations for this model') :
      t('这段时间没有符合条件的记录，可调整门槛','No matching days. Try another threshold.')) :
      t('首期快照，等后续数据形成趋势','First snapshot. A trend needs more days.');
    chart.setAttribute('aria-valuemax',points.length-1);
    shown=null;
    plot=null;
    renderRows();
    choose(named<0?points.length-1:named,named<0);
    paintPlot();
  }

  function close() {
    generation++;
    observer.disconnect();
    current=null;
    chart=null;
    points=null;
    plot=null;
    root.replaceChildren();
  }

  async function render(ctx,force=false) {
    if (!force && current && ctx.key===current.key && ctx.data===current.data && ctx.lang===current.lang &&
        JSON.stringify(ctx.query)===JSON.stringify(current.query)) return;
    const scroll=(current && current.key===ctx.key) ? root.scrollTop:0;
    close();
    const epoch=generation;
    current=ctx;
    key=ctx.key;
    query={...ctx.query};
    t=(zh,en)=>ctx.lang==='en'?en:zh;
    root.setAttribute('aria-label',t('历史回看','History'));
    const loading=document.createElement('p');
    loading.setAttribute('role','status');
    loading.textContent=t('正在读取历史快照…','Loading snapshots…');
    root.append(loading);
    let archive=[];
    try { archive=await getArchive(); } catch { /* Current data remains usable even offline. */ }
    if (epoch!==generation || root.hidden) return;
    hasError=!archive.length;
    series=timelineFor(archive,snapshotDay(ctx.data),key);
    catalog=trendCatalog(series);
    build();
    if (query.day) {
      const exists=series.some(d=>d.date===query.day);
      if (!exists || !queryTimeline(series,query).some(d=>d.date===query.day)) {
        if (exists) query.days=0;
        const notice=$('#trendNotice');
        notice.hidden=false;
        notice.textContent=exists
          ? t('已将范围扩展到全部记录，以显示链接中的日期。','All available days are shown to include the linked date.')
          : t('链接日期超出可用记录，已显示最新快照。','The linked date is unavailable. Showing the latest snapshot.');
      }
    }
    update();
    root.scrollTop=scroll;
  }

  return {render,close,focus(){
    const el=query?.question==='model'?$('#trendModel'):$('#trendAmount');
    el?.focus();
    el?.select?.();
  }};
}
