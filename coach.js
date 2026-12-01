// ============================================================================
// BrawlVault AI Coach Hub (AI Chat + Goal Roadmap + Action Plan + Upgrade Guide)
// ============================================================================

function loadSavedUpgradeBudget() {
  try {
    const raw = localStorage.getItem("bv_upgrade_budget_v1");
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      coins: parsed.coins === "" || parsed.coins == null ? "" : String(Math.max(0, Number(parsed.coins) || 0)),
      pp: parsed.pp === "" || parsed.pp == null ? "" : String(Math.max(0, Number(parsed.pp) || 0)),
    };
  } catch {
    return { coins: "", pp: "" };
  }
}

function saveUpgradeBudget(coins, pp) {
  try {
    localStorage.setItem("bv_upgrade_budget_v1", JSON.stringify({ coins, pp }));
  } catch {
    // ignore storage errors
  }
}

const _initBudget = loadSavedUpgradeBudget();

const COACH_STATE = {
  type: "player",
  tag: "",
  subTab: "chat",
  upgradeFilter: "unlocked",
  upgradeSearch: "",
  upgradeSort: "priority",
  upgradeMode: "all",
  upgradeModeCache: {},
  upgradeModeLoading: false,
  budgetCoins: _initBudget.coins,
  budgetPp: _initBudget.pp,
  affordableOnly: false,
  profile: null,
  upgradeData: null,
  messages: [],
  activeChatId: null,
  usage: null,
};

// ==================== PERSISTENT AI CHAT HISTORY ====================
function getChatStorageKey() {
  const uid = BV.getAuthUser()?.id || "anon";
  return `bv_coach_chats_v1_${uid}`;
}

function getSeenAccountKey() {
  const uid = BV.getAuthUser()?.id || "anon";
  return `bv_coach_seen_acct_v1_${uid}`;
}

function hasEverChattedTarget() {
  try {
    return localStorage.getItem(getSeenAccountKey()) === "1" || loadAllChats().length > 0;
  } catch {
    return false;
  }
}

function markChattedTarget() {
  try {
    localStorage.setItem(getSeenAccountKey(), "1");
  } catch {
    // ignore storage errors
  }
}

