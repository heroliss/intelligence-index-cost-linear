const { getBuffer } = require('./http.cjs');
const { buildModelArenaIndex, canonArenaSlug, HIGH_EFFORTS } = require('./identity.cjs');
const { validateRows, slimDerivedBase, eloToWinPct } = require('./normalize.cjs');

const LMARENA_DATASET_BASE = 'https://datasets-server.huggingface.co/rows?dataset=lmarena-ai%2Fleaderboard-dataset';
const DESIGN_ARENA_API_BASE = 'https://www.designarena.ai/api/leaderboard?arenaType=models&category=';
const DESIGN_ARENA_CATEGORIES = ['website', 'uicomponent', 'dataviz', 'gamedev', 'svg'];
const DESIGN_ARENA_CALIBRATION = {
  website: { center: 1285, scale: 135, k: 30, weight: 0.55 },
  uicomponent: { center: 1295, scale: 155, k: 35, weight: 0.20 },
  dataviz: { center: 1265, scale: 175, k: 55, weight: 0.09 },
  gamedev: { center: 1305, scale: 260, k: 55, weight: 0.08 },
  svg: { center: 1265, scale: 215, k: 55, weight: 0.08 }
};

function buildHumanArenaModels(models, external = {}) {
  if (!Array.isArray(models) || !models.length) return [];
  const { resolve, primaryByFamily } = buildModelArenaIndex(models);
  const accById = new Map();

  function ensureAcc(model) {
    if (!accById.has(model.id)) {
      accById.set(model.id, {
        model,
        chat: null,
        doc: null,
        webdev: null,
        design: {},
        sources: new Set()
      });
    }
    return accById.get(model.id);
  }

  for (const [slot, rows] of [['chat', external.chatRows], ['doc', external.docRows], ['webdev', external.webdevRows]]) {
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!r || (r.category && r.category !== 'overall')) continue;
      const rating = Number(r.rating);
      if (!Number.isFinite(rating)) continue;
      const matched = resolve(r.model_name || r.modelName || r.name);
      if (!matched) continue;
      const acc = ensureAcc(matched);
      if (!acc[slot] || rating > acc[slot].elo) {
        acc[slot] = {
          elo: Number(rating.toFixed(1)),
          votes: Number.isFinite(Number(r.vote_count ?? r.votes)) ? Math.round(Number(r.vote_count ?? r.votes)) : null
        };
      }
      acc.sources.add('lmarena');
    }
  }

  const designByCat = external.designByCat && typeof external.designByCat === 'object' ? external.designByCat : {};
  for (const cat of DESIGN_ARENA_CATEGORIES) {
    const items = designByCat[cat];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const elo = Number(item?.elo);
      if (!Number.isFinite(elo)) continue;
      const matched = resolve(item.modelId || item.name || item.displayName);
      if (!matched) continue;
      const acc = ensureAcc(matched);
      const prev = acc.design[cat];
      if (!prev || elo > prev.elo) {
        acc.design[cat] = {
          elo: Math.round(elo),
          winRate: typeof item.winRate === 'number' && Number.isFinite(item.winRate) ? Number(item.winRate.toFixed(1)) : eloToWinPct(elo, 1280),
          battles: Number.isFinite(Number(item.battles)) ? Math.round(Number(item.battles)) : null,
          avgCostUsd: typeof item.avgCostUsd === 'number' && item.avgCostUsd > 0 ? Number(item.avgCostUsd.toFixed(4)) : null
        };
      }
      acc.sources.add('design-arena');
    }
  }

  // Consolidate split high-effort arena submissions (e.g. Chat tested at High/xHigh while Design tested at Max)
  // onto the family's flagship entry, without ever touching medium/low/minimal variants.
  for (const [famSlug, primaryModel] of primaryByFamily.entries()) {
    const highSibs = [...accById.values()]
      .filter(a => {
        const aFam = canonArenaSlug(a.model.family?.slug || a.model.slug || a.model.shortName || a.model.name);
        const eff = a.model.effort?.slug || 'default';
        return aFam === famSlug && a.model.id !== primaryModel.id && HIGH_EFFORTS.has(eff);
      })
      .sort((a, b) => (b.model.effort?.level || 0) - (a.model.effort?.level || 0) || b.model.intelligenceIndex - a.model.intelligenceIndex);
    if (!highSibs.length) continue;

    const primaryAcc = ensureAcc(primaryModel);
    for (const sib of highSibs) {
      let independentSlots = 0;
      for (const slot of ['chat', 'doc', 'webdev']) {
        if (!sib[slot]) continue;
        if (!primaryAcc[slot]) {
          primaryAcc[slot] = sib[slot];
          primaryAcc.sources.add('lmarena');
        } else {
          independentSlots++;
        }
      }
      for (const cat of DESIGN_ARENA_CATEGORIES) {
        if (!sib.design[cat]) continue;
        if (!primaryAcc.design[cat]) {
          primaryAcc.design[cat] = sib.design[cat];
          primaryAcc.sources.add('design-arena');
        } else {
          independentSlots++;
        }
      }
      if (independentSlots === 0) {
        accById.delete(sib.model.id);
      }
    }
  }

  const out = [];
  for (const { model, chat, doc, webdev, design, sources } of accById.values()) {
    if (!sources.size) continue;
    const gdpvalElo = model.expertElo?.gdpval ?? null;
    const briefcaseElo = model.expertElo?.briefcase ?? null;
    if (gdpvalElo !== null || briefcaseElo !== null) sources.add('aa-expert');

    const shrinkBySample = (rawScore, count, prior = 50, k = 180) => {
      if (rawScore === null) return null;
      if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return rawScore;
      const w = count / (count + k);
      return Number((w * rawScore + (1 - w) * prior).toFixed(2));
    };

    // 2026 empirical median-centered calibrations so median ≈ 50–55 and global SOTA ≈ 80–86
    const chatVibe = chat ? shrinkBySample(eloToWinPct(chat.elo, 1445, 115), chat.votes, 50, 120) : null;
    const docCraft = doc ? shrinkBySample(eloToWinPct(doc.elo, 1445, 115), doc.votes, 50, 100) : null;
    const webdevScore = webdev ? shrinkBySample(eloToWinPct(webdev.elo, 1640, 250), webdev.votes, 50, 90) : null;

    const designScore = cat => {
      const entry = design[cat];
      if (!entry) return null;
      const cal = DESIGN_ARENA_CALIBRATION[cat] || DESIGN_ARENA_CALIBRATION.website;
      const raw = eloToWinPct(entry.elo, cal.center, cal.scale);
      return shrinkBySample(raw, entry.battles, 50, cal.k ?? 35);
    };

    const designWeb = designScore('website');
    const uiParts = ['uicomponent', 'dataviz']
      .map(designScore)
      .filter(v => typeof v === 'number' && Number.isFinite(v));
    const designUi = uiParts.length ? Number((uiParts.reduce((a, b) => a + b, 0) / uiParts.length).toFixed(2)) : null;

    const creativeParts = ['gamedev', 'svg']
      .map(designScore)
      .filter(v => typeof v === 'number' && Number.isFinite(v));
    const creativeCraft = creativeParts.length
      ? Number((creativeParts.reduce((a, b) => a + b, 0) / creativeParts.length).toFixed(2))
      : null;

    const expParts = [
      gdpvalElo !== null ? eloToWinPct(gdpvalElo, 1580, 390) : null,
      briefcaseElo !== null ? eloToWinPct(briefcaseElo, 1500, 420) : null
    ].filter(v => v !== null);
    const deliverable = expParts.length ? Number((expParts.reduce((a, b) => a + b, 0) / expParts.length).toFixed(2)) : null;

    // Weighted visual aesthetic score: prioritizes Website (55%) & UI Component (20%) over DataViz/GameDev/SVG (9%/8%/8%),
    // and avoids penalizing fresh releases just because Design Arena has not finished evaluating niche sub-categories yet.
    let pvNum = 0, pvDen = 0;
    for (const cat of DESIGN_ARENA_CATEGORIES) {
      const val = designScore(cat);
      if (typeof val === 'number' && Number.isFinite(val)) {
        const w = DESIGN_ARENA_CALIBRATION[cat]?.weight ?? 0.1;
        pvNum += val * w;
        pvDen += w;
      }
    }
    const pureVisual = pvDen > 0 ? Number((pvNum / pvDen).toFixed(2)) : null;

    const langParts = [chatVibe, docCraft].filter(v => typeof v === 'number' && Number.isFinite(v));
    const langVibe = chatVibe !== null && docCraft !== null
      ? Number((0.7 * chatVibe + 0.3 * docCraft).toFixed(2))
      : (langParts[0] ?? null);

    const aa3dElo = model.expertElo?.aa3d ?? null;
    const code2videoElo = model.expertElo?.code2video ?? null;
    const spatialParts = [
      aa3dElo !== null ? eloToWinPct(aa3dElo, 1030, 380) : null,
      code2videoElo !== null ? eloToWinPct(code2videoElo, 1050, 580) : null
    ].filter(v => v !== null);
    const spatialMotion = spatialParts.length
      ? Number((spatialParts.reduce((a, b) => a + b, 0) / spatialParts.length).toFixed(2))
      : null;
    const slopVal = model.personality?.slop ?? null;
    const antiSlop = slopVal !== null ? Number(Math.max(0, Math.min(100, 100 - slopVal)).toFixed(2)) : null;
    const calAntiSlop = antiSlop !== null ? Number((12 + 0.75 * antiSlop).toFixed(2)) : null;

    const humanScores = {
      chatVibe: langVibe,
      rawChatVibe: chatVibe,
      docCraft,
      webdev: webdevScore,
      designWeb,
      designUi,
      creativeCraft,
      deliverable,
      pureVisual,
      spatialMotion,
      antiSlop
    };

    // Balanced 4-Pillar Composite (prevents single crowd arena from dominating 50% and factors in Anti-Slop & 3D/Motion):
    // 1. Visual, Creative & Spatial (0.30): Design Arena weighted 5D visual (72%) + AA-3D/Code2Video (28%)
    // 2. Chat Vibe & Naturalness (0.25): Arena.ai Style-Ctrl Chat/Doc (65%) + Calibrated Anti-Slop (35%)
    // 3. Expert Real Deliverables (0.25): GDPval + Briefcase 44-occupation expert grading
    // 4. Interactive WebDev Craft (0.20): Arena.ai WebDev
    const daUnified = pureVisual;

    let pVisual = null, wVisual = 0;
    if (daUnified !== null && spatialMotion !== null) {
      pVisual = 0.72 * daUnified + 0.28 * spatialMotion;
      wVisual = 0.30;
    } else if (daUnified !== null) {
      pVisual = daUnified;
      wVisual = 0.25;
    } else if (spatialMotion !== null) {
      pVisual = spatialMotion;
      wVisual = 0.14;
    }

    let pChat = null, wChat = 0;
    if (langVibe !== null && calAntiSlop !== null) {
      pChat = 0.65 * langVibe + 0.35 * calAntiSlop;
      wChat = 0.25;
    } else if (langVibe !== null) {
      pChat = langVibe;
      wChat = 0.21;
    } else if (calAntiSlop !== null) {
      pChat = calAntiSlop;
      wChat = 0.14;
    }

    const pDeliv = deliverable;
    const wDeliv = pDeliv !== null ? 0.25 : 0;
    const pWeb = webdevScore;
    const wWeb = pWeb !== null ? 0.20 : 0;

    let wSum = 0, sSum = 0;
    for (const [val, w] of [[pVisual, wVisual], [pChat, wChat], [pDeliv, wDeliv], [pWeb, wWeb]]) {
      if (val !== null && w > 0) {
        wSum += w;
        sSum += val * w;
      }
    }
    if (wSum <= 0) continue;
    // Gentle coverage shrinkage only when total pillar weight < 0.85 (avoids penalizing fresh flagships missing 1 sub-source)
    const priorW = Math.max(0, 0.85 - wSum) * 0.45;
    const humanIndex = Number(((sSum + priorW * 50) / (wSum + priorW)).toFixed(2));
    const aaIndex = Number(model.intelligenceIndex.toFixed(2));

    const designSub = {
      website: designScore('website'),
      uicomponent: designScore('uicomponent'),
      dataviz: designScore('dataviz'),
      gamedev: designScore('gamedev'),
      svg: designScore('svg')
    };

    const arenaRaw = {
      chatElo: chat?.elo ?? null,
      chatVotes: chat?.votes ?? null,
      docElo: doc?.elo ?? null,
      docVotes: doc?.votes ?? null,
      webdevElo: webdev?.elo ?? null,
      webdevVotes: webdev?.votes ?? null,
      designWebElo: design.website?.elo ?? null,
      designWebWinRate: design.website?.winRate ?? null,
      designWebBattles: design.website?.battles ?? null,
      designAvgCostUsd: design.website?.avgCostUsd ?? design.uicomponent?.avgCostUsd ?? null,
      designUiElo: design.uicomponent?.elo ?? null,
      designUiWinRate: design.uicomponent?.winRate ?? null,
      designUiBattles: design.uicomponent?.battles ?? null,
      designDatavizElo: design.dataviz?.elo ?? null,
      designGameElo: design.gamedev?.elo ?? null,
      designSvgElo: design.svg?.elo ?? null,
      gdpvalElo,
      briefcaseElo,
      aa3dElo,
      code2videoElo,
      slop: slopVal,
      dimensionCount: [pVisual, pChat, pDeliv, pWeb].filter(v => v !== null).length,
      sources: [...sources]
    };

    out.push({
      ...slimDerivedBase(model),
      humanIndex,
      intelligenceIndex: humanIndex,
      aaIndex,
      indexDelta: Number((humanIndex - aaIndex).toFixed(2)),
      humanScores,
      designSub,
      arenaRaw
    });
  }

  if (out.length) validateRows(out, 1, 'human-arena-model');
  return out;
}

