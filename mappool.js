// ============================================================================
// BrawlVault — My Ranked Map Pool (Weakness Scanner)
// Cross-references a player's Level 11 brawlers against active Ranked maps,
// flags Strong / Thin / Danger maps, and pinpoints the #1 Lv 11 upgrade.
// ============================================================================

window.BVMapPool = (function () {
  const RANKED_MODES = ["gemGrab", "brawlBall", "heist", "bounty", "hotZone", "knockout"];
  const FALLBACK_MAPS = [
    ["Hard Rock Mine", "gemGrab"], ["Double Swoosh", "gemGrab"], ["Last Stop", "gemGrab"],
    ["Super Beach", "brawlBall"], ["Pinball Dreams", "brawlBall"], ["Center Stage", "brawlBall"],
    ["Kaboom Canyon", "heist"], ["Safe Zone", "heist"], ["Bridge Too Far", "heist"],
    ["Shooting Star", "bounty"], ["Canal Grande", "bounty"], ["Hideout", "bounty"],
    ["Dueling Beetles", "hotZone"], ["Open Business", "hotZone"], ["Parallel Plays", "hotZone"],
    ["Belle's Rock", "knockout"], ["Out in the Open", "knockout"], ["Flaring Phoenix", "knockout"],
  ];

  // Official Brawl Stars upgrade cost per step L -> L+1: [powerPoints, coins]
  const STEP_COST = {
    1: [20, 20], 2: [30, 35], 3: [50, 75], 4: [80, 140], 5: [130, 290],
    6: [210, 480], 7: [340, 800], 8: [550, 1250], 9: [890, 1875], 10: [1440, 2800],
  };

  const META_CACHE_KEY = "bv_mappool_meta_v1";
  const META_CACHE_TTL_MS = 30 * 60 * 1000;

  // In-memory result cache keyed by "<TAG>:<p11Count>"
  const resultCache = new Map();
  let endpointMissing = false;

  function costToMax(currentPower) {
    let pp = 0;
    let coins = 0;
    const start = Math.max(1, Math.min(11, Number(currentPower || 1)));
    for (let lvl = start; lvl < 11; lvl++) {
      const pair = STEP_COST[lvl];
      if (pair) {
        pp += pair[0];
        coins += pair[1];
      }
    }
    return { pp, coins };
  }

  function loadCachedMapMeta() {
    try {
      const raw = sessionStorage.getItem(META_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.maps) || !parsed.maps.length) return null;
      if (Date.now() - Number(parsed.ts || 0) > META_CACHE_TTL_MS) return null;
      return parsed.maps;
    } catch {
      return null;
    }
  }

  function saveCachedMapMeta(maps) {
    try {
      sessionStorage.setItem(META_CACHE_KEY, JSON.stringify({ ts: Date.now(), maps }));
    } catch {
      // ignore quota errors
    }
  }

  async function fetchActiveRankedMapMeta(onProgress) {
    const cached = loadCachedMapMeta();
    if (cached) return cached;

    if (onProgress) onProgress(0, 18, "Loading active Ranked maps...");
    const meta = await BV.apiFetch("/api/v1/metadata");
    const mapsByMode = meta?.maps_by_mode || {};
    const matchCounts = meta?.map_match_counts || {};

    const selected = [];
    for (const mode of RANKED_MODES) {
      const seen = new Set();
      const candidates = [];
      for (const mp of mapsByMode[mode] || []) {
        if (!mp || seen.has(mp)) continue;
        seen.add(mp);
        candidates.push({ map: mp, mode, matches: Number(matchCounts[mp] || 0) });
      }
      for (const [fMap, fMode] of FALLBACK_MAPS) {
        if (fMode === mode && !seen.has(fMap)) {
          seen.add(fMap);
          candidates.push({ map: fMap, mode, matches: Number(matchCounts[fMap] || 0) });
        }
      }
      candidates.sort((a, b) => b.matches - a.matches);
      selected.push(...candidates.slice(0, 3));
    }

    const total = selected.length;
    let done = 0;
    const out = new Array(total);
    const BATCH = 4;

    for (let i = 0; i < total; i += BATCH) {
      const slice = selected.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (entry, offset) => {
          try {
            const tl = await BV.apiFetch(`/api/v1/tierlist?map=${encodeURIComponent(entry.map)}`);
            const tiers = tl?.tiers || {};
            const allItems = [
              ...(tiers.S || []),
              ...(tiers.A || []),
              ...(tiers.B || []),
              ...(tiers.C || []),
              ...(tiers.D || []),
            ];
            allItems.sort((a, b) => (b.meta_score - a.meta_score) || (b.win_rate - a.win_rate));
            const top12 = allItems.slice(0, 12).map((b, idx) => ({
              id: b.id,
              name: String(b.name || "").toUpperCase(),
              portrait: b.portrait || "",
              win_rate: Number(b.win_rate || 50),
              pick_rate: Number(b.pick_rate || 0),
              meta_score: Number(b.meta_score || 0),
              tier: idx < 4 ? "S" : "A",
            }));
            out[i + offset] = {
              map: entry.map,
              mode: entry.mode,
              matches: Number(tl?.sample_matches || entry.matches || 0),
              top_meta: top12,
            };
          } catch {
            out[i + offset] = {
              map: entry.map,
              mode: entry.mode,
              matches: entry.matches,
              top_meta: [],
            };
          } finally {
            done += 1;
            if (onProgress) onProgress(done, total, `Scanning Ranked maps (${done} / ${total})...`);
          }
        })
      );
    }

    const clean = out.filter((x) => x && x.top_meta && x.top_meta.length > 0);
    if (clean.length) saveCachedMapMeta(clean);
    return clean;
  }

  function computeClientMapPool(playerProfile, rankedMapsMeta) {
    const ownedByName = new Map();
    const lv11Set = new Set();
    for (const b of playerProfile?.brawlers || []) {
      const nm = String(b.name || "").trim().toUpperCase();
      if (!nm) continue;
      ownedByName.set(nm, b);
      if (Number(b.power || 0) >= 11) lv11Set.add(nm);
    }

    const mapEntries = [];
    const upgradeTracker = new Map();

    for (const entry of rankedMapsMeta) {
      const ownedMeta = [];
      const missingMeta = [];
      let almostReady = 0;

      for (const item of entry.top_meta || []) {
        if (lv11Set.has(item.name)) {
          ownedMeta.push(item);
        } else {
          const ob = ownedByName.get(item.name);
          const unlocked = Boolean(ob);
          const curPower = unlocked ? Number(ob.power || 1) : 0;
          if (unlocked && curPower >= 9) almostReady += 1;
          const cost = costToMax(unlocked ? curPower : 1);
          missingMeta.push({
            ...item,
            unlocked,
            current_power: curPower,
            coins_needed: cost.coins,
            pp_needed: cost.pp,
          });
        }
      }

      const ownedCnt = ownedMeta.length;
      const status = ownedCnt >= 4 ? "strong" : ownedCnt >= 2 ? "thin" : "danger";

      if (status === "danger" || status === "thin") {
        for (const miss of missingMeta.slice(0, 10)) {
          let rec = upgradeTracker.get(miss.name);
          if (!rec) {
            rec = {
              id: miss.id,
              name: miss.name,
              portrait: miss.portrait,
              unlocked: miss.unlocked,
              current_power: miss.current_power,
              coins_needed: miss.coins_needed,
              pp_needed: miss.pp_needed,
              danger_maps_fixed: 0,
              thin_maps_fixed: 0,
              maps_fixed: [],
              _score: 0,
            };
            upgradeTracker.set(miss.name, rec);
          }
          if (status === "danger") {
            rec.danger_maps_fixed += 1;
            rec._score += 3.0 + (miss.tier === "S" ? 0.6 : 0);
          } else {
            rec.thin_maps_fixed += 1;
            rec._score += 1.2 + (miss.tier === "S" ? 0.3 : 0);
          }
          rec.maps_fixed.push({
            map: entry.map,
            mode: entry.mode,
            status,
            win_rate: miss.win_rate,
            tier: miss.tier,
          });
        }
      }

      mapEntries.push({
        map: entry.map,
        mode: entry.mode,
        matches: entry.matches,
        status,
        owned_meta_count: ownedCnt,
        almost_ready_count: almostReady,
        owned_meta: ownedMeta,
        missing_meta: missingMeta.slice(0, 6),
      });
    }

    const modeSummary = [];
    for (const md of RANKED_MODES) {
      const mList = mapEntries.filter((m) => m.mode === md);
      if (!mList.length) continue;
      const strong = mList.filter((m) => m.status === "strong").length;
      const thin = mList.filter((m) => m.status === "thin").length;
      const danger = mList.filter((m) => m.status === "danger").length;
      const avgOwned = Number((mList.reduce((a, m) => a + m.owned_meta_count, 0) / mList.length).toFixed(1));
      const readiness = Math.round(((strong * 1.0 + thin * 0.55) / mList.length) * 100);
      modeSummary.push({ mode: md, total: mList.length, strong, thin, danger, avg_owned: avgOwned, readiness });
    }

    const totalMaps = mapEntries.length;
    const strongCount = mapEntries.filter((m) => m.status === "strong").length;
    const thinCount = mapEntries.filter((m) => m.status === "thin").length;
    const dangerCount = mapEntries.filter((m) => m.status === "danger").length;
    const readinessScore = Math.round(((strongCount * 1.0 + thinCount * 0.55) / Math.max(1, totalMaps)) * 100);

    const sortedModes = [...modeSummary].sort(
      (a, b) => a.readiness - b.readiness || b.danger - a.danger || a.avg_owned - b.avg_owned
    );
    const weakestMode = sortedModes[0]?.mode || "";
    const strongestMode = sortedModes[sortedModes.length - 1]?.mode || "";

    const rankedUpgrades = Array.from(upgradeTracker.values()).map((rec) => {
      const closeBonus = rec.unlocked && rec.current_power >= 9 ? 0.8 : 0;
      const unlockBonus = rec.unlocked ? 1.5 : -2.0;
      const totalWeak = rec.danger_maps_fixed + rec.thin_maps_fixed;
      const impactScore = Number((rec._score + closeBonus + unlockBonus).toFixed(1));
      const out = { ...rec, total_weak_fixed: totalWeak, impact_score: impactScore };
      delete out._score;
      return out;
    });

    rankedUpgrades.sort(
      (a, b) =>
        Number(b.unlocked) - Number(a.unlocked) ||
        b.danger_maps_fixed - a.danger_maps_fixed ||
        b.total_weak_fixed - a.total_weak_fixed ||
        b.impact_score - a.impact_score
    );

    return {
      player: {
        tag: playerProfile.tag,
        name: playerProfile.name,
        icon_id: Number(playerProfile.icon_id || 28000000),
        power11_count: Number(playerProfile.power11_count || lv11Set.size),
        brawlers_owned: Number(playerProfile.brawlers_owned || ownedByName.size),
      },
      summary: {
        total_maps: totalMaps,
        strong_count: strongCount,
        thin_count: thinCount,
        danger_count: dangerCount,
        readiness_score: readinessScore,
        weakest_mode: weakestMode,
        strongest_mode: strongestMode,
      },
      mode_summary: modeSummary,
      maps: mapEntries,
      top_upgrades: rankedUpgrades.slice(0, 6),
    };
  }

  async function loadMapPoolData(playerProfile, onProgress) {
    const tag = BV.normalizeTag(playerProfile?.tag || "");
    const cacheKey = `${tag}:${playerProfile?.power11_count || 0}`;
    if (resultCache.has(cacheKey)) {
      return resultCache.get(cacheKey);
    }

    if (!endpointMissing && tag) {
      try {
        if (onProgress) onProgress(1, 2, "Scanning your Ranked map pool...");
        const data = await BV.apiFetch(`/api/v1/player/${BV.tagForUrl(tag)}/map-pool`);
        if (data && Array.isArray(data.maps)) {
          resultCache.set(cacheKey, data);
          return data;
        }
      } catch (err) {
        if (err && (err.status === 404 || err.status === 405)) {
          endpointMissing = true;
        } else {
          // Fall back gracefully on transient error
        }
      }
    }

    const meta = await fetchActiveRankedMapMeta(onProgress);
    const computed = computeClientMapPool(playerProfile, meta);
    resultCache.set(cacheKey, computed);
    return computed;
  }

  function statusMeta(st) {
    if (st === "strong") return { label: "STRONG", icon: "🟢", cls: "mp-status-strong", desc: "4+ Meta Lv 11s" };
    if (st === "thin") return { label: "THIN", icon: "🟡", cls: "mp-status-thin", desc: "2–3 Meta Lv 11s (ban risk)" };
    return { label: "DANGER", icon: "🔴", cls: "mp-status-danger", desc: "0–1 Meta Lv 11s" };
  }

  function readinessClass(score) {
    if (score >= 75) return "green-text";
    if (score >= 48) return "gold-text";
    return "mp-danger-text";
  }

  function renderUI(containerEl, data, uiState) {
    const s = data.summary || {};
    const modes = data.mode_summary || [];
    const allMaps = data.maps || [];
    const upgrades = data.top_upgrades || [];
    const bestUp = upgrades[0] || null;
    const runnerUps = upgrades.slice(1, 5);

    const filteredMaps = allMaps.filter((m) => {
      if (uiState.mode !== "all" && m.mode !== uiState.mode) return false;
      if (uiState.status !== "all" && m.status !== uiState.status) return false;
      return true;
    });

    // Sort danger first when viewing "all", then thin, then strong
    const statusOrder = { danger: 0, thin: 1, strong: 2 };
    const sortedMaps = [...filteredMaps].sort(
      (a, b) =>
        statusOrder[a.status] - statusOrder[b.status] ||
        a.owned_meta_count - b.owned_meta_count ||
        b.matches - a.matches
    );

    const bestUpgradeHtml = bestUp
      ? `
        <section class="panel mp-hero-fix">
          <div class="mp-hero-fix-head">
            <div>
              <div class="verdict-eyebrow" style="color:var(--gold);">★ #1 HIGHEST-IMPACT LEVEL 11 UPGRADE</div>
              <h3 class="brawl-title" style="font-size:21px;margin:2px 0 4px;">
                MAX <span class="gold-text">${BV.esc(bestUp.name)}</span> NEXT TO FIX ${bestUp.total_weak_fixed} WEAK MAP${bestUp.total_weak_fixed === 1 ? "" : "S"} AT ONCE
              </h3>
              <p class="muted-tag" style="margin:0;">
                ${bestUp.danger_maps_fixed > 0 ? `<strong class="mp-danger-text">Rescues ${bestUp.danger_maps_fixed} Danger Map${bestUp.danger_maps_fixed === 1 ? "" : "s"}</strong>` : ""}
                ${bestUp.danger_maps_fixed > 0 && bestUp.thin_maps_fixed > 0 ? " + " : ""}
                ${bestUp.thin_maps_fixed > 0 ? `<strong class="gold-text">reinforces ${bestUp.thin_maps_fixed} Thin Map${bestUp.thin_maps_fixed === 1 ? "" : "s"}</strong>` : ""}
                ${bestUp.unlocked ? ` • Currently LV ${bestUp.current_power}` : " • Not unlocked yet"}
              </p>
            </div>
            <div class="mp-hero-fix-right">
              <img
                class="mp-hero-brawler-img"
                src="${BV.resolvePortraitUrl(bestUp.portrait, bestUp.id)}"
                alt="${BV.esc(bestUp.name)}"
                onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${bestUp.id}.png'"
              />
              <div class="mp-hero-costs">
                <span class="level-tag">${bestUp.unlocked ? `LV ${bestUp.current_power} → 11` : "LOCKED"}</span>
                <span class="cost-chip cost-coins">🪙 ${Number(bestUp.coins_needed || 0).toLocaleString()}</span>
                <span class="cost-chip cost-pp">⚡ ${Number(bestUp.pp_needed || 0).toLocaleString()}</span>
              </div>
            </div>
          </div>

          <div class="mp-fixed-maps-row">
            <span class="mp-row-lbl">MAPS FIXED:</span>
            ${(bestUp.maps_fixed || [])
              .map(
                (fm) => `
                  <span class="mp-fixed-pill ${fm.status === "danger" ? "mp-pill-danger" : "mp-pill-thin"}">
                    ${fm.status === "danger" ? "🔴" : "🟡"} ${BV.esc(fm.map)} <small>(${BV.esc(BV.formatMode(fm.mode))})</small>
                  </span>
                `
              )
              .join("")}
          </div>

          ${
            runnerUps.length
              ? `
                <div class="mp-runnerups-wrap">
                  <div class="mp-row-lbl" style="margin-bottom:8px;">NEXT HIGHEST-IMPACT UPGRADES:</div>
                  <div class="mp-runnerups-grid">
                    ${runnerUps
                      .map(
                        (ru, idx) => `
                          <div class="mp-runner-card">
                            <span class="mp-runner-rank">#${idx + 2}</span>
                            <img
                              src="${BV.resolvePortraitUrl(ru.portrait, ru.id)}"
                              alt="${BV.esc(ru.name)}"
                              loading="lazy"
                              onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${ru.id}.png'"
                            />
                            <div class="mp-runner-info">
                              <strong>${BV.esc(ru.name)}</strong>
                              <span>${ru.danger_maps_fixed > 0 ? `🔴 ${ru.danger_maps_fixed} danger` : ""}${ru.danger_maps_fixed > 0 && ru.thin_maps_fixed > 0 ? " • " : ""}${ru.thin_maps_fixed > 0 ? `🟡 ${ru.thin_maps_fixed} thin` : ""}</span>
                              <small>${ru.unlocked ? `LV ${ru.current_power} → 11 • 🪙 ${Number(ru.coins_needed || 0).toLocaleString()}` : "Locked"}</small>
                            </div>
                          </div>
                        `
                      )
                      .join("")}
                  </div>
                </div>
              `
              : ""
          }
        </section>
      `
      : `
        <section class="panel mp-hero-fix mp-hero-complete">
          <div class="verdict-eyebrow" style="color:var(--green);">✓ ELITE RANKED COVERAGE</div>
          <h3 class="brawl-title" style="font-size:20px;margin:2px 0 4px;">ZERO DANGER MAPS DETECTED!</h3>
          <p class="muted-tag" style="margin:0;">You have at least 4 meta Level 11 brawlers ready across every active Ranked map — you're ban-proof across the full rotation.</p>
        </section>
      `;

    const modePillsHtml = `
      <button type="button" class="mp-mode-pill ${uiState.mode === "all" ? "active" : ""}" data-mp-mode="all">
        <span>All Modes</span>
        <strong>${s.readiness_score ?? 0}%</strong>
      </button>
      ${modes
        .map(
          (md) => `
            <button type="button" class="mp-mode-pill ${uiState.mode === md.mode ? "active" : ""} ${md.danger > 0 ? "mp-mode-warn" : ""}" data-mp-mode="${BV.esc(md.mode)}">
              <span>${BV.esc(BV.formatMode(md.mode))}</span>
              <strong class="${readinessClass(md.readiness)}">${md.readiness}%${md.danger > 0 ? ` • 🔴${md.danger}` : ""}</strong>
            </button>
          `
        )
        .join("")}
    `;

    const cardsHtml = sortedMaps.length
      ? sortedMaps
          .map((m) => {
            const st = statusMeta(m.status);
            const mapImg = BV.resolveMapUrl(m.map);
            const draftUrl = `/drafting/?mode=${encodeURIComponent(m.mode)}&map=${encodeURIComponent(m.map)}`;
            const tierUrl = `/tierlist/?mode=${encodeURIComponent(m.mode)}&map=${encodeURIComponent(m.map)}`;

            const ownedMeta = m.owned_meta || [];
            let mpMid = 0;
            let mpLane = 0;
            let mpFlex = 0;
            if (typeof BV.getBrawlerLaneRole === "function") {
              ownedMeta.forEach((b) => {
                const lr = BV.getBrawlerLaneRole(b.name);
                if (lr.role === "mid") mpMid += 1;
                else if (lr.role === "lane") mpLane += 1;
                else mpFlex += 1;
              });
            }
            const laneGapHint =
              ownedMeta.length >= 2 && typeof BV.getBrawlerLaneRole === "function"
                ? mpMid + mpFlex === 0
                  ? `<span class="mp-lane-warn">⚠ No Mid Lv 11</span>`
                  : mpLane + mpFlex === 0
                    ? `<span class="mp-lane-warn">⚠ No Side Lane Lv 11</span>`
                    : `<span class="mp-lane-ok">🎯 ${mpMid + mpFlex} Mid · ⚔ ${mpLane + mpFlex} Lane</span>`
                : "";

            const ownedHtml = ownedMeta.length
              ? ownedMeta
                  .slice(0, 6)
                  .map(
                    (b) => {
                      const lr = typeof BV.getBrawlerLaneRole === "function" ? BV.getBrawlerLaneRole(b.name) : null;
                      return `
                      <span class="mp-b-chip mp-b-owned" title="${BV.esc(b.name)} • ${b.win_rate}% WR (${b.tier} Tier${lr ? ` • ${lr.fullLabel}` : ""})">
                        <img src="${BV.resolvePortraitUrl(b.portrait, b.id)}" alt="${BV.esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                        <span>${BV.esc(b.name)}</span>
                        ${lr ? `<span class="lane-dot ${lr.cls}">${lr.label}</span>` : ""}
                        <small>${b.win_rate}%</small>
                      </span>
                    `;
                    }
                  )
                  .join("")
              : `<span class="mp-empty-inline">None owned at Level 11 — high ban/pick risk!</span>`;

            const missingHtml = (m.missing_meta || []).length
              ? m.missing_meta
                  .slice(0, 4)
                  .map((b) => {
                    const close = b.unlocked && b.current_power >= 9;
                    const lvlText = b.unlocked ? `LV ${b.current_power}` : "LOCKED";
                    return `
                      <span class="mp-b-chip mp-b-missing ${close ? "mp-b-close" : ""}" title="${BV.esc(b.name)} • ${b.win_rate}% WR • ${lvlText}">
                        <img src="${BV.resolvePortraitUrl(b.portrait, b.id)}" alt="${BV.esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                        <span>${BV.esc(b.name)}</span>
                        <small>${lvlText}</small>
                      </span>
                    `;
                  })
                  .join("")
              : `<span class="muted-tag">All top meta picks owned!</span>`;

            return `
              <article class="mp-map-card ${st.cls}">
                <div class="mp-map-card-head">
                  ${
                    mapImg
                      ? `<img class="mp-map-thumb" src="${mapImg}" alt="${BV.esc(m.map)}" loading="lazy" onerror="this.style.display='none'" />`
                      : ""
                  }
                  <div class="mp-map-meta">
                    <div class="mp-map-title-row">
                      <h4 class="mp-map-name">${BV.esc(m.map)}</h4>
                      <span class="mp-status-badge ${st.cls}">${st.icon} ${st.label}</span>
                    </div>
                    <div class="mp-map-sub">
                      <span>${BV.esc(BV.formatMode(m.mode))}</span>
                      <span>•</span>
                      <strong>${m.owned_meta_count} / 12 Meta Lv 11s</strong>
                      ${m.almost_ready_count > 0 ? `<span class="mp-almost-tag">⚡ ${m.almost_ready_count} at LV 9–10</span>` : ""}
                      ${laneGapHint}
                    </div>
                  </div>
                </div>

                <div class="mp-brawler-sec">
                  <div class="mp-sec-lbl">YOUR META LV 11 PICKS</div>
                  <div class="mp-brawler-chips">${ownedHtml}</div>
                </div>

                <div class="mp-brawler-sec">
                  <div class="mp-sec-lbl">TOP MISSING META PICKS</div>
                  <div class="mp-brawler-chips">${missingHtml}</div>
                </div>

                <div class="mp-map-actions">
                  <button type="button" class="btn btn-ghost btn-sm" data-mp-strat-map="${BV.esc(m.map)}" data-mp-strat-mode="${BV.esc(m.mode)}">📋 Strategy</button>
                  <a href="${draftUrl}" class="btn btn-ghost btn-sm">⚔ Draft This Map</a>
                  <a href="${tierUrl}" class="btn btn-ghost btn-sm">📊 Map Tier List</a>
                </div>
              </article>
            `;
          })
          .join("")
      : `<div class="empty-card" style="grid-column:1/-1;">No Ranked maps match this filter.</div>`;

    containerEl.innerHTML = `
      <div class="mp-wrap dyn-fade">
        <!-- KPI Summary Strip -->
        <section class="panel mp-kpi-strip">
          <div class="mp-kpi">
            <span class="summary-label">RANKED READINESS</span>
            <strong class="mp-kpi-val ${readinessClass(s.readiness_score)}">${s.readiness_score ?? 0}%</strong>
            <small>${data.player?.power11_count || 0} Lv 11 Brawlers scanned</small>
          </div>
          <div class="mp-kpi">
            <span class="summary-label">🟢 STRONG MAPS</span>
            <strong class="mp-kpi-val green-text">${s.strong_count ?? 0} <small>/ ${s.total_maps ?? 0}</small></strong>
            <small>4+ Meta Lv 11s ready</small>
          </div>
          <div class="mp-kpi">
            <span class="summary-label">🟡 THIN MAPS</span>
            <strong class="mp-kpi-val gold-text">${s.thin_count ?? 0}</strong>
            <small>2–3 Meta Lv 11s (ban risk)</small>
          </div>
          <div class="mp-kpi">
            <span class="summary-label">🔴 DANGER MAPS</span>
            <strong class="mp-kpi-val mp-danger-text">${s.danger_count ?? 0}</strong>
            <small>0–1 Meta Lv 11s</small>
          </div>
          <div class="mp-kpi">
            <span class="summary-label">WEAKEST MODE</span>
            <strong class="mp-kpi-val">${s.weakest_mode ? BV.esc(BV.formatMode(s.weakest_mode)) : "None"}</strong>
            <small>${s.strongest_mode ? `Strongest: ${BV.esc(BV.formatMode(s.strongest_mode))}` : ""}</small>
          </div>
        </section>

        <!-- #1 Highest-Impact Lv 11 Upgrade -->
        ${bestUpgradeHtml}

        <!-- Mode + Status Filter Bar -->
        <section class="panel mp-filter-panel">
          <div class="mp-mode-strip">${modePillsHtml}</div>
          <div class="mp-status-tabs">
            <button type="button" class="filter-pill ${uiState.status === "all" ? "active" : ""}" data-mp-status="all">All (${allMaps.length})</button>
            <button type="button" class="filter-pill ${uiState.status === "danger" ? "active" : ""}" data-mp-status="danger">🔴 Danger (${s.danger_count ?? 0})</button>
            <button type="button" class="filter-pill ${uiState.status === "thin" ? "active" : ""}" data-mp-status="thin">🟡 Thin (${s.thin_count ?? 0})</button>
            <button type="button" class="filter-pill ${uiState.status === "strong" ? "active" : ""}" data-mp-status="strong">🟢 Strong (${s.strong_count ?? 0})</button>
          </div>
        </section>

        <!-- Color-Coded Ranked Map Grid -->
        <div class="mp-map-grid">${cardsHtml}</div>
      </div>
    `;

    containerEl.querySelectorAll("[data-mp-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.mode = btn.dataset.mpMode;
        renderUI(containerEl, data, uiState);
      });
    });

    containerEl.querySelectorAll("[data-mp-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.status = btn.dataset.mpStatus;
        renderUI(containerEl, data, uiState);
      });
    });

    containerEl.querySelectorAll("[data-mp-strat-map]").forEach((btn) => {
      btn.addEventListener("click", () => {
        BV.openMapStrategyModal?.(btn.dataset.mpStratMap, btn.dataset.mpStratMode);
      });
    });
  }

  async function mount(containerEl, playerProfile) {
    if (!containerEl || !playerProfile) return;
    const mountId = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    containerEl.dataset.mpMountId = mountId;

    const renderProgress = (done, total, label) => {
      if (containerEl.dataset.mpMountId !== mountId) return;
      const pct = Math.min(100, Math.round((done / Math.max(1, total)) * 100));
      containerEl.innerHTML = `
        <div class="panel mp-loading-card">
          <div class="ai-loading-pulse" style="justify-content:center;">
            <span class="pulse-dot"></span>
            <span>${BV.esc(label || "Scanning active Ranked maps...")}</span>
          </div>
          <div class="mp-progress-track">
            <div class="mp-progress-fill" style="width:${pct}%"></div>
          </div>
          <p class="muted-tag" style="text-align:center;margin:8px 0 0;">Cross-referencing your ${Number(playerProfile.power11_count || 0)} Level 11 brawlers against every active Ranked map...</p>
        </div>
      `;
    };

    renderProgress(0, 18, "Scanning your Ranked map pool...");

    try {
      const data = await loadMapPoolData(playerProfile, renderProgress);
      if (containerEl.dataset.mpMountId !== mountId) return;
      renderUI(containerEl, data, { mode: "all", status: "all" });
    } catch (err) {
      if (containerEl.dataset.mpMountId !== mountId) return;
      containerEl.innerHTML = `<div class="empty-card error-card">Could not scan Ranked map pool right now: ${BV.esc(err?.message || "Network error")}</div>`;
    }
  }

  return { mount };
})();