function loadAllChats() {
  try {
    const raw = localStorage.getItem(getChatStorageKey());
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAllChats(chats, skipCloud = false) {
  const trimmed = (chats || []).slice(0, 25);
  try {
    localStorage.setItem(getChatStorageKey(), JSON.stringify(trimmed));
  } catch {
    // ignore quota errors
  }
  if (!skipCloud && BV.getAuthUser()) {
    BV.apiFetch("/api/v1/coach/history", {
      method: "POST",
      body: JSON.stringify({ chats: trimmed }),
    }).catch(() => {});
  }
}

let _cloudChatsSyncedUid = null;
async function syncChatsFromCloud() {
  const user = BV.getAuthUser();
  if (!user) {
    _cloudChatsSyncedUid = null;
    return;
  }
  if (_cloudChatsSyncedUid === user.id) return;
  try {
    const res = await BV.apiFetch("/api/v1/coach/history");
    _cloudChatsSyncedUid = user.id;
    const remote = Array.isArray(res?.chats) ? res.chats : [];
    const local = loadAllChats();
    if (!remote.length && !local.length) return;

    const remoteIds = new Set(remote.map((c) => c && c.id).filter(Boolean));
    const byId = new Map();
    for (const c of [...remote, ...local]) {
      if (!c || !c.id) continue;
      const prev = byId.get(c.id);
      if (!prev || (c.updatedAt || 0) > (prev.updatedAt || 0)) {
        byId.set(c.id, c);
      }
    }
    const merged = Array.from(byId.values())
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 25);

    const hasLocalOnlyOrNewer = local.some((c) => {
      if (!c || !c.id) return false;
      if (!remoteIds.has(c.id)) return true;
      const rem = remote.find((r) => r && r.id === c.id);
      return rem && (c.updatedAt || 0) > (rem.updatedAt || 0);
    });
    saveAllChats(merged, !hasLocalOnlyOrNewer);
    if (COACH_STATE.profile && !COACH_STATE.messages.length) {
      const targetChats = getChatsForTarget(COACH_STATE.type, COACH_STATE.profile.tag);
      if (targetChats.length) {
        COACH_STATE.activeChatId = targetChats[0].id;
        COACH_STATE.messages = targetChats[0].messages.map((m) => ({ ...m, loading: false }));
        renderCoachFeed();
      }
    }
    renderChatHistoryBar();
  } catch {
    // allow retry on next auth change or load
    _cloudChatsSyncedUid = null;
  }
}

function getChatsForTarget(type = "", rawTag = "") {
  const norm = rawTag ? BV.normalizeTag(rawTag) : "";
  return loadAllChats()
    .filter((c) => {
      if (!Array.isArray(c.messages) || c.messages.length === 0) return false;
      if (type && c.type && c.type !== type) return false;
      if (norm && c.tag && BV.normalizeTag(c.tag) !== norm) return false;
      return true;
    })
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function persistActiveChat(questionHint = "") {
  if (!COACH_STATE.profile) return;
  const cleanMsgs = COACH_STATE.messages
    .filter((m) => !m.loading && (m.text || m.error))
    .slice(0, 20)
    .map((m) => ({
      title: m.title,
      text: m.text || "",
      error: m.error || "",
      ts: m.ts || Date.now(),
    }));
  if (!cleanMsgs.length) return;

  const chats = loadAllChats();
  const now = Date.now();
  const normTag = BV.normalizeTag(COACH_STATE.profile.tag);
  markChattedTarget(COACH_STATE.type, normTag);

  let chat = COACH_STATE.activeChatId ? chats.find((c) => c.id === COACH_STATE.activeChatId) : null;
  if (!chat) {
    const rawTitle = (questionHint || "").trim() || "Full Breakdown";
    const shortTitle = rawTitle.length > 34 ? `${rawTitle.slice(0, 34)}…` : rawTitle;
    chat = {
      id: `chat_${now}_${Math.random().toString(36).slice(2, 6)}`,
      type: COACH_STATE.type,
      tag: normTag,
      name: COACH_STATE.profile.name || normTag,
      title: shortTitle,
      createdAt: now,
      updatedAt: now,
      messages: cleanMsgs,
    };
    chats.unshift(chat);
    COACH_STATE.activeChatId = chat.id;
  } else {
    chat.messages = cleanMsgs;
    chat.updatedAt = now;
    chat.name = COACH_STATE.profile.name || chat.name;
  }

  chats.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  saveAllChats(chats);
  renderChatHistoryBar();
}

function formatRelTime(ts) {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function startNewChat() {
  COACH_STATE.activeChatId = null;
  COACH_STATE.messages = [];
  const input = document.getElementById("coach-question-input");
  if (input) {
    input.value = "";
    input.focus();
  }
  const badge = document.getElementById("coach-status-badge");
  if (badge) badge.textContent = "NEW CHAT";
  renderChatHistoryBar();
  renderCoachFeed();
}

function openChatSession(chatId) {
  const chats = loadAllChats();
  const found = chats.find((c) => c.id === chatId);
  if (!found) return;
  COACH_STATE.activeChatId = found.id;
  COACH_STATE.messages = (found.messages || []).map((m) => ({ ...m, loading: false }));
  const badge = document.getElementById("coach-status-badge");
  if (badge) badge.textContent = "HISTORY";
  renderChatHistoryBar();
  renderCoachFeed();
}

function deleteChatSession(chatId) {
  const chats = loadAllChats().filter((c) => c.id !== chatId);
  saveAllChats(chats);
  if (COACH_STATE.activeChatId === chatId) {
    const remaining = COACH_STATE.profile ? getChatsForTarget(COACH_STATE.type, COACH_STATE.profile.tag) : [];
    if (remaining.length) {
      openChatSession(remaining[0].id);
    } else {
      startNewChat();
    }
  } else {
    renderChatHistoryBar();
  }
}

function exportActiveCoachNotes() {
  const msgs = (COACH_STATE.messages || []).filter((m) => !m.loading && m.text);
  if (!msgs.length) return;
  const who = COACH_STATE.profile?.name || COACH_STATE.tag || "Player";
  const tag = COACH_STATE.profile?.tag || COACH_STATE.tag || "";
  const lines = [
    `BrawlVault — Vault AI Coaching Notes`,
    `Target: ${who} (${tag})`,
    `Exported: ${new Date().toLocaleString()}`,
    `${"=".repeat(52)}`,
    "",
  ];
  [...msgs].reverse().forEach((m, idx) => {
    lines.push(`[${idx + 1}] ${m.title || "Coaching Breakdown"}`);
    lines.push("-".repeat(40));
    lines.push(String(m.text || "").trim());
    lines.push("");
  });
  const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safe = String(who).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24);
  a.href = url;
  a.download = `BrawlVault_Coach_${safe}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function clearAllCoachChats() {
  const chats = loadAllChats();
  if (!chats.length) return;
  if (!window.confirm(`Clear all ${chats.length} saved Vault AI chat session${chats.length === 1 ? "" : "s"}?`)) return;
  saveAllChats([]);
  startNewChat();
}

function renderChatHistoryBar() {
  const bar = document.getElementById("coach-history-bar");
  if (!bar) return;
  const chats = getChatsForTarget();
  const hasExportable = (COACH_STATE.messages || []).some((m) => !m.loading && m.text);
  if (!chats.length && !hasExportable) {
    bar.innerHTML = "";
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = `
    <span class="coach-history-lbl">Saved Chats:</span>
    <div class="coach-history-list">
      ${chats
        .slice(0, 10)
        .map((c) => {
          const active = c.id === COACH_STATE.activeChatId;
          const who = c.name ? `${c.name} • ` : "";
          return `
            <div class="coach-history-chip ${active ? "active" : ""}">
              <button type="button" class="coach-history-open" data-chat-id="${BV.esc(c.id)}" title="${BV.esc(who + c.title)}">
                <span class="coach-h-title">${BV.esc(c.title)}</span>
                <span class="coach-h-meta">${BV.esc(c.name || "")}${c.name ? " • " : ""}${c.messages.length} • ${BV.esc(formatRelTime(c.updatedAt))}</span>
              </button>
              <button type="button" class="coach-history-del" data-del-chat="${BV.esc(c.id)}" aria-label="Delete chat" title="Delete chat">×</button>
            </div>
          `;
        })
        .join("")}
    </div>
    <div class="coach-history-actions">
      ${hasExportable ? `<button type="button" id="coach-export-notes-btn" class="btn btn-ghost btn-sm" title="Download this coaching session as a text file">⬇ Export</button>` : ""}
      ${chats.length ? `<button type="button" id="coach-clear-all-btn" class="btn btn-ghost btn-sm" title="Clear all saved chat history">🗑 Clear</button>` : ""}
    </div>
  `;

  bar.querySelectorAll(".coach-history-open").forEach((btn) => {
    btn.addEventListener("click", () => openChatSession(btn.dataset.chatId));
  });
  bar.querySelectorAll(".coach-history-del").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteChatSession(btn.dataset.delChat);
    });
  });
  document.getElementById("coach-export-notes-btn")?.addEventListener("click", exportActiveCoachNotes);
  document.getElementById("coach-clear-all-btn")?.addEventListener("click", clearAllCoachChats);
}

function updateCoachQuotaBadge() {
  const el = document.getElementById("coach-quota-badge");
  if (!el) return;
  const u = COACH_STATE.usage;
  if (!u || typeof u.remaining !== "number") {
    el.textContent = "";
    el.classList.add("hidden");
    return;
  }
  el.classList.remove("hidden");
  el.textContent = `${u.remaining}/${u.limit} left today`;
  el.style.color = u.remaining === 0 ? "var(--red)" : u.remaining <= 5 ? "var(--gold)" : "var(--text-muted)";
}

async function refreshCoachUsage() {
  try {
    const res = await BV.fetchAiUsage();
    if (res && res.coach) {
      COACH_STATE.usage = res.coach;
      updateCoachQuotaBadge();
    }
  } catch {
    // ignore
  }
}

const STEP_COST = {
  1: [20, 20], 2: [30, 35], 3: [50, 75], 4: [80, 140], 5: [130, 290],
  6: [210, 480], 7: [340, 800], 8: [550, 1250], 9: [890, 1875], 10: [1440, 2800],
};

function calcCostTo11(power) {
  let pp = 0, coins = 0;
  for (let l = Math.max(1, power); l < 11; l++) {
    pp += STEP_COST[l][0];
    coins += STEP_COST[l][1];
  }
  return { pp, coins };
}

function formatCoachMarkdown(raw) {
  const safe = BV.esc(String(raw || "").trim());
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;

  const unescBasic = (str) =>
    str
      .replace(/&amp;/g, "&")
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");

  const inlineFmt = (s) => {
    const placeholders = [];
    // Extract markdown links first into safe tokens so bold/italic/code never corrupt href attributes
    const withTokens = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, rawUrl) => {
      const url = rawUrl.replace(/&amp;/g, "&");
      const isYt = /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(url);
      const isLocal = /^\/(?!\/)[a-zA-Z0-9_\-\/?=&%#.]*$/.test(url);
      let rendered = label;
      if (isYt) {
        const isSearchOrChannel = /youtube\.com\/(results\?search_query=|@|c\/|channel\/)/i.test(url);
        const cleanLabel = unescBasic(label).replace(/[*_`]/g, "").trim();
        const finalUrl = isSearchOrChannel
          ? url
          : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${cleanLabel} Brawl Stars`)}`;
        rendered = `<a href="${finalUrl}" target="_blank" rel="noopener noreferrer" class="coach-link-yt">▶ ${label}</a>`;
      } else if (isLocal) {
        rendered = `<a href="${url}" class="coach-link-site">↗ ${label}</a>`;
      }
      const key = `\u0000LNK${placeholders.length}\u0000`;
      placeholders.push(rendered);
      return key;
    });

    const formatted = withTokens
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");

    return formatted.replace(/\u0000LNK(\d+)\u0000/g, (_m, idx) => placeholders[Number(idx)] || "");
  };

  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      if (inList) { out.push("</ul>"); inList = false; }
      continue;
    }
    if (/^#{1,4}\s+/.test(t)) {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push(`<h4 class="ai-coach-h">${inlineFmt(t.replace(/^#{1,4}\s+/, ""))}</h4>`);
    } else if (/^[-*•]\s+/.test(t) || /^\d+\.\s+/.test(t)) {
      if (!inList) { out.push('<ul class="ai-coach-ul">'); inList = true; }
      out.push(`<li>${inlineFmt(t.replace(/^([-*•]|\d+\.)\s+/, ""))}</li>`);
    } else {
      if (inList) { out.push("</ul>"); inList = false; }
      out.push(`<p class="ai-coach-p">${inlineFmt(t)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

function setCoachType(type) {
  COACH_STATE.type = type;
  document.querySelectorAll("[data-ctype]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.ctype === type);
  });
  const input = document.getElementById("coach-tag-input");
  input.placeholder = type === "club" ? "Enter Clan Tag (e.g. #2PP)" : "Enter Player Tag (e.g. #2PP)";
}

// ==================== GOAL ROADMAP ====================
function renderGoalRoadmap(p) {
  const trophies = p.trophies || 0;
  const p11 = p.power11_count || 0;
  const v3 = p.victories_3v3 || 0;
  const sd = (p.solo_victories || 0) + (p.duo_victories || 0);
  const share3v3 = Math.round((v3 / Math.max(1, v3 + sd)) * 100);
  const maxTier = p.max_tier_brawlers || 0;
  const bs = p.battle_stats || {};
  const wr = bs.win_rate ?? 0;
  const spRate = bs.star_player_rate ?? 0;
  const brawlers = p.brawlers || [];

  const stages = [
    {
      num: 1,
      name: "Stage 1: Competitive Foundation",
      tag: "25K • 12 LV11",
      goals: [
        { label: "Reach 25,000 🏆 Trophies", cur: trophies, done: trophies >= 25000, fmt: (v) => `${v.toLocaleString()} / 25,000` },
        { label: "Max 12 Level 11 Brawlers", cur: p11, done: p11 >= 12, fmt: (v) => `${v} / 12` },
        { label: "Hit 1,500 3v3 Victories", cur: v3, done: v3 >= 1500, fmt: (v) => `${v.toLocaleString()} / 1,500` },
        { label: "55%+ Wins from 3v3", cur: share3v3, done: share3v3 >= 55, fmt: (v) => `${v}% / 55%` },
      ],
    },
    {
      num: 2,
      name: "Stage 2: 50K Trophy Milestone",
      tag: "50K • 35 LV11",
      goals: [
        { label: "Cross 50,000 🏆 Milestone", cur: trophies, done: trophies >= 50000, fmt: (v) => `${v.toLocaleString()} / 50,000` },
        { label: "Max 35 Level 11 Brawlers", cur: p11, done: p11 >= 35, fmt: (v) => `${v} / 35` },
        { label: "Hit 5,000 3v3 Victories", cur: v3, done: v3 >= 5000, fmt: (v) => `${v.toLocaleString()} / 5,000` },
        { label: "Push 10 Brawlers to 1,000+ 🏆", cur: maxTier, done: maxTier >= 10, fmt: (v) => `${v} / 10` },
      ],
    },
    {
      num: 3,
      name: "Stage 3: Competitive Legendary Tier",
      tag: "75K • 55 LV11",
      goals: [
        { label: "Reach 75,000 🏆 Competitive Mark", cur: trophies, done: trophies >= 75000, fmt: (v) => `${v.toLocaleString()} / 75,000` },
        { label: "Max 55 Level 11 Brawlers", cur: p11, done: p11 >= 55, fmt: (v) => `${v} / 55` },
        { label: "Hit 10,000 3v3 Victories", cur: v3, done: v3 >= 10000, fmt: (v) => `${v.toLocaleString()} / 10,000` },
        { label: "Push 25 Brawlers to 1,000+ 🏆", cur: maxTier, done: maxTier >= 25, fmt: (v) => `${v} / 25` },
      ],
    },
    {
      num: 4,
      name: "Stage 4: Masters / Esports Ceiling",
      tag: "100K • 65 LV11",
      goals: [
        { label: "Reach 100,000 🏆 Trophies", cur: trophies, done: trophies >= 100000, fmt: (v) => `${v.toLocaleString()} / 100,000` },
        { label: "Max 65+ Level 11 Brawlers", cur: p11, done: p11 >= 65, fmt: (v) => `${v} / 65` },
        { label: "Hit 15,000 3v3 Victories", cur: v3, done: v3 >= 15000, fmt: (v) => `${v.toLocaleString()} / 15,000` },
        { label: "45+ at 1k+ & 25%+ Star Player", cur: maxTier, done: maxTier >= 45 && spRate >= 25, fmt: (v) => `${v}/45 • ${spRate}% SP` },
      ],
    },
  ];

  let currentIdx = stages.findIndex((st) => st.goals.some((g) => !g.done));
  if (currentIdx === -1) currentIdx = stages.length - 1;

  const nearMax = brawlers.filter((b) => b.power === 10 || b.power === 9).sort((a, b) => b.power - a.power || b.trophies - a.trophies);
  const near1k = brawlers.filter((b) => b.trophies >= 750 && b.trophies < 1000).sort((a, b) => b.trophies - a.trophies);
  const easyFarm = brawlers.filter((b) => b.trophies < 600).sort((a, b) => (b.power >= 9 ? 1 : 0) - (a.power >= 9 ? 1 : 0) || a.trophies - b.trophies);
  const metaTopRecs = (COACH_STATE.upgradeData?.recommendations || []).filter((r) => r.unlocked);

  const weekly = [];
  if (metaTopRecs.length) {
    const top = metaTopRecs[0];
    const spNote = top.build?.star_power ? ` • Pro SP: ${BV.esc(top.build.star_power)}` : "";
    weekly.push(
      `<strong>#1 Upgrade Priority (Synced with Upgrade Guide):</strong> Max <strong>${BV.esc(top.name)}</strong> (${BV.esc(top.tier)}-tier, Lv ${top.current_power} → 11: ${top.coins_needed.toLocaleString()} Coins / ${top.pp_needed.toLocaleString()} PP${spNote}).`
    );
  } else if (nearMax.length) {
    const pick = nearMax[0];
    const c = calcCostTo11(pick.power);
    weekly.push(`<strong>Upgrade Priority:</strong> Finish <strong>${BV.esc(pick.name)}</strong> (Lv ${pick.power} → 11: ${c.coins.toLocaleString()} Coins / ${c.pp.toLocaleString()} PP).`);
  } else {
    weekly.push(`<strong>Upgrade Priority:</strong> Check the <strong>Upgrade Guide</strong> tab here and max your #1 S-tier brawler.`);
  }
  if (near1k.length) {
    const pick = near1k[0];
    weekly.push(`<strong>1,000 🏆 Push Target:</strong> Push <strong>${BV.esc(pick.name)}</strong> (${pick.trophies.toLocaleString()} → 1,000 🏆, ${1000 - pick.trophies} away).`);
  } else if (easyFarm.length) {
    weekly.push(`<strong>Fastest Trophy Gain:</strong> Farm ${easyFarm.slice(0, 3).map((b) => `${BV.esc(b.name)} (${b.trophies} 🏆)`).join(", ")} up to 600 🏆 in 3v3.`);
  }
  if (share3v3 < 55) {
    weekly.push(`<strong>Fix 3v3 Share:</strong> Queue 3v3 modes instead of Showdown to lift 3v3 ratio from ${share3v3}% → 55%+.`);
  } else if (wr < 55) {
    weekly.push(`<strong>Stabilize Form:</strong> Pair up with a teammate and use <a href="/drafting/" style="color:var(--gold);">Ranked Drafting</a> to lift recent WR (${wr}% → 60%+).`);
  } else {
    weekly.push(`<strong>Maintain Edge:</strong> Use <a href="/drafting/" style="color:var(--gold);">Ranked Drafting</a> &amp; <a href="/counters/" style="color:var(--gold);">Counter Picker</a> to keep your ${wr}% WR climbing.`);
  }

  const stagesHtml = stages
    .map((st, idx) => {
      const doneCnt = st.goals.filter((g) => g.done).length;
      const pct = Math.round((doneCnt / st.goals.length) * 100);
      const isDone = doneCnt === st.goals.length;
      const isActive = idx === currentIdx && !isDone;
      const cls = isDone ? "rm-done" : isActive ? "rm-active" : "rm-locked";
      const badge = isDone ? "✓ COMPLETED" : isActive ? "★ CURRENT GOAL" : "UP NEXT";
      return `
        <div class="roadmap-stage ${cls}">
          <div class="rm-stage-head">
            <div>
              <div class="rm-stage-num">STAGE ${st.num} • ${st.tag}</div>
              <h4 class="rm-stage-title">${BV.esc(st.name)}</h4>
            </div>
            <span class="rm-status-pill">${badge}</span>
          </div>
          <div class="rm-progress-row">
            <div class="rb-track"><div class="rb-fill" style="width:${pct}%"></div></div>
            <span>${doneCnt}/${st.goals.length}</span>
          </div>
          <ul class="rm-checklist">
            ${st.goals
              .map(
                (g) => `
                  <li class="${g.done ? "rm-goal-done" : ""}">
                    <span class="rm-check">${g.done ? "✓" : "○"}</span>
                    <span class="rm-goal-lbl">${BV.esc(g.label)}</span>
                    <strong class="rm-goal-val">${BV.esc(g.fmt(g.cur))}</strong>
                  </li>
                `
              )
              .join("")}
          </ul>
        </div>
      `;
    })
    .join("");

  return `
    <section class="panel roadmap-panel dyn-fade">
      <div class="coaching-header">
        <div>
          <div class="verdict-eyebrow">PERSONAL GOAL ROADMAP • STEP-BY-STEP</div>
          <h3 class="brawl-title coaching-heading">🗺 What You Should Do Next</h3>
        </div>
        <span class="stat-chip chip-pick">STAGE ${currentIdx + 1} OF 4</span>
      </div>
      <div class="weekly-focus-box">
        <div class="wf-title">⚡ THIS WEEK'S 3-STEP CHECKLIST FOR ${BV.esc(p.name.toUpperCase())}</div>
        <ol class="wf-list">${weekly.map((w) => `<li>${w}</li>`).join("")}</ol>
      </div>
      <div class="roadmap-grid">${stagesHtml}</div>
    </section>
  `;
}

