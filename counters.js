// ============================================================================
// BrawlVault Dedicated Counter Picker ("Who Beats Who?" + Multi-Enemy Comp)
// ============================================================================

const CP_STATE = {
  brawlers: [],
  brawlerByName: new Map(),
  mapsByMode: {},
  mapMatchCounts: {},
  enemies: [],          // 1 to 3 selected enemy brawler names
  addingSlot: false,    // true when user clicked "+ Add Enemy" so next grid tap appends
  selectedMap: "",
  search: "",
  playerProfile: null,
  playerLv11Set: new Set(),
  lv11Only: false,
  cache: new Map(),     // "<BRAWLER>||<MAP>" -> API response
  lastResults: [],      // array of API responses matching CP_STATE.enemies
};

function getCacheKey(brawler, mapName) {
  return `${String(brawler || "").toUpperCase()}||${String(mapName || "")}`;
}

async function fetchCounterData(brawlerName, mapName = "") {
  const key = getCacheKey(brawlerName, mapName);
  if (CP_STATE.cache.has(key)) return CP_STATE.cache.get(key);
  const qs = mapName ? `?map=${encodeURIComponent(mapName)}` : "";
  const data = await BV.apiFetch(`/api/v1/counters/${encodeURIComponent(brawlerName)}${qs}`);
  CP_STATE.cache.set(key, data);
  return data;
}

function setMapFilter(mapName) {
  const mSel = document.getElementById("cp-map-select");
  CP_STATE.selectedMap = mapName || "";
  if (mSel) {
    // Ensure option exists if coming from a map chip not yet selected
    if (CP_STATE.selectedMap && !Array.from(mSel.options).some((o) => o.value === CP_STATE.selectedMap)) {
      const opt = document.createElement("option");
      opt.value = CP_STATE.selectedMap;
      opt.textContent = CP_STATE.selectedMap;
      mSel.appendChild(opt);
    }
    mSel.value = CP_STATE.selectedMap;
  }
  if (CP_STATE.enemies.length) {
    loadCounterPicker();
  }
}

