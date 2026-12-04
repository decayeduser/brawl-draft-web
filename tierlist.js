// ============================================================================
// BrawlVault AI Tier List Page
// ============================================================================

const TIER_STATE = {
  mapsByMode: {},
  mapMatchCounts: {},
  mode: "",
  map: "",
  elo: "all",
  search: "",
  laneFilter: "all",
  lv11Only: false,
  playerProfile: null,
  tierData: null,
  playerLv11Set: new Set(),
};

const TIER_META = {
  S: { label: "S", desc: "Meta Defining • Must Pick / Ban" },
  A: { label: "A", desc: "Strong & Reliable Ranked Picks" },
  B: { label: "B", desc: "Solid Situational & Counter Picks" },
  C: { label: "C", desc: "Niche / Map-Dependent" },
  D: { label: "D", desc: "Out of Meta" },
};

function populateTierMaps() {
  const mapSelect = document.getElementById("tier-map-select");
  mapSelect.innerHTML = `<option value="">All Maps</option>`;
  const maps = TIER_STATE.mode
    ? TIER_STATE.mapsByMode[TIER_STATE.mode] || []
    : Object.values(TIER_STATE.mapsByMode).flat();
  const uniqueMaps = Array.from(new Set(maps));
  uniqueMaps.sort((a, b) => (TIER_STATE.mapMatchCounts[b] || 0) - (TIER_STATE.mapMatchCounts[a] || 0));

  uniqueMaps.forEach((mp) => {
    const cnt = TIER_STATE.mapMatchCounts[mp] || 0;
    const opt = document.createElement("option");
    opt.value = mp;
    opt.textContent = cnt > 0 ? `${mp} (${cnt})` : `${mp} (0)`;
    mapSelect.appendChild(opt);
  });
  TIER_STATE.map = "";
  mapSelect.value = "";
}