// ==================== ACTION PLAN CARDS ====================
function renderActionPlanCards(title, subtitle, cards) {
  return `
    <section class="panel coaching-panel dyn-fade">
      <div class="coaching-header">
        <div>
          <h3 class="brawl-title coaching-heading">${BV.esc(title)}</h3>
          <p class="coaching-sub">${BV.esc(subtitle)}</p>
        </div>
        <span class="stat-chip chip-pick">ACTION PLAN</span>
      </div>
      <div class="coaching-grid">
        ${cards
          .map(
            (t) => `
              <article class="coach-card">
                <div class="coach-head">
                  <span class="coach-cat">${BV.esc(t.category)}</span>
                  <span class="coach-tag">${BV.esc(t.tag)}</span>
                </div>
                <h4 class="coach-title">${BV.esc(t.title)}</h4>
                <p class="coach-summary">${BV.esc(t.summary)}</p>
                <ul class="coach-steps">${t.steps.map((s) => `<li>${BV.esc(s)}</li>`).join("")}</ul>
                ${t.ctaHref ? `<a href="${t.ctaHref}" class="coach-cta">${BV.esc(t.ctaLabel)}</a>` : ""}
              </article>
            `
          )
          .join("")}
      </div>
    </section>
  `;
}

function buildPlayerActionPlan(p) {
  const brawlers = p.brawlers || [];
  const bs = p.battle_stats || {};
  const v3 = p.victories_3v3 || 0;
  const sd = (p.solo_victories || 0) + (p.duo_victories || 0);
  const share3v3 = Math.round((v3 / Math.max(1, v3 + sd)) * 100);
  const nearMax = brawlers.filter((b) => b.power === 10 || b.power === 9).sort((a, b) => b.power - a.power || b.trophies - a.trophies);
  const near1k = brawlers.filter((b) => b.trophies >= 750 && b.trophies < 1000).sort((a, b) => b.trophies - a.trophies);
  const under600 = brawlers.filter((b) => b.trophies < 600).sort((a, b) => a.trophies - b.trophies);
  const metaTopRecs = (COACH_STATE.upgradeData?.recommendations || []).filter((r) => r.unlocked);
  const spikes = COACH_STATE.upgradeData?.cheap_power_spikes || [];
  const cards = [];

  cards.push({
    category: "ROSTER & UPGRADES",
    tag: p.power11_count < 35 ? "HIGH IMPACT" : "FINE-TUNE",
    title: `Grow Maxed Pool (${p.power11_count} Level 11s)`,
    summary: `Average Power Level: ${p.avg_power} across ${p.brawlers_owned} owned brawlers.`,
    steps: [
      metaTopRecs.length
        ? `Top Meta Upgrades (Synced): ${metaTopRecs.slice(0, 3).map((r, i) => `#${i + 1} ${r.name} (${r.tier}-tier, Lv ${r.current_power}→11)`).join(" • ")}.`
        : nearMax.length
          ? `Closest to Level 11: ${nearMax.slice(0, 4).map((b) => `${b.name} (Lv ${b.power})`).join(" • ")}.`
          : "Focus all coins & power points on 1 S-tier brawler at a time instead of leveling evenly.",
      spikes.length
        ? `Cheapest Power Spikes (${spikes.length} Lv 11s missing kit): Finish ${spikes.slice(0, 3).map((s) => `${s.name} (${s.coins_needed.toLocaleString()}c)`).join(" • ")} first.`
        : "Prioritize Star Power + Gadget + 2 Gears on your Ranked mains before starting a new upgrade.",
    ],
    ctaHref: "#upgrade-tab",
    ctaLabel: "Open Upgrade Guide Tab →",
  });

  const bmTrophies = p.community_benchmark?.median_trophies || 35000;
  const bmK = Math.round(bmTrophies / 1000);
  cards.push({
    category: `TROPHIES VS ${bmK}K AVG`,
    tag: (p.trophies || 0) < bmTrophies ? `BELOW ${bmK}K AVG` : `ABOVE ${bmK}K`,
    title: (p.trophies || 0) < bmTrophies ? `Climb ${(bmTrophies - (p.trophies || 0)).toLocaleString()} 🏆 to ${bmTrophies.toLocaleString()} Avg` : `Push Past ${(p.trophies || 0).toLocaleString()} 🏆`,
    summary: `Peak: ${(p.highest_trophies || 0).toLocaleString()} 🏆 • ${p.max_tier_brawlers || 0} brawlers at 1,000+ 🏆.`,
    steps: [
      under600.length
        ? `Fastest trophy farm (${under600.length} under 600 🏆): ${under600.slice(0, 4).map((b) => `${b.name} (${b.trophies} 🏆)`).join(" • ")}.`
        : "Your whole roster is 600+ 🏆 — push your strongest Lv 11 comfort picks to 1,000+ 🏆.",
      near1k.length
        ? `Almost 1,000 🏆: ${near1k.slice(0, 3).map((b) => `${b.name} (${b.trophies} 🏆)`).join(" • ")}.`
        : "Stack win streaks in fast 3v3 modes (Brawl Ball / Knockout / Heist).",
    ],
  });

  cards.push({
    category: "TRACKED WIN RATE & 3V3",
    tag: (bs.win_rate ?? 50) < 52 ? "FIX NOW" : "COMPETITIVE",
    title: `Tracked Form: ${bs.win_rate != null ? `${bs.win_rate}% WR` : "N/A"} • ${share3v3}% 3v3 Share`,
    summary: `${bs.wins || 0}W–${bs.losses || 0}L across ${bs.matches_analyzed || 0} tracked games • ${bs.star_player_rate ?? 0}% Star Player.`,
    steps: [
      share3v3 < 55
        ? `Only ${share3v3}% of your wins are 3v3 — play 3v3 modes to build real Ranked skill.`
        : `Strong ${share3v3}% 3v3 focus (${v3.toLocaleString()} 3v3 wins).`,
      "Use BrawlVault Drafting & Counter Picker before Ranked matches to avoid getting counter-picked.",
    ],
    ctaHref: "/drafting/",
    ctaLabel: "Open Ranked Drafting AI →",
  });

  return renderActionPlanCards("PLAYER COACHING ACTION PLAN", "Direct data-backed steps tailored to your live stats.", cards);
}

function buildClubActionPlan(c) {
  const members = c.members || [];
  const count = c.member_count || members.length;
  const openSlots = Math.max(0, 30 - count);
  const bmTrophies = c.community_benchmark?.median_trophies || 35000;
  const bmK = Math.round(bmTrophies / 1000);
  const under30k = members.filter((m) => (m.trophies || 0) < 30000).length;
  const top5Avg = members.length ? Math.round(members.slice(0, 5).reduce((s, m) => s + (m.trophies || 0), 0) / Math.min(5, members.length)) : 0;
  const avgTrophies = c.avg_trophies || 0;
  const cards = [];

  if (openSlots > 0) {
    cards.push({
      category: "ROSTER FILL",
      tag: "HIGH IMPACT",
      title: `Fill ${openSlots} Open Slot${openSlots === 1 ? "" : "s"} (${count}/30)`,
      summary: `Missing ${openSlots * 15} Mega Pig tickets every event.`,
      steps: [
        `Recruit ${openSlots} active ${bmK}k+ players to raise total trophies and fill Mega Pig.`,
        (c.type || "") === "closed" ? "Switch clan type from CLOSED to Invite Only so players can apply." : "Keep Required Trophies near 80–90% of your clan average.",
      ],
    });
  }

  cards.push({
    category: `AVG TROPHIES VS ${bmK}K`,
    tag: avgTrophies < bmTrophies ? `BELOW ${bmK}K AVG` : `ABOVE ${bmK}K`,
    title: `Clan Average: ${avgTrophies.toLocaleString()} 🏆`,
    summary: `Top 5 Average: ${top5Avg.toLocaleString()} 🏆 • ${under30k} members under 30k.`,
    steps: [
      under30k > 0
        ? `Replace inactive accounts among the ${under30k} members under 30,000 🏆 with ${bmK}k+ recruits.`
        : "Zero members under 30k — strong baseline roster.",
      "Set a clear weekly inactivity & Mega Pig ticket minimum in your clan description.",
    ],
  });

  return renderActionPlanCards("CLAN COACHING ACTION PLAN", "Recruiting, trophy health, and Mega Pig targets anchored to live community benchmarks.", cards);
}

// ==================== FULL INTEGRATED UPGRADE GUIDE ====================
const UPGRADE_RANKED_MODES = [
  { id: "all", label: "All Modes (Overall)" },
  { id: "gemGrab", label: "Gem Grab" },
  { id: "brawlBall", label: "Brawl Ball" },
  { id: "heist", label: "Heist" },
  { id: "bounty", label: "Bounty" },
  { id: "hotZone", label: "Hot Zone" },
  { id: "knockout", label: "Knockout" },
];