function renderEnemySlotsBar() {
  const bar = document.getElementById("cp-enemy-slots");
  if (!bar) return;

  const enemies = CP_STATE.enemies;
  const slotsHtml = [0, 1, 2]
    .map((idx) => {
      const name = enemies[idx];
      if (name) {
        const b = CP_STATE.brawlerByName.get(name) || { id: 0, name, portrait: "" };
        return `
          <div class="cp-enemy-pill">
            <img src="${BV.resolvePortraitUrl(b.portrait, b.id)}" alt="${BV.esc(name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
            <div class="cp-enemy-pill-text">
              <small>ENEMY #${idx + 1}</small>
              <strong>${BV.esc(name)}</strong>
            </div>
            ${
              enemies.length > 1
                ? `<button type="button" class="cp-enemy-rm" data-rm-enemy="${BV.esc(name)}" aria-label="Remove ${BV.esc(name)}" title="Remove from enemy comp">✕</button>`
                : ""
            }
          </div>
        `;
      }
      const isNextAdd = idx === enemies.length;
      const isArmed = isNextAdd && CP_STATE.addingSlot;
      return `
        <button type="button" class="cp-enemy-add ${isArmed ? "armed" : ""}" data-add-slot="${idx}" ${!isNextAdd ? "disabled" : ""}>
          <span>${isArmed ? "👇 Tap a brawler below..." : `+ Add Enemy #${idx + 1}`}</span>
        </button>
      `;
    })
    .join("");

  bar.innerHTML = `
    <div class="cp-enemy-bar-inner">
      <div class="cp-enemy-bar-label">
        <strong>⚔ ENEMY COMP (${enemies.length}/3)</strong>
        <span class="muted-tag">${enemies.length > 1 ? "Finding brawlers that counter this full enemy team" : "Add a 2nd or 3rd enemy to counter an entire duo/trio"}</span>
      </div>
      <div class="cp-enemy-slots-row">
        ${slotsHtml}
        ${enemies.length > 1 ? `<button type="button" id="cp-clear-team-btn" class="btn btn-ghost btn-sm">↺ Single Mode</button>` : ""}
      </div>
    </div>
  `;

  bar.querySelectorAll("[data-rm-enemy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nm = btn.dataset.rmEnemy;
      CP_STATE.enemies = CP_STATE.enemies.filter((x) => x !== nm);
      CP_STATE.addingSlot = false;
      syncPrimarySelect();
      renderEnemySlotsBar();
      renderQuickBrawlerGrid();
      loadCounterPicker();
    });
  });

  bar.querySelectorAll("[data-add-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      CP_STATE.addingSlot = !CP_STATE.addingSlot;
      renderEnemySlotsBar();
      if (CP_STATE.addingSlot) {
        const grid = document.getElementById("cp-brawler-grid");
        grid?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  });

  document.getElementById("cp-clear-team-btn")?.addEventListener("click", () => {
    CP_STATE.enemies = CP_STATE.enemies.slice(0, 1);
    CP_STATE.addingSlot = false;
    syncPrimarySelect();
    renderEnemySlotsBar();
    renderQuickBrawlerGrid();
    loadCounterPicker();
  });
}

function syncPrimarySelect() {
  const bSel = document.getElementById("cp-brawler-select");
  if (bSel) bSel.value = CP_STATE.enemies[0] || "";
}

function renderLv11Bar() {
  const bar = document.getElementById("cp-lv11-bar");
  if (!bar) return;
  const prof = CP_STATE.playerProfile;
  if (!prof) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  const iconUrl = BV.resolveProfileIconUrl(prof.icon_id);
  bar.innerHTML = `
    <div class="cp-lv11-bar-inner">
      <div class="draft-player-pill">
        <img src="${iconUrl}" alt="" class="draft-player-icon" onerror="this.onerror=null;this.style.display='none'" />
        <span>★ <strong>${BV.esc(prof.name)}</strong> • <strong>${prof.power11_count} Level 11</strong> Ranked-ready brawlers</span>
      </div>
      <button type="button" id="cp-lv11-only-btn" class="btn btn-toggle btn-sm ${CP_STATE.lv11Only ? "active" : ""}">
        ${CP_STATE.lv11Only ? "★ My Lv 11 Only: ON" : "★ My Lv 11 Only: OFF"}
      </button>
    </div>
  `;
  document.getElementById("cp-lv11-only-btn")?.addEventListener("click", () => {
    CP_STATE.lv11Only = !CP_STATE.lv11Only;
    renderLv11Bar();
    renderCurrentResults();
  });
}

function renderQuickBrawlerGrid() {
  const grid = document.getElementById("cp-brawler-grid");
  if (!grid) return;
  const q = CP_STATE.search.trim().toUpperCase();
  const list = CP_STATE.brawlers.filter((b) => !q || b.name.includes(q));
  const selectedSet = new Set(CP_STATE.enemies);

  if (!list.length) {
    grid.innerHTML = `<div class="muted-tag" style="grid-column:1/-1;">No brawlers matching "${BV.esc(CP_STATE.search)}".</div>`;
    return;
  }

  grid.innerHTML = list
    .map((b) => {
      const enemyIdx = CP_STATE.enemies.indexOf(b.name);
      const isActive = selectedSet.has(b.name);
      const isLv11 = CP_STATE.playerLv11Set.has(b.name.toUpperCase());
      return `
        <button type="button" class="tier-tile ${isLv11 ? "tile-lv11" : ""} ${isActive ? "cp-tile-active" : ""}" data-quick-b="${BV.esc(b.name)}">
          ${isActive ? `<span class="tile-badge badge-enemy">E${enemyIdx + 1}</span>` : isLv11 ? '<span class="tile-badge badge-lv11">LV11</span>' : ""}
          <img
            src="${BV.resolvePortraitUrl(b.portrait, b.id)}"
            alt="${BV.esc(b.name)}"
            loading="lazy"
            onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'"
          />
          <div class="tier-tile-name">${BV.esc(b.name)}</div>
        </button>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-quick-b]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const name = btn.dataset.quickB;
      if (CP_STATE.addingSlot && CP_STATE.enemies.length < 3) {
        if (!CP_STATE.enemies.includes(name)) {
          CP_STATE.enemies.push(name);
        }
        CP_STATE.addingSlot = false;
      } else if (CP_STATE.enemies.length > 1) {
        // In multi-enemy mode: tapping a selected enemy removes it; tapping a new one adds if <3 or replaces #3
        if (CP_STATE.enemies.includes(name)) {
          CP_STATE.enemies = CP_STATE.enemies.filter((x) => x !== name);
        } else if (CP_STATE.enemies.length < 3) {
          CP_STATE.enemies.push(name);
        } else {
          CP_STATE.enemies[2] = name;
        }
      } else {
        CP_STATE.enemies = [name];
      }
      syncPrimarySelect();
      renderEnemySlotsBar();
      renderQuickBrawlerGrid();
      loadCounterPicker();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}

function filterByLv11IfActive(arr) {
  if (!CP_STATE.lv11Only || !CP_STATE.playerLv11Set.size) {
    return { items: arr, hiddenCount: 0 };
  }
  const kept = arr.filter((item) => CP_STATE.playerLv11Set.has(String(item.name || "").toUpperCase()));
  return { items: kept, hiddenCount: arr.length - kept.length };
}

function bindMapChipClicks(container) {
  container.querySelectorAll("[data-cp-map]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mp = btn.dataset.cpMap;
      if (!mp) return;
      setMapFilter(CP_STATE.selectedMap === mp ? "" : mp);
    });
  });
  container.querySelector("#cp-clear-map-btn")?.addEventListener("click", () => setMapFilter(""));
  container.querySelectorAll("[data-show-all-lv11]").forEach((btn) => {
    btn.addEventListener("click", () => {
      CP_STATE.lv11Only = false;
      renderLv11Bar();
      renderCurrentResults();
    });
  });
}

