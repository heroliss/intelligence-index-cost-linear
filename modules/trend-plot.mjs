import {contiguous, trendMetric} from './timeline.mjs?v=20261228-02';
import {axisPrice} from './format.mjs?v=20261228-02';

const NS = 'http://www.w3.org/2000/svg';
function shape(tag, attrs, label) {
  const el = document.createElementNS(NS,tag);
  for (const [name,value] of Object.entries(attrs)) el.setAttribute(name,value);
  if (label != null) el.textContent = label;
  return el;
}

export function trendScale(points,metric) {
  const vals = points.map(p=>p.value).filter(Number.isFinite);
  if (!vals.length) return null;
  const low = Math.min(...vals), high = Math.max(...vals);
  const isRank = metric === 'rank';
  const span = high-low || (metric === 'cost' ? high*0.1 : 2);
  const unit = 10**Math.floor(Math.log10(span/4));
  const step = Math.max(isRank ? 1 : 0,unit*([1,2,2.5,5,10].find(n=>n*unit>=span/4) || 10));
  const inc = isRank ? Math.ceil(step) : step;
  const start = Math.max(isRank ? 1 : 0, Math.floor((low-span*0.09)/inc)*inc);
  const limit = metric === 'score' ? 100 : Infinity;
  const end = Math.min(limit,Math.ceil((high+span*0.09)/inc)*inc);
  const ticks = [];
  for (let i=0; i<10 && start+i*inc<=end+inc*1e-6; i++) {
    const v = start+i*inc;
    const label = metric === 'cost' ? axisPrice(v,end-start) : (isRank?'#':'') + String(+v.toPrecision(10));
    ticks.push({value:v,label});
  }
  return {start,end,ticks};
}

export function dateTickIndices(count, width) {
  if (count < 2) return [0];
  const last = count-1;
  const pixels = width/last;
  const distance = Math.max(1,Math.ceil(46/pixels));
  const stride = [1,2,3,4,5,7,10,14,21,28,30,45,60,90].find(n=>n>=distance) || distance;
  const indices = [last];
  for (let i=last-stride;i>=distance;i-=stride) indices.unshift(i);
  if (width>=46) indices.unshift(0);
  return indices;
}

function sections(points) {
  const parts = [];
  for (const [i,p] of points.entries()) {
    const last = parts.at(-1);
    if (!last || last.version!==p.version) parts.push({start:i,end:i,version:p.version});
    else last.end=i;
  }
  return parts;
}

// Coordinates are in CSS pixels. Keep missing dates on the time axis and split
// both the line and its fill whenever the observation basis changes.
export function drawHistory(svg, points, query, selected) {
  const w = Math.round(svg.clientWidth), h = Math.round(svg.clientHeight);
  if (w<100 || h<80) return null;
  const mode = trendMetric(query), scale = trendScale(points,mode);
  const n = points.length, pad = scale ? Math.max(...scale.ticks.map(t=>t.label.length))*6.6+12 : 0;
  const left = Math.max(24,Math.min(w*0.32,pad)), right = w-23, top = 31, base = h-26;
  const dx = n<=1 ? 0 : (right-left)/(n-1);
  const x = i=>n>1 ? left+i*dx : (left+right)/2;
  const y = v=>{
    const t = (v-scale.start)/(scale.end-scale.start);
    return mode==='rank' ? top+t*(base-top) : base-t*(base-top);
  };
  svg.setAttribute('viewBox','0 0 '+w+' '+h);
  const frag = document.createDocumentFragment();
  const defs = shape('defs',{});
  const fill = shape('linearGradient',{id:'trendFade',x1:0,y1:0,x2:0,y2:1});
  for (const [offset,alpha] of [[0,0.17],[1,0.01]])
    fill.append(shape('stop',{offset,'stop-color':'var(--accent)','stop-opacity':alpha}));
  defs.append(fill);
  frag.append(defs);
  for (const tick of scale?.ticks || []) {
    const ty=y(tick.value);
    frag.append(shape('line',{class:'th-grid',x1:left,x2:right,y1:ty,y2:ty}),
      shape('text',{x:left-9,y:ty+4,'text-anchor':'end'},tick.label));
  }
  const parts = sections(points);
  for (const {start,end,version} of parts) {
    const l = start ? x(start)-dx/2 : left;
    const r = end===n-1 ? right : x(end)+dx/2;
    if (start) frag.append(shape('line',{class:'th-divider',x1:l,x2:l,y1:21,y2:base+3}));
    if (version && r-l>version.length*6.5+10)
      frag.append(shape('text',{x:(l+r)/2,y:14,'text-anchor':'middle',class:'th-version'},'v'+version));
    if (!version) frag.append(shape('rect',{class:'th-missing',x:l,y:top,width:r-l,height:base-top}));
  }
  for (const idx of dateTickIndices(n,right-left)) {
    frag.append(shape('text',{x:x(idx),y:h-4,'text-anchor':'middle'},points[idx].date.slice(5).replace('-','/')));
  }
  let path='', begin=0;
  const dots=shape('g',{});
  for (const [i,p] of points.entries()) {
    if (!p.row) continue;
    const px=x(i),py=y(p.value);
    const initial=!contiguous(points[i-1],p), final=!contiguous(p,points[i+1]);
    if (initial) {begin=i;path='M'+px+' '+py;}
    else path+='L'+px+' '+py;
    if (final && i!==begin) {
      frag.append(shape('path',{d:path+'L'+px+' '+base+'H'+x(begin)+'Z',fill:'url(#trendFade)'}),
        shape('path',{class:'th-line',d:path}));
    }
    if (initial || final || dx>12 || p.row.id!==points[i-1]?.row?.id)
      dots.append(shape('circle',{class:'th-dot',cx:px,cy:py,r:initial||final?3.4:2.3}));
  }
  const cursor=shape('line',{class:'th-cursor',y1:top-8,y2:base+4});
  const ring=shape('circle',{class:'th-ring',r:6});
  frag.append(dots,cursor,ring);
  svg.replaceChildren(frag);
  const mark = idx=>{
    const cx=x(idx);
    cursor.setAttribute('x1',cx);
    cursor.setAttribute('x2',cx);
    const point = points[idx];
    ring.style.display = point?.row ? '' : 'none';
    if (point?.row) {
      ring.setAttribute('cx',cx);
      ring.setAttribute('cy',y(point.value));
    }
  };
  mark(selected);
  return {mark, indexAt(clientX) {
    return dx ? Math.min(n-1,Math.max(0, Math.round((clientX-svg.getBoundingClientRect().left-left)/dx))) : 0;
  }};
}