async function selectUpgradeMode(modeId) {
  COACH_STATE.upgradeMode = modeId || "all";
  if (COACH_STATE.upgradeMode === "all" || COACH_STATE.upgradeModeCache[COACH_STATE.upgradeMode]) {
    renderUpgradeListBody();
    return;
  }
  const targetMode = COACH_STATE.upgradeMode;
  COACH_STATE.upgradeModeLoading = true;
  renderUpgradeListBody();
  try {
    const tl = await BV.apiFetch(`/api/v1/tierlist?mode=${encodeURIComponent(targetMode)}`);
    const tiers = tl?.tiers || {};
    const byName = new Map();
    for (const tierKey of ["S", "A", "B", "C", "D"]) {
      for (const item of tiers[tierKey] || []) {
        byName.set(String(item.name || "").toUpperCase(), {
          tier: item.tier || tierKey,
          meta_score: Number(item.meta_score || 0),
          win_rate: Number(item.win_rate || 50),
          pick_rate: Number(item.pick_rate || 0),
        });
      }
    }
    COACH_STATE.upgradeModeCache[targetMode] = byName;
  } catch {
    COACH_STATE.upgradeModeCache[targetMode] = new Map();
  } finally {
    COACH_STATE.upgradeModeLoading = false;
    renderUpgradeListBody();
  }
}

function getEffectiveUpgradeItems() {
  const raw = COACH_STATE.upgradeData?.recommendations || [];
  const modeMap =
    COACH_STATE.upgradeMode !== "all" ? COACH_STATE.upgradeModeCache[COACH_STATE.upgradeMode] : null;

  return raw.map((r) => {
    if (!modeMap || !modeMap.size) return r;
    const m = modeMap.get(String(r.name || "").toUpperCase());
    if (!m) return r;
    const closenessBonus = r.current_power === 10 ? 6.0 : r.current_power === 9 ? 3.5 : 0.0;
    const lockedPenalty = r.unlocked ? 0.0 : -12.0;
    const prioScore = Number((m.meta_score + closenessBonus + lockedPenalty).toFixed(1));
    const prioLabel =
      m.tier === "S"
        ? "MUST MAX"
        : m.tier === "A"
          ? "HIGH PRIORITY"
          : m.tier === "B"
            ? "SOLID PICK"
            : "LOW PRIORITY";
    return {
      ...r,
      tier: m.tier,
      meta_score: m.meta_score,
      win_rate: m.win_rate,
      pick_rate: m.pick_rate,
      priority_score: prioScore,
      priority_label: prioLabel,
    };
  });
}

function renderUpgradeListBody() {
  const bodyEl = document.getElementById("coach-upgrade-body");
  const summaryEl = document.getElementById("coach-budget-summary");
  if (!bodyEl) return;

  if (COACH_STATE.upgradeModeLoading) {
    bodyEl.innerHTML = `<div class="empty-card"><div class="ai-loading-pulse" style="justify-content:center;"><span class="pulse-dot"></span>Scoring upgrades for ${BV.esc(BV.formatMode(COACH_STATE.upgradeMode))} meta...</div></div>`;
    return;
  }

  const all = getEffectiveUpgradeItems();
  const hasBudgetCoins = COACH_STATE.budgetCoins !== "" && !Number.isNaN(Number(COACH_STATE.budgetCoins));
  const hasBudgetPp = COACH_STATE.budgetPp !== "" && !Number.isNaN(Number(COACH_STATE.budgetPp));
  const hasBudget = hasBudgetCoins || hasBudgetPp;
  const availCoins = hasBudgetCoins ? Math.max(0, Number(COACH_STATE.budgetCoins)) : Infinity;
  const availPp = hasBudgetPp ? Math.max(0, Number(COACH_STATE.budgetPp)) : Infinity;

  const canAfford = (r) =>
    r.unlocked && Number(r.coins_needed || 0) <= availCoins && Number(r.pp_needed || 0) <= availPp;

  const q = COACH_STATE.upgradeSearch.trim().toUpperCase();
  let filtered = all.filter((r) => {
    if (q && !r.name.toUpperCase().includes(q)) return false;
    if (COACH_STATE.upgradeFilter === "unlocked" && !r.unlocked) return false;
    if (COACH_STATE.upgradeFilter === "close" && !(r.unlocked && (r.current_power === 9 || r.current_power === 10))) return false;
    if (COACH_STATE.upgradeFilter === "low" && !(r.unlocked && r.current_power <= 8)) return false;
    if (COACH_STATE.upgradeFilter === "locked" && r.unlocked) return false;
    if (COACH_STATE.affordableOnly && hasBudget && !canAfford(r)) return false;
    return true;
  });

  // Sort recommendations
  const sortKey = COACH_STATE.upgradeSort || "priority";
  filtered = [...filtered].sort((a, b) => {
    if (sortKey === "cheapest") {
      return (a.coins_needed - b.coins_needed) || (a.pp_needed - b.pp_needed) || (b.meta_score - a.meta_score);
    }
    if (sortKey === "meta") {
      return (b.meta_score - a.meta_score) || (b.win_rate - a.win_rate);
    }
    if (sortKey === "winrate") {
      return (b.win_rate - a.win_rate) || (b.meta_score - a.meta_score);
    }
    if (sortKey === "closest") {
      return (b.current_power - a.current_power) || (b.meta_score - a.meta_score);
    }
    return (Number(b.unlocked) - Number(a.unlocked)) || (b.priority_score - a.priority_score);
  });

  // Update Budget Summary strip
  if (summaryEl) {
    const modeTag =
      COACH_STATE.upgradeMode !== "all"
        ? `<span class="stat-chip chip-pick">${BV.esc(BV.formatMode(COACH_STATE.upgradeMode))} Meta</span>`
        : "";
    if (hasBudget) {
      // Greedy plan: pick highest-ranked unlocked upgrades that fit within remaining Coins & PP
      const unlockedSorted = [...all]
        .filter((r) => r.unlocked)
        .sort((a, b) =>
          sortKey === "cheapest"
            ? (a.coins_needed - b.coins_needed) || (b.meta_score - a.meta_score)
            : (b.priority_score - a.priority_score)
        );
      let remC = availCoins;
      let remP = availPp;
      const plan = [];
      for (const r of unlockedSorted) {
        if (r.coins_needed <= remC && r.pp_needed <= remP) {
          plan.push(r);
          if (Number.isFinite(remC)) remC -= r.coins_needed;
          if (Number.isFinite(remP)) remP -= r.pp_needed;
          if (plan.length >= 6) break;
        }
      }
      const affordableCount = unlockedSorted.filter(canAfford).length;
      if (plan.length) {
        const namesList = plan.map((p) => `<strong>${BV.esc(p.name)}</strong>`).join(" + ");
        const leftParts = [];
        if (Number.isFinite(remC)) leftParts.push(`🪙 ${remC.toLocaleString()} left`);
        if (Number.isFinite(remP)) leftParts.push(`⚡ ${remP.toLocaleString()} PP left`);
        summaryEl.innerHTML = `
          <div class="ug-budget-res ug-budget-ok">
            <span>✅ You can max <strong>${plan.length}</strong> top brawler${plan.length === 1 ? "" : "s"} right now (${affordableCount} affordable total): ${namesList}${leftParts.length ? ` • <span class="muted-tag">${leftParts.join(" · ")}</span>` : ""}</span>
            ${modeTag}
          </div>
        `;
      } else {
        const cheapestNext = unlockedSorted.reduce(
          (best, r) => (!best || r.coins_needed < best.coins_needed ? r : best),
          null
        );
        const needParts = [];
        if (cheapestNext && Number.isFinite(availCoins) && cheapestNext.coins_needed > availCoins) {
          needParts.push(`+${(cheapestNext.coins_needed - availCoins).toLocaleString()} 🪙`);
        }
        if (cheapestNext && Number.isFinite(availPp) && cheapestNext.pp_needed > availPp) {
          needParts.push(`+${(cheapestNext.pp_needed - availPp).toLocaleString()} ⚡ PP`);
        }
        summaryEl.innerHTML = `
          <div class="ug-budget-res ug-budget-short">
            <span>⏳ No unlocked brawler fits your current budget yet${cheapestNext ? ` — closest is <strong>${BV.esc(cheapestNext.name)}</strong> (Lv ${cheapestNext.current_power} → 11, needs ${needParts.join(" & ") || "more resources"})` : ""}.</span>
            ${modeTag}
          </div>
        `;
      }
    } else {
      const top3 = filtered.filter((r) => r.unlocked).slice(0, 3);
      const t3Coins = top3.reduce((acc, r) => acc + Number(r.coins_needed || 0), 0);
      const t3Pp = top3.reduce((acc, r) => acc + Number(r.pp_needed || 0), 0);
      summaryEl.innerHTML = top3.length
        ? `
          <div class="ug-budget-res">
            <span>📊 Top ${top3.length} shown (${top3.map((x) => `<strong>${BV.esc(x.name)}</strong>`).join(", ")}) need <strong>🪙 ${t3Coins.toLocaleString()} Coins</strong> &amp; <strong>⚡ ${t3Pp.toLocaleString()} PP</strong> total. Enter your Coins/PP above to highlight instant maxes!</span>
            ${modeTag}
          </div>
        `
        : modeTag
          ? `<div class="ug-budget-res">${modeTag}</div>`
          : "";
    }
  }

  bodyEl.innerHTML = `
    <div class="upgrade-grid">
      ${
        filtered.length
          ? filtered
              .map((r, idx) => {
                const b = r.build || {};
                const affordable = hasBudget && canAfford(r);
                const shortCoins = hasBudget && r.unlocked && Number.isFinite(availCoins) ? Math.max(0, r.coins_needed - availCoins) : 0;
                const shortPp = hasBudget && r.unlocked && Number.isFinite(availPp) ? Math.max(0, r.pp_needed - availPp) : 0;
                const budgetBadge = affordable
                  ? `<span class="ug-afford-badge">✓ CAN MAX NOW</span>`
                  : hasBudget && r.unlocked && (shortCoins > 0 || shortPp > 0)
                    ? `<span class="ug-short-badge">Need ${[shortCoins > 0 ? `+${shortCoins.toLocaleString()} 🪙` : "", shortPp > 0 ? `+${shortPp.toLocaleString()} ⚡` : ""].filter(Boolean).join(" · ")}</span>`
                    : "";

                const mapsHtml = (r.best_maps || [])
                  .slice(0, 3)
                  .map(
                    (m) =>
                      `<a href="/tierlist/?map=${encodeURIComponent(m.map)}" class="mini-map-chip mini-map-link" title="Open ${BV.esc(m.map)} Tier List">${BV.esc(m.map)}</a>`
                  )
                  .join("");
                return `
                  <article class="upgrade-card ${affordable ? "ug-card-affordable" : ""}">
                    <div class="upgrade-card-head">
                      <div class="upgrade-identity">
                        <span class="upgrade-rank">#${idx + 1}</span>
                        <img src="${BV.resolvePortraitUrl(r.portrait, r.id)}" alt="${BV.esc(r.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${r.id}.png'" />
                        <div>
                          <div class="upgrade-name-line">
                            <span class="upgrade-name">${BV.esc(r.name)}</span>
                            <span class="tier-pill tier-${r.tier.toLowerCase()}">${r.tier}</span>
                          </div>
                          <div class="upgrade-level-row">
                            <span class="level-tag">${r.unlocked ? `Lv ${r.current_power} → 11` : "Not Unlocked"}</span>
                            <span class="prio-tag prio-${r.tier.toLowerCase()}">${BV.esc(r.priority_label)}</span>
                          </div>
                        </div>
                      </div>
                      <div class="upgrade-meta-nums">
                        <div class="meta-num"><span>WR</span><strong>${r.win_rate}%</strong></div>
                        <div class="meta-num"><span>AI</span><strong>${r.meta_score}</strong></div>
                      </div>
                    </div>
                    <div class="upgrade-cost-row">
                      <span class="cost-chip cost-coins">🪙 ${r.coins_needed.toLocaleString()}</span>
                      <span class="cost-chip cost-pp">⚡ ${r.pp_needed.toLocaleString()} PP</span>
                      ${budgetBadge}
                    </div>
                    <div class="build-box">
                      <div class="build-title">PRO META BUILD${b.pro_samples ? `<span class="build-sample">${b.pro_samples} pros</span>` : ""}</div>
                      <div class="build-row"><span class="build-key">★ SP</span><span class="build-val">${BV.esc(b.star_power || "N/A")}${b.owns_star_power ? '<span class="owned-badge">✓</span>' : ""}</span></div>
                      <div class="build-row"><span class="build-key">⚙ Gadget</span><span class="build-val">${BV.esc(b.gadget || "N/A")}${b.owns_gadget ? '<span class="owned-badge">✓</span>' : ""}</span></div>
                      <div class="build-row"><span class="build-key">⛨ Gears</span><span class="build-val">${BV.esc((b.gears || []).join(" + "))}</span></div>
                    </div>
                    ${mapsHtml ? `<div class="upgrade-maps"><span class="maps-lbl">Best maps:</span>${mapsHtml}</div>` : ""}
                  </article>
                `;
              })
              .join("")
          : `<div class="empty-card">No brawlers match your current filter${COACH_STATE.affordableOnly ? " &amp; budget" : ""}.</div>`
      }
    </div>
  `;
}

