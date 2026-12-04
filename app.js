// ============================================================================
// BrawlVault Ranked Drafting UI (with Level 11 Player Filter)
// ============================================================================

const STATE = {
  brawlers: [],
  mapsByMode: {},
  mapMatchCounts: {},
  mode: "gemGrab",
  map: "Hard Rock Mine",
  isFirstPickTeam: true,
  activeSnakeSlot: 1,
  assignMode: "auto",
  mobileView: "recs",
  bans: [null, null, null, null, null, null],
  allyPicks: [null, null, null],
  enemyPicks: [null, null, null],
  searchQuery: "",
  laneFilter: "all",
  playerProfile: null,
  squadProfiles: [null, null, null],
  brawlerOwnersMap: new Map(),
  squadFriends: [],
  squadDrawerOpen: false,
  playerLevel11Set: new Set(),
  playerPowerMap: new Map(),
  lv11Only: true,
  lastBlueWinProb: 50.0,
  targetBanBrawler: "",
};

let latestRequestId = 0;
let latestTargetBanReqId = 0;
let metadataLoaded = false;

const DRAFT_AUTOSAVE_KEY = "bv_draft_autosave_v1";
const DRAFT_AUTOSAVE_TTL_MS = 12 * 60 * 60 * 1000;
const DRAFT_UNDO_STACK = [];
const MAX_UNDO_STEPS = 30;

function updateUndoButtonUI() {
  const btn = document.getElementById("undo-draft-btn");
  if (!btn) return;
  const count = DRAFT_UNDO_STACK.length;
  btn.disabled = count === 0;
  btn.textContent = count > 0 ? `↩ Undo (${count})` : "↩ Undo";
}

function syncFirstPickButtonUI() {
  const fpBtn = document.getElementById("first-pick-toggle");
  if (!fpBtn) return;
  fpBtn.dataset.fp = String(STATE.isFirstPickTeam);
  if (STATE.isFirstPickTeam) {
    fpBtn.textContent = "BLUE 1ST";
    fpBtn.className = "btn btn-blue";
  } else {
    fpBtn.textContent = "RED 1ST";
    fpBtn.className = "btn btn-red";
  }
}

function pushUndoSnapshot() {
  DRAFT_UNDO_STACK.push({
    bans: [...STATE.bans],
    allyPicks: [...STATE.allyPicks],
    enemyPicks: [...STATE.enemyPicks],
    isFirstPickTeam: STATE.isFirstPickTeam,
    activeSnakeSlot: STATE.activeSnakeSlot,
  });
  if (DRAFT_UNDO_STACK.length > MAX_UNDO_STEPS) {
    DRAFT_UNDO_STACK.shift();
  }
  updateUndoButtonUI();
}

function undoLastDraftAction() {
  if (!DRAFT_UNDO_STACK.length) return false;
  const prev = DRAFT_UNDO_STACK.pop();
  STATE.bans = [...prev.bans];
  STATE.allyPicks = [...prev.allyPicks];
  STATE.enemyPicks = [...prev.enemyPicks];
  STATE.isFirstPickTeam = Boolean(prev.isFirstPickTeam);
  STATE.activeSnakeSlot = prev.activeSnakeSlot || findNextEmptySnakeSlot(1);
  syncFirstPickButtonUI();
  updateUndoButtonUI();
  renderAll();
  requestRecommendations();
  return true;
}