function openBrawlerModal(b) {
  const modal = document.getElementById("brawler-modal");
  const content = document.getElementById("modal-content");
  const build = b.build || {};
  const isLv11 = TIER_STATE.playerLv11Set.has(b.name.toUpperCase());

  const mapsHtml = (b.best_maps || [])
    .map((m) => `<button type="button" class="mini-map-chip mini-map-btn" data-modal-map="${BV.esc(m.map)}" title="Filter Tier List to ${BV.esc(m.map)}">${BV.esc(m.map)} (${m.win_rate}% WR)</button>`)
    .join("") || `<span class="muted-tag">Gathering map data...</span>`;

  const synHtml = (b.top_synergies || [])
    .map((s) => `<button type="button" class="stat-chip tr-mode-drill-chip" data-modal-brawler="${BV.esc(s)}" title="Inspect ${BV.esc(s)}">${BV.esc(s)} →</button>`)
    .join("") || `<span class="muted-tag">--</span>`;

  const cntHtml = (b.top_counters || [])
    .map((c) => `<button type="button" class="stat-chip chip-pick tr-mode-drill-chip" data-modal-brawler="${BV.esc(c)}" title="Inspect ${BV.esc(c)}">${BV.esc(c)} →</button>`)
    .join("") || `<span class="muted-tag">--</span>`;

  const spPct = build.star_power_pct ? ` (${build.star_power_pct}%)` : "";
  const gdPct = build.gadget_pct ? ` (${build.gadget_pct}%)` : "";
  const laneInfo = typeof BV.getBrawlerLaneRole === "function" ? BV.getBrawlerLaneRole(b.name) : null;

  content.innerHTML = `
    <div class="modal-head">
      <img
        src="${BV.resolvePortraitUrl(b.portrait, b.id)}"
        alt="${BV.esc(b.name)}"
        onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'"
      />
      <div>
        <div class="upgrade-name-line">
          <h2 class="brawl-title modal-title">${BV.esc(b.name)}</h2>
          <span class="tier-pill tier-${b.tier.toLowerCase()}">${b.tier} TIER</span>
          ${laneInfo ? `<span class="lane-badge ${laneInfo.cls}" title="${BV.esc(laneInfo.desc)}">${laneInfo.icon} ${laneInfo.fullLabel}</span>` : ""}
          ${isLv11 ? '<span class="lv11-chip">MY LV11</span>' : ""}
        </div>
        <div class="modal-rank-line">Rank #${b.rank} • AI Meta Score ${b.meta_score}${laneInfo ? ` • ${BV.esc(laneInfo.desc)}` : ""}</div>
      </div>
    </div>

    <div class="modal-stats">
      <div class="modal-stat-box"><span>Win Rate</span><strong>${b.win_rate}%</strong></div>
      <div class="modal-stat-box"><span>Pick Rate</span><strong>${b.pick_rate}%</strong></div>
      <div class="modal-stat-box"><span>AI Score</span><strong>${b.meta_score}</strong></div>
    </div>

    <div class="build-box">
      <div class="build-title">PRO META BUILD</div>
      <div class="build-row"><span class="build-key">★ Star Power</span><span class="build-val">${BV.esc(build.star_power || "N/A")}${spPct}</span></div>
      <div class="build-row"><span class="build-key">⚙ Gadget</span><span class="build-val">${BV.esc(build.gadget || "N/A")}${gdPct}</span></div>
      <div class="build-row"><span class="build-key">⛨ Gears</span><span class="build-val">${BV.esc((build.gears || []).join(" + ") || "DAMAGE + SHIELD")}</span></div>
    </div>

    <div class="modal-section">
      <div class="modal-sec-lbl">BEST MAPS</div>
      <div class="chip-wrap">${mapsHtml}</div>
    </div>

    <div class="modal-section">
      <div class="modal-sec-lbl">STRONG SYNERGIES (ALLIES)</div>
      <div class="chip-wrap">${synHtml}</div>
    </div>

    <div class="modal-section">
      <div class="modal-sec-lbl">STRONG AGAINST (COUNTERS)</div>
      <div class="chip-wrap">${cntHtml}</div>
    </div>

    <a href="/counters/?brawler=${encodeURIComponent(b.name)}" class="btn btn-gold btn-sm" style="text-align:center;text-decoration:none;">⚔ Open Counter Picker for ${BV.esc(b.name)} →</a>
  `;

  content.querySelectorAll("[data-modal-map]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mp = btn.dataset.modalMap;
      modal.classList.add("hidden");
      const matchedMode = Object.keys(TIER_STATE.mapsByMode).find((m) =>
        (TIER_STATE.mapsByMode[m] || []).includes(mp)
      );
      if (matchedMode) {
        TIER_STATE.mode = matchedMode;
        const mSel = document.getElementById("tier-mode-select");
        if (mSel) mSel.value = matchedMode;
        populateTierMaps();
      }
      TIER_STATE.map = mp;
      const mapSel = document.getElementById("tier-map-select");
      if (mapSel) mapSel.value = mp;
      syncMapStrategyBtn();
      fetchTierList();
    });
  });

  content.querySelectorAll("[data-modal-brawler]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetName = String(btn.dataset.modalBrawler || "").toUpperCase();
      const found = findBrawlerInTierData(targetName);
      if (found) openBrawlerModal(found);
    });
  });

  modal.classList.remove("hidden");
}

function findBrawlerInTierData(nameUpper) {
  const tiers = TIER_STATE.tierData?.tiers || {};
  for (const k of ["S", "A", "B", "C", "D"]) {
    const hit = (tiers[k] || []).find((x) => String(x.name || "").toUpperCase() === nameUpper);
    if (hit) return hit;
  }
  return null;
}

function syncMapStrategyBtn() {
  const btn = document.getElementById("tier-map-strategy-btn");
  if (!btn) return;
  const hasMap = Boolean(TIER_STATE.map);
  btn.classList.toggle("hidden", !hasMap);
  if (hasMap) btn.textContent = `🗺 ${TIER_STATE.map} Strategy Card`;
}