function renderEmbeddedUpgradeGuide() {
  const box = document.getElementById("coach-upgrade-slot");
  if (!box) return;
  const u = COACH_STATE.upgradeData;
  if (!u) {
    box.innerHTML = `<div class="empty-card">Loading personalized Level 11 Upgrade Guide &amp; Pro Builds...</div>`;
    return;
  }

  const all = u.recommendations || [];
  const unlockedCnt = all.filter((r) => r.unlocked).length;
  const closeCnt = all.filter((r) => r.unlocked && (r.current_power === 9 || r.current_power === 10)).length;
  const lowCnt = all.filter((r) => r.unlocked && r.current_power <= 8).length;
  const lockedCnt = all.filter((r) => !r.unlocked).length;

  // Cheap Power Spikes: already-Lv11 brawlers missing Star Power, Gadget, or Gears
  const spikes = Array.isArray(u.cheap_power_spikes)
    ? u.cheap_power_spikes
    : (COACH_STATE.profile?.brawlers || [])
        .filter((b) => b.power >= 11)
        .map((b) => {
          const missing = [];
          let coins = 0;
          if (!(b.star_powers || []).length) { missing.push("Star Power"); coins += 2000; }
          if (!(b.gadgets || []).length) { missing.push("Gadget"); coins += 1000; }
          const mg = Math.max(0, 2 - (b.gears || []).length);
          if (mg > 0) { missing.push(`${mg} Gear${mg > 1 ? "s" : ""}`); coins += mg * 1000; }
          return missing.length
            ? { id: b.id, name: b.name, tier: "A", trophies: b.trophies || 0, missing, coins_needed: coins, build: {} }
            : null;
        })
        .filter(Boolean);

  const spikesHtml = spikes.length
    ? `
      <section class="panel dyn-fade" style="margin-bottom:14px;">
        <div class="coaching-header" style="margin-bottom:10px;">
          <div>
            <div class="verdict-eyebrow">⚡ CHEAPEST RANKED POWER SPIKES • FINISH YOUR LV 11 KITS FIRST</div>
            <h3 class="brawl-title coaching-heading">${spikes.length} Level 11 Brawler${spikes.length === 1 ? "" : "s"} Missing Kit</h3>
          </div>
          <span class="stat-chip chip-pick">NO POWER POINTS NEEDED</span>
        </div>
        <div class="upgrade-grid">
          ${spikes
            .slice(0, 8)
            .map((sp) => {
              const b = sp.build || {};
              return `
                <article class="upgrade-card">
                  <div class="upgrade-card-head">
                    <div class="upgrade-identity">
                      <img src="${BV.resolvePortraitUrl(sp.portrait, sp.id)}" alt="${BV.esc(sp.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${sp.id}.png'" />
                      <div>
                        <div class="upgrade-name-line">
                          <span class="upgrade-name">${BV.esc(sp.name)}</span>
                          ${sp.tier ? `<span class="tier-pill tier-${sp.tier.toLowerCase()}">${sp.tier}</span>` : ""}
                        </div>
                        <div class="upgrade-level-row">
                          <span class="level-tag">Lv 11 • ${(sp.trophies || 0).toLocaleString()} 🏆</span>
                        </div>
                      </div>
                    </div>
                    <span class="cost-chip cost-coins">🪙 ${sp.coins_needed.toLocaleString()}</span>
                  </div>
                  <div class="build-box">
                    <div class="build-title">MISSING: ${BV.esc(sp.missing.join(" + "))}</div>
                    ${b.star_power ? `<div class="build-row"><span class="build-key">★ SP</span><span class="build-val">${BV.esc(b.star_power)}${b.owns_star_power ? '<span class="owned-badge">✓</span>' : ""}</span></div>` : ""}
                    ${b.gadget ? `<div class="build-row"><span class="build-key">⚙ Gadget</span><span class="build-val">${BV.esc(b.gadget)}${b.owns_gadget ? '<span class="owned-badge">✓</span>' : ""}</span></div>` : ""}
                    ${(b.gears || []).length ? `<div class="build-row"><span class="build-key">⛨ Gears</span><span class="build-val">${BV.esc(b.gears.join(" + "))}</span></div>` : ""}
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      </section>
    `
    : "";

  const modeOpts = UPGRADE_RANKED_MODES.map(
    (m) => `<option value="${m.id}" ${COACH_STATE.upgradeMode === m.id ? "selected" : ""}>${BV.esc(m.label)}</option>`
  ).join("");

  box.innerHTML = `
    <div class="low-data-notice" style="margin-bottom:12px;text-align:left;line-height:1.5;">
      <strong>★ Ranked Rule:</strong> Only <strong>Power 11</strong> brawlers can be played in Ranked (Lv 10 &amp; under are locked).
      &nbsp;•&nbsp;
      <strong>💡 Drop Strategy:</strong> Upgrading a brawler to <strong>Power 9</strong> unlocks its Star Powers &amp; Gadgets in <strong>Starr Drops &amp; Chaos Drops</strong> for free pulls — finish your main Ranked carries to Lv 11 first!
    </div>
    ${spikesHtml}

    <!-- Resource Budget Calculator -->
    <section class="panel ug-budget-panel">
      <div class="ug-budget-row">
        <div class="ug-budget-title-block">
          <div class="verdict-eyebrow" style="margin:0;">🪙 RESOURCE BUDGET CALCULATOR</div>
          <span class="muted-tag" style="font-size:12px;">Enter your Coins &amp; Power Points to highlight who you can max right now</span>
        </div>
        <div class="ug-budget-inputs">
          <label class="ug-input-chip">
            <span>🪙 Coins</span>
            <input type="number" id="coach-budget-coins" min="0" step="250" placeholder="e.g. 6000" value="${BV.esc(COACH_STATE.budgetCoins)}" />
          </label>
          <label class="ug-input-chip">
            <span>⚡ Power Pts</span>
            <input type="number" id="coach-budget-pp" min="0" step="100" placeholder="e.g. 2500" value="${BV.esc(COACH_STATE.budgetPp)}" />
          </label>
          <button type="button" id="coach-afford-toggle" class="filter-pill ${COACH_STATE.affordableOnly ? "active" : ""}">✓ Affordable Only</button>
          <button type="button" id="coach-budget-clear" class="btn btn-ghost btn-sm" title="Clear budget">Clear</button>
        </div>
      </div>
      <div id="coach-budget-summary"></div>
    </section>

    <!-- Filter, Mode & Sort Toolbar -->
    <div class="explorer-toolbar ug-toolbar">
      <div class="filter-pills">
        <button type="button" class="filter-pill ${COACH_STATE.upgradeFilter === "unlocked" ? "active" : ""}" data-ufilter="unlocked">All Under Lv 11 (${unlockedCnt})</button>
        <button type="button" class="filter-pill ${COACH_STATE.upgradeFilter === "close" ? "active" : ""}" data-ufilter="close">Lv 9–10 (${closeCnt})</button>
        <button type="button" class="filter-pill ${COACH_STATE.upgradeFilter === "low" ? "active" : ""}" data-ufilter="low">Lv 1–8 (${lowCnt})</button>
        <button type="button" class="filter-pill ${COACH_STATE.upgradeFilter === "locked" ? "active" : ""}" data-ufilter="locked">Locked (${lockedCnt})</button>
      </div>
      <div class="explorer-controls ug-controls">
        <select id="coach-upgrade-mode" class="select-input ug-select" aria-label="Filter by Ranked mode">${modeOpts}</select>
        <select id="coach-upgrade-sort" class="select-input ug-select" aria-label="Sort upgrades">
          <option value="priority" ${COACH_STATE.upgradeSort === "priority" ? "selected" : ""}>Sort: AI Priority</option>
          <option value="meta" ${COACH_STATE.upgradeSort === "meta" ? "selected" : ""}>Sort: Highest AI Score</option>
          <option value="cheapest" ${COACH_STATE.upgradeSort === "cheapest" ? "selected" : ""}>Sort: Cheapest to Max</option>
          <option value="winrate" ${COACH_STATE.upgradeSort === "winrate" ? "selected" : ""}>Sort: Highest Win Rate</option>
          <option value="closest" ${COACH_STATE.upgradeSort === "closest" ? "selected" : ""}>Sort: Closest to Lv 11</option>
        </select>
        <input type="search" id="coach-upgrade-search" class="search-input" placeholder="Filter brawler..." value="${BV.esc(COACH_STATE.upgradeSearch)}" />
      </div>
    </div>

    <div id="coach-upgrade-body"></div>
  `;

  box.querySelectorAll("[data-ufilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      COACH_STATE.upgradeFilter = btn.dataset.ufilter;
      box.querySelectorAll("[data-ufilter]").forEach((b) => b.classList.toggle("active", b === btn));
      renderUpgradeListBody();
    });
  });

  const coinsEl = document.getElementById("coach-budget-coins");
  const ppEl = document.getElementById("coach-budget-pp");
  const affordBtn = document.getElementById("coach-afford-toggle");
  const clearBudgetBtn = document.getElementById("coach-budget-clear");

  const onBudgetChange = () => {
    COACH_STATE.budgetCoins = coinsEl ? coinsEl.value.trim() : "";
    COACH_STATE.budgetPp = ppEl ? ppEl.value.trim() : "";
    saveUpgradeBudget(COACH_STATE.budgetCoins, COACH_STATE.budgetPp);
    renderUpgradeListBody();
  };
  if (coinsEl) coinsEl.addEventListener("input", onBudgetChange);
  if (ppEl) ppEl.addEventListener("input", onBudgetChange);

  if (affordBtn) {
    affordBtn.addEventListener("click", () => {
      COACH_STATE.affordableOnly = !COACH_STATE.affordableOnly;
      affordBtn.classList.toggle("active", COACH_STATE.affordableOnly);
      renderUpgradeListBody();
    });
  }
  if (clearBudgetBtn) {
    clearBudgetBtn.addEventListener("click", () => {
      COACH_STATE.budgetCoins = "";
      COACH_STATE.budgetPp = "";
      COACH_STATE.affordableOnly = false;
      if (coinsEl) coinsEl.value = "";
      if (ppEl) ppEl.value = "";
      if (affordBtn) affordBtn.classList.remove("active");
      saveUpgradeBudget("", "");
      renderUpgradeListBody();
    });
  }

  const modeEl = document.getElementById("coach-upgrade-mode");
  if (modeEl) {
    modeEl.addEventListener("change", (e) => selectUpgradeMode(e.target.value));
  }

  const sortEl = document.getElementById("coach-upgrade-sort");
  if (sortEl) {
    sortEl.addEventListener("change", (e) => {
      COACH_STATE.upgradeSort = e.target.value;
      renderUpgradeListBody();
    });
  }

  const sEl = document.getElementById("coach-upgrade-search");
  if (sEl) {
    sEl.addEventListener("input", (e) => {
      COACH_STATE.upgradeSearch = e.target.value;
      renderUpgradeListBody();
    });
  }

  if (COACH_STATE.upgradeMode !== "all" && !COACH_STATE.upgradeModeCache[COACH_STATE.upgradeMode]) {
    selectUpgradeMode(COACH_STATE.upgradeMode);
  } else {
    renderUpgradeListBody();
  }
}

async function ensureUpgradeGuideLoaded() {
  if (COACH_STATE.type !== "player" || !COACH_STATE.profile || COACH_STATE.upgradeData) {
    renderEmbeddedUpgradeGuide();
    return;
  }
  try {
    COACH_STATE.upgradeData = await BV.apiFetch(
      `/api/v1/player/${encodeURIComponent(BV.tagForUrl(COACH_STATE.profile.tag))}/upgrade-guide`
    );
  } catch {
    COACH_STATE.upgradeData = { recommendations: [] };
  }
  renderEmbeddedUpgradeGuide();
}

// ==================== MAIN WORKSPACE & TABS ====================
function renderCoachTabContent() {
  const slot = document.getElementById("coach-tab-content");
  const p = COACH_STATE.profile;
  if (!slot || !p) return;
  const isClub = COACH_STATE.type === "club";

  if (COACH_STATE.subTab === "roadmap" && !isClub) {
    slot.innerHTML = renderGoalRoadmap(p);
    return;
  }

  if (COACH_STATE.subTab === "plan") {
    slot.innerHTML = isClub ? buildClubActionPlan(p) : buildPlayerActionPlan(p);
    slot.querySelectorAll('a[href="#upgrade-tab"]').forEach((lnk) => {
      lnk.addEventListener("click", (e) => {
        e.preventDefault();
        COACH_STATE.subTab = "upgrade";
        renderCoachWorkspace();
      });
    });
    return;
  }

  if (COACH_STATE.subTab === "upgrade" && !isClub) {
    slot.innerHTML = `<div id="coach-upgrade-slot" class="dyn-fade">${typeof BV.renderSkeleton === "function" ? BV.renderSkeleton("upgrade") : '<div class="empty-card">Loading Priority Level 11 Upgrades...</div>'}</div>`;
    ensureUpgradeGuideLoaded();
    return;
  }

  if (COACH_STATE.subTab === "mappool" && !isClub) {
    slot.innerHTML = `<div id="coach-mappool-slot"></div>`;
    const mpSlot = document.getElementById("coach-mappool-slot");
    if (window.BVMapPool) {
      window.BVMapPool.mount(mpSlot, p);
    } else {
      mpSlot.innerHTML = `<div class="empty-card error-card">Map Pool module failed to load. Please refresh the page.</div>`;
    }
    return;
  }

  // Default: "chat" (Graphical Vault AI Coach)
  const ri = !isClub ? (p.ranked_info || {}) : {};
  const rkLabel = ri.tier_name || "Ranked";
  const prompts = isClub
    ? [
        { icon: "📊", label: "Full Clan Audit", sub: "Roster depth, activity & trophy health", q: "" },
        { icon: "🎯", label: "Recruiting & Kick Plan", sub: "Raise clan average & member quality", q: "Give a detailed recruiting & kick plan to push this clan above the community average." },
        { icon: "🐷", label: "Mega Pig & Roles", sub: "Event strategy & leadership structure", q: "How should we organize Mega Pig and leadership roles based on our roster?" },
        { icon: "💀", label: "Brutal Clan Roast", sub: "Honest audit + 3 fast fixes", q: "Roast this clan honestly using its real stats, then give 3 fast fixes." },
      ]
    : [
        { icon: "⚡", label: "Full Ranked Audit", sub: "Deep Lv 11, kit & 3v3 breakdown", q: "" },
        { icon: "🏆", label: `Climb Past ${rkLabel}`, sub: "Tailored Rank-Up blueprint for my tier", q: `My current Ranked tier is ${rkLabel}. Give me a concrete Rank-Up blueprint tailored specifically to climbing past ${rkLabel} using my exact Level 11 Mid & Side Lane brawlers, ban priorities, and draft habits.` },
        { icon: "🧠", label: "Draft & Game Macro", sub: "Lanes, mode rules & draft order tips", q: "Teach me the most important Ranked drafting rules, lane matchups, Super/Hypercharge timings, and mode macro tips tailored to my current Level 11 brawler pool." },
        { icon: "⬆", label: "Who to Max Next?", sub: "Top 3 Ranked carries + Coin/PP costs", q: "For competitive Ranked ONLY, based on my Lv 9-10 brawlers, exact Coin/PP costs, and the current S-tier meta, which exact 3 brawlers should I max to Lv 11 next, with what Pro Build, and why?" },
        { icon: "🛡", label: "Ranked Role Gaps", sub: "Audit all 7 classes + Mid/Side lanes", q: "Audit my Level 11 role coverage across all 7 official classes AND Mid vs Side Lane balance in detail, and tell me which missing roles are hurting me most in Ranked drafts and who to max to fix each gap." },
        { icon: "🔥", label: "Fix My 3v3 Losses", sub: "Diagnose losing modes & draft mistakes", q: "Break down my tracked 3v3 mode W-L and most-lost brawlers in detail to tell me exactly why I am losing competitive games, what in-game mistakes to stop making, and what to draft instead." },
        { icon: "💀", label: "Honest Ranked Roast", sub: "Brutal audit + 3 fast Ranked fixes", q: "Roast my Ranked readiness brutally using my real Lv 11 pool, incomplete kits, and 3v3 stats, then give me 3 concrete Ranked fixes." },
      ];

  // Build Graphical Readiness Dashboard for Player
  let visualDashHtml = "";
  if (!isClub) {
    const brawlers = p.brawlers || [];
    const p11List = brawlers.filter((b) => b.power >= 11);
    const fullKit11 = p11List.filter(
      (b) =>
        (Array.isArray(b.star_powers) ? b.star_powers.length : Number(b.star_powers || 0)) >= 1 &&
        (Array.isArray(b.gadgets) ? b.gadgets.length : Number(b.gadgets || 0)) >= 1 &&
        (Array.isArray(b.gears) ? b.gears.length : Number(b.gears || 0)) >= 2
    ).length;
    const kitPct = p11List.length ? Math.round((fullKit11 / p11List.length) * 100) : 0;
    const p11Pct = Math.min(100, Math.round((p11List.length / 30) * 100));
    const bs = p.battle_stats || {};
    const wr = bs.win_rate != null ? Math.round(bs.win_rate) : null;
    const spRate = bs.star_player_rate != null ? Math.round(bs.star_player_rate) : 0;
    const bm = p.community_benchmark || {};

    const spotlight = [
      ...p11List.slice().sort((a, b) => (b.trophies || 0) - (a.trophies || 0)).slice(0, 6),
      ...brawlers.filter((b) => b.power === 10 || b.power === 9).sort((a, b) => b.power - a.power || (b.trophies || 0) - (a.trophies || 0)).slice(0, 4),
    ];

    visualDashHtml = `
      <div class="coach-visual-dash">
        <div class="cvd-gauges">
          <div class="cvd-gauge-card">
            <div class="cvd-g-top">
              <span>⚡ RANKED READY (LV 11)</span>
              <strong class="green-text">${p11List.length} / 30${bm.lv11_top_pct != null ? ` • Top ${bm.lv11_top_pct}%` : ""}</strong>
            </div>
            <div class="cvd-bar-track"><div class="cvd-bar-fill cvd-green" style="width:${p11Pct}%"></div></div>
            <div class="cvd-g-sub">Only Power 11 brawlers can be drafted in Ranked</div>
          </div>

          <div class="cvd-gauge-card" title="Cumulative win rate across ${bs.matches_analyzed || 0} tracked matches (grows automatically every time you check your tag; Supercell API returns last 25 per fetch).">
            <div class="cvd-g-top">
              <span>🎯 TRACKED WIN RATE (${bs.matches_analyzed || 0}G)</span>
              <strong class="${(wr ?? 50) >= 55 ? "green-text" : "red-text"}">${wr != null ? `${wr}%` : "N/A"}</strong>
            </div>
            <div class="cvd-bar-track"><div class="cvd-bar-fill ${(wr ?? 50) >= 55 ? "cvd-blue" : "cvd-red"}" style="width:${wr ?? 0}%"></div></div>
            <div class="cvd-g-sub">${bs.wins || 0}W - ${bs.losses || 0}L • ${spRate}% SP${bs.is_cumulative && bs.recent_25?.win_rate != null ? ` • Last 25: ${bs.recent_25.win_rate}%` : ""}</div>
          </div>

          <div class="cvd-gauge-card">
            <div class="cvd-g-top">
              <span>⚙ LV 11 FULL KITS</span>
              <strong class="gold-text">${fullKit11} / ${p11List.length} (${kitPct}%)</strong>
            </div>
            <div class="cvd-bar-track"><div class="cvd-bar-fill cvd-gold" style="width:${kitPct}%"></div></div>
            <div class="cvd-g-sub">SP + Gadget + 2 Gears equipped on maxed brawlers</div>
          </div>
        </div>

        ${
          spotlight.length
            ? `<div class="cvd-roster-strip">
                <span class="cvd-strip-label">ROSTER SNAPSHOT</span>
                <div class="cvd-avatars-row">
                  ${spotlight
                    .map((b) => {
                      const img = BV.resolvePortraitUrl("", b.id);
                      const isMax = b.power >= 11;
                      return `
                        <button type="button" class="cvd-brawler-chip ${isMax ? "cvd-max" : "cvd-near"}" data-ask-brawler="${BV.esc(b.name)}" title="Ask Vault AI about ${BV.esc(b.name)}">
                          <img src="${img}" alt="${BV.esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                          <span class="cvd-lv-tag ${isMax ? "lv-11" : "lv-near"}">LV ${b.power}</span>
                        </button>
                      `;
                    })
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </div>
    `;
  }

  slot.innerHTML = `
    <section class="panel ai-coach-panel ai-coach-v2 dyn-fade">
      <div class="coaching-header">
        <div>
          <div class="verdict-eyebrow">✦ VAULT AI RANKED COACH</div>
          <h3 class="brawl-title coaching-heading">Coaching Hub • ${BV.esc(p.name)}</h3>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" id="coach-new-chat-btn" class="btn btn-ghost btn-sm">+ New Chat</button>
          <span id="coach-quota-badge" class="stat-chip hidden"></span>
          <span id="coach-status-badge" class="stat-chip">READY</span>
        </div>
      </div>

      ${visualDashHtml}

      <div id="coach-history-bar" class="coach-history-bar hidden"></div>

      <div class="coach-prompt-cards">
        ${prompts
          .map(
            (pr) => `
              <button type="button" class="coach-prompt-card coach-prompt-btn" data-q="${BV.esc(pr.q)}">
                <span class="cpc-icon">${pr.icon}</span>
                <span class="cpc-text">
                  <strong>${BV.esc(pr.label)}</strong>
                  <small>${BV.esc(pr.sub)}</small>
                </span>
              </button>
            `
          )
          .join("")}
      </div>

      <form id="coach-ask-form" class="tag-input-row coach-composer-v2">
        <input
          type="text"
          id="coach-question-input"
          class="search-input tag-field"
          style="text-transform:none;"
          maxlength="380"
          placeholder="Ask Vault AI anything — e.g. 'Build my best Gem Grab & Bounty draft pool' or click any brawler icon above..."
        />
        <button type="submit" id="coach-ask-btn" class="btn btn-gold">Ask Vault AI →</button>
      </form>

      <div id="coach-feed" class="overview-stack"></div>
    </section>
  `;

  document.getElementById("coach-new-chat-btn").addEventListener("click", startNewChat);
  document.getElementById("coach-ask-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("coach-question-input");
    const q = input.value.trim();
    input.value = "";
    askAiCoach(q);
  });
  document.querySelectorAll(".coach-prompt-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.q || "";
      askAiCoach(q);
    });
  });
  document.querySelectorAll("[data-ask-brawler]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const bName = btn.dataset.askBrawler;
      if (bName) {
        askAiCoach(`Give me a detailed Ranked guide for my ${bName}: best maps/modes, exact Pro Build (Star Power, Gadget, Gears), best matchups & counters, and whether I should prioritize upgrading or playing ${bName} in Ranked.`);
      }
    });
  });

  renderChatHistoryBar();
  renderCoachFeed();
  updateCoachQuotaBadge();
  if (!COACH_STATE.usage) refreshCoachUsage();
}