function persistDraftAutoSave() {
  if (!metadataLoaded) return;
  try {
    const hasActivity =
      STATE.bans.some(Boolean) ||
      STATE.allyPicks.some(Boolean) ||
      STATE.enemyPicks.some(Boolean);
    if (!hasActivity) {
      localStorage.removeItem(DRAFT_AUTOSAVE_KEY);
      return;
    }
    localStorage.setItem(
      DRAFT_AUTOSAVE_KEY,
      JSON.stringify({
        ts: Date.now(),
        mode: STATE.mode,
        map: STATE.map,
        isFirstPickTeam: STATE.isFirstPickTeam,
        bans: STATE.bans,
        allyPicks: STATE.allyPicks,
        enemyPicks: STATE.enemyPicks,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function clearDraftAutoSave() {
  try {
    localStorage.removeItem(DRAFT_AUTOSAVE_KEY);
  } catch {
    // ignore
  }
}

function loadDraftAutoSave() {
  try {
    const raw = localStorage.getItem(DRAFT_AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (Date.now() - Number(parsed.ts || 0) > DRAFT_AUTOSAVE_TTL_MS) {
      localStorage.removeItem(DRAFT_AUTOSAVE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getSlotMapping(snakeSlot, blueIsFirst) {
  const fpTable = {
    1: { isFirstPickSide: true, teamSlot: 0 },
    2: { isFirstPickSide: false, teamSlot: 0 },
    3: { isFirstPickSide: false, teamSlot: 1 },
    4: { isFirstPickSide: true, teamSlot: 1 },
    5: { isFirstPickSide: true, teamSlot: 2 },
    6: { isFirstPickSide: false, teamSlot: 2 },
  };
  const entry = fpTable[snakeSlot];
  const isAlly = entry.isFirstPickSide === blueIsFirst;
  return {
    team: isAlly ? "ally" : "enemy",
    teamSlot: entry.teamSlot,
    isFirstPickSide: entry.isFirstPickSide,
    label: isAlly ? `BLUE #${entry.teamSlot + 1}` : `RED #${entry.teamSlot + 1}`,
  };
}

function getBrawlerByName(name) {
  if (!name) return null;
  return STATE.brawlers.find((b) => b.name === name) || null;
}

function getTakenMap() {
  const map = new Map();
  STATE.bans.forEach((b) => b && map.set(b, "ban"));
  STATE.allyPicks.forEach((b) => b && map.set(b, "ally"));
  STATE.enemyPicks.forEach((b) => b && map.set(b, "enemy"));
  return map;
}

function findNextEmptySnakeSlot(startSlot) {
  for (let s = startSlot; s <= 6; s++) {
    const m = getSlotMapping(s, STATE.isFirstPickTeam);
    const val = m.team === "ally" ? STATE.allyPicks[m.teamSlot] : STATE.enemyPicks[m.teamSlot];
    if (!val) return s;
  }
  for (let s = 1; s < startSlot; s++) {
    const m = getSlotMapping(s, STATE.isFirstPickTeam);
    const val = m.team === "ally" ? STATE.allyPicks[m.teamSlot] : STATE.enemyPicks[m.teamSlot];
    if (!val) return s;
  }
  return startSlot;
}

const DRAFT_SQUAD_STORAGE_KEY = "bv_draft_squad_v1";

function getActiveSquadMembers() {
  return STATE.squadProfiles
    .map((prof, idx) => (prof ? { slot: idx + 1, prof } : null))
    .filter(Boolean);
}

function saveSquadTeammateTags() {
  try {
    const tags = [
      STATE.squadProfiles[1]?.tag ? BV.normalizeTag(STATE.squadProfiles[1].tag) : "",
      STATE.squadProfiles[2]?.tag ? BV.normalizeTag(STATE.squadProfiles[2].tag) : "",
    ];
    if (tags[0] || tags[1]) {
      localStorage.setItem(DRAFT_SQUAD_STORAGE_KEY, JSON.stringify(tags));
    } else {
      localStorage.removeItem(DRAFT_SQUAD_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function loadSavedSquadTags() {
  try {
    const raw = localStorage.getItem(DRAFT_SQUAD_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 2) : [];
  } catch {
    return [];
  }
}

function rebuildSquadPool() {
  const members = getActiveSquadMembers();
  STATE.playerProfile = STATE.squadProfiles[0] || members[0]?.prof || null;
  STATE.playerLevel11Set = new Set();
  STATE.playerPowerMap = new Map();
  STATE.brawlerOwnersMap = new Map();

  for (const m of members) {
    const p11 = new Set((m.prof.power11_brawlers || []).map((n) => n.toUpperCase()));
    p11.forEach((bn) => {
      STATE.playerLevel11Set.add(bn);
      if (!STATE.brawlerOwnersMap.has(bn)) STATE.brawlerOwnersMap.set(bn, []);
      STATE.brawlerOwnersMap.get(bn).push({
        slot: m.slot,
        name: m.prof.name || `P${m.slot}`,
        tag: m.prof.tag || "",
        icon_id: m.prof.icon_id || 28000000,
      });
    });
    (m.prof.brawlers || []).forEach((b) => {
      const nm = String(b.name || "").toUpperCase();
      const prev = STATE.playerPowerMap.get(nm) || 0;
      if ((b.power || 0) > prev) STATE.playerPowerMap.set(nm, b.power || 0);
    });
  }

  const statusEl = document.getElementById("draft-player-status");
  const toggleBtn = document.getElementById("lv11-only-toggle");
  const clearBtn = document.getElementById("draft-clear-tag-btn");
  const squadToggleBtn = document.getElementById("draft-squad-toggle-btn");

  if (squadToggleBtn) {
    squadToggleBtn.textContent = members.length > 1 ? `👥 Squad (${members.length}/3)` : "👥 + Squad";
    squadToggleBtn.classList.toggle("active", STATE.squadDrawerOpen || members.length > 1);
  }

  if (members.length > 1) {
    const iconsHtml = members
      .map(
        (m) =>
          `<img src="${BV.resolveProfileIconUrl(m.prof.icon_id)}" alt="${BV.esc(m.prof.name)}" class="draft-player-icon" title="P${m.slot}: ${BV.esc(m.prof.name)} (${m.prof.power11_count} Lv11)" onerror="this.onerror=null;this.style.display='none'" />`
      )
      .join("");
    const namesTxt = members.map((m) => `P${m.slot} ${BV.esc(m.prof.name)}`).join(" + ");
    statusEl.innerHTML = `<span class="draft-player-pill">${iconsHtml}<strong>${members.length}-Player Squad</strong> <span class="muted-tag">(${namesTxt})</span> • <span class="lv11-inline">${STATE.playerLevel11Set.size} combined Lv 11s</span></span>`;
    toggleBtn.classList.remove("hidden");
    if (STATE.squadProfiles[0]) clearBtn.classList.remove("hidden");
    else clearBtn.classList.add("hidden");
    syncLv11ToggleUI();
  } else if (STATE.squadProfiles[0]) {
    const p = STATE.squadProfiles[0];
    const iconUrl = BV.resolveProfileIconUrl(p.icon_id);
    statusEl.innerHTML = `<span class="draft-player-pill"><img src="${iconUrl}" alt="" class="draft-player-icon" onerror="this.onerror=null;this.style.display='none'" /><strong>${BV.esc(p.name)}</strong> <span class="muted-tag">(${BV.esc(p.tag)})</span> • <span class="lv11-inline">${p.power11_count} Ranked-eligible Lv 11s</span></span>`;
    toggleBtn.classList.remove("hidden");
    clearBtn.classList.remove("hidden");
    syncLv11ToggleUI();
  } else {
    statusEl.textContent = "Enter your Brawl Stars ID (or + Squad for 2–3 teammates) to filter to Ranked-eligible Power 11s";
    toggleBtn.classList.add("hidden");
    clearBtn.classList.add("hidden");
  }

  renderSquadDrawerUI();
  renderSquadAssignments();
}

function renderSquadDrawerUI() {
  const drawer = document.getElementById("draft-squad-drawer");
  if (!drawer) return;
  drawer.classList.toggle("hidden", !STATE.squadDrawerOpen);

  [1, 2].forEach((slotIdx) => {
    const prof = STATE.squadProfiles[slotIdx];
    const badgeEl = document.getElementById(`squad-slot-${slotIdx + 1}-status`);
    const rmBtn = document.getElementById(`squad-slot-${slotIdx + 1}-clear`);
    const inp = document.getElementById(`squad-tag-${slotIdx + 1}`);
    if (prof) {
      if (inp && !inp.value) inp.value = prof.tag;
      if (badgeEl) {
        badgeEl.innerHTML = `<span class="draft-player-pill"><img src="${BV.resolveProfileIconUrl(prof.icon_id)}" alt="" class="draft-player-icon" onerror="this.onerror=null;this.style.display='none'" /><strong>${BV.esc(prof.name)}</strong> <span class="lv11-inline">${prof.power11_count} Lv11</span></span>`;
      }
      rmBtn?.classList.remove("hidden");
    } else {
      if (badgeEl) badgeEl.innerHTML = `<span class="muted-tag">Not loaded</span>`;
      rmBtn?.classList.add("hidden");
    }
  });

  renderSquadFriendsRow();
}

function renderSquadFriendsRow() {
  const row = document.getElementById("draft-squad-friends");
  if (!row) return;
  const loadedTags = new Set(
    STATE.squadProfiles.filter(Boolean).map((p) => BV.normalizeTag(p.tag))
  );
  const availFriends = (STATE.squadFriends || []).filter(
    (f) => f && f.brawl_tag && !loadedTags.has(BV.normalizeTag(f.brawl_tag))
  );
  if (!availFriends.length) {
    row.classList.add("hidden");
    row.innerHTML = "";
    return;
  }
  row.classList.remove("hidden");
  row.innerHTML = `
    <span class="mp-row-lbl">QUICK ADD FRIEND:</span>
    ${availFriends
      .slice(0, 8)
      .map(
        (f) =>
          `<button type="button" class="filter-pill squad-friend-chip" data-friend-tag="${BV.esc(f.brawl_tag)}">+ ${BV.esc(f.display_name)} <small>(${BV.esc(f.brawl_tag)})</small></button>`
      )
      .join("")}
  `;
  row.querySelectorAll("[data-friend-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fTag = btn.dataset.friendTag;
      const openSlot = !STATE.squadProfiles[1] ? 1 : !STATE.squadProfiles[2] ? 2 : 2;
      loadSquadTeammate(openSlot, fTag);
    });
  });
}

async function fetchSquadFriendsList() {
  await BV.authReady;
  if (!BV.getAuthUser()) {
    STATE.squadFriends = [];
    renderSquadFriendsRow();
    return;
  }
  try {
    const data = await BV.apiFetch("/api/v1/friends");
    STATE.squadFriends = Array.isArray(data?.friends) ? data.friends : [];
    renderSquadFriendsRow();
  } catch {
    STATE.squadFriends = [];
  }
}

async function loadSquadTeammate(slotIdx, rawTag) {
  const norm = BV.normalizeTag(rawTag);
  const inp = document.getElementById(`squad-tag-${slotIdx + 1}`);
  const statusEl = document.getElementById(`squad-slot-${slotIdx + 1}-status`);
  if (!norm || norm.length < 4) {
    if (statusEl) statusEl.innerHTML = `<span class="mp-danger-text">Enter a valid #TAG</span>`;
    return;
  }
  if (inp) inp.value = norm;
  if (statusEl) statusEl.innerHTML = `<span class="muted-tag">Loading ${BV.esc(norm)}...</span>`;
  try {
    const profile = await BV.fetchPlayer(norm, false);
    STATE.squadProfiles[slotIdx] = profile;
    saveSquadTeammateTags();
    rebuildSquadPool();
    renderBrawlerGrid();
    if (STATE.brawlers.length) requestRecommendations();
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<span class="mp-danger-text">${BV.esc(err?.message || "Tag not found")}</span>`;
  }
}

function clearSquadTeammate(slotIdx) {
  STATE.squadProfiles[slotIdx] = null;
  const inp = document.getElementById(`squad-tag-${slotIdx + 1}`);
  if (inp) inp.value = "";
  saveSquadTeammateTags();
  rebuildSquadPool();
  renderBrawlerGrid();
  if (STATE.brawlers.length) requestRecommendations();
}

function solveSquadAssignment(members, picks) {
  // Exact backtracking solver (<=3 teammates x <=3 picks = at most 6 permutations)
  // Maximizes Lv 11 ownership matches so every teammate gets a brawler they own at Lv 11
  let bestAssign = null;
  let bestScore = -1;
  const usedSlots = new Set();
  const current = [];

  function dfs(pickIdx, score) {
    if (pickIdx >= picks.length) {
      if (score > bestScore) {
        bestScore = score;
        bestAssign = [...current];
      }
      return;
    }
    const bName = picks[pickIdx].toUpperCase();
    let triedAny = false;
    for (const m of members) {
      if (usedSlots.has(m.slot)) continue;
      triedAny = true;
      const ownsLv11 = (m.prof.power11_brawlers || []).some((n) => n.toUpperCase() === bName);
      usedSlots.add(m.slot);
      current.push({ pick: picks[pickIdx], member: m, ownsLv11 });
      dfs(pickIdx + 1, score + (ownsLv11 ? 10 : 0));
      current.pop();
      usedSlots.delete(m.slot);
    }
    if (!triedAny) {
      current.push({ pick: picks[pickIdx], member: null, ownsLv11: false });
      dfs(pickIdx + 1, score);
      current.pop();
    }
  }
  dfs(0, 0);
  return bestAssign || [];
}

function renderSquadAssignments() {
  const el = document.getElementById("draft-squad-assignments");
  if (!el) return;
  const members = getActiveSquadMembers();
  const picks = STATE.allyPicks.filter(Boolean);
  if (members.length < 2 || !picks.length) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }

  const assigned = solveSquadAssignment(members, picks);
  el.classList.remove("hidden");
  el.innerHTML = `
    <div class="squad-assign-title">👥 SQUAD PICK &amp; LANE ASSIGNMENT</div>
    <div class="squad-assign-list">
      ${assigned
        .map((a) => {
          const bObj = getBrawlerByName(a.pick);
          const lr = typeof BV.getBrawlerLaneRole === "function" ? BV.getBrawlerLaneRole(a.pick, bObj?.class_name) : null;
          const who = a.member ? `P${a.member.slot} ${BV.esc(a.member.prof.name)}` : "Open Teammate";
          const statusChip = a.ownsLv11
            ? `<span class="squad-ok-chip">✓ LV11</span>`
            : `<span class="squad-warn-chip">⚠ No Lv11</span>`;
          return `
            <div class="squad-assign-row">
              <span class="squad-who">${who}</span>
              <span class="squad-arrow">→</span>
              <strong>${BV.esc(a.pick)}</strong>
              ${lr ? `<span class="lane-badge ${lr.cls}">${lr.label}</span>` : ""}
              ${statusChip}
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function applyPlayerProfile(profile) {
  STATE.squadProfiles[0] = profile;
  rebuildSquadPool();
}

function syncLv11ToggleUI() {
  const toggleBtn = document.getElementById("lv11-only-toggle");
  const squadCnt = getActiveSquadMembers().length;
  toggleBtn.dataset.active = String(STATE.lv11Only);
  toggleBtn.classList.toggle("active", STATE.lv11Only);
  const lbl = squadCnt > 1 ? "Squad Lv 11 Only" : "Lv 11 Only";
  toggleBtn.textContent = STATE.lv11Only ? `★ ${lbl}: ON` : `★ ${lbl}: OFF`;
}

async function loadPlayerForDraft(rawTag, forceRefresh = false, saveToProfile = true) {
  const norm = BV.normalizeTag(rawTag);
  const input = document.getElementById("draft-player-tag");
  const btn = document.getElementById("draft-load-tag-btn");
  const statusEl = document.getElementById("draft-player-status");

  if (!norm) return;
  input.value = norm;
  btn.disabled = true;
  btn.textContent = "...";
  statusEl.textContent = `Loading ${norm}...`;

  try {
    const profile = await BV.fetchPlayer(norm, forceRefresh);
    if (saveToProfile) {
      BV.setSavedTag(norm);
      BV.setCachedProfile(profile);
    }
    applyPlayerProfile(profile);
    renderBrawlerGrid();
    if (STATE.brawlers.length) requestRecommendations();
  } catch (err) {
    applyPlayerProfile(null);
    statusEl.textContent = err.message || "Could not load player profile.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Load";
  }
}

async function loadMetadata() {
  try {
    const data = await BV.apiFetch("/api/v1/metadata");

    STATE.brawlers = (data.brawlers || []).map((b) => ({
      ...b,
      portrait: BV.resolvePortraitUrl(b.portrait, b.id),
      cdnFallback: `https://cdn.brawlify.com/brawlers/borderless/${b.id}.png`,
    }));

    const tbSel = document.getElementById("target-ban-select");
    if (tbSel) {
      tbSel.innerHTML = `<option value="">I want to play... (plan counter-bans)</option>`;
      STATE.brawlers.forEach((b) => {
        const opt = document.createElement("option");
        opt.value = b.name;
        opt.textContent = b.name;
        tbSel.appendChild(opt);
      });
    }

    STATE.mapsByMode = data.maps_by_mode || {};
    STATE.mapMatchCounts = data.map_match_counts || {};

    const modeSelect = document.getElementById("mode-select");
    modeSelect.innerHTML = "";
    Object.keys(STATE.mapsByMode).forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = BV.formatMode(m).toUpperCase();
      modeSelect.appendChild(opt);
    });

    if (!STATE.mapsByMode[STATE.mode]) {
      STATE.mode = Object.keys(STATE.mapsByMode)[0] || "gemGrab";
    }
    // Check URL deep-link (?mode=brawlBall&map=Backyard+Bowl or ?map=Shooting+Star)
    const urlParams = new URLSearchParams(window.location.search);
    const qMode = urlParams.get("mode");
    const qMap = urlParams.get("map");
    if (qMode && STATE.mapsByMode[qMode]) {
      STATE.mode = qMode;
    } else if (qMap) {
      const matchedMode = Object.keys(STATE.mapsByMode).find((m) =>
        (STATE.mapsByMode[m] || []).includes(qMap)
      );
      if (matchedMode) STATE.mode = matchedMode;
    }
    modeSelect.value = STATE.mode;
    populateMapsForMode(qMap || "");

    // Restore shared draft state (?fp=0&bans=A,B&blue=C,D&red=E,F) with deduplication
    const knownNames = new Set(STATE.brawlers.map((b) => b.name.toUpperCase()));
    const seenShared = new Set();
    const parseList = (param, maxLen) => {
      const out = [];
      for (const raw of (urlParams.get(param) || "").split(",")) {
        const s = raw.trim().toUpperCase();
        if (s && knownNames.has(s) && !seenShared.has(s)) {
          seenShared.add(s);
          out.push(s);
          if (out.length >= maxLen) break;
        }
      }
      return out;
    };

    const qFp = urlParams.get("fp");
    if (qFp === "0" || qFp === "1") {
      STATE.isFirstPickTeam = qFp === "1";
      const fpBtn = document.getElementById("first-pick-toggle");
      if (fpBtn) {
        fpBtn.textContent = STATE.isFirstPickTeam ? "BLUE 1ST" : "RED 1ST";
        fpBtn.className = STATE.isFirstPickTeam ? "btn btn-blue" : "btn btn-red";
      }
    }
    const qBans = parseList("bans", 6);
    qBans.forEach((b, i) => { STATE.bans[i] = b; });
    const qBlue = parseList("blue", 3);
    qBlue.forEach((b, i) => { STATE.allyPicks[i] = b; });
    const qRed = parseList("red", 3);
    qRed.forEach((b, i) => { STATE.enemyPicks[i] = b; });

    const hasExplicitUrlDraft = Boolean(
      qMode || qMap || qFp === "0" || qFp === "1" || qBans.length || qBlue.length || qRed.length || urlParams.get("demo") === "1"
    );

    if (qBlue.length || qRed.length) {
      STATE.activeSnakeSlot = findNextEmptySnakeSlot(1);
    } else if (urlParams.get("demo") === "1") {
      if (STATE.mapsByMode["gemGrab"]) {
        STATE.mode = "gemGrab";
        modeSelect.value = "gemGrab";
        populateMapsForMode("Hard Rock Mine");
      }
      STATE.bans = ["MELODIE", "LILY", null, null, null, null].map((n) => (n && knownNames.has(n) ? n : null));
      STATE.allyPicks = [knownNames.has("GUS") ? "GUS" : null, null, null];
      STATE.enemyPicks = [
        knownNames.has("FRANK") ? "FRANK" : null,
        knownNames.has("SANDY") ? "SANDY" : null,
        null,
      ];
      STATE.isFirstPickTeam = true;
      STATE.activeSnakeSlot = findNextEmptySnakeSlot(1);
      syncFirstPickButtonUI();
    } else if (!hasExplicitUrlDraft) {
      const saved = loadDraftAutoSave();
      if (saved) {
        if (saved.mode && STATE.mapsByMode[saved.mode]) {
          STATE.mode = saved.mode;
          modeSelect.value = saved.mode;
          populateMapsForMode(saved.map || "");
        }
        if (typeof saved.isFirstPickTeam === "boolean") {
          STATE.isFirstPickTeam = saved.isFirstPickTeam;
          syncFirstPickButtonUI();
        }
        const seenSaved = new Set();
        const cleanSlot = (raw) => {
          const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
          if (s && knownNames.has(s) && !seenSaved.has(s)) {
            seenSaved.add(s);
            return s;
          }
          return null;
        };
        STATE.bans = Array.from({ length: 6 }, (_, i) => cleanSlot(saved.bans?.[i]));
        STATE.allyPicks = Array.from({ length: 3 }, (_, i) => cleanSlot(saved.allyPicks?.[i]));
        STATE.enemyPicks = Array.from({ length: 3 }, (_, i) => cleanSlot(saved.enemyPicks?.[i]));
        STATE.activeSnakeSlot = findNextEmptySnakeSlot(1);
      }
    }

    metadataLoaded = true;

    const stats = data.stats || {};
    const trainedAt = stats.last_model_update
      ? new Date(stats.last_model_update * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "Warmup";
    const apiOk = stats.api_status?.ok !== false;
    document.getElementById("api-status-dot").className = apiOk ? "dot online" : "dot warn";
    document.getElementById("model-status-text").textContent =
      `BrawlVault Live • ${(stats.total_matches || 0).toLocaleString()} Matches • ${(stats.tracked_top_players || 0).toLocaleString()} Pros • ${trainedAt}`;

    renderAll();
    requestRecommendations();
  } catch (err) {
    console.warn("Connection error, retrying in 10s:", err);
    document.getElementById("api-status-dot").className = "dot warn";
    document.getElementById("model-status-text").textContent = "Reconnecting to BrawlVault...";
    setTimeout(loadMetadata, 10000);
  }
}

function populateMapsForMode(preferredMap = "") {
  const mapSelect = document.getElementById("map-select");
  mapSelect.innerHTML = "";
  const maps = STATE.mapsByMode[STATE.mode] || [];
  maps.forEach((mp) => {
    const opt = document.createElement("option");
    opt.value = mp;
    const cnt = STATE.mapMatchCounts[mp];
    if (typeof cnt === "number") {
      opt.textContent = cnt > 0 ? `${mp} (${cnt})` : `${mp} (0 • off-rotation)`;
    } else {
      opt.textContent = mp;
    }
    mapSelect.appendChild(opt);
  });
  STATE.map = preferredMap && maps.includes(preferredMap) ? preferredMap : (maps[0] || "");
  mapSelect.value = STATE.map;
  updateDraftMapPreview();
}

function renderTimelineAndBans() {
  const allPicked = STATE.allyPicks.every(Boolean) && STATE.enemyPicks.every(Boolean);
  const activeMap = getSlotMapping(STATE.activeSnakeSlot, STATE.isFirstPickTeam);
  const turnBadge = document.getElementById("active-turn-badge");
  if (allPicked) {
    turnBadge.textContent = "DRAFT COMPLETE • 3V3";
    turnBadge.className = "turn-pill blue-pill";
  } else {
    turnBadge.textContent = `PICK #${STATE.activeSnakeSlot} • ${activeMap.team === "ally" ? "BLUE" : "RED"}`;
    turnBadge.className = `turn-pill ${activeMap.team === "ally" ? "blue-pill" : "red-pill"}`;
  }

  const mobRecTab = document.querySelector('.mobile-tab[data-view="recs"] span');
  if (mobRecTab) {
    mobRecTab.textContent = allPicked
      ? "✓ 3v3 Draft Complete"
      : `★ AI Picks • #${STATE.activeSnakeSlot} ${activeMap.team === "ally" ? "BLUE" : "RED"}`;
  }

  const timelineEl = document.getElementById("snake-timeline");
  timelineEl.innerHTML = "";
  for (let slot = 1; slot <= 6; slot++) {
    const mapping = getSlotMapping(slot, STATE.isFirstPickTeam);
    const pickedName =
      mapping.team === "ally"
        ? STATE.allyPicks[mapping.teamSlot]
        : STATE.enemyPicks[mapping.teamSlot];

    const step = document.createElement("div");
    step.className = `snake-step ${mapping.team === "ally" ? "blue-step" : "red-step"} ${
      pickedName ? "filled-step" : ""
    } ${STATE.activeSnakeSlot === slot ? "active-step" : ""}`;

    const numEl = document.createElement("div");
    numEl.className = "snake-step-num";
    numEl.textContent = `#${slot}`;

    const valEl = document.createElement("div");
    valEl.className = "snake-step-val";
    valEl.textContent = pickedName || mapping.label;

    step.append(numEl, valEl);
    step.onclick = () => {
      STATE.activeSnakeSlot = slot;
      STATE.assignMode = "auto";
      syncAssignModeTabs();
      renderAll();
      requestRecommendations();
    };
    timelineEl.appendChild(step);
  }

  const banCount = STATE.bans.filter(Boolean).length;
  document.getElementById("ban-count-label").textContent = `${banCount} / 6`;

  const banContainer = document.getElementById("ban-slots");
  banContainer.innerHTML = "";
  STATE.bans.forEach((bName, idx) => {
    const bObj = getBrawlerByName(bName);
    const slotEl = document.createElement("div");
    slotEl.className = `ban-slot ${bObj ? "filled" : ""}`;
    slotEl.title = bObj ? `Banned: ${bObj.name} (Tap to remove)` : `Tap to assign Ban #${idx + 1}`;
    if (bObj) {
      const img = document.createElement("img");
      img.src = bObj.portrait;
      img.alt = bObj.name;
      img.onerror = () => { img.onerror = null; img.src = bObj.cdnFallback; };
      slotEl.appendChild(img);
    } else {
      const span = document.createElement("span");
      span.className = "ban-placeholder";
      span.textContent = `B${idx + 1}`;
      slotEl.appendChild(span);
    }
    slotEl.onclick = () => {
      if (STATE.bans[idx]) {
        pushUndoSnapshot();
        STATE.bans[idx] = null;
        renderAll();
        requestRecommendations();
      } else {
        STATE.assignMode = "ban";
        syncAssignModeTabs();
        setMobileView("roster");
        renderAssignHint();
      }
    };
    banContainer.appendChild(slotEl);
  });
}

function renderTeamPanels() {
  document.getElementById("blue-pick-badge").textContent = STATE.isFirstPickTeam ? "1ST (1,4,5)" : "2ND (2,3,6)";
  document.getElementById("red-pick-badge").textContent = STATE.isFirstPickTeam ? "2ND (2,3,6)" : "1ST (1,4,5)";
  document.getElementById("mobile-blue-badge").textContent = STATE.isFirstPickTeam ? "1ST" : "2ND";
  document.getElementById("mobile-red-badge").textContent = STATE.isFirstPickTeam ? "2ND" : "1ST";

  const activeMap = getSlotMapping(STATE.activeSnakeSlot, STATE.isFirstPickTeam);

  const renderDesktopSide = (containerId, teamKey, picksArr) => {
    const el = document.getElementById(containerId);
    el.innerHTML = "";
    picksArr.forEach((bName, idx) => {
      const bObj = getBrawlerByName(bName);
      const isCurrentTarget = activeMap.team === teamKey && activeMap.teamSlot === idx;
      const card = document.createElement("div");
      card.className = `pick-slot ${isCurrentTarget ? "active-target" : ""}`;

      if (bObj) {
        const img = document.createElement("img");
        img.src = bObj.portrait;
        img.alt = bObj.name;
        img.onerror = () => { img.onerror = null; img.src = bObj.cdnFallback; };
        card.appendChild(img);
      } else {
        const empty = document.createElement("div");
        empty.className = "slot-empty-icon";
        empty.textContent = "?";
        card.appendChild(empty);
      }

      const meta = document.createElement("div");
      meta.className = "slot-meta";
      const num = document.createElement("span");
      num.className = "slot-number";
      const laneInfo = bObj && typeof BV.getBrawlerLaneRole === "function"
        ? BV.getBrawlerLaneRole(bObj.name, bObj.class_name)
        : null;
      num.innerHTML = `${teamKey === "ally" ? "BLUE" : "RED"} #${idx + 1}${laneInfo ? ` <span class="lane-badge ${laneInfo.cls}">${laneInfo.label}</span>` : ""}`;
      const nameSpan = document.createElement("span");
      nameSpan.className = "slot-brawler-name";
      nameSpan.textContent = bObj ? bObj.name : "Empty Slot";
      meta.append(num, nameSpan);
      card.appendChild(meta);

      if (bObj) {
        const clr = document.createElement("span");
        clr.className = "slot-clear";
        clr.textContent = "✕";
        card.appendChild(clr);
      }

      card.onclick = () => {
        if (picksArr[idx]) {
          pushUndoSnapshot();
          picksArr[idx] = null;
          for (let s = 1; s <= 6; s++) {
            const m = getSlotMapping(s, STATE.isFirstPickTeam);
            if (m.team === teamKey && m.teamSlot === idx) {
              STATE.activeSnakeSlot = s;
              STATE.assignMode = "auto";
              syncAssignModeTabs();
              break;
            }
          }
          renderAll();
          requestRecommendations();
        } else {
          for (let s = 1; s <= 6; s++) {
            const m = getSlotMapping(s, STATE.isFirstPickTeam);
            if (m.team === teamKey && m.teamSlot === idx) {
              STATE.activeSnakeSlot = s;
              STATE.assignMode = "auto";
              syncAssignModeTabs();
              renderAll();
              requestRecommendations();
              break;
            }
          }
        }
      };
      el.appendChild(card);
    });
  };

  const renderMobileSide = (containerId, teamKey, picksArr) => {
    const el = document.getElementById(containerId);
    el.innerHTML = "";
    const allPicked = STATE.allyPicks.every(Boolean) && STATE.enemyPicks.every(Boolean);
    picksArr.forEach((bName, idx) => {
      const bObj = getBrawlerByName(bName);
      const isCurrentTarget = !allPicked && activeMap.team === teamKey && activeMap.teamSlot === idx;
      const slot = document.createElement("div");
      slot.className = `mini-slot ${bObj ? "filled" : ""} ${isCurrentTarget ? "active-target" : ""}`;
      slot.title = bObj ? `${bObj.name} (Tap to clear)` : `${teamKey === "ally" ? "Blue" : "Red"} #${idx + 1}`;
      if (bObj) {
        const img = document.createElement("img");
        img.src = bObj.portrait;
        img.alt = bObj.name;
        img.onerror = () => { img.onerror = null; img.src = bObj.cdnFallback; };
        slot.appendChild(img);
      } else {
        slot.textContent = idx + 1;
      }
      slot.onclick = () => {
        if (picksArr[idx]) {
          pushUndoSnapshot();
          picksArr[idx] = null;
          for (let s = 1; s <= 6; s++) {
            const m = getSlotMapping(s, STATE.isFirstPickTeam);
            if (m.team === teamKey && m.teamSlot === idx) {
              STATE.activeSnakeSlot = s;
              STATE.assignMode = "auto";
              syncAssignModeTabs();
              break;
            }
          }
          renderAll();
          requestRecommendations();
        } else {
          for (let s = 1; s <= 6; s++) {
            const m = getSlotMapping(s, STATE.isFirstPickTeam);
            if (m.team === teamKey && m.teamSlot === idx) {
              STATE.activeSnakeSlot = s;
              STATE.assignMode = "auto";
              syncAssignModeTabs();
              renderAll();
              requestRecommendations();
              break;
            }
          }
        }
      };
      el.appendChild(slot);
    });
  };

  renderDesktopSide("ally-slots", "ally", STATE.allyPicks);
  renderDesktopSide("enemy-slots", "enemy", STATE.enemyPicks);
  renderMobileSide("mobile-ally-slots", "ally", STATE.allyPicks);
  renderMobileSide("mobile-enemy-slots", "enemy", STATE.enemyPicks);
  renderLaneBalanceBar();
  renderSquadAssignments();
}

function renderLaneBalanceBar() {
  const el = document.getElementById("draft-lane-balance");
  if (!el || typeof BV.getBrawlerLaneRole !== "function") return;
  const picks = STATE.allyPicks.filter(Boolean);
  if (!picks.length) {
    el.className = "draft-lane-balance";
    el.innerHTML = `🎯 <strong>Ranked Lanes:</strong> Aim for <strong>1 Mid/Carrier</strong> + <strong>2 Side Lanes</strong>`;
    return;
  }
  let midCnt = 0;
  let laneCnt = 0;
  let flexCnt = 0;
  picks.forEach((nm) => {
    const b = getBrawlerByName(nm);
    const r = BV.getBrawlerLaneRole(nm, b?.class_name);
    if (r.role === "mid") midCnt += 1;
    else if (r.role === "lane") laneCnt += 1;
    else flexCnt += 1;
  });
  const canMid = midCnt + flexCnt;
  const canLane = laneCnt + flexCnt;
  if (midCnt >= 2) {
    el.className = "draft-lane-balance dlb-warn";
    el.innerHTML = `⚠ <strong>Heavy Mid (${midCnt} Mids):</strong> Add a <strong>⚔ Side Lane</strong> pressure pick`;
  } else if (picks.length >= 2 && canMid === 0) {
    el.className = "draft-lane-balance dlb-warn";
    el.innerHTML = `⚠ <strong>No Mid / Carrier yet:</strong> Consider a <strong>🎯 Mid</strong> or <strong>🔄 Flex</strong>`;
  } else if (picks.length === 3 && canMid >= 1 && canLane >= 1) {
    el.className = "draft-lane-balance dlb-ok";
    el.innerHTML = `✓ <strong>Balanced Lanes:</strong> ${midCnt} Mid • ${laneCnt} Lane${flexCnt ? ` • ${flexCnt} Flex` : ""}`;
  } else {
    el.className = "draft-lane-balance";
    el.innerHTML = `<strong>Blue Lanes:</strong> ${midCnt} Mid • ${laneCnt} Lane${flexCnt ? ` • ${flexCnt} Flex` : ""}`;
  }
}

function renderAssignHint() {
  const hint = document.getElementById("assign-hint");
  const allPicked = STATE.allyPicks.every(Boolean) && STATE.enemyPicks.every(Boolean);
  if (STATE.assignMode === "ban") {
    const count = STATE.bans.filter(Boolean).length;
    hint.innerHTML = `Tap a brawler to <strong>BAN</strong> (${count}/6 used)`;
  } else if (STATE.assignMode === "ally") {
    hint.innerHTML = `Tap a brawler to assign to <strong>BLUE TEAM</strong>`;
  } else if (STATE.assignMode === "enemy") {
    hint.innerHTML = `Tap a brawler to assign to <strong>RED TEAM</strong>`;
  } else if (allPicked) {
    hint.innerHTML = `<strong>3v3 Draft Complete</strong> — tap any picked brawler to swap or click <strong>✦ AI Review</strong>`;
  } else {
    const mapping = getSlotMapping(STATE.activeSnakeSlot, STATE.isFirstPickTeam);
    hint.innerHTML = `Tap a brawler to fill <strong>PICK #${STATE.activeSnakeSlot} (${mapping.label})</strong>`;
  }
}

function renderBrawlerGrid() {
  renderAssignHint();
  const grid = document.getElementById("brawler-grid");
  grid.innerHTML = "";
  const takenMap = getTakenMap();
  const q = STATE.searchQuery.trim().toUpperCase();

  const filtered = STATE.brawlers.filter((b) => {
    if (q && !b.name.includes(q)) return false;
    if (STATE.laneFilter !== "all" && typeof BV.getBrawlerLaneRole === "function") {
      const lr = BV.getBrawlerLaneRole(b.name, b.class_name);
      if (lr.role !== STATE.laneFilter) return false;
    }
    return true;
  });
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.style.gridColumn = "1 / -1";
    empty.textContent = STATE.brawlers.length ? `No brawlers matching "${STATE.searchQuery}"` : "Loading brawlers...";
    grid.appendChild(empty);
    return;
  }

  filtered.forEach((b) => {
    const status = takenMap.get(b.name);
    const isLv11 = STATE.playerLevel11Set.has(b.name.toUpperCase());
    const tile = document.createElement("div");
    tile.className = `brawler-tile ${status ? "unavailable" : ""} ${isLv11 ? "tile-lv11" : ""}`;

    const img = document.createElement("img");
    img.src = b.portrait;
    img.alt = b.name;
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = () => { img.src = b.cdnFallback; };

    const nameEl = document.createElement("div");
    nameEl.className = "brawler-tile-name";
    nameEl.textContent = b.name;

    tile.append(img, nameEl);

    if (status) {
      const badge = document.createElement("span");
      badge.className = `tile-badge badge-${status}`;
      badge.textContent = status === "ban" ? "BAN" : status === "ally" ? "BLUE" : "RED";
      tile.appendChild(badge);
    } else {
      if (isLv11) {
        const lvBadge = document.createElement("span");
        lvBadge.className = "tile-badge badge-lv11";
        const owners = STATE.brawlerOwnersMap.get(b.name.toUpperCase()) || [];
        if (getActiveSquadMembers().length > 1 && owners.length) {
          lvBadge.textContent = owners.map((o) => `P${o.slot}`).join("+");
          lvBadge.title = `Lv 11 owned by: ${owners.map((o) => o.name).join(", ")}`;
        } else {
          lvBadge.textContent = "LV11";
        }
        tile.appendChild(lvBadge);
      }
      tile.onclick = () => assignBrawler(b.name);
    }
    grid.appendChild(tile);
  });
}

function assignBrawler(brawlerName) {
  if (getTakenMap().has(brawlerName)) return;

  let changed = false;
  if (STATE.assignMode === "ban") {
    const emptyBan = STATE.bans.indexOf(null);
    if (emptyBan !== -1) {
      pushUndoSnapshot();
      STATE.bans[emptyBan] = brawlerName;
      changed = true;
    }
  } else if (STATE.assignMode === "ally") {
    const emptyAlly = STATE.allyPicks.indexOf(null);
    if (emptyAlly !== -1) {
      pushUndoSnapshot();
      STATE.allyPicks[emptyAlly] = brawlerName;
      changed = true;
      STATE.activeSnakeSlot = findNextEmptySnakeSlot(STATE.activeSnakeSlot);
    }
  } else if (STATE.assignMode === "enemy") {
    const emptyEnemy = STATE.enemyPicks.indexOf(null);
    if (emptyEnemy !== -1) {
      pushUndoSnapshot();
      STATE.enemyPicks[emptyEnemy] = brawlerName;
      changed = true;
      STATE.activeSnakeSlot = findNextEmptySnakeSlot(STATE.activeSnakeSlot);
    }
  } else {
    if (STATE.allyPicks.every(Boolean) && STATE.enemyPicks.every(Boolean)) return;
    pushUndoSnapshot();
    const mapping = getSlotMapping(STATE.activeSnakeSlot, STATE.isFirstPickTeam);
    if (mapping.team === "ally") {
      STATE.allyPicks[mapping.teamSlot] = brawlerName;
    } else {
      STATE.enemyPicks[mapping.teamSlot] = brawlerName;
    }
    changed = true;
    STATE.activeSnakeSlot = findNextEmptySnakeSlot(Math.min(6, STATE.activeSnakeSlot + 1));
  }

  if (!changed) return;
  renderAll();
  requestRecommendations();
}

function renderWinProbBar(blueProb) {
  const bPct = Math.max(15, Math.min(85, Number(blueProb ?? 50)));
  STATE.lastBlueWinProb = bPct;
  const rPct = Number((100 - bPct).toFixed(1));
  const blueEl = document.getElementById("blue-win-pct");
  const redEl = document.getElementById("red-win-pct");
  const fillEl = document.getElementById("winprob-blue-fill");
  const verdictEl = document.getElementById("winprob-verdict");
  if (!blueEl || !redEl || !fillEl || !verdictEl) return;

  blueEl.textContent = `${bPct.toFixed(1)}%`;
  redEl.textContent = `${rPct.toFixed(1)}%`;
  fillEl.style.width = `${bPct}%`;

  const totalPicked = STATE.allyPicks.filter(Boolean).length + STATE.enemyPicks.filter(Boolean).length;
  if (totalPicked === 0) {
    verdictEl.textContent = "EVEN DRAFT • PICK BRAWLERS TO EVALUATE";
    verdictEl.className = "wp-verdict";
  } else if (bPct >= 56) {
    verdictEl.textContent = `BLUE ADVANTAGE (+${(bPct - 50).toFixed(1)}%)`;
    verdictEl.className = "wp-verdict wp-v-blue";
  } else if (rPct >= 56) {
    verdictEl.textContent = `RED ADVANTAGE (+${(rPct - 50).toFixed(1)}%)`;
    verdictEl.className = "wp-verdict wp-v-red";
  } else {
    verdictEl.textContent = "CLOSE / SKILL MATCHUP";
    verdictEl.className = "wp-verdict";
  }
}

function renderRecommendedBans(recBans) {
  const container = document.getElementById("rec-bans-list");
  if (!container) return;
  const taken = getTakenMap();
  const list = (recBans || []).filter((b) => !taken.has(b.brawler)).slice(0, 6);
  const banSlotsLeft = STATE.bans.filter((x) => !x).length;

  if (!list.length) {
    container.innerHTML = `<span class="muted-tag">All top threats already banned or picked.</span>`;
    return;
  }

  container.innerHTML = list
    .map((b) => {
      const portraitSrc = BV.resolvePortraitUrl(b.portrait, b.brawler_id);
      const fallbackSrc = `https://cdn.brawlify.com/brawlers/borderless/${b.brawler_id}.png`;
      return `
        <button type="button" class="rec-ban-chip" data-ban-name="${BV.esc(b.brawler)}" ${banSlotsLeft === 0 ? "disabled" : ""} title="${BV.esc(b.reason || "Top map threat")}">
          <img src="${portraitSrc}" alt="${BV.esc(b.brawler)}" onerror="this.onerror=null;this.src='${fallbackSrc}'" />
          <div class="rbc-info">
            <strong>${BV.esc(b.brawler)}</strong>
            <span>${b.map_win_rate}% WR${b.pick_rate ? ` • ${b.pick_rate}% PR` : ""}</span>
          </div>
          <span class="rbc-act">${banSlotsLeft > 0 ? "BAN" : "FULL"}</span>
        </button>
      `;
    })
    .join("");

  container.querySelectorAll(".rec-ban-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const name = btn.dataset.banName;
      const emptyBan = STATE.bans.indexOf(null);
      if (!name || emptyBan === -1 || getTakenMap().has(name)) return;
      pushUndoSnapshot();
      STATE.bans[emptyBan] = name;
      renderAll();
      requestRecommendations();
    });
  });
}

async function fetchTargetBans() {
  const resEl = document.getElementById("target-ban-results");
  const safeEl = document.getElementById("target-ban-safety");
  const clrBtn = document.getElementById("target-ban-clear");
  if (!resEl || !safeEl) return;

  const target = (STATE.targetBanBrawler || "").trim();
  if (!target || !STATE.map) {
    resEl.classList.add("hidden");
    resEl.innerHTML = "";
    safeEl.classList.add("hidden");
    safeEl.textContent = "";
    if (clrBtn) clrBtn.classList.add("hidden");
    return;
  }

  if (clrBtn) clrBtn.classList.remove("hidden");
  const myId = ++latestTargetBanReqId;
  resEl.classList.remove("hidden");
  resEl.innerHTML = `<span class="muted-tag">Calculating top counters to ban for ${BV.esc(target)} on ${BV.esc(STATE.map)}...</span>`;

  try {
    const data = await BV.apiFetch("/api/v1/draft/target-bans", {
      method: "POST",
      body: JSON.stringify({
        map: STATE.map,
        mode: STATE.mode,
        target_brawler: target,
        banned_brawlers: STATE.bans.filter(Boolean),
      }),
    });
    if (myId !== latestTargetBanReqId) return;

    const before = Number(data.safety_before ?? 50);
    const after = Number(data.safety_after ?? before);
    const gain = Math.max(0, Math.round(after - before));
    safeEl.classList.remove("hidden");
    safeEl.innerHTML = `🛡 ${BV.esc(data.target_brawler)} Safety: <strong>${Math.round(before)}%</strong> → <strong class="tb-safe-hi">${Math.round(after)}%</strong>${gain > 0 ? ` <span>(+${gain}%)</span>` : ""}`;

    const taken = getTakenMap();
    const list = (data.recommended_target_bans || []).filter((b) => !taken.has(b.brawler));
    const banSlotsLeft = STATE.bans.filter((x) => !x).length;

    if (!list.length) {
      resEl.innerHTML = `<span class="muted-tag">All major counters for ${BV.esc(target)} are already banned!</span>`;
      return;
    }

    resEl.innerHTML = list
      .map((b) => {
        const portraitSrc = BV.resolvePortraitUrl(b.portrait, b.brawler_id);
        const fallbackSrc = `https://cdn.brawlify.com/brawlers/borderless/${b.brawler_id}.png`;
        const edgeTxt = b.counter_edge > 0 ? `+${b.counter_edge}% counter` : `${b.pick_rate}% PR`;
        return `
          <button type="button" class="rec-ban-chip tb-ban-chip" data-tban-name="${BV.esc(b.brawler)}" ${banSlotsLeft === 0 ? "disabled" : ""} title="${BV.esc(b.reason || "")}">
            <img src="${portraitSrc}" alt="${BV.esc(b.brawler)}" onerror="this.onerror=null;this.src='${fallbackSrc}'" />
            <div class="rbc-info">
              <strong>${BV.esc(b.brawler)}</strong>
              <span>${edgeTxt} • ${b.pick_rate}% PR</span>
            </div>
            <span class="rbc-act">${banSlotsLeft > 0 ? "BAN" : "FULL"}</span>
          </button>
        `;
      })
      .join("");

    resEl.querySelectorAll(".tb-ban-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.tbanName;
        const emptyBan = STATE.bans.indexOf(null);
        if (!name || emptyBan === -1 || getTakenMap().has(name)) return;
        pushUndoSnapshot();
        STATE.bans[emptyBan] = name;
        renderAll();
        requestRecommendations();
      });
    });
  } catch (err) {
    if (myId !== latestTargetBanReqId) return;
    resEl.innerHTML = `<span class="muted-tag">${BV.esc(err?.message || "Could not load target bans.")}</span>`;
  }
}

async function requestRecommendations() {
  const reqId = ++latestRequestId;
  const recList = document.getElementById("recommendations-list");
  const spinner = document.getElementById("rec-loading");
  const mapping = getSlotMapping(STATE.activeSnakeSlot, STATE.isFirstPickTeam);

  const allPicked = STATE.allyPicks.every(Boolean) && STATE.enemyPicks.every(Boolean);

  document.getElementById("rec-subtitle").textContent = allPicked
    ? `3v3 Draft Complete • ${STATE.map}`
    : `Pick #${STATE.activeSnakeSlot} (${mapping.label}) • ${STATE.map}`;
  spinner.classList.remove("hidden");

  const pickingIsAlly = mapping.team === "ally";
  const useLv11Filter = Boolean(STATE.playerProfile && STATE.lv11Only && pickingIsAlly);

  const pickingTeamArr = pickingIsAlly ? STATE.allyPicks : STATE.enemyPicks;
  const oppTeamArr = pickingIsAlly ? STATE.enemyPicks : STATE.allyPicks;
  // Exclude the brawler currently sitting in activeSnakeSlot when re-evaluating that slot
  const activeAllies = pickingTeamArr.filter((b, i) => Boolean(b) && i !== mapping.teamSlot);

  const payload = {
    map: STATE.map,
    mode: STATE.mode,
    banned_brawlers: STATE.bans.filter(Boolean),
    ally_picks: activeAllies,
    enemy_picks: oppTeamArr.filter(Boolean),
    blue_picks: STATE.allyPicks.filter(Boolean),
    red_picks: STATE.enemyPicks.filter(Boolean),
    blue_is_first_pick: STATE.isFirstPickTeam,
    next_pick_slot: STATE.activeSnakeSlot,
    is_first_pick_team: mapping.isFirstPickSide,
    allowed_brawlers: useLv11Filter ? Array.from(STATE.playerLevel11Set) : null,
    player_tag: pickingIsAlly && STATE.playerProfile?.tag ? STATE.playerProfile.tag : "",
  };

  if (STATE.targetBanBrawler) fetchTargetBans();

  try {
    const data = await BV.apiFetch("/api/v1/draft/recommend", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (reqId !== latestRequestId) return;
    spinner.classList.add("hidden");

    // Live Win-Chance Meter & Recommended Bans (with seamless fallback if Pi hasn't updated yet)
    const recs = data.recommendations || [];
    if (typeof data.blue_win_probability === "number") {
      renderWinProbBar(data.blue_win_probability);
    } else {
      const blueCnt = STATE.allyPicks.filter(Boolean).length;
      const redCnt = STATE.enemyPicks.filter(Boolean).length;
      if (blueCnt === 0 && redCnt === 0) {
        renderWinProbBar(50.0);
      } else {
        const topWr = recs[0]?.win_probability ?? 50;
        const estBlue = pickingIsAlly ? topWr : 100 - topWr;
        renderWinProbBar(50 + (estBlue - 50) * 0.45);
      }
    }

    const banStratEl = document.getElementById("rec-bans-strategy");
    if (banStratEl) {
      banStratEl.textContent = data.ban_strategy_label
        ? `🚫 ${data.ban_strategy_label}`
        : STATE.isFirstPickTeam
          ? "🚫 BLUE 1ST PICK • BAN COUNTERS & CHEESE"
          : "🚫 BLUE LAST PICK • BAN META 1ST PICKS";
    }

    if (Array.isArray(data.recommended_bans) && data.recommended_bans.length) {
      renderRecommendedBans(data.recommended_bans);
    } else if (recs.length) {
      renderRecommendedBans(
        recs.slice(0, 5).map((r) => ({
          brawler: r.brawler,
          brawler_id: r.brawler_id,
          portrait: r.portrait,
          map_win_rate: r.map_win_rate,
          pick_rate: r.pick_rate,
          reason: r.reason_tag,
        }))
      );
    }

    const mapMatches = typeof data.map_matches === "number" ? data.map_matches : STATE.mapMatchCounts[STATE.map];
    const filterNote = useLv11Filter ? ` • My Lv 11 (${STATE.playerLevel11Set.size})` : "";
    if (allPicked) {
      document.getElementById("rec-subtitle").textContent = `3v3 Draft Complete • ${STATE.map}`;
      const bPct = typeof data.blue_win_probability === "number" ? data.blue_win_probability.toFixed(1) : "50.0";
      const rPct = (100 - Number(bPct)).toFixed(1);
      recList.innerHTML = `
        <div class="empty-card dyn-fade" style="text-align:left;padding:18px;">
          <div class="verdict-eyebrow" style="margin-bottom:6px;">✓ ALL 6 PICKS LOCKED (3V3)</div>
          <h3 class="brawl-title" style="font-size:18px;margin-bottom:8px;">Blue ${bPct}% vs Red ${rPct}%</h3>
          <p class="muted-tag" style="margin-bottom:14px;line-height:1.5;">
            Tap any picked brawler on the left to swap it, or run <strong>Vault AI Review</strong> for lane assignments, win conditions, and counterplay.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="complete-review-btn" class="btn btn-gold btn-sm">✦ Vault AI Gameplan</button>
            <button type="button" id="complete-png-btn" class="btn btn-blue btn-sm">⬇ Board PNG</button>
            <button type="button" id="complete-share-btn" class="btn btn-ghost btn-sm">🔗 Share Draft</button>
          </div>
        </div>
      `;
      document.getElementById("complete-review-btn")?.addEventListener("click", openAiDraftReview);
      document.getElementById("complete-png-btn")?.addEventListener("click", (e) => downloadDraftBoardPng(e.currentTarget));
      document.getElementById("complete-share-btn")?.addEventListener("click", (e) => copyShareDraftLink(e.currentTarget));
      return;
    }
    if (typeof mapMatches === "number") {
      document.getElementById("rec-subtitle").textContent =
        `Pick #${STATE.activeSnakeSlot} (${mapping.label}) • ${STATE.map} (${mapMatches} pro games)${filterNote}`;
    }

    recList.innerHTML = "";
    if (useLv11Filter && STATE.playerLevel11Set.size === 0) {
      recList.innerHTML = `<div class="empty-state">No Level 11 brawlers found on ${BV.esc(STATE.playerProfile.name)}. Turn off "Lv 11 Only" or open the <a href="/training/?tab=upgrade" style="color:var(--gold);font-weight:700;">Upgrade Guide</a>!</div>`;
      return;
    }

    if (typeof mapMatches === "number" && mapMatches < 15) {
      const notice = document.createElement("div");
      notice.className = "low-data-notice";
      notice.textContent =
        mapMatches === 0
          ? "0 live Ranked games on this map (likely off-rotation) — using mode meta."
          : `Only ${mapMatches} pro games on this map so far — blending with mode meta.`;
      recList.appendChild(notice);
    }

    if (!recs.length) {
      recList.innerHTML = `<div class="empty-state">No available brawlers left to recommend.</div>`;
      return;
    }

    // Double-Pick Combo Planner (Pick #2+#3 or Pick #4+#5 back-to-back turns!)
    const combos = Array.isArray(data.double_pick_combos) ? data.double_pick_combos : [];
    if (combos.length && (STATE.activeSnakeSlot === 2 || STATE.activeSnakeSlot === 4)) {
      const pairEnd = STATE.activeSnakeSlot + 1;
      const comboWrap = document.createElement("div");
      comboWrap.className = "dp-combo-box dyn-fade";
      comboWrap.innerHTML = `
        <div class="dp-combo-head">
          <span>🤝 DOUBLE-PICK COMBO PLANNER (PICKS #${STATE.activeSnakeSlot} + #${pairEnd})</span>
          <span class="muted-tag">Best 2-brawler synergy pairs</span>
        </div>
        <div class="dp-combo-list">
          ${combos
            .map((cb, idx) => {
              const p1 = BV.resolvePortraitUrl(cb.portrait_1, cb.brawler_1_id);
              const p2 = BV.resolvePortraitUrl(cb.portrait_2, cb.brawler_2_id);
              return `
                <div class="dp-combo-row">
                  <div class="dp-pair-imgs">
                    <img src="${p1}" alt="${BV.esc(cb.brawler_1)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${cb.brawler_1_id}.png'" />
                    <span class="dp-plus">+</span>
                    <img src="${p2}" alt="${BV.esc(cb.brawler_2)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${cb.brawler_2_id}.png'" />
                  </div>
                  <div class="dp-pair-info">
                    <strong>#${idx + 1} ${BV.esc(cb.brawler_1)} + ${BV.esc(cb.brawler_2)}</strong>
                    <span>${BV.esc(cb.reason || "High-synergy double lock")} • <b class="green-text">${cb.win_probability}%</b></span>
                  </div>
                  <button type="button" class="btn btn-gold btn-sm dp-lock-btn" data-b1="${BV.esc(cb.brawler_1)}" data-b2="${BV.esc(cb.brawler_2)}">LOCK PAIR</button>
                </div>
              `;
            })
            .join("")}
        </div>
      `;
      comboWrap.querySelectorAll(".dp-lock-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const b1 = btn.dataset.b1;
          const b2 = btn.dataset.b2;
          if (!b1 || !b2) return;
          STATE.assignMode = "auto";
          syncAssignModeTabs();
          assignBrawler(b1);
          setTimeout(() => assignBrawler(b2), 40);
        });
      });
      recList.appendChild(comboWrap);
    }

    recs.forEach((rec) => {
      const portraitSrc = BV.resolvePortraitUrl(rec.portrait, rec.brawler_id);
      const fallbackSrc = `https://cdn.brawlify.com/brawlers/borderless/${rec.brawler_id}.png`;
      const isMyLv11 = STATE.playerLevel11Set.has(rec.brawler.toUpperCase());

      const card = document.createElement("div");
      card.className = `rec-card ${rec.rank <= 3 ? `rank-${rec.rank}` : ""}`;

      const rankEl = document.createElement("div");
      rankEl.className = "rec-rank";
      rankEl.textContent = `#${rec.rank}`;

      const img = document.createElement("img");
      img.src = portraitSrc;
      img.alt = rec.brawler;
      img.onerror = () => { img.onerror = null; img.src = fallbackSrc; };

      const info = document.createElement("div");
      info.className = "rec-info";

      const nameRow = document.createElement("div");
      nameRow.className = "rec-name-row";
      const bName = document.createElement("span");
      bName.className = "rec-brawler-name";
      const recBrawlerObj = getBrawlerByName(rec.brawler);
      const recLane = typeof BV.getBrawlerLaneRole === "function"
        ? BV.getBrawlerLaneRole(rec.brawler, recBrawlerObj?.class_name)
        : null;
      const recOwners = STATE.brawlerOwnersMap.get(rec.brawler.toUpperCase()) || [];
      const squadModeOn = getActiveSquadMembers().length > 1;
      const lvChipHtml = isMyLv11
        ? squadModeOn && recOwners.length
          ? ` <span class="lv11-chip" title="Owned at Lv 11 by: ${BV.esc(recOwners.map((o) => o.name).join(", "))}">★ ${recOwners.map((o) => `P${o.slot}`).join("·")}</span>`
          : ' <span class="lv11-chip">LV11</span>'
        : "";
      bName.innerHTML = `${BV.esc(rec.brawler)}${recLane ? ` <span class="lane-badge ${recLane.cls}" title="${BV.esc(recLane.fullLabel)}">${recLane.label}</span>` : ""}${lvChipHtml}`;
      const winRate = document.createElement("span");
      winRate.className = "rec-winrate";
      winRate.textContent = `${rec.win_probability}%`;
      nameRow.append(bName, winRate);

      const barBg = document.createElement("div");
      barBg.className = "rec-bar-bg";
      const barFill = document.createElement("div");
      barFill.className = "rec-bar-fill";
      barFill.style.width = `${Math.min(100, Math.max(15, rec.win_probability))}%`;
      barBg.appendChild(barFill);

      const reason = document.createElement("div");
      reason.className = "rec-reason rec-reason-v2";
      reason.innerHTML = `<span class="rec-why-icon">💡</span> <span>${BV.esc(rec.reason_tag)}</span>`;

      const statsRow = document.createElement("div");
      statsRow.className = "rec-stats-row";
      const pickChip = typeof rec.pick_rate === "number" && rec.pick_rate > 0
        ? `<span class="stat-chip chip-pick">Pick ${rec.pick_rate}%</span>`
        : "";
      statsRow.innerHTML = `
        ${pickChip}
        <span class="stat-chip">Map ${rec.map_win_rate}%</span>
        <span class="stat-chip">Syn ${rec.synergy_score}%</span>
        <span class="stat-chip">Ctr ${rec.counter_score}%</span>
      `;

      info.append(nameRow, barBg, reason, statsRow);

      if (rec.risk_warning) {
        const warnEl = document.createElement("div");
        warnEl.className = "rec-risk-line";
        warnEl.textContent = rec.risk_warning.startsWith("⚠") ? rec.risk_warning : `⚠ ${rec.risk_warning}`;
        info.appendChild(warnEl);
      }

      const pb = rec.pro_build;
      if (pb && (pb.star_power || pb.gadget)) {
        const parts = [];
        if (pb.star_power) parts.push(`★ ${pb.star_power}`);
        if (pb.gadget) parts.push(`⚙ ${pb.gadget}`);
        if (Array.isArray(pb.gears) && pb.gears.length) parts.push(`⛨ ${pb.gears.slice(0, 2).join(" + ")}`);
        const buildEl = document.createElement("div");
        buildEl.className = "rec-build-line";
        const reasonSuffix = pb.build_reason ? ` <span class="rec-build-why">(${BV.esc(pb.build_reason)})</span>` : "";
        const missSuffix = Array.isArray(pb.missing_meta) && pb.missing_meta.length
          ? ` <span class="rec-build-miss">• Missing ${BV.esc(pb.missing_meta.join(", "))}</span>`
          : "";
        buildEl.innerHTML = `${BV.esc(parts.join(" • "))}${reasonSuffix}${missSuffix}`;
        info.appendChild(buildEl);
      }

      const pickBtn = document.createElement("button");
      pickBtn.className = "btn btn-gold rec-pick-btn";
      pickBtn.textContent = "PICK";
      pickBtn.onclick = () => {
        STATE.assignMode = "auto";
        syncAssignModeTabs();
        assignBrawler(rec.brawler);
      };

      card.append(rankEl, img, info, pickBtn);
      recList.appendChild(card);
    });
  } catch (err) {
    if (reqId !== latestRequestId) return;
    spinner.classList.add("hidden");
    console.error("Failed to fetch recommendations:", err);
    recList.innerHTML = `<div class="empty-state">${BV.esc(err?.message || "Unable to load recommendations right now. Please try again.")}</div>`;
  }
}

function syncAssignModeTabs() {
  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.target === STATE.assignMode);
  });
}