async function fetchLmArenaSlice(config, offset, get) {
  const url = `${LMARENA_DATASET_BASE}&config=${encodeURIComponent(config)}&split=latest&offset=${offset}&length=100`;
  const payload = JSON.parse((await get(url)).toString('utf8'));
  if (!Array.isArray(payload?.rows)) return { rows: [], date: null };
  const rows = payload.rows.map(item => item?.row).filter(r => r && r.category === 'overall');
  const date = rows[0]?.leaderboard_publish_date || null;
  return { rows, date };
}

async function fetchDesignArenaCategory(category, get) {
  const url = `${DESIGN_ARENA_API_BASE}${encodeURIComponent(category)}`;
  const payload = JSON.parse((await get(url)).toString('utf8'));
  return Array.isArray(payload?.data) ? payload.data : [];
}

function buildOrgArenaBoards(models, { chatRows = [], webdevRows = [], designByCat = {}, lmArenaPublishDate = null }) {
  const { resolve } = buildModelArenaIndex(models || []);
  const normLmBoard = (rows, limit = 60) => {
    const seen = new Set();
    const sorted = [...rows]
      .filter(r => r && (!r.category || r.category === 'overall') && Number.isFinite(Number(r.rating)))
      .sort((a, b) => Number(b.rating) - Number(a.rating));
    const out = [];
    for (const r of sorted) {
      const rawName = String(r.model_name || r.modelName || r.name || '').trim();
      if (!rawName || seen.has(rawName.toLowerCase())) continue;
      seen.add(rawName.toLowerCase());
      const matched = resolve(rawName);
      out.push({
        rank: out.length + 1,
        rawName,
        name: matched ? (matched.shortName || matched.name) : rawName,
        ...(matched?.creator?.name ? { creator: matched.creator.name } : (r.organization ? { creator: r.organization } : {})),
        ...(matched?.id ? { modelId: matched.id } : {}),
        ...(matched?.cost != null ? { cost: matched.cost } : {}),
        score: Number(Number(r.rating).toFixed(1)),
        ...(Number.isFinite(Number(r.vote_count ?? r.votes)) ? { votes: Math.round(Number(r.vote_count ?? r.votes)) } : {})
      });
      if (out.length >= limit) break;
    }
    return out;
  };

  const arenaChatRows = normLmBoard(chatRows, 60);
  const arenaWebdevRows = normLmBoard(webdevRows, 60);

  // Build Design Arena standalone board anchored on 'website' + enriched with other 4 categories
  const extraCatMaps = {};
  for (const cat of ['uicomponent', 'dataviz', 'gamedev', 'svg']) {
    const m = new Map();
    for (const item of (designByCat[cat] || [])) {
      const key = String(item?.modelId || item?.name || '').toLowerCase();
      if (key && Number.isFinite(Number(item?.elo))) m.set(key, Math.round(Number(item.elo)));
    }
    extraCatMaps[cat] = m;
  }
  const webSorted = [...(designByCat.website || [])]
    .filter(item => item && Number.isFinite(Number(item.elo)))
    .sort((a, b) => Number(b.elo) - Number(a.elo));
  const designSeen = new Set();
  const designRows = [];
  for (const item of webSorted) {
    const rawName = String(item.displayName || item.name || item.modelId || '').trim();
    const key = String(item.modelId || item.name || '').toLowerCase();
    if (!rawName || designSeen.has(key)) continue;
    designSeen.add(key);
    const matched = resolve(item.modelId || item.name || item.displayName);
    const suites = {
      website: Math.round(Number(item.elo)),
      ...(extraCatMaps.uicomponent.has(key) ? { uicomponent: extraCatMaps.uicomponent.get(key) } : {}),
      ...(extraCatMaps.dataviz.has(key) ? { dataviz: extraCatMaps.dataviz.get(key) } : {}),
      ...(extraCatMaps.gamedev.has(key) ? { gamedev: extraCatMaps.gamedev.get(key) } : {}),
      ...(extraCatMaps.svg.has(key) ? { svg: extraCatMaps.svg.get(key) } : {})
    };
    designRows.push({
      rank: designRows.length + 1,
      rawName,
      name: matched ? (matched.shortName || matched.name) : rawName,
      ...(matched?.creator?.name ? { creator: matched.creator.name } : (item.provider ? { creator: item.provider } : {})),
      ...(matched?.id ? { modelId: matched.id } : {}),
      ...(matched?.cost != null ? { cost: matched.cost } : {}),
      score: Math.round(Number(item.elo)),
      ...(typeof item.winRate === 'number' && Number.isFinite(item.winRate) ? { winRate: Number(item.winRate.toFixed(1)) } : {}),
      ...(Number.isFinite(Number(item.battles)) ? { battles: Math.round(Number(item.battles)) } : {}),
      suites
    });
    if (designRows.length >= 60) break;
  }

  return {
    ...(arenaChatRows.length ? {
      arenaChat: {
        date: lmArenaPublishDate || null,
        sourceUrl: 'https://arena.ai/leaderboard',
        totalCount: arenaChatRows.length,
        matchedCount: arenaChatRows.filter(r => r.modelId).length,
        rows: arenaChatRows
      }
    } : {}),
    ...(arenaWebdevRows.length ? {
      arenaWebdev: {
        date: lmArenaPublishDate || null,
        sourceUrl: 'https://arena.ai/leaderboard',
        totalCount: arenaWebdevRows.length,
        matchedCount: arenaWebdevRows.filter(r => r.modelId).length,
        rows: arenaWebdevRows
      }
    } : {}),
    ...(designRows.length ? {
      designArena: {
        sourceUrl: 'https://www.designarena.ai/leaderboard',
        totalCount: designRows.length,
        matchedCount: designRows.filter(r => r.modelId).length,
        rows: designRows
      }
    } : {})
  };
}