function renderCoachWorkspace() {
  const ws = document.getElementById("coach-workspace");
  const p = COACH_STATE.profile;
  if (!ws || !p) return;

  const isClub = COACH_STATE.type === "club";
  const bm = p.community_benchmark || {};
  const commMed = bm.median_trophies || 25000;
  const commDiff = (isClub ? p.avg_trophies : p.trophies) - commMed;
  const diffTxt = `${commDiff >= 0 ? "+" : "-"}${Math.abs(commDiff).toLocaleString()} 🏆`;
  const commLabel = bm.sample_players ? `vs Community (${commMed.toLocaleString()})` : "vs Community Avg";
  const bs = p.battle_stats || {};
  const ri = !isClub ? (p.ranked_info || {}) : {};
  const rkStyle = BV.getRankedDivisionStyle ? BV.getRankedDivisionStyle(ri.division) : { icon: "⚔", color: "#f5b727" };
  const rankedPillHtml = !isClub && BV.renderRankedBadgeHtml ? BV.renderRankedBadgeHtml(ri, true) : "";
  const rankedTileLbl = ri.is_live_verified
    ? `Ranked (${ri.ranked_score ?? "--"}/100${ri.ranked_games ? ` • ${ri.ranked_win_rate ?? "--"}% WR` : ""})`
    : "Ranked (Est.)";
  const rankedTileVal = ri.tier_name ? `${rkStyle.icon} ${ri.tier_name}` : "Unranked";

  const kpis = isClub
    ? `
      <div class="stat-tile"><span>Avg Member 🏆</span><strong class="gold-text">🏆 ${p.avg_trophies.toLocaleString()}</strong></div>
      <div class="stat-tile"><span>${commLabel}</span><strong class="${commDiff >= 0 ? "green-text" : "red-text"}">${diffTxt}</strong></div>
      <div class="stat-tile"><span>Members</span><strong>${p.member_count} / 30</strong></div>
      <div class="stat-tile"><span>Vault Score</span><strong class="gold-text">${p.rating?.score ?? "--"} / 10</strong></div>
    `
    : `
      <div class="stat-tile" title="${ri.is_live_verified ? `Live from Ranked battlelog (${ri.elo_range || ""} Elo${ri.peak_name ? ` • Peak: ${ri.peak_name}` : ""})` : "Estimated from Lv 11 depth & rating — play 1 Ranked game to lock in live rank"}"><span>${BV.esc(rankedTileLbl)}</span><strong style="color:${rkStyle.color};">${BV.esc(rankedTileVal)}</strong></div>
      <div class="stat-tile"><span>Trophies</span><strong class="gold-text">🏆 ${p.trophies.toLocaleString()}</strong></div>
      <div class="stat-tile"><span>${commLabel}</span><strong class="${commDiff >= 0 ? "green-text" : "red-text"}">${diffTxt}</strong></div>
      <div class="stat-tile"><span>Tracked WR (${bs.matches_analyzed || 0}g)</span><strong class="${(bs.win_rate ?? 50) >= 55 ? "green-text" : "red-text"}">${bs.win_rate != null ? `${bs.win_rate}%` : "N/A"}</strong></div>
      <div class="stat-tile"><span>Level 11s${bm.lv11_top_pct != null ? ` (Top ${bm.lv11_top_pct}%)` : ""}</span><strong class="green-text">${p.power11_count} / ${p.brawlers_owned}</strong></div>
      <div class="stat-tile"><span>Vault Score</span><strong class="gold-text">${p.rating?.score ?? "--"} / 10</strong></div>
    `;

  const lookupHref = isClub
    ? `/lookup/?club=${encodeURIComponent(p.tag)}`
    : `/lookup/?player=${encodeURIComponent(p.tag)}`;

  const tabsHtml = isClub
    ? `
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "chat" ? "active" : ""}" data-ctab="chat">✦ AI Chat</button>
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "plan" ? "active" : ""}" data-ctab="plan">📋 Clan Action Plan</button>
    `
    : `
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "chat" ? "active" : ""}" data-ctab="chat">✦ AI Chat</button>
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "roadmap" ? "active" : ""}" data-ctab="roadmap">🗺 Goal Roadmap</button>
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "plan" ? "active" : ""}" data-ctab="plan">📋 Action Plan</button>
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "upgrade" ? "active" : ""}" data-ctab="upgrade">⬆ Upgrade Guide</button>
      <button type="button" class="lookup-dyn-tab ${COACH_STATE.subTab === "mappool" ? "active" : ""}" data-ctab="mappool">🗺 Map Pool</button>
    `;

  ws.innerHTML = `
    <div class="panel dyn-fade">
      <div class="profile-top-row" style="margin-bottom:12px;">
        <div class="profile-ident-row">
          ${!isClub ? `<img src="${BV.resolveProfileIconUrl(p.icon_id)}" alt="${BV.esc(p.name)}" class="profile-icon-lg" onerror="this.onerror=null;this.style.display='none'" />` : ""}
          <div>
            <h2 class="brawl-title profile-name">${isClub ? "🛡 " : ""}${BV.esc(p.name)}</h2>
            <div class="profile-tag-row">
              <span class="profile-tag">${BV.esc(p.tag)}</span>
              ${rankedPillHtml}
            </div>
          </div>
        </div>
        <div class="profile-actions">
          <a href="${lookupHref}" class="btn btn-ghost btn-sm">Stats &amp; Matches →</a>
        </div>
      </div>
      <div class="stats-grid">${kpis}</div>
    </div>

    <nav class="lookup-dyn-tabs" aria-label="AI Coach sections">${tabsHtml}</nav>
    <div id="coach-tab-content"></div>
  `;

  ws.querySelectorAll("[data-ctab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      COACH_STATE.subTab = btn.dataset.ctab;
      ws.querySelectorAll("[data-ctab]").forEach((b) => b.classList.toggle("active", b === btn));
      renderCoachTabContent();
    });
  });

  renderCoachTabContent();
}