function renderTierRows() {
  const container = document.getElementById("tier-rows");
  if (!TIER_STATE.tierData) return;

  const q = TIER_STATE.search.trim().toUpperCase();
  const tiers = TIER_STATE.tierData.tiers || {};
  container.innerHTML = "";

  let totalShown = 0;
  ["S", "A", "B", "C", "D"].forEach((tierKey) => {
    const items = (tiers[tierKey] || []).filter((b) => {
      if (q && !b.name.includes(q)) return false;
      if (TIER_STATE.laneFilter !== "all" && typeof BV.getBrawlerLaneRole === "function") {
        if (BV.getBrawlerLaneRole(b.name).role !== TIER_STATE.laneFilter) return false;
      }
      if (TIER_STATE.lv11Only && TIER_STATE.playerLv11Set.size > 0) {
        if (!TIER_STATE.playerLv11Set.has(String(b.name || "").toUpperCase())) return false;
      }
      return true;
    });
    if (!items.length) return;
    totalShown += items.length;

    const row = document.createElement("div");
    row.className = `tier-row tier-row-${tierKey.toLowerCase()}`;

    const badge = document.createElement("div");
    badge.className = `tier-row-label tier-${tierKey.toLowerCase()}`;
    badge.innerHTML = `<span class="brawl-title tier-letter">${tierKey}</span><span class="tier-count">${items.length}</span>`;

    const grid = document.createElement("div");
    grid.className = "tier-row-grid";

    items.forEach((b) => {
      const isLv11 = TIER_STATE.playerLv11Set.has(b.name.toUpperCase());
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = `tier-tile ${isLv11 ? "tile-lv11" : ""}`;
      tile.innerHTML = `
        ${isLv11 ? '<span class="tile-badge badge-lv11">LV11</span>' : ""}
        <img
          src="${BV.resolvePortraitUrl(b.portrait, b.id)}"
          alt="${BV.esc(b.name)}"
          loading="lazy"
          onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'"
        />
        <div class="tier-tile-name">${BV.esc(b.name)}</div>
        <div class="tier-tile-stats">${b.win_rate}% • ${b.pick_rate}%</div>
      `;
      tile.addEventListener("click", () => openBrawlerModal(b));
      grid.appendChild(tile);
    });

    row.append(badge, grid);
    container.appendChild(row);
  });

  if (!totalShown) {
    container.innerHTML = `<div class="empty-card">No brawlers matching "${BV.esc(TIER_STATE.search)}".</div>`;
  }
}

let tierReqId = 0;

async function fetchTierList() {
  const myReq = ++tierReqId;
  const container = document.getElementById("tier-rows");
  container.innerHTML = typeof BV.renderSkeleton === "function"
    ? BV.renderSkeleton("tierlist")
    : `<div class="empty-card">Calculating live AI Tier List...</div>`;
  const params = new URLSearchParams();
  if (TIER_STATE.mode) params.set("mode", TIER_STATE.mode);
  if (TIER_STATE.map) params.set("map", TIER_STATE.map);
  if (TIER_STATE.elo === "masters") params.set("elo", "masters");
  const qs = params.toString() ? `?${params.toString()}` : "";

  try {
    const data = await BV.apiFetch(`/api/v1/tierlist${qs}`);
    if (myReq !== tierReqId) return;
    TIER_STATE.tierData = data;
    const mBadge = document.getElementById("masters-count-badge");
    if (mBadge && typeof data.masters_total === "number" && data.masters_total > 0) {
      mBadge.textContent = data.masters_total >= 1000
        ? `${(data.masters_total / 1000).toFixed(1)}k`
        : String(data.masters_total);
    }
    const scopeLabel =
      data.map !== "all"
        ? data.map
        : data.mode !== "all"
        ? BV.formatMode(data.mode)
        : "Overall Ranked";
    const eloTag = TIER_STATE.elo === "masters" ? "👑 Masters / Legendary+ Meta • " : "";
    document.getElementById("tier-meta-sub").textContent =
      `${eloTag}${scopeLabel} • Based on ${(data.sample_matches || 0).toLocaleString()} live pro matches • Tap any brawler for build & matchups`;
    renderTierRows();
  } catch (err) {
    if (myReq !== tierReqId) return;
    container.innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Could not load Tier List.")}</div>`;
  }
}