function fallbackHumanArenas(models, previous) {
  const byId = new Map((models || []).filter(m => m?.id).map(m => [m.id, m]));
  const prevHuman = Array.isArray(previous?.humanArenaModels)
    ? previous.humanArenaModels.map(h => {
        const live = h?.id ? byId.get(h.id) : null;
        if (!live || !Number.isFinite(h.humanIndex)) return h;
        const aaIndex = Number(live.intelligenceIndex.toFixed(2));
        return {
          ...h,
          cost: live.cost,
          aaIndex,
          indexDelta: Number((h.humanIndex - aaIndex).toFixed(2)),
          deprecated: !!live.deprecated,
          ...(live.timeSec ? { timeSec: live.timeSec } : {})
        };
      })
    : [];
  if (prevHuman.length && prevHuman.every(r => r?.id && Number.isFinite(r.cost) && Number.isFinite(r.intelligenceIndex))) {
    validateRows(prevHuman, 1, 'human-arena-model');
  }
  const syncBoard = board => (board && Array.isArray(board.rows))
    ? {
        ...board,
        rows: board.rows.map(r => {
          const live = r?.modelId ? byId.get(r.modelId) : null;
          return live ? { ...r, cost: live.cost } : r;
        })
      }
    : null;
  const arenaChat = syncBoard(previous?.orgLeaderboards?.arenaChat);
  const arenaWebdev = syncBoard(previous?.orgLeaderboards?.arenaWebdev);
  const designArena = syncBoard(previous?.orgLeaderboards?.designArena);
  return {
    humanArenaModels: prevHuman,
    lmArenaPublishDate: previous?.lmArenaPublishDate || null,
    arenaBoards: {
      ...(arenaChat ? { arenaChat } : {}),
      ...(arenaWebdev ? { arenaWebdev } : {}),
      ...(designArena ? { designArena } : {})
    }
  };
}