const AMBIGUOUS_ENGLISH_BRAWLERS = new Set([
  "MAX", "KIT", "BO", "ASH", "EVE", "SAM", "PAM", "MEG", "MOE", "GUS", "SHADE", "SURGE", "PEARL", "SPIKE", "CROW", "FRANK", "GENE", "GALE", "BELLE", "GRAY", "BERRY", "PENNY", "BULL", "COLT", "JACKY", "SANDY", "AMBER", "WILLOW", "CHARLIE", "CHUCK", "LILY", "PIPER",
]);

function extractMentionedBrawlersHtml(text) {
  const brawlers = COACH_STATE.profile?.brawlers || [];
  if (!text || !brawlers.length) return "";
  const raw = String(text);
  const upper = raw.toUpperCase();
  const found = [];
  const seen = new Set();
  for (const b of brawlers) {
    const nm = (b.name || "").toUpperCase();
    if (!nm || nm.length < 2 || seen.has(nm)) continue;
    const escRe = nm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let matched = false;
    if (AMBIGUOUS_ENGLISH_BRAWLERS.has(nm)) {
      // For English words like "max" or "kit", require explicit bold (**Max** / **MAX**) or TitleCase/ALLCAPS mention
      const titleNm = nm[0] + nm.slice(1).toLowerCase();
      const escTitle = titleNm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matched =
        new RegExp(`\\*\\*(?:${escRe}|${escTitle})\\*\\*`).test(raw) ||
        new RegExp(`(^|[^A-Za-z0-9])(?:${escRe}|${escTitle})([^A-Za-z0-9]|$)`).test(raw);
    } else {
      matched = new RegExp(`(^|[^A-Z0-9])${escRe}([^A-Z0-9]|$)`).test(upper);
    }
    if (matched) {
      seen.add(nm);
      found.push(b);
      if (found.length >= 8) break;
    }
  }
  if (!found.length) return "";
  return `
    <div class="ai-mentioned-strip">
      <div class="ai-mentioned-label">REFERENCED BRAWLERS</div>
      <div class="ai-mentioned-cards">
        ${found
          .map((b) => {
            const img = BV.resolvePortraitUrl("", b.id);
            const isMax = b.power >= 11;
            return `
              <div class="ai-mb-card ${isMax ? "mb-ready" : "mb-locked"}">
                <img src="${img}" alt="${BV.esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                <div class="ai-mb-info">
                  <strong>${BV.esc(b.name)}</strong>
                  <span>${isMax ? "✓ LV 11 Ranked" : `LV ${b.power} (Needs 11)`}</span>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function renderCoachFeed() {
  const feed = document.getElementById("coach-feed");
  if (!feed) return;
  if (!COACH_STATE.messages.length) {
    feed.innerHTML = `
      <div class="ai-coach-output ai-coach-welcome-card">
        <div class="ai-welcome-icon">✦</div>
        <div>
          <strong>Vault AI Coach is ready.</strong>
          <p class="muted-tag" style="margin:4px 0 0;">Click any visual prompt card or brawler portrait above, or type your own Ranked question below.</p>
        </div>
      </div>
    `;
    return;
  }
  feed.innerHTML = COACH_STATE.messages
    .map(
      (msg, idx) => `
        <div class="ai-coach-output ai-coach-card-v2 dyn-fade">
          <div class="coach-msg-head">
            <div class="coach-msg-title-wrap">
              <span class="vault-ai-pill">✦ VAULT AI</span>
              <div class="verdict-eyebrow" style="margin:0;">${BV.esc(msg.title)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              ${msg.ts ? `<span class="coach-msg-time">${BV.esc(formatRelTime(msg.ts))}</span>` : ""}
              ${!msg.loading && msg.text ? `<button type="button" class="btn btn-ghost btn-sm coach-copy-btn" data-copy-idx="${idx}" style="padding:3px 9px;font-size:11px;">Copy</button>` : ""}
            </div>
          </div>
          ${
            msg.loading
              ? `<div class="ai-loading-pulse"><span class="pulse-dot"></span>Analyzing your live roster, Power 11 kits &amp; Ranked meta with Vault AI...</div>`
              : msg.error
                ? `<div class="muted-tag">${BV.esc(msg.error)}</div>`
                : `
                  ${extractMentionedBrawlersHtml(msg.text)}
                  <div class="ai-coach-prose">${formatCoachMarkdown(msg.text)}</div>
                `
          }
        </div>
      `
    )
    .join("");

  feed.querySelectorAll(".coach-copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const m = COACH_STATE.messages[Number(btn.dataset.copyIdx)];
      if (!m?.text) return;
      try {
        await navigator.clipboard.writeText(m.text);
        btn.textContent = "Copied ✓";
        setTimeout(() => { btn.textContent = "Copy"; }, 1400);
      } catch {
        // ignore clipboard denial
      }
    });
  });
}