function setMobileView(view) {
  STATE.mobileView = view;
  const arena = document.querySelector(".draft-arena");
  if (arena) arena.dataset.mobileView = view;
  document.querySelectorAll(".mobile-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
}

let lastPreviewMapUrl = "";
function updateDraftMapPreview() {
  const btn = document.getElementById("draft-map-preview-btn");
  const img = document.getElementById("draft-map-thumb");
  if (!btn || !img) return;
  if (!STATE.map) {
    lastPreviewMapUrl = "";
    btn.classList.add("hidden");
    return;
  }
  const url = BV.resolveMapUrl(STATE.map);
  if (!url) {
    lastPreviewMapUrl = "";
    btn.classList.add("hidden");
    return;
  }
  if (url === lastPreviewMapUrl) {
    if (img.complete && img.naturalWidth > 0) btn.classList.remove("hidden");
    return;
  }
  lastPreviewMapUrl = url;
  img.onload = () => btn.classList.remove("hidden");
  img.onerror = () => btn.classList.add("hidden");
  img.src = url;
  img.alt = `${STATE.map} map preview`;
  if (img.complete && img.naturalWidth > 0) btn.classList.remove("hidden");
}

let draftModalReqId = 0;

function openMapZoomModal() {
  draftModalReqId++;
  const modal = document.getElementById("draft-review-modal");
  const eyebrowEl = document.getElementById("draft-review-eyebrow");
  const titleEl = document.getElementById("draft-review-title");
  const bodyEl = document.getElementById("draft-review-body");
  if (!modal || !bodyEl || !STATE.map) return;
  if (eyebrowEl) eyebrowEl.textContent = "🗺 MAP LAYOUT PREVIEW";
  modal.setAttribute("aria-label", "Map Layout Preview");
  titleEl.textContent = `${STATE.map} • ${BV.formatMode(STATE.mode)}`;
  bodyEl.innerHTML = `<div style="text-align:center;"><img src="${BV.resolveMapUrl(STATE.map)}" alt="${BV.esc(STATE.map)}" style="max-width:100%;max-height:66vh;border-radius:12px;border:1px solid var(--border);" /></div>`;
  modal.classList.remove("hidden");
}

function renderAll() {
  updateDraftMapPreview();
  renderTimelineAndBans();
  renderTeamPanels();
  renderBrawlerGrid();
  updateUndoButtonUI();
  persistDraftAutoSave();
}

function formatDraftReviewMarkdown(raw) {
  const safe = BV.esc(String(raw || "").trim());
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;
  const fmt = (s) =>
    s
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      if (inList) { out.push("</ul>"); inList = false; }
      continue;
    }
    if (/^#{1,4}\s+/.test(t)) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push(`<h4 class="ai-coach-h">${fmt(t.replace(/^#{1,4}\s+/, ""))}</h4>`);
    } else if (/^[-*•]\s+/.test(t) || /^\d+\.\s+/.test(t)) {
      if (!inList) { out.push('<ul class="ai-coach-ul">'); inList = true; }
      out.push(`<li>${fmt(t.replace(/^([-*•]|\d+\.)\s+/, ""))}</li>`);
    } else {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push(`<p class="ai-coach-p">${fmt(t)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

async function openAiDraftReview() {
  const myReq = ++draftModalReqId;
  const modal = document.getElementById("draft-review-modal");
  const eyebrowEl = document.getElementById("draft-review-eyebrow");
  const titleEl = document.getElementById("draft-review-title");
  const bodyEl = document.getElementById("draft-review-body");
  if (!modal || !bodyEl) return;

  const blue = STATE.allyPicks.filter(Boolean);
  const red = STATE.enemyPicks.filter(Boolean);
  const bans = STATE.bans.filter(Boolean);

  if (eyebrowEl) eyebrowEl.textContent = "✦ VAULT AI • POST-DRAFT GAMEPLAN";
  modal.setAttribute("aria-label", "AI Draft Review");
  titleEl.textContent = `${STATE.map} • ${BV.formatMode(STATE.mode)}`;
  modal.classList.remove("hidden");

  if (!blue.length && !red.length) {
    bodyEl.innerHTML = `<div class="muted-tag">Pick at least 1 brawler on Blue or Red team first, then click <strong>✦ AI Review</strong> for lane assignments &amp; win conditions.</div>`;
    return;
  }

  await BV.authReady;
  if (myReq !== draftModalReqId) return;

  if (!BV.getAuthUser()) {
    bodyEl.innerHTML = BV.renderAiAuthGate(
      "Sign in for Vault AI Draft Review",
      "Get an instant 15-second pro lane plan, win condition, and counterplay breakdown for your exact 3v3 draft."
    );
    return;
  }

  bodyEl.innerHTML = `<div class="muted-tag">Analyzing ${blue.length}v${red.length} matchup on ${BV.esc(STATE.map)} with Vault AI...</div>`;

  try {
    const res = await BV.apiFetch("/api/v1/draft/review", {
      method: "POST",
      body: JSON.stringify({
        map: STATE.map,
        mode: STATE.mode,
        blue_picks: blue,
        red_picks: red,
        banned_brawlers: bans,
        blue_is_first_pick: STATE.isFirstPickTeam,
      }),
    });
    if (myReq !== draftModalReqId) return;
    if (res.ai_enabled && res.response) {
      const quotaNote = res.usage ? `<div class="muted-tag" style="margin-top:12px;">AI Quota: ${res.usage.remaining}/${res.usage.limit} left today</div>` : "";
      bodyEl.innerHTML = `${formatDraftReviewMarkdown(res.response)}${quotaNote}`;
    } else {
      bodyEl.innerHTML = `<div class="muted-tag">${BV.esc(res.message || "Could not generate AI Draft Review right now.")}</div>`;
    }
  } catch (err) {
    if (myReq !== draftModalReqId) return;
    if (err?.status === 401) {
      bodyEl.innerHTML = BV.renderAiAuthGate(
        "Sign in for Vault AI Draft Review",
        "Your session expired — sign in with Google to generate your 15-second pro draft breakdown."
      );
      return;
    }
    bodyEl.innerHTML = `<div class="muted-tag">${BV.esc(err.message || "Could not reach AI Draft Review.")}</div>`;
  }
}

function copyShareDraftLink(triggerBtn = null) {
  const btn = triggerBtn || document.getElementById("share-draft-btn");
  const params = new URLSearchParams();
  params.set("mode", STATE.mode);
  params.set("map", STATE.map);
  params.set("fp", STATE.isFirstPickTeam ? "1" : "0");
  const bans = STATE.bans.filter(Boolean);
  const blue = STATE.allyPicks.filter(Boolean);
  const red = STATE.enemyPicks.filter(Boolean);
  if (bans.length) params.set("bans", bans.join(","));
  if (blue.length) params.set("blue", blue.join(","));
  if (red.length) params.set("red", red.join(","));

  const shareUrl = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
  const done = () => {
    if (!btn) return;
    if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
    btn.textContent = "✓ Copied!";
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.textContent = btn.dataset.origLabel || "🔗 Share";
    }, 2000);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(shareUrl).then(done).catch(() => {
      window.prompt("Copy this draft link:", shareUrl);
    });
  } else {
    window.prompt("Copy this draft link:", shareUrl);
  }
}

function loadDraftCanvasImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 4000);
    img.onload = () => {
      clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = url;
  });
}

async function downloadDraftBoardPng(triggerBtn = null) {
  const btn = triggerBtn || document.getElementById("download-draft-png-btn");
  const prevLabel = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Rendering...";
  }
  try {
    const W = 1160;
    const H = 670;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const roundRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const drawClippedImage = (img, x, y, w, h, r, mode = "cover") => {
      ctx.save();
      roundRect(x, y, w, h, r);
      ctx.clip();
      const scale = mode === "contain"
        ? Math.min(w / img.width, h / img.height)
        : Math.max(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    };

    // Collect all same-origin portrait & map assets to preload in parallel (zero CORS taint!)
    const mapThumbUrl = BV.resolveMapUrl(STATE.map);
    const allNames = [...STATE.allyPicks, ...STATE.enemyPicks, ...STATE.bans].filter(Boolean);
    const uniqueNames = Array.from(new Set(allNames));
    const portraitMap = new Map();

    const [mapImg] = await Promise.all([
      loadDraftCanvasImage(mapThumbUrl),
      ...uniqueNames.map(async (nm) => {
        const b = getBrawlerByName(nm);
        const url = b?.id ? `/assets/brawlers/${b.id}.png` : "";
        const img = await loadDraftCanvasImage(url);
        if (img) portraitMap.set(nm, img);
      }),
    ]);

    // Dark matte obsidian background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#09090d");
    bg.addColorStop(1, "#12131c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Team corner glows (Blue left, Red right)
    const gBlue = ctx.createRadialGradient(240, 340, 20, 240, 340, 340);
    gBlue.addColorStop(0, "rgba(34, 184, 255, 0.13)");
    gBlue.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gBlue;
    ctx.fillRect(0, 0, W, H);

    const gRed = ctx.createRadialGradient(W - 240, 340, 20, W - 240, 340, 340);
    gRed.addColorStop(0, "rgba(255, 59, 107, 0.13)");
    gRed.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gRed;
    ctx.fillRect(0, 0, W, H);

    // Outer frame border
    roundRect(22, 22, W - 44, H - 44, 22);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Brand header
    ctx.fillStyle = "#ffc928";
    ctx.font = "800 17px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("★  BRAWLVAULT  •  RANKED DRAFT BOARD", 52, 60);

    ctx.fillStyle = "#7b849b";
    ctx.font = "600 15px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("brawlvault.online/drafting", W - 52, 60);
    ctx.textAlign = "left";

    // ==================== MAP & MODE HEADER BAR ====================
    const mhX = 52;
    const mhY = 78;
    const mhW = W - 104;
    const mhH = 82;
    roundRect(mhX, mhY, mhW, mhH, 16);
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    let titleX = mhX + 20;
    if (mapImg) {
      const tX = mhX + 14;
      const tY = mhY + 11;
      const tSz = 60;
      roundRect(tX, tY, tSz, tSz, 11);
      ctx.fillStyle = "#0b0d14";
      ctx.fill();
      drawClippedImage(mapImg, tX, tY, tSz, tSz, 11, "cover");
      roundRect(tX, tY, tSz, tSz, 11);
      ctx.strokeStyle = "rgba(255, 201, 40, 0.5)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      titleX = tX + tSz + 18;
    }

    const modeLabel = BV.formatMode(STATE.mode || "gemGrab").toUpperCase();
    const mapLabel = String(STATE.map || "Ranked Map").toUpperCase();
    const sampleCnt = Number(STATE.mapMatchCounts?.[STATE.map] || 0);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 28px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(mapLabel, titleX, mhY + 39, 580);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 14px 'Plus Jakarta Sans', system-ui, sans-serif";
    const subMeta = sampleCnt > 0
      ? `${modeLabel}  •  ${sampleCnt.toLocaleString()} PRO MATCHES ANALYZED`
      : `${modeLabel}  •  LIGHTGBM RANKED AI`;
    ctx.fillText(subMeta, titleX, mhY + 63, 580);

    // First Pick Pill (right side of map bar)
    const fpLabel = STATE.isFirstPickTeam ? "★ BLUE 1ST PICK" : "★ RED 1ST PICK";
    const fpW = 178;
    const fpH = 36;
    const fpX = mhX + mhW - fpW - 18;
    const fpY = mhY + 23;
    roundRect(fpX, fpY, fpW, fpH, 999);
    ctx.fillStyle = STATE.isFirstPickTeam ? "rgba(34, 184, 255, 0.16)" : "rgba(255, 59, 107, 0.16)";
    ctx.fill();
    ctx.strokeStyle = STATE.isFirstPickTeam ? "rgba(34, 184, 255, 0.65)" : "rgba(255, 59, 107, 0.65)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = STATE.isFirstPickTeam ? "#38bdf8" : "#fb7185";
    ctx.font = "800 13px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(fpLabel, fpX + fpW / 2, fpY + 23);
    ctx.textAlign = "left";

    // ==================== LIGHTGBM WIN PROBABILITY BAR ====================
    const wpX = 52;
    const wpY = 176;
    const wpW = W - 104;
    const bPct = Math.max(15, Math.min(85, Number(STATE.lastBlueWinProb ?? 50)));
    const rPct = Number((100 - bPct).toFixed(1));
    const totalPicked = STATE.allyPicks.filter(Boolean).length + STATE.enemyPicks.filter(Boolean).length;

    let verdictLabel = "EVEN DRAFT";
    let verdictCol = "#cbd5e1";
    if (totalPicked === 0) {
      verdictLabel = "DRAFT IN PROGRESS";
    } else if (bPct >= 56) {
      verdictLabel = `BLUE ADVANTAGE (+${(bPct - 50).toFixed(1)}%)`;
      verdictCol = "#38bdf8";
    } else if (rPct >= 56) {
      verdictLabel = `RED ADVANTAGE (+${(rPct - 50).toFixed(1)}%)`;
      verdictCol = "#fb7185";
    } else {
      verdictLabel = "CLOSE / SKILL MATCHUP";
      verdictCol = "#ffc928";
    }

    ctx.fillStyle = "#38bdf8";
    ctx.font = "800 18px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(`BLUE TEAM  ${bPct.toFixed(1)}%`, wpX, wpY + 18);

    ctx.fillStyle = verdictCol;
    ctx.font = "800 13px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`LIGHTGBM AI  •  ${verdictLabel}`, W / 2, wpY + 17);

    ctx.fillStyle = "#fb7185";
    ctx.font = "800 18px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(`${rPct.toFixed(1)}%  RED TEAM`, wpX + wpW, wpY + 18);
    ctx.textAlign = "left";

    // Bar track
    const barY = wpY + 30;
    const barH = 18;
    const blueBarW = Math.round((wpW * bPct) / 100);
    ctx.save();
    roundRect(wpX, barY, wpW, barH, 999);
    ctx.clip();

    const bGrad = ctx.createLinearGradient(wpX, barY, wpX + blueBarW, barY);
    bGrad.addColorStop(0, "#0284c7");
    bGrad.addColorStop(1, "#38bdf8");
    ctx.fillStyle = bGrad;
    ctx.fillRect(wpX, barY, blueBarW, barH);

    const rGrad = ctx.createLinearGradient(wpX + blueBarW, barY, wpX + wpW, barY);
    rGrad.addColorStop(0, "#fb7185");
    rGrad.addColorStop(1, "#e11d48");
    ctx.fillStyle = rGrad;
    ctx.fillRect(wpX + blueBarW, barY, wpW - blueBarW, barH);

    // Center white divider tick
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(wpX + blueBarW - 2, barY, 4, barH);
    ctx.restore();

    // ==================== 3V3 BLUE VS RED PICK COLUMNS ====================
    const colY = 244;
    const colW = 468;
    const slotH = 82;
    const slotGap = 12;
    const blueSnakeOrder = STATE.isFirstPickTeam ? [1, 4, 5] : [2, 3, 6];
    const redSnakeOrder = STATE.isFirstPickTeam ? [2, 3, 6] : [1, 4, 5];

    const drawTeamSlot = (x, y, w, h, pickName, snakeNum, side) => {
      const isBlue = side === "blue";
      const accent = isBlue ? "#38bdf8" : "#fb7185";
      const softBg = isBlue ? "rgba(34, 184, 255, 0.08)" : "rgba(255, 59, 107, 0.08)";
      const borderCol = pickName
        ? isBlue
          ? "rgba(56, 189, 248, 0.52)"
          : "rgba(251, 113, 133, 0.52)"
        : "rgba(255, 255, 255, 0.1)";

      roundRect(x, y, w, h, 14);
      ctx.fillStyle = pickName ? softBg : "rgba(255,255,255,0.025)";
      ctx.fill();
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = pickName ? 2 : 1.2;
      ctx.stroke();

      // Pick number pill
      const badgeX = isBlue ? x + 14 : x + w - 74;
      const badgeY = y + 27;
      roundRect(badgeX, badgeY, 60, 28, 8);
      ctx.fillStyle = isBlue ? "rgba(56, 189, 248, 0.16)" : "rgba(251, 113, 133, 0.16)";
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.font = "800 12px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`PICK #${snakeNum}`, badgeX + 30, badgeY + 18);
      ctx.textAlign = "left";

      // Portrait frame
      const pSz = 62;
      const pX = isBlue ? x + 86 : x + w - 86 - pSz;
      const pY = y + 10;
      roundRect(pX, pY, pSz, pSz, 12);
      ctx.fillStyle = "#0b0d14";
      ctx.fill();
      const img = pickName ? portraitMap.get(pickName) : null;
      if (img) {
        drawClippedImage(img, pX, pY, pSz, pSz, 12, "contain");
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.2)";
        ctx.font = "800 22px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(pickName ? "★" : "?", pX + pSz / 2, pY + 39);
        ctx.textAlign = "left";
      }
      roundRect(pX, pY, pSz, pSz, 12);
      ctx.strokeStyle = pickName ? accent : "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Brawler name & class + Ranked lane role
      const info = pickName ? getBrawlerByName(pickName) : null;
      const laneTag = pickName && typeof BV.getBrawlerLaneRole === "function"
        ? BV.getBrawlerLaneRole(pickName, info?.class_name).fullLabel.toUpperCase()
        : "";
      const subText = pickName
        ? [info?.class_name ? info.class_name.toUpperCase() : "", laneTag].filter(Boolean).join(" • ") || "RANKED PICK"
        : "AWAITING PICK";
      const txtMaxW = w - 180;
      if (isBlue) {
        const tx = pX + pSz + 16;
        ctx.textAlign = "left";
        ctx.fillStyle = pickName ? "#f8fafc" : "#64748b";
        ctx.font = pickName ? "800 22px 'Plus Jakarta Sans', system-ui, sans-serif" : "700 18px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillText(pickName || "OPEN SLOT", tx, y + 39, txtMaxW);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "700 12px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillText(subText, tx, y + 61, txtMaxW);
      } else {
        const tx = pX - 16;
        ctx.textAlign = "right";
        ctx.fillStyle = pickName ? "#f8fafc" : "#64748b";
        ctx.font = pickName ? "800 22px 'Plus Jakarta Sans', system-ui, sans-serif" : "700 18px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillText(pickName || "OPEN SLOT", tx, y + 39, txtMaxW);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "700 12px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillText(subText, tx, y + 61, txtMaxW);
        ctx.textAlign = "left";
      }
    };

    for (let i = 0; i < 3; i++) {
      const sy = colY + i * (slotH + slotGap);
      drawTeamSlot(52, sy, colW, slotH, STATE.allyPicks[i], blueSnakeOrder[i], "blue");
      drawTeamSlot(W - 52 - colW, sy, colW, slotH, STATE.enemyPicks[i], redSnakeOrder[i], "red");
    }

    // Center VS Medallion
    const vsX = W / 2;
    const vsY = colY + (slotH * 3 + slotGap * 2) / 2;
    ctx.beginPath();
    ctx.arc(vsX, vsY, 38, 0, Math.PI * 2);
    ctx.fillStyle = "#121522";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 201, 40, 0.55)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = "#ffc928";
    ctx.font = "800 26px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("VS", vsX, vsY + 9);
    ctx.textAlign = "left";

    // ==================== BANS STRIP ====================
    const banY = 532;
    const banH = 92;
    roundRect(52, banY, W - 104, banH, 16);
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#fb7185";
    ctx.font = "800 12px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("🚫  BANNED BRAWLERS", 72, banY + 25);

    const activeBans = STATE.bans.filter(Boolean);
    if (!activeBans.length) {
      ctx.fillStyle = "#64748b";
      ctx.font = "700 15px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText("No bans locked on this board", 72, banY + 60);
    } else {
      const chipW = 162;
      const chipH = 44;
      const chipGap = 10;
      activeBans.slice(0, 6).forEach((bn, idx) => {
        const cx = 72 + idx * (chipW + chipGap);
        const cy = banY + 36;
        roundRect(cx, cy, chipW, chipH, 10);
        ctx.fillStyle = "rgba(251, 113, 133, 0.08)";
        ctx.fill();
        ctx.strokeStyle = "rgba(251, 113, 133, 0.35)";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        const img = portraitMap.get(bn);
        if (img) {
          ctx.save();
          ctx.globalAlpha = 0.72;
          drawClippedImage(img, cx + 6, cy + 5, 34, 34, 8, "contain");
          ctx.restore();
          // Red diagonal slash over banned portrait
          ctx.strokeStyle = "#fb7185";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx + 8, cy + 37);
          ctx.lineTo(cx + 38, cy + 7);
          ctx.stroke();
        }
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "700 13px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.fillText(bn, cx + 46, cy + 27, chipW - 54);
      });
    }

    const link = document.createElement("a");
    const safeMap = String(STATE.map || "ranked").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
    link.download = `BrawlVault_Draft_${safeMap}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel || "⬇ Board PNG";
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const reviewBtn = document.getElementById("ai-draft-review-btn");
  if (reviewBtn) reviewBtn.addEventListener("click", openAiDraftReview);

  const shareBtn = document.getElementById("share-draft-btn");
  if (shareBtn) shareBtn.addEventListener("click", () => copyShareDraftLink(shareBtn));

  const pngBtn = document.getElementById("download-draft-png-btn");
  if (pngBtn) pngBtn.addEventListener("click", () => downloadDraftBoardPng(pngBtn));

  const undoBtn = document.getElementById("undo-draft-btn");
  if (undoBtn) undoBtn.addEventListener("click", () => undoLastDraftAction());

  const mapThumbBtn = document.getElementById("draft-map-preview-btn");
  if (mapThumbBtn) mapThumbBtn.addEventListener("click", openMapZoomModal);

  const mapStratBtn = document.getElementById("draft-map-strategy-btn");
  if (mapStratBtn) {
    mapStratBtn.addEventListener("click", () => BV.openMapStrategyModal?.(STATE.map, STATE.mode));
  }

  const reviewModal = document.getElementById("draft-review-modal");
  const reviewClose = document.getElementById("draft-review-close");
  if (reviewClose && reviewModal) {
    reviewClose.addEventListener("click", () => reviewModal.classList.add("hidden"));
    reviewModal.addEventListener("click", (e) => {
      if (e.target === reviewModal) reviewModal.classList.add("hidden");
    });
  }

  document.getElementById("mode-select").addEventListener("change", (e) => {
    STATE.mode = e.target.value;
    populateMapsForMode();
    persistDraftAutoSave();
    requestRecommendations();
  });

  document.getElementById("map-select").addEventListener("change", (e) => {
    STATE.map = e.target.value;
    updateDraftMapPreview();
    persistDraftAutoSave();
    requestRecommendations();
  });

  const tbSel = document.getElementById("target-ban-select");
  if (tbSel) {
    tbSel.addEventListener("change", (e) => {
      STATE.targetBanBrawler = e.target.value || "";
      fetchTargetBans();
    });
  }
  const tbClr = document.getElementById("target-ban-clear");
  if (tbClr) {
    tbClr.addEventListener("click", () => {
      STATE.targetBanBrawler = "";
      if (tbSel) tbSel.value = "";
      fetchTargetBans();
    });
  }

  document.getElementById("first-pick-toggle").addEventListener("click", () => {
    pushUndoSnapshot();
    STATE.isFirstPickTeam = !STATE.isFirstPickTeam;
    syncFirstPickButtonUI();
    STATE.activeSnakeSlot = findNextEmptySnakeSlot(1);
    renderAll();
    requestRecommendations();
  });

  document.getElementById("reset-draft-btn").addEventListener("click", () => {
    const hadAny =
      STATE.bans.some(Boolean) ||
      STATE.allyPicks.some(Boolean) ||
      STATE.enemyPicks.some(Boolean);
    if (hadAny) pushUndoSnapshot();
    STATE.bans = [null, null, null, null, null, null];
    STATE.allyPicks = [null, null, null];
    STATE.enemyPicks = [null, null, null];
    STATE.lastBlueWinProb = 50.0;
    STATE.activeSnakeSlot = 1;
    STATE.assignMode = "auto";
    clearDraftAutoSave();
    syncAssignModeTabs();
    renderAll();
    requestRecommendations();
  });

  const draftTagInput = document.getElementById("draft-player-tag");
  if (draftTagInput && typeof BV.attachPlayerTagAutocomplete === "function") {
    BV.attachPlayerTagAutocomplete(draftTagInput, {
      onSelect: (tag) => loadPlayerForDraft(tag, true),
    });
  }

  document.getElementById("draft-tag-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadPlayerForDraft(document.getElementById("draft-player-tag").value, true);
  });

  document.getElementById("draft-clear-tag-btn").addEventListener("click", () => {
    BV.setSavedTag("");
    document.getElementById("draft-player-tag").value = "";
    applyPlayerProfile(null);
    renderBrawlerGrid();
    requestRecommendations();
  });

  document.getElementById("lv11-only-toggle").addEventListener("click", () => {
    STATE.lv11Only = !STATE.lv11Only;
    syncLv11ToggleUI();
    requestRecommendations();
  });

  const searchInput = document.getElementById("brawler-search");
  const clearBtn = document.getElementById("clear-search-btn");
  searchInput.addEventListener("input", (e) => {
    STATE.searchQuery = e.target.value;
    clearBtn.classList.toggle("hidden", !STATE.searchQuery);
    renderBrawlerGrid();
  });

  clearBtn.addEventListener("click", () => {
    STATE.searchQuery = "";
    searchInput.value = "";
    clearBtn.classList.add("hidden");
    renderBrawlerGrid();
    searchInput.focus();
  });

  // Fast Ranked Drafting Keyboard Shortcuts (Ctrl/Cmd+Z = Undo, / = Search, Esc = Close/Clear)
  document.addEventListener("keydown", (e) => {
    const activeEl = document.activeElement;
    const isTyping =
      activeEl &&
      (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT" || activeEl.isContentEditable);

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      if (!isTyping && DRAFT_UNDO_STACK.length > 0) {
        e.preventDefault();
        undoLastDraftAction();
      }
      return;
    }

    if (e.key === "/" && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setMobileView("roster");
      searchInput.focus();
      searchInput.select();
      return;
    }

    if (e.key === "Escape") {
      const zoomModal = document.getElementById("map-zoom-modal");
      if (zoomModal && !zoomModal.classList.contains("hidden")) {
        zoomModal.classList.add("hidden");
        return;
      }
      if (reviewModal && !reviewModal.classList.contains("hidden")) {
        reviewModal.classList.add("hidden");
        return;
      }
      if (activeEl === searchInput || STATE.searchQuery) {
        STATE.searchQuery = "";
        searchInput.value = "";
        clearBtn.classList.add("hidden");
        renderBrawlerGrid();
        searchInput.blur();
      }
    }
  });

  document.querySelectorAll(".mode-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      STATE.assignMode = btn.dataset.target;
      syncAssignModeTabs();
      renderAssignHint();
    });
  });

  document.querySelectorAll("[data-dlane]").forEach((btn) => {
    btn.addEventListener("click", () => {
      STATE.laneFilter = btn.dataset.dlane || "all";
      document.querySelectorAll("[data-dlane]").forEach((b) => b.classList.toggle("active", b === btn));
      renderBrawlerGrid();
    });
  });

  document.querySelectorAll(".mobile-tab").forEach((btn) => {
    btn.addEventListener("click", () => setMobileView(btn.dataset.view));
  });

  document.getElementById("draft-demo-pro-btn")?.addEventListener("click", () => {
    const demoTag = BV.DEMO_PRO_TAG || "#9PJC0YYJ0";
    document.getElementById("draft-player-tag").value = demoTag;
    loadPlayerForDraft(demoTag, false, false);
  });

  // Squad Mode (3-Player Team Draft Sync) controls
  document.getElementById("draft-squad-toggle-btn")?.addEventListener("click", () => {
    STATE.squadDrawerOpen = !STATE.squadDrawerOpen;
    renderSquadDrawerUI();
    rebuildSquadPool();
    if (STATE.squadDrawerOpen && !STATE.squadFriends.length) {
      fetchSquadFriendsList();
    }
  });

  [1, 2].forEach((slotIdx) => {
    const num = slotIdx + 1;
    const form = document.getElementById(`squad-form-${num}`);
    const inp = document.getElementById(`squad-tag-${num}`);
    const clearBtn = document.getElementById(`squad-slot-${num}-clear`);
    if (inp && typeof BV.attachPlayerTagAutocomplete === "function") {
      BV.attachPlayerTagAutocomplete(inp, {
        onConfirm: (tag) => loadSquadTeammate(slotIdx, tag),
      });
    }
    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (inp) loadSquadTeammate(slotIdx, inp.value);
    });
    clearBtn?.addEventListener("click", () => clearSquadTeammate(slotIdx));
  });

  document.getElementById("draft-squad-clear-all")?.addEventListener("click", () => {
    STATE.squadProfiles[1] = null;
    STATE.squadProfiles[2] = null;
    const i2 = document.getElementById("squad-tag-2");
    const i3 = document.getElementById("squad-tag-3");
    if (i2) i2.value = "";
    if (i3) i3.value = "";
    saveSquadTeammateTags();
    rebuildSquadPool();
    renderBrawlerGrid();
    if (STATE.brawlers.length) requestRecommendations();
  });

  const savedSquadTags = loadSavedSquadTags();
  if (savedSquadTags[0]) loadSquadTeammate(1, savedSquadTags[0]);
  if (savedSquadTags[1]) loadSquadTeammate(2, savedSquadTags[1]);
  fetchSquadFriendsList();

  const savedTag = BV.getSavedTag();
  const urlParams = new URLSearchParams(window.location.search);
  const isDemoMode = urlParams.get("demo") === "1";

  if (savedTag) {
    document.getElementById("draft-player-tag").value = savedTag;
    loadPlayerForDraft(savedTag, false, false);
  } else if (isDemoMode) {
    const demoTag = BV.DEMO_PRO_TAG || "#9PJC0YYJ0";
    document.getElementById("draft-player-tag").value = demoTag;
    loadPlayerForDraft(demoTag, false, false);
  }

  BV.onAuthChange(() => {
    fetchSquadFriendsList();
    const synced = BV.getSavedTag();
    if (synced && (!STATE.squadProfiles[0] || BV.normalizeTag(STATE.squadProfiles[0].tag) !== synced)) {
      document.getElementById("draft-player-tag").value = synced;
      loadPlayerForDraft(synced, false, false);
    } else if (!synced && STATE.squadProfiles[0]) {
      document.getElementById("draft-player-tag").value = "";
      applyPlayerProfile(null);
      renderBrawlerGrid();
      if (STATE.brawlers.length) requestRecommendations();
    }
  });

  loadMetadata();
});