async function fetchHumanArenas(models, previous, get = getBuffer) {
  const hasPrev = Array.isArray(previous?.humanArenaModels) && previous.humanArenaModels.length > 0;
  try {
    const lmSpecs = [
      ['chat0', 'text_style_control', 0],
      ['chat1', 'text_style_control', 100],
      ['chat2', 'text_style_control', 200],
      ['web0', 'webdev', 0],
      ['doc0', 'document_style_control', 0]
    ];
    // Query HuggingFace Datasets Server sequentially to avoid burst 500/502 gateway errors,
    // while fetching Design Arena categories in parallel on their separate origin.
    const fetchLmSequential = async () => {
      const out = {};
      for (const [key, cfg, offset] of lmSpecs) {
        try {
          out[key] = { status: 'fulfilled', value: await fetchLmArenaSlice(cfg, offset, get) };
        } catch (reason) {
          out[key] = { status: 'rejected', reason };
          if (hasPrev) break;
        }
      }
      return out;
    };
    const [lmRes, designResults] = await Promise.all([
      fetchLmSequential(),
      Promise.allSettled(DESIGN_ARENA_CATEGORIES.map(cat => fetchDesignArenaCategory(cat, get)))
    ]);

    if (hasPrev) {
      const failed = [];
      for (const [key] of lmSpecs) {
        if (lmRes[key]?.status !== 'fulfilled') failed.push(`lmarena:${key}`);
      }
      DESIGN_ARENA_CATEGORIES.forEach((cat, idx) => {
        if (designResults[idx]?.status !== 'fulfilled') failed.push(`design:${cat}`);
      });
      if (failed.length) {
        throw new Error(`Incomplete external arena sub-sources (${failed.join(', ')})`);
      }
    }

    const { chat0, chat1, chat2, web0, doc0 } = lmRes;
    const chatRows = [
      ...(chat0?.status === 'fulfilled' ? chat0.value.rows : []),
      ...(chat1?.status === 'fulfilled' ? chat1.value.rows : []),
      ...(chat2?.status === 'fulfilled' ? chat2.value.rows : [])
    ];
    const webdevRows = web0?.status === 'fulfilled' ? web0.value.rows : [];
    const docRows = doc0?.status === 'fulfilled' ? doc0.value.rows : [];
    const designByCat = {};
    DESIGN_ARENA_CATEGORIES.forEach((cat, idx) => {
      const res = designResults[idx];
      if (res?.status === 'fulfilled') designByCat[cat] = res.value;
    });

    if (hasPrev) {
      if (chatRows.length < 10 || webdevRows.length < 5 || docRows.length < 5 || (designByCat.website?.length || 0) < 10) {
        throw new Error(
          `Unexpectedly empty arena sub-leaderboard (chat=${chatRows.length}, webdev=${webdevRows.length}, doc=${docRows.length}, designWeb=${designByCat.website?.length || 0})`
        );
      }
    }

    const lmArenaPublishDate = (chat0?.status === 'fulfilled' && chat0.value.date) || (web0?.status === 'fulfilled' && web0.value.date) || previous?.lmArenaPublishDate || null;
    const humanArenaModels = buildHumanArenaModels(models, { chatRows, webdevRows, docRows, designByCat });
    const arenaBoards = buildOrgArenaBoards(models, { chatRows, webdevRows, designByCat, lmArenaPublishDate });

    if (hasPrev) {
      for (const boardKey of ['arenaChat', 'arenaWebdev', 'designArena']) {
        const prevLen = previous?.orgLeaderboards?.[boardKey]?.rows?.length || 0;
        const nextLen = arenaBoards?.[boardKey]?.rows?.length || 0;
        if (prevLen >= 10 && nextLen < Math.max(5, Math.floor(prevLen * 0.5))) {
          throw new Error(`Degraded ${boardKey} board (${nextLen} rows vs previous ${prevLen})`);
        }
      }
      if (previous.humanArenaModels.length >= 20 && humanArenaModels.length < Math.floor(previous.humanArenaModels.length * 0.7)) {
        throw new Error(`Degraded humanArenaModels count (${humanArenaModels.length} vs previous ${previous.humanArenaModels.length})`);
      }
    }

    if (humanArenaModels.length >= 10) {
      validateRows(humanArenaModels, 10, 'human-arena-model');
      return {
        humanArenaModels,
        lmArenaPublishDate,
        arenaBoards
      };
    }
    console.warn(`External human arena matched ${humanArenaModels.length} models (< 10); falling back to previous snapshot if available.`);
  } catch (error) {
    console.warn(`External human arena refresh degraded gracefully: ${error.message}`);
  }
  return fallbackHumanArenas(models, previous);
}

module.exports = { buildHumanArenaModels, fetchHumanArenas, buildOrgArenaBoards, fallbackHumanArenas };