let coachAskSeq = 0;

async function askAiCoach(question = "") {
  const mySeq = ++coachAskSeq;
  const badge = document.getElementById("coach-status-badge");
  const btn = document.getElementById("coach-ask-btn");
  if (!COACH_STATE.profile) return;
  const targetTag = COACH_STATE.profile.tag;
  const targetType = COACH_STATE.type;
  const startChatId = COACH_STATE.activeChatId;

  // Build multi-turn conversation history (oldest -> newest) from completed turns before adding the new one
  const historyTurns = [];
  const completedPrior = COACH_STATE.messages
    .filter((m) => !m.loading && m.text)
    .slice(0, 4)
    .reverse();
  for (const m of completedPrior) {
    const qText = (m.title || "").replace(/^Q:\s*/, "").trim() || "Full Coaching Breakdown";
    historyTurns.push({ role: "user", text: qText });
    historyTurns.push({ role: "model", text: String(m.text).slice(0, 1400) });
  }

  const entry = {
    title: question ? `Q: ${question}` : "✦ FULL COACHING BREAKDOWN",
    loading: true,
    text: "",
    error: "",
    ts: Date.now(),
  };
  COACH_STATE.messages.unshift(entry);
  COACH_STATE.messages = COACH_STATE.messages.slice(0, 20);
  renderCoachFeed();

  if (badge) badge.textContent = "THINKING...";
  if (btn) btn.disabled = true;

  try {
    const res = await BV.apiFetch("/api/v1/coach", {
      method: "POST",
      body: JSON.stringify({
        target_type: targetType,
        tag: targetTag,
        question,
        history: historyTurns,
      }),
    });
    if (
      mySeq !== coachAskSeq ||
      COACH_STATE.profile?.tag !== targetTag ||
      COACH_STATE.type !== targetType ||
      COACH_STATE.activeChatId !== startChatId
    ) {
      return;
    }
    entry.loading = false;
    if (res.usage) {
      COACH_STATE.usage = res.usage;
      updateCoachQuotaBadge();
    }
    if (res.ai_enabled && res.response) {
      entry.text = res.response;
      if (badge) badge.textContent = "AI LIVE";
      persistActiveChat(question || "Full Breakdown");
    } else {
      entry.error = res.message || "AI Coach could not generate a response right now.";
      if (badge) badge.textContent = "UNAVAILABLE";
    }
  } catch (err) {
    if (mySeq !== coachAskSeq) return;
    entry.loading = false;
    if (err?.status === 401) {
      entry.error = "Your Google session expired — please sign in again to continue using Vault AI Coach.";
      if (badge) badge.textContent = "SIGN IN";
    } else {
      entry.error = err.message || "Could not reach AI Coach.";
      if (badge) badge.textContent = err.status === 429 ? "LIMIT REACHED" : "ERROR";
      if (err.status === 429) refreshCoachUsage();
    }
  } finally {
    if (mySeq === coachAskSeq) {
      if (btn) btn.disabled = false;
      renderCoachFeed();
    }
  }
}

let consumedInitialUrlTab = false;

async function loadCoachTarget(type, rawTag) {
  await BV.authReady;
  const ws = document.getElementById("coach-workspace");
  if (!BV.getAuthUser()) {
    ws.innerHTML = BV.renderAiAuthGate(
      "Sign in with Google to Use AI Coach",
      "Get personalized Vault AI coaching, your 4-stage Goal Roadmap, Action Plan, and Level 11 Upgrade Guide — 100% free with a Google account."
    );
    return;
  }

  const norm = BV.normalizeTag(rawTag);
  const btn = document.getElementById("coach-load-btn");
  if (!norm || norm.length < 4) {
    ws.innerHTML = `<div class="empty-card error-card">Enter a valid Brawl Stars tag (e.g. #2PP).</div>`;
    return;
  }

  document.getElementById("coach-tag-input").value = norm;
  btn.disabled = true;
  btn.textContent = "Loading...";
  ws.innerHTML = typeof BV.renderSkeleton === "function"
    ? BV.renderSkeleton("profile")
    : `<div class="empty-card">Loading live ${type} profile for ${BV.esc(norm)}...</div>`;

  try {
    let data = null;
    let upgradeData = null;
    if (type === "club") {
      data = await BV.apiFetch(`/api/v1/club/${encodeURIComponent(BV.tagForUrl(norm))}`);
    } else {
      const [pData, uData] = await Promise.all([
        BV.fetchPlayer(norm, true),
        BV.apiFetch(`/api/v1/player/${encodeURIComponent(BV.tagForUrl(norm))}/upgrade-guide`).catch(() => null),
      ]);
      data = pData;
      upgradeData = uData;
    }
    COACH_STATE.type = type;
    COACH_STATE.tag = norm;
    const validTabs = type === "club" ? ["chat", "plan"] : ["chat", "roadmap", "plan", "upgrade", "mappool"];
    const urlTab = !consumedInitialUrlTab ? new URLSearchParams(window.location.search).get("tab") : null;
    consumedInitialUrlTab = true;
    COACH_STATE.subTab = urlTab && validTabs.includes(urlTab) ? urlTab : "chat";
    COACH_STATE.profile = data;
    COACH_STATE.upgradeData = upgradeData;

    const savedChats = getChatsForTarget(type, norm);
    const isFirstTime = savedChats.length === 0 && !hasEverChattedTarget(type, norm);
    if (savedChats.length > 0) {
      COACH_STATE.activeChatId = savedChats[0].id;
      COACH_STATE.messages = savedChats[0].messages.map((m) => ({ ...m, loading: false }));
    } else {
      COACH_STATE.activeChatId = null;
      COACH_STATE.messages = [];
    }

    renderCoachWorkspace();
    const coachPanel = document.getElementById("training-coach-panel");
    const coachVisible = !coachPanel || !coachPanel.classList.contains("hidden");
    if (isFirstTime && COACH_STATE.subTab === "chat" && coachVisible) {
      markChattedTarget(type, norm);
      askAiCoach("");
    }
  } catch (err) {
    ws.innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Could not load tag.")}</div>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Load";
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  document.querySelectorAll("[data-ctype]").forEach((btn) => {
    btn.addEventListener("click", () => setCoachType(btn.dataset.ctype));
  });

  document.getElementById("coach-demo-btn")?.addEventListener("click", () => {
    const proTag = BV.DEMO_PRO_TAG || "#9PJC0YYJ0";
    setCoachType("player");
    document.getElementById("coach-tag-input").value = proTag;
    loadCoachTarget("player", proTag);
  });

  document.getElementById("coach-load-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadCoachTarget(COACH_STATE.type, document.getElementById("coach-tag-input").value);
  });

  if (typeof BV.attachPlayerTagAutocomplete === "function") {
    BV.attachPlayerTagAutocomplete(document.getElementById("coach-tag-input"), {
      isEnabled: () => COACH_STATE.type === "player",
      onConfirm: (tag) => loadCoachTarget("player", tag),
    });
  }

  const ws = document.getElementById("coach-workspace");
  const initCoachView = () => {
    if (!BV.getAuthUser()) {
      COACH_STATE.profile = null;
      COACH_STATE.upgradeData = null;
      COACH_STATE.messages = [];
      COACH_STATE.activeChatId = null;
      COACH_STATE.usage = null;
      _cloudChatsSyncedUid = null;
      ws.innerHTML = BV.renderAiAuthGate(
        "Sign in with Google to Use AI Coach",
        "Get personalized Vault AI coaching, your 4-stage Goal Roadmap, Action Plan, and Level 11 Upgrade Guide — 100% free with a Google account."
      );
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const qPlayer = params.get("player");
    const qClub = params.get("club");
    if (qClub) {
      setCoachType("club");
      loadCoachTarget("club", qClub);
    } else if (qPlayer) {
      setCoachType("player");
      loadCoachTarget("player", qPlayer);
    } else {
      const saved = BV.getSavedTag();
      if (saved) {
        document.getElementById("coach-tag-input").value = saved;
        loadCoachTarget("player", saved);
      } else {
        ws.innerHTML = `<div class="empty-card">You're signed in! Click your profile pill at the top right to save your #TAG, or enter any tag above to start AI Coaching.</div>`;
      }
    }
  };

  await BV.authReady;
  await syncChatsFromCloud();
  initCoachView();
  BV.onAuthChange(async () => {
    await syncChatsFromCloud();
    initCoachView();
  });
});