function renderSingleCounterResults(data) {
  const box = document.getElementById("cp-results");
  if (!box || !data) return;
  const t = data.target;
  const hardRaw = data.hard_counters || [];
  const beatsRaw = data.beats_easily || [];
  const alliesRaw = data.best_allies || [];
  const bestMaps = data.best_maps || [];
  const worstMaps = data.worst_maps || [];
  const build = t.build || {};

  const hardFiltered = filterByLv11IfActive(hardRaw);
  const alliesFiltered = filterByLv11IfActive(alliesRaw);

  const renderCards = (arr, statKey, statSuffix, hiddenCount = 0) => {
    if (!arr.length) {
      if (hiddenCount > 0) {
        return `<div class="muted-tag">None of your Lv 11 brawlers are in the top list (${hiddenCount} hidden). <button type="button" class="cp-inline-link" data-show-all-lv11="1">Show all</button></div>`;
      }
      return `<span class="muted-tag">Gathering more matchup samples...</span>`;
    }
    return arr
      .map((item) => {
        const isLv11 = CP_STATE.playerLv11Set.has(item.name.toUpperCase());
        return `
          <button type="button" class="cp-chip-card ${isLv11 ? "tile-lv11" : ""}" data-cp-pick="${BV.esc(item.name)}">
            <img src="${BV.resolvePortraitUrl(item.portrait, item.id)}" alt="${BV.esc(item.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${item.id}.png'" />
            <div>
              <strong>${BV.esc(item.name)}${isLv11 ? ' <span class="lv11-chip">LV11</span>' : ""}</strong>
              <span>${item[statKey]}${statSuffix}</span>
            </div>
          </button>
        `;
      })
      .join("");
  };

  const renderMapChips = (maps) =>
    maps.length
      ? maps
          .map((m) => {
            const active = CP_STATE.selectedMap === m.map;
            return `<button type="button" class="mini-map-chip mini-map-btn ${active ? "active" : ""}" data-cp-map="${BV.esc(m.map)}" title="${active ? "Click to clear map filter" : `Filter counters for ${BV.esc(m.map)}`}">${BV.esc(m.map)} (${m.win_rate}%)</button>`;
          })
          .join(" ")
      : "--";

  const activeMapTag = data.map && data.map !== "all";

  box.innerHTML = `
    <div class="cp-target-bar">
      <img src="${BV.resolvePortraitUrl(t.portrait, t.id)}" alt="${BV.esc(t.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${t.id}.png'" />
      <div style="flex:1;min-width:0;">
        <div class="cp-target-name">HOW TO COUNTER <strong>${BV.esc(t.name)}</strong>${activeMapTag ? ` ON ${BV.esc(data.map.toUpperCase())}` : ""}</div>
        <div class="muted-tag">
          Global WR: ${t.global_win_rate ?? "--"}%
          ${build.star_power || build.gadget ? ` • Pro Build: ${[build.star_power, build.gadget].filter(Boolean).map(BV.esc).join(" + ")}` : ""}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${activeMapTag ? `<span class="stat-chip chip-pick">${(data.map_matches || 0).toLocaleString()} map matches</span><button type="button" id="cp-clear-map-btn" class="btn btn-ghost btn-sm">✕ Any Map</button>` : ""}
      </div>
    </div>

    <div class="cp-grid">
      <div class="cp-col cp-col-hard">
        <div class="cp-col-title">🛡 HARD COUNTERS (PICK THESE VS ${BV.esc(t.name)})${CP_STATE.lv11Only ? ` • MY LV11` : ""}</div>
        <div class="cp-card-list">${renderCards(hardFiltered.items, "win_rate_vs", "% WR vs", hardFiltered.hiddenCount)}</div>
      </div>

      <div class="cp-col">
        <div class="cp-col-title">🤝 BEST TEAMMATES (SYNERGIES WITH ${BV.esc(t.name)})${CP_STATE.lv11Only ? ` • MY LV11` : ""}</div>
        <div class="cp-card-list">${renderCards(alliesFiltered.items, "synergy_win_rate", "% duo WR", alliesFiltered.hiddenCount)}</div>
      </div>

      <div class="cp-col">
        <div class="cp-col-title">🎯 ${BV.esc(t.name)} BEATS EASILY (AVOID PICKING)</div>
        <div class="cp-card-list">${renderCards(beatsRaw, "target_win_rate", "% enemy WR")}</div>
      </div>
    </div>

    ${
      bestMaps.length || worstMaps.length
        ? `<div class="cp-maps-row">
            <div>
              <span class="modal-sec-lbl">STRONGEST MAPS (TAP TO FILTER): </span>
              ${renderMapChips(bestMaps)}
            </div>
            <div>
              <span class="modal-sec-lbl" style="color:#ff8aa6;">WEAKEST MAPS (TAP TO FILTER): </span>
              ${renderMapChips(worstMaps)}
            </div>
          </div>`
        : ""
    }
  `;

  box.querySelectorAll("[data-cp-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextB = btn.dataset.cpPick;
      CP_STATE.enemies = [nextB];
      CP_STATE.addingSlot = false;
      syncPrimarySelect();
      renderEnemySlotsBar();
      renderQuickBrawlerGrid();
      loadCounterPicker();
    });
  });
  bindMapChipClicks(box);
}