function renderTierLv11Bar() {
  const bar = document.getElementById("tier-lv11-bar");
  if (!bar) return;
  const prof = TIER_STATE.playerProfile;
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
      <button type="button" id="tier-lv11-only-btn" class="btn btn-toggle btn-sm ${TIER_STATE.lv11Only ? "active" : ""}">
        ${TIER_STATE.lv11Only ? "★ My Lv 11 Only: ON" : "★ My Lv 11 Only: OFF"}
      </button>
    </div>
  `;
  document.getElementById("tier-lv11-only-btn")?.addEventListener("click", () => {
    TIER_STATE.lv11Only = !TIER_STATE.lv11Only;
    renderTierLv11Bar();
    renderTierRows();
  });
}

function refreshTierPlayerLv11() {
  const savedTag = BV.getSavedTag();
  if (!savedTag) {
    TIER_STATE.playerProfile = null;
    TIER_STATE.playerLv11Set = new Set();
    TIER_STATE.lv11Only = false;
    renderTierLv11Bar();
    renderTierRows();
    return;
  }
  BV.fetchPlayer(savedTag, false)
    .then((prof) => {
      TIER_STATE.playerProfile = prof;
      TIER_STATE.playerLv11Set = new Set((prof.power11_brawlers || []).map((n) => n.toUpperCase()));
      renderTierLv11Bar();
      renderTierRows();
    })
    .catch(() => {});
}

async function loadMetaMovers() {
  const panel = document.getElementById("tier-movers-panel");
  if (!panel) return;
  try {
    const data = await BV.apiFetch("/api/v1/meta/movers");
    const rising = data?.rising || [];
    const falling = data?.falling || [];
    if (!rising.length && !falling.length) {
      panel.classList.add("hidden");
      return;
    }
    const chip = (m, isUp) => `
      <button type="button" class="mover-chip ${isUp ? "mover-up" : "mover-down"}" data-mover-b="${BV.esc(m.name)}" title="${BV.esc(m.name)}: ${m.prev_wr}% → ${m.recent_wr}% WR (${m.recent_games} recent games)">
        <img src="${BV.resolvePortraitUrl(m.portrait, m.id)}" alt="${BV.esc(m.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${m.id}.png'" />
        <span class="mover-name">${BV.esc(m.name)}</span>
        <strong class="mover-delta">${isUp ? "+" : ""}${m.wr_delta}%</strong>
      </button>
    `;
    panel.classList.remove("hidden");
    panel.innerHTML = `
      <div class="movers-head">
        <div class="verdict-eyebrow" style="margin:0;">📈 META MOVERS (LAST ${data.window_days || 7} DAYS VS PRIOR ${data.window_days || 7} DAYS)</div>
        <span class="muted-tag" style="font-size:11px;">${(data.recent_matches || 0).toLocaleString()} recent pro matches</span>
      </div>
      <div class="movers-rows">
        ${rising.length ? `<div class="movers-group"><span class="movers-lbl movers-lbl-up">🔥 RISING</span><div class="movers-chips">${rising.map((m) => chip(m, true)).join("")}</div></div>` : ""}
        ${falling.length ? `<div class="movers-group"><span class="movers-lbl movers-lbl-down">🧊 FALLING</span><div class="movers-chips">${falling.map((m) => chip(m, false)).join("")}</div></div>` : ""}
      </div>
    `;
    panel.querySelectorAll("[data-mover-b]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = findBrawlerInTierData(String(btn.dataset.moverB || "").toUpperCase());
        if (found) openBrawlerModal(found);
      });
    });
  } catch {
    panel.classList.add("hidden");
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const modal = document.getElementById("brawler-modal");
  document.getElementById("modal-close-btn").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  document.getElementById("tier-mode-select").addEventListener("change", (e) => {
    TIER_STATE.mode = e.target.value;
    populateTierMaps();
    syncMapStrategyBtn();
    fetchTierList();
  });

  document.getElementById("tier-map-select").addEventListener("change", (e) => {
    TIER_STATE.map = e.target.value;
    syncMapStrategyBtn();
    fetchTierList();
  });

  document.getElementById("tier-map-strategy-btn")?.addEventListener("click", () => {
    if (TIER_STATE.map) BV.openMapStrategyModal?.(TIER_STATE.map, TIER_STATE.mode);
  });

  document.getElementById("tier-search").addEventListener("input", (e) => {
    TIER_STATE.search = e.target.value;
    renderTierRows();
  });

  document.querySelectorAll("[data-tlane]").forEach((btn) => {
    btn.addEventListener("click", () => {
      TIER_STATE.laneFilter = btn.dataset.tlane || "all";
      document.querySelectorAll("[data-tlane]").forEach((b) => b.classList.toggle("active", b === btn));
      renderTierRows();
    });
  });

  document.querySelectorAll("[data-telo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextElo = btn.dataset.telo || "all";
      if (TIER_STATE.elo === nextElo) return;
      TIER_STATE.elo = nextElo;
      document.querySelectorAll("[data-telo]").forEach((b) => b.classList.toggle("active", b === btn));
      fetchTierList();
    });
  });

  // Load saved player's Lv 11 highlight in background and react to account/tag changes
  refreshTierPlayerLv11();
  BV.onAuthChange(() => refreshTierPlayerLv11());

  // Load mode & map options from metadata
  try {
    const meta = await BV.apiFetch("/api/v1/metadata");
    TIER_STATE.mapsByMode = meta.maps_by_mode || {};
    TIER_STATE.mapMatchCounts = meta.map_match_counts || {};

    const modeSel = document.getElementById("tier-mode-select");
    Object.keys(TIER_STATE.mapsByMode).forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = BV.formatMode(m);
      modeSel.appendChild(opt);
    });
    populateTierMaps();

    // Deep-link support (?mode=gemGrab&map=Hard+Rock+Mine&elo=masters)
    const urlParams = new URLSearchParams(window.location.search);
    const qMode = urlParams.get("mode");
    const qMap = urlParams.get("map");
    const qElo = (urlParams.get("elo") || "").toLowerCase();
    if (qElo === "masters" || qElo === "pro" || qElo === "legendary") {
      TIER_STATE.elo = "masters";
      document.querySelectorAll("[data-telo]").forEach((b) =>
        b.classList.toggle("active", b.dataset.telo === "masters")
      );
    }
    let resolvedMode = qMode && TIER_STATE.mapsByMode[qMode] ? qMode : "";
    if (!resolvedMode && qMap) {
      resolvedMode =
        Object.keys(TIER_STATE.mapsByMode).find((m) => (TIER_STATE.mapsByMode[m] || []).includes(qMap)) || "";
    }
    if (resolvedMode) {
      TIER_STATE.mode = resolvedMode;
      modeSel.value = resolvedMode;
      populateTierMaps();
      if (qMap && (TIER_STATE.mapsByMode[resolvedMode] || []).includes(qMap)) {
        TIER_STATE.map = qMap;
        document.getElementById("tier-map-select").value = qMap;
      }
    }
  } catch {
    // ignore metadata error, still load overall tierlist
  }

  syncMapStrategyBtn();
  fetchTierList();
  loadMetaMovers();
});