function renderMultiEnemyCounterResults(resultsList) {
  const box = document.getElementById("cp-results");
  if (!box || !resultsList.length) return;

  const enemyNames = resultsList.map((r) => r.target.name);
  const enemySet = new Set(enemyNames);

  // Score every candidate brawler across all selected enemies
  const counterAgg = new Map();
  const avoidAgg = new Map();
  const weakMapAgg = new Map();

  for (const res of resultsList) {
    const enemyName = res.target.name;
    for (const c of res.hard_counters || []) {
      if (enemySet.has(c.name)) continue;
      let rec = counterAgg.get(c.name);
      if (!rec) {
        rec = { id: c.id, name: c.name, portrait: c.portrait, beats: [], weakTo: [], wrSum: 0 };
        counterAgg.set(c.name, rec);
      }
      rec.beats.push({ enemy: enemyName, wr: Number(c.win_rate_vs || 50) });
      rec.wrSum += Number(c.win_rate_vs || 50);
    }

    for (const victim of res.beats_easily || []) {
      if (enemySet.has(victim.name)) continue;
      // Record penalty on candidate if they appeared in counterAgg too
      let cRec = counterAgg.get(victim.name);
      if (cRec) {
        cRec.weakTo.push({ enemy: enemyName, enemyWr: Number(victim.target_win_rate || 55) });
      }
      let aRec = avoidAgg.get(victim.name);
      if (!aRec) {
        aRec = { id: victim.id, name: victim.name, portrait: victim.portrait, farmedBy: [], wrSum: 0 };
        avoidAgg.set(victim.name, aRec);
      }
      aRec.farmedBy.push({ enemy: enemyName, enemyWr: Number(victim.target_win_rate || 55) });
      aRec.wrSum += Number(victim.target_win_rate || 55);
    }

    for (const wm of res.worst_maps || []) {
      const prev = weakMapAgg.get(wm.map) || { map: wm.map, count: 0, wrSum: 0 };
      prev.count += 1;
      prev.wrSum += Number(wm.win_rate || 45);
      weakMapAgg.set(wm.map, prev);
    }
  }

  // Second pass: ensure any counterAgg entry also checks beats_easily from enemies processed earlier
  for (const res of resultsList) {
    const enemyName = res.target.name;
    for (const victim of res.beats_easily || []) {
      const cRec = counterAgg.get(victim.name);
      if (cRec && !cRec.weakTo.some((w) => w.enemy === enemyName)) {
        cRec.weakTo.push({ enemy: enemyName, enemyWr: Number(victim.target_win_rate || 55) });
      }
    }
  }

  const rankedCounters = Array.from(counterAgg.values())
    .map((rec) => {
      const avgWr = Number((rec.wrSum / Math.max(1, rec.beats.length)).toFixed(1));
      const score = rec.beats.length * 18 + (avgWr - 50) - rec.weakTo.length * 14;
      return { ...rec, avgWr, score };
    })
    .sort((a, b) => b.beats.length - a.beats.length || b.score - a.score || b.avgWr - a.avgWr);

  const countersFiltered = filterByLv11IfActive(rankedCounters);

  const rankedAvoid = Array.from(avoidAgg.values())
    .map((rec) => ({
      ...rec,
      avgEnemyWr: Number((rec.wrSum / Math.max(1, rec.farmedBy.length)).toFixed(1)),
    }))
    .sort((a, b) => b.farmedBy.length - a.farmedBy.length || b.avgEnemyWr - a.avgEnemyWr)
    .slice(0, 8);

  const sharedWeakMaps = Array.from(weakMapAgg.values())
    .map((m) => ({ map: m.map, count: m.count, avgWr: Number((m.wrSum / m.count).toFixed(1)) }))
    .sort((a, b) => b.count - a.count || a.avgWr - b.avgWr)
    .slice(0, 6);

  const activeMap = CP_STATE.selectedMap;

  const compCountersHtml = countersFiltered.items.length
    ? countersFiltered.items
        .slice(0, 12)
        .map((c) => {
          const isLv11 = CP_STATE.playerLv11Set.has(c.name.toUpperCase());
          const beatsBadges = c.beats
            .map((b) => `<span class="cp-vs-win">✓ ${BV.esc(b.enemy)} (${b.wr}%)</span>`)
            .join("");
          const warnBadges = c.weakTo
            .map((w) => `<span class="cp-vs-warn">⚠ Weak vs ${BV.esc(w.enemy)}</span>`)
            .join("");
          return `
            <div class="cp-team-card ${isLv11 ? "tile-lv11" : ""}">
              <div class="cp-team-card-head">
                <img src="${BV.resolvePortraitUrl(c.portrait, c.id)}" alt="${BV.esc(c.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${c.id}.png'" />
                <div style="flex:1;min-width:0;">
                  <div class="cp-team-card-title">
                    <strong>${BV.esc(c.name)}</strong>
                    ${isLv11 ? '<span class="lv11-chip">LV11</span>' : ""}
                  </div>
                  <div class="muted-tag" style="font-size:12px;">
                    Counters <strong>${c.beats.length} / ${enemyNames.length}</strong> enemies • Avg ${c.avgWr}% WR
                  </div>
                </div>
              </div>
              <div class="cp-vs-tags">${beatsBadges}${warnBadges}</div>
            </div>
          `;
        })
        .join("")
    : countersFiltered.hiddenCount > 0
      ? `<div class="muted-tag">None of your Lv 11 brawlers counter this comp (${countersFiltered.hiddenCount} hidden). <button type="button" class="cp-inline-link" data-show-all-lv11="1">Show all</button></div>`
      : `<span class="muted-tag">Not enough overlapping matchup samples yet.</span>`;

  const avoidHtml = rankedAvoid.length
    ? rankedAvoid
        .map((a) => {
          const isLv11 = CP_STATE.playerLv11Set.has(a.name.toUpperCase());
          return `
            <div class="cp-chip-card cp-avoid-chip">
              <img src="${BV.resolvePortraitUrl(a.portrait, a.id)}" alt="${BV.esc(a.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${a.id}.png'" />
              <div>
                <strong>${BV.esc(a.name)}${isLv11 ? ' <span class="lv11-chip">LV11</span>' : ""}</strong>
                <span>Farmed by ${a.farmedBy.map((x) => BV.esc(x.enemy)).join(" + ")} (${a.avgEnemyWr}%)</span>
              </div>
            </div>
          `;
        })
        .join("")
    : `<span class="muted-tag">No overlapping hard-countered traps detected.</span>`;

  box.innerHTML = `
    <div class="cp-target-bar">
      <div class="cp-multi-portraits">
        ${resultsList
          .map(
            (r) =>
              `<img src="${BV.resolvePortraitUrl(r.target.portrait, r.target.id)}" alt="${BV.esc(r.target.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${r.target.id}.png'" />`
          )
          .join("")}
      </div>
      <div style="flex:1;min-width:0;">
        <div class="cp-target-name">TEAM COUNTER VS <strong>${enemyNames.map(BV.esc).join(" + ")}</strong>${activeMap ? ` ON ${BV.esc(activeMap.toUpperCase())}` : ""}</div>
        <div class="muted-tag">Ranked by how many enemy brawlers each pick hard-counters without getting countered back.</div>
      </div>
      ${activeMap ? `<button type="button" id="cp-clear-map-btn" class="btn btn-ghost btn-sm">✕ Any Map</button>` : ""}
    </div>

    <div class="cp-team-layout">
      <div class="cp-col cp-col-hard">
        <div class="cp-col-title">🛡 BEST COMP COUNTERS (BEAT THE WHOLE ENEMY TEAM)${CP_STATE.lv11Only ? " • MY LV11" : ""}</div>
        <div class="cp-team-grid">${compCountersHtml}</div>
      </div>

      <div class="cp-col">
        <div class="cp-col-title">🚫 AVOID PICKING INTO THIS COMP</div>
        <div class="cp-card-list">${avoidHtml}</div>
      </div>
    </div>

    ${
      sharedWeakMaps.length
        ? `<div class="cp-maps-row">
            <div>
              <span class="modal-sec-lbl" style="color:#ff8aa6;">MAPS WHERE THIS ENEMY COMP STRUGGLES (TAP TO FILTER): </span>
              ${sharedWeakMaps
                .map((m) => {
                  const active = activeMap === m.map;
                  return `<button type="button" class="mini-map-chip mini-map-btn ${active ? "active" : ""}" data-cp-map="${BV.esc(m.map)}">${BV.esc(m.map)} (${m.avgWr}% WR)</button>`;
                })
                .join(" ")}
            </div>
          </div>`
        : ""
    }
  `;

  bindMapChipClicks(box);
}

function renderCurrentResults() {
  if (!CP_STATE.lastResults.length) return;
  if (CP_STATE.lastResults.length === 1) {
    renderSingleCounterResults(CP_STATE.lastResults[0]);
  } else {
    renderMultiEnemyCounterResults(CP_STATE.lastResults);
  }
}

let cpReqId = 0;

async function loadCounterPicker() {
  const myReq = ++cpReqId;
  const box = document.getElementById("cp-results");
  if (!CP_STATE.enemies.length) {
    CP_STATE.lastResults = [];
    box.innerHTML = `<div class="empty-card">Select any enemy brawler above or tap one below to see their hardest counters, best allies, and worst maps.</div>`;
    return;
  }

  box.innerHTML = typeof BV.renderSkeleton === "function"
    ? BV.renderSkeleton("counters")
    : `<div class="empty-card">Analyzing live matchups against ${CP_STATE.enemies.map(BV.esc).join(" + ")}...</div>`;
  try {
    const results = await Promise.all(
      CP_STATE.enemies.map((nm) => fetchCounterData(nm, CP_STATE.selectedMap))
    );
    if (myReq !== cpReqId) return;
    CP_STATE.lastResults = results;
    renderCurrentResults();
  } catch (err) {
    if (myReq !== cpReqId) return;
    box.innerHTML = `<div class="empty-card error-card">${BV.esc(err?.message || "Could not load matchups right now.")}</div>`;
  }
}

function refreshCounterPlayerLv11() {
  const savedTag = BV.getSavedTag();
  if (!savedTag) {
    CP_STATE.playerProfile = null;
    CP_STATE.playerLv11Set = new Set();
    CP_STATE.lv11Only = false;
    renderLv11Bar();
    renderQuickBrawlerGrid();
    renderCurrentResults();
    return;
  }
  BV.fetchPlayer(savedTag, false)
    .then((prof) => {
      CP_STATE.playerProfile = prof;
      CP_STATE.playerLv11Set = new Set((prof.power11_brawlers || []).map((n) => n.toUpperCase()));
      renderLv11Bar();
      renderQuickBrawlerGrid();
      renderCurrentResults();
    })
    .catch(() => {});
}

document.addEventListener("DOMContentLoaded", async () => {
  const bSel = document.getElementById("cp-brawler-select");
  const mSel = document.getElementById("cp-map-select");
  const searchEl = document.getElementById("cp-search");

  bSel.addEventListener("change", () => {
    const val = bSel.value;
    if (!val) {
      CP_STATE.enemies = [];
    } else if (CP_STATE.enemies.length > 1) {
      CP_STATE.enemies[0] = val;
      CP_STATE.enemies = Array.from(new Set(CP_STATE.enemies));
    } else {
      CP_STATE.enemies = [val];
    }
    CP_STATE.addingSlot = false;
    renderEnemySlotsBar();
    renderQuickBrawlerGrid();
    loadCounterPicker();
  });

  mSel.addEventListener("change", () => {
    CP_STATE.selectedMap = mSel.value;
    if (CP_STATE.enemies.length) {
      loadCounterPicker();
    }
  });

  searchEl.addEventListener("input", (e) => {
    CP_STATE.search = e.target.value;
    renderQuickBrawlerGrid();
  });

  refreshCounterPlayerLv11();
  BV.onAuthChange(() => refreshCounterPlayerLv11());

  try {
    const meta = await BV.apiFetch("/api/v1/metadata");
    CP_STATE.brawlers = meta.brawlers || [];
    CP_STATE.brawlerByName = new Map(CP_STATE.brawlers.map((b) => [b.name, b]));
    CP_STATE.mapsByMode = meta.maps_by_mode || {};
    CP_STATE.mapMatchCounts = meta.map_match_counts || {};

    CP_STATE.brawlers.forEach((b) => {
      const o = document.createElement("option");
      o.value = b.name;
      o.textContent = b.name;
      bSel.appendChild(o);
    });

    const allMaps = Array.from(new Set(Object.values(CP_STATE.mapsByMode).flat()));
    allMaps.sort((a, b) => (CP_STATE.mapMatchCounts[b] || 0) - (CP_STATE.mapMatchCounts[a] || 0));
    allMaps.forEach((mp) => {
      const cnt = CP_STATE.mapMatchCounts[mp] || 0;
      const o = document.createElement("option");
      o.value = mp;
      o.textContent = cnt > 0 ? `${mp} (${cnt})` : mp;
      mSel.appendChild(o);
    });

    const params = new URLSearchParams(window.location.search);
    const qBrawlers = (params.get("brawlers") || "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((nm) => CP_STATE.brawlerByName.has(nm));
    const qBrawler = (params.get("brawler") || "").toUpperCase();
    const qMap = params.get("map") || "";

    if (qMap && allMaps.includes(qMap)) {
      CP_STATE.selectedMap = qMap;
      mSel.value = qMap;
    }

    if (qBrawlers.length) {
      CP_STATE.enemies = Array.from(new Set(qBrawlers)).slice(0, 3);
    } else {
      const defaultBrawler =
        (qBrawler && CP_STATE.brawlerByName.has(qBrawler) && qBrawler) ||
        (CP_STATE.brawlerByName.has("MORTIS") && "MORTIS") ||
        (CP_STATE.brawlerByName.has("PIPER") && "PIPER") ||
        CP_STATE.brawlers[0]?.name ||
        "";
      CP_STATE.enemies = defaultBrawler ? [defaultBrawler] : [];
    }

    syncPrimarySelect();
    renderEnemySlotsBar();
    renderQuickBrawlerGrid();
    loadCounterPicker();
  } catch (err) {
    document.getElementById("cp-results").innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Could not load brawler list.")}</div>`;
  }
});
