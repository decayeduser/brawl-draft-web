// ============================================================================
// BrawlVault Player & Club Lookup (Live Community Benchmarks + Deep Match Info)
// ============================================================================

const DEFAULT_BENCHMARK_TROPHIES = 35000;

const LOOKUP_STATE = {
  type: "player",
  subTab: "overview",
  matchFilter: "all",
  matchMode: "",
  historyMetric: "trophies",
  brawlerSearch: "",
  brawlerFilter: "all",
  brawlerSort: "trophies",
  selectedBrawler: null,
  clubTab: "overview",
  clubSearch: "",
  clubFilter: "all",
  clubSort: "trophies_desc",
  lastPlayer: null,
  lastClub: null,
  lastRating: null,
  lastVerdict: null,
  lastEnrichedMatches: [],
  lastHistory: [],
  draftGradesCache: {},
  sessionCache: {},
};

const RECENT_KEY = "bv_recent_lookups";

function getRecentLookups() {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]") || [];
  } catch {
    return [];
  }
}

function saveRecentLookup(type, tag, name) {
  const norm = BV.normalizeTag(tag);
  if (!norm) return;
  const list = getRecentLookups().filter((x) => !(x.type === type && x.tag === norm));
  list.unshift({ type, tag: norm, name: name || norm });
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {
    // ignore
  }
  renderRecentSearches();
}

function renderRecentSearches() {
  const bar = document.getElementById("recent-searches-bar");
  if (!bar) return;
  const list = getRecentLookups();
  if (!list.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = `
    <span class="recent-lbl">Recent:</span>
    ${list
      .map(
        (x) => `
          <button type="button" class="recent-chip" data-rtype="${BV.esc(x.type)}" data-rtag="${BV.esc(x.tag)}">
            <span>${x.type === "club" ? "🛡" : "👤"} ${BV.esc(x.name)}</span>
            <small>${BV.esc(x.tag)}</small>
          </button>
        `
      )
      .join("")}
  `;
  bar.querySelectorAll(".recent-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.rtype;
      const tag = btn.dataset.rtag;
      setLookupType(t);
      document.getElementById("lookup-tag-input").value = tag;
      runLookup(t, tag);
    });
  });
}

function renderRatingRing(score, grade) {
  const r = 46;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0.05, Math.min(1, score / 10));
  const offset = circ * (1 - pct);
  return `
    <div class="rating-ring-wrap">
      <svg class="rating-ring-svg" viewBox="0 0 112 112" aria-hidden="true">
        <circle class="rating-ring-bg" cx="56" cy="56" r="${r}" />
        <circle class="rating-ring-fg" cx="56" cy="56" r="${r}" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
      </svg>
      <div class="rating-ring-center">
        <strong>${score.toFixed(1)}</strong>
        <span>/ 10</span>
      </div>
    </div>
    <div class="rating-grade">${BV.esc(grade)}</div>
  `;
}

function setLookupType(type) {
  LOOKUP_STATE.type = type;
  document.querySelectorAll(".lookup-type-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.type === type);
  });
  const input1 = document.getElementById("lookup-tag-input");
  const input2 = document.getElementById("lookup-tag-input-2");
  const input3 = document.getElementById("lookup-tag-input-3");
  const btn = document.getElementById("lookup-btn");
  if (type === "compare") {
    input1.placeholder = "Player 1 Tag (#2PP)";
    input2.classList.remove("hidden");
    input3?.classList.add("hidden");
    btn.textContent = "Battle";
  } else if (type === "scout") {
    input1.placeholder = "Enemy #1 Tag (#2PP)";
    input2.placeholder = "Enemy #2 Tag (optional)";
    input2.classList.remove("hidden");
    input3?.classList.remove("hidden");
    btn.textContent = "Scout Team";
  } else {
    input1.placeholder = type === "club" ? "Enter Clan Tag (e.g. #2PP)" : "Enter Player Tag (e.g. #2PP)";
    input2.placeholder = "Player 2 Tag (e.g. #800)";
    input2.classList.add("hidden");
    input3?.classList.add("hidden");
    btn.textContent = "Search";
  }
}

function scoreColorClass(score) {
  if (score >= 7.8) return "score-elite";
  if (score >= 6.4) return "score-good";
  if (score >= 5.0) return "score-mid";
  return "score-low";
}

function formatBattleType(type) {
  const map = {
    ranked: "Trophy Match",
    soloRanked: "Ranked (Solo)",
    teamRanked: "Ranked (Team)",
    championshipChallenge: "Championship",
    challenge: "Challenge",
    friendly: "Friendly",
    tournament: "Tournament",
    regular: "Trophy Match",
  };
  return map[type] || BV.formatMode(type || "Match");
}

function parseBattleTime(raw) {
  if (!raw) return null;
  // Supercell format: 20261122T183412.000Z
  const m = String(raw).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
  if (!m) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatTimeAgo(raw) {
  const dt = parseBattleTime(raw);
  if (!dt) return "";
  const sec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function formatDuration(sec) {
  if (typeof sec !== "number" || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function formatSignedTrophies(diff) {
  const abs = Math.abs(Math.round(diff)).toLocaleString();
  return diff >= 0 ? `+${abs} 🏆` : `-${abs} 🏆`;
}

function getBreakdownItem(rating, labelPrefix) {
  const item = (rating?.breakdown || []).find((b) => b.label.startsWith(labelPrefix));
  if (!item) return { score: 0, max: 0, gap: 0 };
  return {
    score: item.score,
    max: item.max,
    gap: Math.max(0, Number((item.max - item.score).toFixed(2))),
  };
}

// ============================================================================
// Strict 50k-Benchmark Rating Engine (Matches Pi Backend & Works Immediately)
// ============================================================================
function computeStrictPlayerRating(p) {
  const bs = p.battle_stats || {};
  const trophies = p.trophies || 0;
  const highest = p.highest_trophies || trophies;
  const v3 = p.victories_3v3 || 0;
  const soloV = p.solo_victories || 0;
  const duoV = p.duo_victories || 0;
  const p11 = p.power11_count || 0;
  const avgPower = p.avg_power || 1;
  const maxTier = p.max_tier_brawlers || 0;
  const sample = (bs.wins || 0) + (bs.losses || 0);
  const wr = bs.win_rate != null ? bs.win_rate / 100 : null;
  const spRate = bs.star_player_rate != null ? bs.star_player_rate / 100 : null;

  // 1. Trophies & Peak (0..2.5) — 50,000 = exact 1.25/2.5 (50% avg), 100,000+ = 2.5/2.5
  const effectiveTrophies = Math.max(trophies, Math.floor(highest * 0.94));
  const trophyScore = Math.min(2.5, (effectiveTrophies / 100000) * 2.5);

  // 2. 3v3 Experience (0..2.0) — ~7k avg, 18k+ max; penalized if Showdown-inflated (<55% 3v3)
  const rawExp = Math.min(2.0, Math.pow(v3 / 18000, 0.90) * 2.0);
  const totalAllWins = Math.max(1, v3 + soloV + duoV);
  const share3v3 = v3 / totalAllWins;
  const expScore = rawExp * (share3v3 < 0.55 ? 0.78 : 1.0);

  // 3. Lv 11 Roster Depth (0..2.0) — ~35-40 Lv11 avg, 65+ Lv11 max
  const p11Part = Math.min(1.5, (p11 / 65) * 1.5);
  const avgPPart = Math.min(0.5, Math.max(0, (avgPower - 7.0) / 4.0) * 0.5);
  const rosterScore = Math.min(2.0, p11Part + avgPPart);

  // 4. Recent Win Rate (0..2.0) — <=45% = 0, 55% = 0.67, 60% = 1.0, 75%+ = 2.0
  let wrScore = 0.85;
  if (wr != null && sample >= 3) {
    const conf = Math.min(1.0, sample / 15.0);
    const rawWr = Math.max(0, Math.min(2.0, ((wr - 0.45) / 0.30) * 2.0));
    wrScore = conf * rawWr + (1 - conf) * 0.85;
  }

  // 5. Carry & 1k+ Mastery (0..1.5) — 35% SP + 45 brawlers at 1k+ maxes category
  let spPart = 0.35;
  if (spRate != null && sample >= 3) {
    spPart = Math.min(0.75, (spRate / 0.35) * 0.75);
  }
  const tierPart = Math.min(0.75, (maxTier / 45) * 0.75);
  const carryScore = Math.min(1.5, spPart + tierPart);

  const total = Number(
    Math.min(10.0, Math.max(0.5, trophyScore + expScore + rosterScore + wrScore + carryScore)).toFixed(1)
  );

  let grade = "BEGINNER";
  if (total >= 9.0) grade = "ESPORTS / MASTERS";
  else if (total >= 7.8) grade = "LEGENDARY";
  else if (total >= 6.6) grade = "ABOVE AVERAGE";
  else if (total >= 5.2) grade = "AVERAGE TIER";
  else if (total >= 3.8) grade = "BELOW AVERAGE";
  else if (total >= 2.5) grade = "CASUAL / GRINDING";

  const benchTrophies = p.community_benchmark?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;

  return {
    score: total,
    grade,
    benchmark_trophies: benchTrophies,
    share_3v3_pct: Math.round(share3v3 * 100),
    breakdown: [
      { label: "Trophies & Peak", score: Number(trophyScore.toFixed(2)), max: 2.5 },
      { label: "3v3 Experience", score: Number(expScore.toFixed(2)), max: 2.0 },
      { label: "Lv 11 Roster Depth", score: Number(rosterScore.toFixed(2)), max: 2.0 },
      { label: "Tracked Win Rate", score: Number(wrScore.toFixed(2)), max: 2.0 },
      { label: "Carry & 1k+ Mastery", score: Number(carryScore.toFixed(2)), max: 1.5 },
    ],
  };
}

function computeStrictClubRating(c) {
  const members = c.members || [];
  const count = c.member_count || members.length || 0;
  const avgTrophies = c.avg_trophies || 0;
  const top5 = members.slice(0, 5);
  const topAvg = top5.length ? top5.reduce((s, m) => s + (m.trophies || 0), 0) / top5.length : 0;

  const avgScore = Math.min(5.0, (avgTrophies / 100000) * 5.0);
  const fillScore = Math.min(2.5, Math.pow(count / 30, 1.4) * 2.5);
  const topScore = Math.min(2.5, (topAvg / 110000) * 2.5);
  const total = Number(Math.min(10.0, Math.max(0.5, avgScore + fillScore + topScore)).toFixed(1));

  let grade = "CASUAL / REBUILDING";
  if (total >= 8.8) grade = "ELITE / TOP LADDER";
  else if (total >= 7.4) grade = "COMPETITIVE";
  else if (total >= 6.0) grade = "ABOVE AVERAGE";
  else if (total >= 4.8) grade = "AVERAGE TIER";
  else if (total >= 3.5) grade = "BELOW AVERAGE";

  const benchTrophies = c.community_benchmark?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;

  return {
    score: total,
    grade,
    benchmark_trophies: benchTrophies,
    breakdown: [
      { label: "Avg Trophies", score: Number(avgScore.toFixed(2)), max: 5.0 },
      { label: "Roster Fill (/30)", score: Number(fillScore.toFixed(2)), max: 2.5 },
      { label: "Top 5 Aces", score: Number(topScore.toFixed(2)), max: 2.5 },
    ],
  };
}

// ============================================================================
// Deep Per-Match Enrichment & Judging
// ============================================================================
function enrichMatch(m) {
  const teams = m.teams || [];
  const players = m.players || [];
  const allP = teams.length ? teams.flat() : players;

  const selfP = allP.find((pl) => pl.is_self);
  const spP = allP.find((pl) => pl.is_star_player);

  const selfPower = m.brawler_power || selfP?.power || 0;
  const selfTrophies = m.brawler_trophies || selfP?.trophies || 0;
  const starPlayerName = m.star_player_name || spP?.name || "";
  const starPlayerBrawler = m.star_player_brawler || spP?.brawler || "";

  const validTr = allP.map((x) => x.trophies).filter((t) => t > 0);
  const lobbyAvgTrophies =
    m.lobby_avg_trophies ?? (validTr.length ? Math.round(validTr.reduce((a, b) => a + b, 0) / validTr.length) : null);

  let allyAvgTrophies = m.ally_avg_trophies ?? null;
  let enemyAvgTrophies = m.enemy_avg_trophies ?? null;
  let allyAvgPower = m.ally_avg_power ?? null;
  let enemyAvgPower = m.enemy_avg_power ?? null;
  let underleveledAllies = 0;
  let underleveledEnemies = 0;

  if (teams.length === 2) {
    const aTr = teams[0].map((x) => x.trophies).filter((t) => t > 0);
    const eTr = teams[1].map((x) => x.trophies).filter((t) => t > 0);
    const aPw = teams[0].map((x) => x.power).filter((pw) => pw > 0);
    const ePw = teams[1].map((x) => x.power).filter((pw) => pw > 0);
    if (allyAvgTrophies == null && aTr.length) allyAvgTrophies = Math.round(aTr.reduce((a, b) => a + b, 0) / aTr.length);
    if (enemyAvgTrophies == null && eTr.length) enemyAvgTrophies = Math.round(eTr.reduce((a, b) => a + b, 0) / eTr.length);
    if (allyAvgPower == null && aPw.length) allyAvgPower = Number((aPw.reduce((a, b) => a + b, 0) / aPw.length).toFixed(1));
    if (enemyAvgPower == null && ePw.length) enemyAvgPower = Number((ePw.reduce((a, b) => a + b, 0) / ePw.length).toFixed(1));
    underleveledAllies = teams[0].filter((x) => x.power > 0 && x.power < 11).length;
    underleveledEnemies = teams[1].filter((x) => x.power > 0 && x.power < 11).length;
  }

  const trophyDiff = allyAvgTrophies != null && enemyAvgTrophies != null ? enemyAvgTrophies - allyAvgTrophies : null;
  const powerDiff = allyAvgPower != null && enemyAvgPower != null ? Number((allyAvgPower - enemyAvgPower).toFixed(1)) : null;

  let lobbyTier = null;
  let lobbyTierCls = "lt-mid";
  if (lobbyAvgTrophies != null) {
    if (lobbyAvgTrophies >= 1000) {
      lobbyTier = "1K+ SWEAT LOBBY";
      lobbyTierCls = "lt-high";
    } else if (lobbyAvgTrophies >= 750) {
      lobbyTier = "HIGH LADDER";
      lobbyTierCls = "lt-good";
    } else if (lobbyAvgTrophies >= 450) {
      lobbyTier = "MID LADDER";
      lobbyTierCls = "lt-mid";
    } else {
      lobbyTier = "LOW / BOT LOBBY";
      lobbyTierCls = "lt-low";
    }
  }

  // Judge the individual match outcome
  let verdict = "";
  let verdictCls = "mv-neutral";
  let judgmentText = "";

  if (m.result === "victory") {
    if (lobbyAvgTrophies != null && lobbyAvgTrophies < 450) {
      verdict = "LOW LOBBY WIN";
      verdictCls = "mv-warn";
      judgmentText = `Easy win in a low ${lobbyAvgTrophies.toLocaleString()} 🏆 average lobby — doesn't prove much competitively.`;
    } else if (m.star_player && trophyDiff != null && trophyDiff >= 80) {
      verdict = "🔥 UPSET CARRY";
      verdictCls = "mv-elite";
      judgmentText = `You earned Star Player and beat enemies averaging +${trophyDiff} 🏆 more per brawler — huge carry.`;
    } else if (m.star_player) {
      verdict = "★ CARRY WIN";
      verdictCls = "mv-elite";
      judgmentText = `You carried the match as Star Player${lobbyAvgTrophies ? ` in a ${lobbyAvgTrophies.toLocaleString()} 🏆 lobby` : ""}.`;
    } else if ((trophyDiff != null && trophyDiff >= 100) || (powerDiff != null && powerDiff <= -0.6)) {
      verdict = "🔥 UPSET WIN";
      verdictCls = "mv-good";
      judgmentText = `Underdog win — enemy team had higher average ${trophyDiff != null && trophyDiff >= 100 ? `brawler trophies (+${trophyDiff} 🏆)` : `Power Level (${enemyAvgPower} vs ${allyAvgPower})`}.`;
    } else if (powerDiff != null && powerDiff >= 0.8) {
      verdict = "POWER ADV. WIN";
      verdictCls = "mv-neutral";
      judgmentText = `Expected win — your team out-leveled opponents (Avg Lv ${allyAvgPower} vs Lv ${enemyAvgPower}).`;
    } else {
      verdict = "SOLID WIN";
      verdictCls = "mv-good";
      judgmentText = `Clean victory${lobbyAvgTrophies ? ` in an even ${lobbyAvgTrophies.toLocaleString()} 🏆 lobby` : ""}.`;
    }
  } else if (m.result === "defeat") {
    if (m.star_player) {
      verdict = "👑 TEAM SOLD";
      verdictCls = "mv-warn";
      judgmentText = `You still won Star Player despite losing — your teammates couldn't close it out.`;
    } else if (powerDiff != null && powerDiff <= -0.7) {
      verdict = "⚠️ OUT-LEVELED";
      verdictCls = "mv-warn";
      judgmentText = `Tough power gap: your team averaged Lv ${allyAvgPower} vs enemy Lv ${enemyAvgPower} (${underleveledAllies} under-Lv11 ally).`;
    } else if ((trophyDiff != null && trophyDiff <= -100) || (powerDiff != null && powerDiff >= 0.7)) {
      verdict = "💀 THROWN GAME";
      verdictCls = "mv-bad";
      judgmentText = `Bad loss — your team had the advantage (${powerDiff >= 0.7 ? `Lv ${allyAvgPower} vs Lv ${enemyAvgPower}` : `higher brawler trophies`}) and still dropped it.`;
    } else if (lobbyAvgTrophies != null && lobbyAvgTrophies < 450) {
      verdict = "💀 LOW LOBBY LOSS";
      verdictCls = "mv-bad";
      judgmentText = `Losing in a ${lobbyAvgTrophies.toLocaleString()} 🏆 average lobby is rough — tighten positioning and draft picks.`;
    } else {
      verdict = "TOUGH LOSS";
      verdictCls = "mv-bad";
      judgmentText = `Lost a ${lobbyAvgTrophies ? `${lobbyAvgTrophies.toLocaleString()} 🏆 ` : ""}match${starPlayerName ? ` — enemy/lobby MVP was ${starPlayerName} (${starPlayerBrawler || "SP"})` : ""}.`;
    }
  } else if (m.result === "draw") {
    verdict = "DRAW";
    verdictCls = "mv-neutral";
    judgmentText = "Dead-even match ending in a draw.";
  } else {
    verdict = "OTHER";
    verdictCls = "mv-neutral";
    judgmentText = "Special mode or unrecorded match outcome.";
  }

  return {
    ...m,
    selfPower,
    selfTrophies,
    starPlayerName,
    starPlayerBrawler,
    lobbyAvgTrophies,
    allyAvgTrophies,
    enemyAvgTrophies,
    allyAvgPower,
    enemyAvgPower,
    trophyDiff,
    powerDiff,
    underleveledAllies,
    underleveledEnemies,
    lobbyTier,
    lobbyTierCls,
    verdict,
    verdictCls,
    judgmentText,
    timeAgo: formatTimeAgo(m.battle_time),
    durationLabel: formatDuration(m.duration),
  };
}

// ============================================================================
// Blunt Judging Verdict Builders (Live Community Benchmark)
// ============================================================================
function buildPlayerVerdict(p, rating, enrichedMatches) {
  const trophies = p.trophies || 0;
  const highest = p.highest_trophies || trophies;
  const cb = p.community_benchmark;
  const benchTrophies = cb?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
  const benchK = Math.round(benchTrophies / 1000);
  const diffBench = trophies - benchTrophies;
  const benchTag = cb?.is_live ? `${benchK}k community avg` : `${benchK}k avg`;
  const bs = p.battle_stats || {};
  const v3 = p.victories_3v3 || 0;
  const sd = (p.solo_victories || 0) + (p.duo_victories || 0);
  const share3v3 = Math.round((v3 / Math.max(1, v3 + sd)) * 100);
  const peakDrop = Math.max(0, highest - trophies);

  const validLobbies = enrichedMatches.map((m) => m.lobbyAvgTrophies).filter((x) => x != null);
  const avgLobby = validLobbies.length
    ? Math.round(validLobbies.reduce((a, b) => a + b, 0) / validLobbies.length)
    : null;

  let toneCls = "verdict-mid";
  let badge = "AVERAGE TIER";
  let headline = "";

  if (rating.score >= 8.5) {
    toneCls = "verdict-elite";
    badge = "CERTIFIED ELITE";
    headline = `Legit top-tier account (${trophies.toLocaleString()} 🏆) — comfortably clearing the ${benchTrophies.toLocaleString()} 🏆 community benchmark across trophies, roster depth, and 3v3 mastery.`;
  } else if (rating.score >= 6.8) {
    toneCls = "verdict-good";
    badge = "ABOVE AVERAGE";
    headline = `Solid competitive account, clearly above the ${benchTrophies.toLocaleString()} 🏆 benchmark — a few weak spots still separate you from true Masters/Esports territory.`;
  } else if (rating.score >= 5.2) {
    toneCls = "verdict-mid";
    badge = "COMPETITIVE MID";
    headline = `Solid mid-ladder account around the ${benchTrophies.toLocaleString()} 🏆 mark — push 70k+ trophies and 45+ Lv 11s to truly stand out.`;
  } else if (rating.score >= 3.5) {
    toneCls = "verdict-warn";
    badge = "DEVELOPING";
    headline = `Room to grow vs the ${benchTrophies.toLocaleString()} 🏆 community benchmark — closing gaps in 3v3 wins and Lv 11 depth will jump your rating fast.`;
  } else {
    toneCls = "verdict-harsh";
    badge = "ROOKIE / CASUAL";
    headline = `Early progression stage (${formatSignedTrophies(diffBench)} vs ${benchTag}) — focus on maxing meta brawlers and 3v3 fundamentals.`;
  }

  const callouts = [];

  // 1. Trophies vs Community Benchmark
  if (trophies < benchTrophies * 0.65) {
    callouts.push({
      tone: "bad",
      text: `Trophies (${trophies.toLocaleString()} 🏆): ${Math.abs(diffBench).toLocaleString()} below the ${benchTrophies.toLocaleString()} 🏆 ${benchTag}.`,
    });
  } else if (trophies < benchTrophies) {
    callouts.push({
      tone: "warn",
      text: `Trophies (${trophies.toLocaleString()} 🏆): ${Math.abs(diffBench).toLocaleString()} short of the ${benchTrophies.toLocaleString()} 🏆 ${benchTag}.`,
    });
  } else if (trophies < 65000) {
    callouts.push({
      tone: "mid",
      text: `Trophies (${trophies.toLocaleString()} 🏆): ${formatSignedTrophies(diffBench)} vs the ${benchTrophies.toLocaleString()} 🏆 ${benchTag}. Push 70k+ to separate yourself.`,
    });
  } else if (trophies < 90000) {
    callouts.push({
      tone: "good",
      text: `Trophies (${trophies.toLocaleString()} 🏆): ${formatSignedTrophies(diffBench)} above the ${benchTag} — strong ladder grind.`,
    });
  } else {
    callouts.push({
      tone: "good",
      text: `Trophies (${trophies.toLocaleString()} 🏆): massive ${formatSignedTrophies(diffBench)} above the ${benchTag} — top-end trophy pusher.`,
    });
  }

  // 2. Showdown Inflation vs Real 3v3
  if (share3v3 < 50) {
    callouts.push({
      tone: "bad",
      text: `Showdown-inflated record: only ${share3v3}% of your wins are 3v3 (${v3.toLocaleString()} 3v3 vs ${sd.toLocaleString()} Solo/Duo). Bush-camping Solo/Duo doesn't translate to Ranked 3v3 skill.`,
    });
  } else if (v3 < 5000) {
    callouts.push({
      tone: "warn",
      text: `Light 3v3 experience: only ${v3.toLocaleString()} 3v3 wins (competitive baseline is ~5,000+, elite is 15,000+).`,
    });
  } else if (v3 >= 12000) {
    callouts.push({
      tone: "good",
      text: `Battle-tested in 3v3: ${v3.toLocaleString()} 3v3 wins (${share3v3}% of all wins) — real team-mode experience.`,
    });
  }

  // 3. Lv 11 Roster check
  if ((p.power11_count || 0) < 15) {
    callouts.push({
      tone: "bad",
      text: `Tiny Lv 11 pool (${p.power11_count || 0} / ${p.brawlers_owned || 0}): way too shallow for Mythic/Legendary drafts where 35–40+ maxed brawlers is the norm.`,
    });
  } else if ((p.power11_count || 0) < 35) {
    callouts.push({
      tone: "warn",
      text: `Below-average Lv 11 depth (${p.power11_count || 0} maxed, avg power ${p.avg_power || 1}): you'll still get out-drafted on narrow map pools.`,
    });
  } else if ((p.power11_count || 0) >= 55) {
    callouts.push({
      tone: "good",
      text: `Deep Ranked arsenal: ${p.power11_count || 0} Level 11 brawlers (avg Lv ${p.avg_power || 1}) — ready for any ban phase.`,
    });
  }

  // 4. Recent Form + Lobby Difficulty
  if (bs.win_rate != null) {
    const lobbyNote =
      avgLobby != null
        ? avgLobby < 500
          ? ` (and that's in soft ${avgLobby.toLocaleString()} 🏆 average lobbies)`
          : avgLobby >= 950
            ? ` against sweaty ${avgLobby.toLocaleString()} 🏆 lobbies`
            : ` in ${avgLobby.toLocaleString()} 🏆 average lobbies`
        : "";
    if (bs.win_rate < 48) {
      callouts.push({
        tone: "bad",
        text: `Bleeding games: ${bs.win_rate}% recent win rate (${bs.wins}W–${bs.losses}L)${lobbyNote}. You're losing more than you win right now.`,
      });
    } else if (bs.win_rate >= 65 && (avgLobby == null || avgLobby >= 700)) {
      callouts.push({
        tone: "good",
        text: `Hot form: ${bs.win_rate}% win rate (${bs.wins}W–${bs.losses}L)${lobbyNote} with ${bs.star_player_rate ?? 0}% Star Player rate.`,
      });
    } else if (avgLobby != null && avgLobby < 500 && bs.win_rate >= 60) {
      callouts.push({
        tone: "warn",
        text: `Inflated recent WR (${bs.win_rate}%): average opponent/lobby brawler is only ${avgLobby.toLocaleString()} 🏆 — low-trophy farming, not high-ladder proof.`,
      });
    } else if (bs.star_player_rate != null && bs.star_player_rate < 12) {
      callouts.push({
        tone: "warn",
        text: `Low carry impact: only ${bs.star_player_rate}% Star Player rate (${bs.star_players} awards) — teammates are doing the heavy lifting.`,
      });
    }
  }

  if (peakDrop >= 2500) {
    callouts.push({
      tone: "warn",
      text: `Down ${peakDrop.toLocaleString()} 🏆 from peak (${highest.toLocaleString()} 🏆) — either seasonal reset decay or a rough tilt streak.`,
    });
  }

  return {
    toneCls,
    badge,
    headline,
    diff50k: diffBench,
    benchTrophies,
    benchTag,
    avgLobby,
    callouts: callouts.slice(0, 5),
  };
}

function buildClubVerdict(c, rating) {
  const members = c.members || [];
  const count = c.member_count || members.length || 0;
  const avg = c.avg_trophies || 0;
  const cb = c.community_benchmark;
  const benchTrophies = cb?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
  const benchK = Math.round(benchTrophies / 1000);
  const diffBench = avg - benchTrophies;
  const benchTag = cb?.is_live ? `${benchK}k community avg` : `${benchK}k avg`;

  const sortedTr = members.map((m) => m.trophies || 0).sort((a, b) => a - b);
  const median = sortedTr.length ? sortedTr[Math.floor(sortedTr.length / 2)] : 0;
  const under30k = members.filter((m) => (m.trophies || 0) < 30000).length;
  const t30to50 = members.filter((m) => (m.trophies || 0) >= 30000 && (m.trophies || 0) < 50000).length;
  const t50to65 = members.filter((m) => (m.trophies || 0) >= 50000 && (m.trophies || 0) < 65000).length;
  const t65to80 = members.filter((m) => (m.trophies || 0) >= 65000 && (m.trophies || 0) < 80000).length;
  const over80k = members.filter((m) => (m.trophies || 0) >= 80000).length;
  const top5Avg = members.length
    ? Math.round(members.slice(0, 5).reduce((s, m) => s + (m.trophies || 0), 0) / Math.min(5, members.length))
    : 0;
  const bot5Avg = members.length
    ? Math.round(members.slice(-5).reduce((s, m) => s + (m.trophies || 0), 0) / Math.min(5, members.length))
    : 0;

  let toneCls = "verdict-mid";
  let badge = "AVERAGE CLAN";
  let headline = "";

  if (rating.score >= 8.2) {
    toneCls = "verdict-elite";
    badge = "ELITE CLAN";
    headline = `Legitimate powerhouse clan averaging ${avg.toLocaleString()} 🏆 (${formatSignedTrophies(diffBench)} vs ${benchTag}).`;
  } else if (rating.score >= 6.4) {
    toneCls = "verdict-good";
    badge = "ABOVE AVERAGE";
    headline = `Above-average clan (${avg.toLocaleString()} 🏆 avg) — competitive core, just needs tighter bottom-end recruiting to break into elite tier.`;
  } else if (rating.score >= 4.8) {
    toneCls = "verdict-mid";
    badge = "AVERAGE CLAN";
    headline = `Sitting around the ${benchTrophies.toLocaleString()} 🏆 benchmark. Fine for Mega Pig, not intimidating on leaderboards yet.`;
  } else {
    toneCls = "verdict-harsh";
    badge = "BELOW AVERAGE";
    headline = `Harsh truth: ${avg.toLocaleString()} 🏆 average is ${Math.abs(diffBench).toLocaleString()} ${diffBench < 0 ? "below" : "from"} the ${benchTag}. Too many low-trophy or missing slots.`;
  }

  const callouts = [];
  if (avg < benchTrophies) {
    callouts.push({
      tone: "bad",
      text: `Clan average is ${avg.toLocaleString()} 🏆 (${formatSignedTrophies(diffBench)} vs ${benchTag}) with a median member at ${median.toLocaleString()} 🏆.`,
    });
  } else {
    callouts.push({
      tone: "good",
      text: `Clan average beats the ${benchTag} (${formatSignedTrophies(diffBench)}) with a median member at ${median.toLocaleString()} 🏆.`,
    });
  }

  if (avg - median >= 6000) {
    callouts.push({
      tone: "warn",
      text: `Whale-carried average: mean is ${avg.toLocaleString()} 🏆 but median is only ${median.toLocaleString()} 🏆 — a few top accounts are masking a weaker bottom half.`,
    });
  }

  if (under30k > 0) {
    callouts.push({
      tone: under30k >= 5 ? "bad" : "warn",
      text: `Dead-weight alert: ${under30k} member${under30k === 1 ? "" : "s"} under 30,000 🏆 (${Math.round((under30k / Math.max(1, count)) * 100)}% of roster) pulling your clan rating down.`,
    });
  }

  if (count < 28) {
    callouts.push({
      tone: "bad",
      text: `Underfilled roster (${count}/30): leaving ${30 - count} empty slots wastes ${(30 - count) * 15} Mega Pig tickets every event.`,
    });
  }

  if (top5Avg - bot5Avg >= 25000) {
    callouts.push({
      tone: "warn",
      text: `Massive skill gap: Top 5 average ${top5Avg.toLocaleString()} 🏆 while Bottom 5 average ${bot5Avg.toLocaleString()} 🏆 (${(top5Avg - bot5Avg).toLocaleString()} 🏆 spread).`,
    });
  }

  return {
    toneCls,
    badge,
    headline,
    diff50k: diffBench,
    benchTrophies,
    benchTag,
    median,
    top5Avg,
    bot5Avg,
    buckets: [
      { label: "80k+", count: over80k, cls: "tb-elite" },
      { label: "65k–80k", count: t65to80, cls: "tb-good" },
      { label: "50k–65k", count: t50to65, cls: "tb-avg" },
      { label: "30k–50k", count: t30to50, cls: "tb-warn" },
      { label: "<30k", count: under30k, cls: "tb-low" },
    ],
    callouts: callouts.slice(0, 5),
  };
}

function renderVerdictCard(title, verdict, extraHtml = "") {
  const diffCls = verdict.diff50k >= 0 ? "vdiff-pos" : "vdiff-neg";
  const benchTag = verdict.benchTag || "community avg";
  return `
    <section class="panel verdict-panel ${verdict.toneCls}">
      <div class="verdict-top">
        <div>
          <div class="verdict-eyebrow">${BV.esc(title)}</div>
          <h3 class="verdict-headline">${BV.esc(verdict.headline)}</h3>
        </div>
        <div class="verdict-badges">
          <span class="verdict-badge">${BV.esc(verdict.badge)}</span>
          <span class="verdict-diff ${diffCls}">${formatSignedTrophies(verdict.diff50k)} vs ${BV.esc(benchTag)}</span>
        </div>
      </div>
      ${extraHtml}
      <ul class="verdict-list">
        ${verdict.callouts
          .map(
            (c) =>
              `<li class="v-item v-${c.tone}"><span class="v-dot"></span><span>${BV.esc(c.text)}</span></li>`
          )
          .join("")}
      </ul>
    </section>
  `;
}

// ============================================================================
// Deep Deterministic Coaching (Aligned to Strict 50k+ Benchmarks)
// ============================================================================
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

function generatePlayerCoaching(p, rating) {
  const tips = [];
  const bs = p.battle_stats || {};
  const brawlers = p.brawlers || [];

  // 1. Level 11 Roster Depth + Incomplete Kits
  const rosterItem = getBreakdownItem(rating, "Lv 11");
  const lv10s = brawlers.filter((b) => b.power === 10).sort((a, b) => b.trophies - a.trophies);
  const lv9s = brawlers.filter((b) => b.power === 9).sort((a, b) => b.trophies - a.trophies);
  const lvLow = brawlers.filter((b) => b.power <= 8);
  const nearMax = [...lv10s, ...lv9s];
  const incompleteLv11 = brawlers.filter(
    (b) => b.power >= 11 && ((b.star_powers || []).length === 0 || (b.gadgets || []).length === 0 || (b.gears || []).length < 2)
  );

  if (rosterItem.gap >= 0.1 || p.power11_count < 65 || incompleteLv11.length > 0) {
    const targetP11 = p.power11_count < 12 ? 12 : p.power11_count < 25 ? 25 : p.power11_count < 40 ? 40 : 65;
    const needed = Math.max(0, targetP11 - p.power11_count);
    const top3Cost = nearMax.slice(0, 3).reduce(
      (acc, b) => {
        const c = calcCostTo11(b.power);
        acc.pp += c.pp;
        acc.coins += c.coins;
        return acc;
      },
      { pp: 0, coins: 0 }
    );

    const steps = [];
    if (nearMax.length) {
      const detailed = nearMax.slice(0, 4).map((b) => {
        const c = calcCostTo11(b.power);
        return `${b.name} (Lv ${b.power}: ${c.coins.toLocaleString()} coins / ${c.pp.toLocaleString()} PP)`;
      }).join(" • ");
      steps.push(`Closest brawlers to max right now: ${detailed}.`);
    } else {
      steps.push(`No Lv 9–10 brawlers ready yet (${lvLow.length} brawlers are Lv 1–8). Focus resources on 1 S-tier brawler at a time instead of spreading coins thin.`);
    }
    if (incompleteLv11.length) {
      const missingList = incompleteLv11.slice(0, 4).map((b) => {
        const miss = [];
        if (!(b.star_powers || []).length) miss.push("SP");
        if (!(b.gadgets || []).length) miss.push("Gadget");
        if ((b.gears || []).length < 2) miss.push(`${2 - (b.gears || []).length} Gear`);
        return `${b.name} (needs ${miss.join(" + ")})`;
      }).join(", ");
      steps.push(`Incomplete Lv 11 builds (${incompleteLv11.length} found): ${missingList} — playing half-built Lv 11s costs free wins.`);
    }
    if (p.power11_count < 40) {
      steps.push(`Competitive baseline is ~40 Level 11 brawlers (max score at 65+). Need +${needed} more for your ${targetP11} milestone.`);
    } else if (needed > 0) {
      steps.push(`Push from ${p.power11_count} → ${targetP11} Level 11s (+${needed} more) to max out the 2.0-pt roster category.`);
    }

    const metrics = [
      { label: "Current", value: `${p.power11_count} Lv11` },
      { label: "Lv 10 / Lv 9", value: `${lv10s.length} / ${lv9s.length}` },
      { label: "Avg Power", value: `${p.avg_power}` },
      { label: "Score Room", value: `+${rosterItem.gap.toFixed(2)} pts` },
    ];
    if (nearMax.length) {
      metrics.push({ label: `Next ${Math.min(3, nearMax.length)} Cost`, value: `🪙 ${top3Cost.coins.toLocaleString()}` });
    }

    tips.push({
      impact: rosterItem.gap,
      category: "LV 11 ROSTER DEPTH",
      tag: rosterItem.gap >= 0.7 ? "HIGH IMPACT" : "QUICK WIN",
      title:
        p.power11_count >= 65
          ? (incompleteLv11.length ? `Finish Missing Kits on ${incompleteLv11.length} Lv 11s` : `Maxed Roster Maintained (${p.power11_count} Lv 11s)`)
          : `Grow Maxed Roster: ${p.power11_count} → ${targetP11} Level 11s`,
      summary: `Currently ${rosterItem.score}/${rosterItem.max} pts (${p.power11_count} Lv11, ${lv10s.length} Lv10, ${lv9s.length} Lv9, ${lvLow.length} Lv1–8).`,
      metrics,
      steps,
      ctaHref: "/training/?tab=upgrade",
      ctaLabel: "Open Full Upgrade Guide & Builds →",
    });
  }

  // 2. Trophies & Community Benchmark
  const trophyItem = getBreakdownItem(rating, "Trophies");
  const benchTrophies = p.community_benchmark?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
  const under300 = brawlers.filter((b) => (b.trophies || 0) < 300);
  const mid300to599 = brawlers.filter((b) => (b.trophies || 0) >= 300 && (b.trophies || 0) < 600);
  const mid600to999 = brawlers.filter((b) => (b.trophies || 0) >= 600 && (b.trophies || 0) < 1000);
  const over1k = brawlers.filter((b) => (b.trophies || 0) >= 1000);
  const easyFarm = brawlers
    .filter((b) => (b.trophies || 0) < 700)
    .sort((a, b) => (b.power >= 9 ? 1 : 0) - (a.power >= 9 ? 1 : 0) || (a.trophies || 0) - (b.trophies || 0));

  if (trophyItem.gap >= 0.1) {
    const milestones = [25000, 35000, 50000, 65000, 80000, 100000];
    const nextMs = milestones.find((m) => m > (p.trophies || 0)) || (p.trophies || 0) + 10000;
    const diff = nextMs - (p.trophies || 0);
    const farmTop5 = easyFarm.slice(0, 5);
    const estFarmGain = farmTop5.reduce((sum, b) => sum + Math.max(0, 700 - (b.trophies || 0)), 0);
    const belowPeak = Math.max(0, (p.highest_trophies || 0) - (p.trophies || 0));

    const steps = [];
    if ((p.trophies || 0) < benchTrophies) {
      steps.push(`You're ${(benchTrophies - (p.trophies || 0)).toLocaleString()} 🏆 under the ${benchTrophies.toLocaleString()} 🏆 community benchmark — crossing it is your first real baseline.`);
    }
    if (farmTop5.length) {
      const picks = farmTop5.map((b) => `${b.name} (${b.trophies} → 700 🏆, Lv ${b.power})`).join(" • ");
      steps.push(`Fastest +${estFarmGain.toLocaleString()} 🏆 farm on your account: ${picks}.`);
    }
    if (belowPeak >= 1000) {
      steps.push(`You're ${belowPeak.toLocaleString()} 🏆 under your peak (${p.highest_trophies.toLocaleString()} 🏆). Reclaim lost trophies on comfort Lv 11 brawlers first.`);
    }
    steps.push(`Distribution: ${under300.length} under 300 🏆 • ${mid300to599.length} at 300–599 • ${mid600to999.length} at 600–999 • ${over1k.length} at 1,000+.`);

    const benchK = Math.round(benchTrophies / 1000);
    tips.push({
      impact: trophyItem.gap,
      category: `TROPHIES VS ${benchK}K AVG`,
      tag: (p.trophies || 0) < benchTrophies ? `BELOW ${benchK}K AVG` : trophyItem.gap >= 0.8 ? "HIGH IMPACT" : "STEADY GAIN",
      title: `Push +${diff.toLocaleString()} 🏆 to Hit ${nextMs.toLocaleString()} Trophies`,
      summary: `Currently ${trophyItem.score}/${trophyItem.max} pts — benchmark ${benchTrophies.toLocaleString()} 🏆, maxes at 100,000+ 🏆.`,
      metrics: [
        { label: "Current", value: `🏆 ${(p.trophies || 0).toLocaleString()}` },
        { label: `vs ${benchK}k Avg`, value: formatSignedTrophies((p.trophies || 0) - benchTrophies) },
        { label: "< 600 Pool", value: `${under300.length + mid300to599.length} brawlers` },
        { label: "Top 5 Farm", value: `+${estFarmGain.toLocaleString()} 🏆` },
        { label: "Score Room", value: `+${trophyItem.gap.toFixed(2)} pts` },
      ],
      steps,
    });
  }

  // 3. Tracked Win Rate, Per-Mode & Per-Brawler Breakdown
  const wrItem = getBreakdownItem(rating, "Tracked Win");
  const matches = bs.recent_matches || [];
  if (wrItem.gap >= 0.15 || (bs.win_rate != null && bs.win_rate < 65)) {
    const modeStats = new Map();
    const brawlerStats = new Map();
    matches.forEach((m) => {
      if (m.result !== "victory" && m.result !== "defeat") return;
      const ms = modeStats.get(m.mode) || { w: 0, l: 0 };
      if (m.result === "victory") ms.w += 1; else ms.l += 1;
      modeStats.set(m.mode, ms);
      if (m.brawler) {
        const bs2 = brawlerStats.get(m.brawler) || { w: 0, l: 0 };
        if (m.result === "victory") bs2.w += 1; else bs2.l += 1;
        brawlerStats.set(m.brawler, bs2);
      }
    });

    const modeArr = Array.from(modeStats.entries())
      .map(([mode, st]) => ({ mode, ...st, tot: st.w + st.l, wr: Math.round((st.w / (st.w + st.l)) * 100) }))
      .sort((a, b) => b.tot - a.tot);
    const brawlerArr = Array.from(brawlerStats.entries())
      .map(([name, st]) => ({ name, ...st, tot: st.w + st.l, wr: Math.round((st.w / (st.w + st.l)) * 100) }))
      .filter((x) => x.tot >= 2);

    const bestMode = [...modeArr].filter((x) => x.tot >= 2).sort((a, b) => b.wr - a.wr)[0];
    const worstMode = [...modeArr].filter((x) => x.tot >= 2).sort((a, b) => a.wr - b.wr)[0];
    const bestBrawler = [...brawlerArr].sort((a, b) => b.wr - a.wr || b.w - a.w)[0];
    const worstBrawler = [...brawlerArr].sort((a, b) => a.wr - b.wr || b.l - a.l)[0];

    let streakType = matches[0]?.result || "";
    let streakLen = 0;
    for (const m of matches) {
      if (m.result === streakType) streakLen += 1;
      else break;
    }
    const streakLabel =
      streakType === "victory" ? `${streakLen}W Streak` : streakType === "defeat" ? `${streakLen}L Streak` : "Neutral";

    const steps = [];
    if (streakType === "defeat" && streakLen >= 3) {
      steps.push(`Tilt alert (${streakLen} straight losses). Stop solo-queuing the same mode before it wrecks your 25-game win rate.`);
    }
    if (modeArr.length) {
      const modeSummary = modeArr.slice(0, 4).map((m) => `${BV.formatMode(m.mode)}: ${m.w}W-${m.l}L (${m.wr}%)`).join(" • ");
      steps.push(`Mode breakdown (last ${matches.length} games): ${modeSummary}.`);
    }
    if (worstMode && worstMode.wr < 50) {
      steps.push(`Stop bleeding games in ${BV.formatMode(worstMode.mode)} (${worstMode.wr}% WR) — switch maps or check the AI Tier List for stronger counters.`);
    }
    if (bestBrawler && worstBrawler && bestBrawler.name !== worstBrawler.name) {
      steps.push(`Hot hand: ${bestBrawler.name} (${bestBrawler.w}W-${bestBrawler.l}L, ${bestBrawler.wr}%) vs cold pick: ${worstBrawler.name} (${worstBrawler.w}W-${worstBrawler.l}L, ${worstBrawler.wr}%).`);
    }
    if ((bs.ranked_games || 0) === 0) {
      steps.push(`All ${matches.length} recent battles were Trophy/Event matches (0 Competitive Ranked games) — queue Ranked with BrawlVault Drafting to test real competitive skill.`);
    } else if (bs.ranked_win_rate != null) {
      steps.push(`Competitive Ranked form: ${bs.ranked_win_rate}% WR across ${bs.ranked_games} Ranked games.`);
    }

    const wrTarget = bs.win_rate == null ? "65%+" : bs.win_rate < 55 ? "60%+" : bs.win_rate < 65 ? "68%+" : "75%+";
    tips.push({
      impact: wrItem.gap,
      category: "RECENT WIN RATE & MODES",
      tag: streakType === "defeat" && streakLen >= 3 ? "FIX NOW" : (bs.win_rate != null && bs.win_rate < 52 ? "BLEEDING" : "HIGH IMPACT"),
      title: bs.win_rate != null ? `Push Recent Win Rate: ${bs.win_rate}% → ${wrTarget}` : "Build a 65%+ Recent Win Rate",
      summary: `Currently ${wrItem.score}/${wrItem.max} pts (${bs.wins || 0}W–${bs.losses || 0}L, W/L ${bs.wl_ratio ?? "N/A"} — <=45% scores 0, maxes at 75%+).`,
      metrics: [
        { label: "Recent WR", value: bs.win_rate != null ? `${bs.win_rate}%` : "N/A" },
        { label: "Record", value: `${bs.wins || 0}W-${bs.losses || 0}L` },
        { label: "Current Form", value: streakLabel },
        { label: "Best Mode", value: bestMode ? `${BV.formatMode(bestMode.mode)} (${bestMode.wr}%)` : "--" },
        { label: "Score Room", value: `+${wrItem.gap.toFixed(2)} pts` },
      ],
      steps,
      ctaHref: "/drafting/",
      ctaLabel: "Open Ranked AI Drafting →",
    });
  }

  // 4. Carry Factor & 1,000+ Mastery
  const carryItem = getBreakdownItem(rating, "Carry");
  const near1k = brawlers.filter((b) => b.trophies >= 750 && b.trophies < 1000).sort((a, b) => b.trophies - a.trophies);
  const under1k = brawlers.filter((b) => b.trophies < 1000).sort((a, b) => b.trophies - a.trophies);
  if (carryItem.gap >= 0.1) {
    const steps = [];
    const maxed1kPool = p.max_tier_brawlers >= 45;
    if (maxed1kPool) {
      const leaders = brawlers.slice(0, 3).map((b) => `${b.name} (${b.trophies.toLocaleString()} 🏆)`).join(" • ");
      steps.push(`Your 1,000+ pool is already maxed (${p.max_tier_brawlers} brawlers at 1k+, led by ${leaders}).`);
      steps.push(`Remaining +${carryItem.gap.toFixed(2)} pts come strictly from Star Player % (currently ${bs.star_player_rate != null ? `${bs.star_player_rate}%` : "N/A"} — 35%+ maxes it).`);
    } else {
      if (near1k.length) {
        const list = near1k.slice(0, 4).map((b) => `${b.name} (${b.trophies} 🏆 — ${1000 - b.trophies} away)`).join(" • ");
        steps.push(`Closest to 1,000 🏆 (Max Tier): ${list}.`);
      } else if (p.max_tier_brawlers > 0 && under1k.length) {
        const nextUp = under1k.slice(0, 3).map((b) => `${b.name} (${b.trophies} 🏆, Lv ${b.power})`).join(" • ");
        steps.push(`You have ${p.max_tier_brawlers} brawlers at 1,000+ 🏆. Next best candidates under 1k: ${nextUp}.`);
      } else if (under1k.length) {
        const topB = under1k.slice(0, 3).map((b) => `${b.name} (${b.trophies} 🏆, Lv ${b.power})`).join(" • ");
        steps.push(`No brawlers at 750+ 🏆 yet. Push your top mains (${topB}) on their best maps from the AI Tier List.`);
      }
      if (bs.star_player_rate != null) {
        steps.push(
          bs.star_player_rate < 20
            ? `Star Player rate is only ${bs.star_player_rate}% (${bs.star_players || 0} awards) — play higher-impact carry brawlers and die less.`
            : `Strong ${bs.star_player_rate}% Star Player rate (${bs.star_players || 0} awards) — keep carrying while growing your 1k+ pool.`
        );
      }
      steps.push(`Reaching 45 brawlers at 1,000+ 🏆 (${Math.max(0, 45 - p.max_tier_brawlers)} more) and 35% Star Player rate maxes this 1.50-pt category.`);
    }

    const next1kTarget = p.max_tier_brawlers < 10 ? 10 : p.max_tier_brawlers < 25 ? 25 : 45;
    tips.push({
      impact: carryItem.gap,
      category: "CARRY & 1K+ MASTERY",
      tag: maxed1kPool ? "STAR PLAYER FOCUS" : near1k.length ? "ALMOST THERE" : "SKILL GROWTH",
      title: maxed1kPool
        ? `Raise Star Player Impact (${bs.star_player_rate != null ? `${bs.star_player_rate}%` : "N/A"} → 35%+)`
        : `Expand 1,000+ Trophy Pool (${p.max_tier_brawlers} → ${next1kTarget})`,
      summary: `Currently ${carryItem.score}/${carryItem.max} pts (${p.max_tier_brawlers} at 1k+, ${bs.star_player_rate != null ? `${bs.star_player_rate}% Star Player` : "no recent team games"}).`,
      metrics: [
        { label: "1k+ Brawlers", value: `${p.max_tier_brawlers}${maxed1kPool ? " (MAX)" : " / 45"}` },
        { label: "750–999 Pool", value: `${near1k.length}` },
        { label: "Star Player %", value: bs.star_player_rate != null ? `${bs.star_player_rate}%` : "N/A" },
        { label: "Score Room", value: `+${carryItem.gap.toFixed(2)} pts` },
      ],
      steps,
      ctaHref: "/tierlist/",
      ctaLabel: "Find S-Tier Carry Mains →",
    });
  }

  // 5. 3v3 Experience & Mode Balance
  const expItem = getBreakdownItem(rating, "3v3 Experience");
  const sdTotal = (p.solo_victories || 0) + (p.duo_victories || 0);
  const totalWinsAll = Math.max(1, (p.victories_3v3 || 0) + sdTotal);
  const share3v3 = Math.round(((p.victories_3v3 || 0) / totalWinsAll) * 100);
  if (expItem.gap >= 0.15) {
    const next3v3 = p.victories_3v3 < 1500 ? 1500 : p.victories_3v3 < 5000 ? 5000 : p.victories_3v3 < 10000 ? 10000 : 18000;
    const remain = Math.max(0, next3v3 - p.victories_3v3);
    const steps = [];
    if (share3v3 < 55) {
      steps.push(`Penalty active: only ${share3v3}% of your wins are 3v3 (${p.victories_3v3.toLocaleString()} 3v3 vs ${sdTotal.toLocaleString()} Solo/Duo). Raising 3v3 share above 55% removes the Showdown inflation penalty.`);
    } else {
      steps.push(`Clean ${share3v3}% 3v3 share — need +${remain.toLocaleString()} more 3v3 wins to reach ${next3v3.toLocaleString()} (maxes at 18,000).`);
    }
    steps.push(
      p.club
        ? `Queue 3v3 Brawl Ball / Knockout / Heist with your clan (${p.club.name}) instead of playing Solo Showdown.`
        : `Join an active 50k+ average clan for reliable 3v3 teammates and full Mega Pig rewards.`
    );

    tips.push({
      impact: expItem.gap,
      category: "3V3 EXPERIENCE",
      tag: share3v3 < 55 ? "SD PENALTY" : "LONG-TERM",
      title: `Grow 3v3 Victories (${p.victories_3v3.toLocaleString()} → ${next3v3.toLocaleString()})`,
      summary: `Currently ${expItem.score}/${expItem.max} pts (${share3v3}% 3v3 share — 7k avg, 18k max).`,
      metrics: [
        { label: "3v3 Wins", value: p.victories_3v3.toLocaleString() },
        { label: "Solo + Duo", value: sdTotal.toLocaleString() },
        { label: "3v3 Share", value: `${share3v3}%` },
        { label: "Score Room", value: `+${expItem.gap.toFixed(2)} pts` },
      ],
      steps,
    });
  }

  tips.sort((a, b) => b.impact - a.impact);
  return tips;
}

function generateClubCoaching(c, rating) {
  const tips = [];
  const members = c.members || [];
  const count = c.member_count || members.length;
  const avgTrophies = c.avg_trophies || 0;
  const benchTrophies = c.community_benchmark?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
  const benchK = Math.round(benchTrophies / 1000);

  const t65k = members.filter((m) => (m.trophies || 0) >= 65000).length;
  const t50k = members.filter((m) => (m.trophies || 0) >= 50000 && (m.trophies || 0) < 65000).length;
  const t30k = members.filter((m) => (m.trophies || 0) >= 30000 && (m.trophies || 0) < 50000).length;
  const tUnder30k = members.filter((m) => (m.trophies || 0) < 30000).length;

  // 1. Roster Fill (/30)
  const fillItem = getBreakdownItem(rating, "Roster Fill");
  const openSlots = Math.max(0, 30 - count);
  if (openSlots > 0) {
    const recReq = Math.max(20000, Math.round((Math.max(avgTrophies, benchTrophies) * 0.8) / 1000) * 1000);
    const projTrophyGain = openSlots * Math.max(avgTrophies, benchTrophies);
    tips.push({
      impact: fillItem.gap + 0.4,
      category: "ROSTER FILL (/30)",
      tag: openSlots >= 5 ? "HIGH IMPACT" : "QUICK WIN",
      title: `Fill ${openSlots} Open Clan Slot${openSlots === 1 ? "" : "s"} (${count}/30 → 30/30)`,
      summary: `Currently ${fillItem.score}/${fillItem.max} pts — empty slots heavily penalize Clan Rating & Mega Pig.`,
      metrics: [
        { label: "Members", value: `${count} / 30` },
        { label: "Open Slots", value: `${openSlots}` },
        { label: "Mega Pig Cap", value: `${count * 15} / 450` },
        { label: "Score Room", value: `+${fillItem.gap.toFixed(2)} pts` },
      ],
      steps: [
        `Recruit ${openSlots} active ${benchK}k+ players to add ~+${projTrophyGain.toLocaleString()} 🏆 total clan trophies and +${fillItem.gap.toFixed(2)} rating pts.`,
        (c.type || "") === "closed"
          ? `Clan is CLOSED — switch to "Invite Only" with Required Trophies at ${recReq.toLocaleString()} 🏆.`
          : `Set Required Trophies near ${recReq.toLocaleString()} 🏆 to attract active players who pull your average up.`,
      ],
    });
  }

  // 2. Average Trophies vs Community Benchmark
  const avgItem = getBreakdownItem(rating, "Avg Trophies");
  if (avgItem.gap >= 0.15 && members.length >= 5) {
    const top5 = members.slice(0, 5);
    const bottom5 = members.slice(-5);
    const top5Avg = Math.round(top5.reduce((s, m) => s + (m.trophies || 0), 0) / top5.length);
    const bot5Avg = Math.round(bottom5.reduce((s, m) => s + (m.trophies || 0), 0) / bottom5.length);
    const spread = top5Avg - bot5Avg;
    const suggestedMin = Math.max(25000, Math.round((Math.max(avgTrophies, benchTrophies) * 0.9) / 1000) * 1000);
    const bot3 = members.slice(-3);
    const bot3Sum = bot3.reduce((s, m) => s + (m.trophies || 0), 0);
    const simNewAvg = Math.round(((c.trophies || 0) - bot3Sum + 3 * suggestedMin) / Math.max(count, 1));
    const simGain = Math.max(0, simNewAvg - avgTrophies);
    const lowestNames = [...bot3].reverse().map((m) => `${m.name || "Member"} (${(m.trophies || 0).toLocaleString()} 🏆)`).join(" • ");

    const nextAvgTarget = avgTrophies < benchTrophies ? benchTrophies : Math.min(100000, Math.round((avgTrophies + 10000) / 1000) * 1000);

    tips.push({
      impact: avgItem.gap,
      category: `AVG TROPHIES VS ${benchK}K BENCHMARK`,
      tag: avgTrophies < benchTrophies ? `BELOW ${benchK}K AVG` : "CORE GROWTH",
      title: `Raise Clan Average (${avgTrophies.toLocaleString()} → ${nextAvgTarget.toLocaleString()} 🏆)`,
      summary: `Worth 5.0 / 10 of Clan Rating (${benchTrophies.toLocaleString()} community avg, 100k = max) — currently ${avgItem.score}/${avgItem.max} pts.`,
      metrics: [
        { label: "Clan Avg", value: `${avgTrophies.toLocaleString()}` },
        { label: `vs ${benchK}k Avg`, value: formatSignedTrophies(avgTrophies - benchTrophies) },
        { label: "Top 5 Avg", value: `${top5Avg.toLocaleString()}` },
        { label: "Bottom 5 Avg", value: `${bot5Avg.toLocaleString()}` },
        { label: "Score Room", value: `+${avgItem.gap.toFixed(2)} pts` },
      ],
      steps: [
        `Breakdown: ${t65k} at 65k+ • ${t50k} at 50k–65k • ${t30k} at 30k–50k • ${tUnder30k} under 30k.`,
        spread >= 15000
          ? `Lowest 3 members: ${lowestNames}. Replacing inactive bottom slots with ${suggestedMin.toLocaleString()}+ 🏆 recruits jumps clan avg from ${avgTrophies.toLocaleString()} → ${simNewAvg.toLocaleString()} 🏆 (+${simGain.toLocaleString()} 🏆).`
          : `Tight ${spread.toLocaleString()} 🏆 roster spread — run a weekly trophy push target together.`,
        `Raise Required Trophies toward ${suggestedMin.toLocaleString()} 🏆 so every new recruit pulls the clan average up.`,
      ],
    });
  }

  // 3. Top 5 Aces
  const topItem = getBreakdownItem(rating, "Top 5 Aces");
  if (topItem.gap >= 0.15 && members.length > 0) {
    const top5 = members.slice(0, 5);
    const top5Avg = Math.round(top5.reduce((s, m) => s + m.trophies, 0) / top5.length);
    const gapTo110k = Math.max(0, 110000 - top5Avg);
    tips.push({
      impact: topItem.gap,
      category: "TOP 5 ACES",
      tag: "RECRUITMENT",
      title: `Boost Top 5 Average (${top5Avg.toLocaleString()} → 110,000 🏆)`,
      summary: `Currently ${topItem.score}/${topItem.max} pts — ${gapTo110k.toLocaleString()} 🏆 average gap to max score.`,
      metrics: [
        { label: "Top 5 Avg", value: `${top5Avg.toLocaleString()}` },
        { label: "Target", value: "110,000 🏆" },
        { label: "Score Room", value: `+${topItem.gap.toFixed(2)} pts` },
      ],
      steps: [
        `Current Top 5: ${top5.map((m) => `${m.name} (${m.trophies.toLocaleString()})`).join(" • ")}.`,
        `Recruit 2–3 Masters / 80k+ 🏆 aces as captains — strong top accounts attract better applicants automatically.`,
      ],
    });
  }

  tips.sort((a, b) => b.impact - a.impact);
  return tips;
}

function renderCoachingSection(title, subtitle, tips) {
  const cardsHtml = tips
    .map((t) => {
      const metricsHtml = (t.metrics || []).length
        ? `<div class="coach-metrics">${t.metrics
            .map((m) => `<div class="coach-metric"><span>${BV.esc(m.label)}</span><strong>${BV.esc(m.value)}</strong></div>`)
            .join("")}</div>`
        : "";
      return `
        <article class="coach-card">
          <div class="coach-head">
            <span class="coach-cat">${BV.esc(t.category)}</span>
            <span class="coach-tag">${BV.esc(t.tag)}</span>
          </div>
          <h4 class="coach-title">${BV.esc(t.title)}</h4>
          <p class="coach-summary">${BV.esc(t.summary)}</p>
          ${metricsHtml}
          <ul class="coach-steps">
            ${t.steps.map((s) => `<li>${BV.esc(s)}</li>`).join("")}
          </ul>
          ${t.ctaHref ? `<a href="${t.ctaHref}" class="coach-cta">${BV.esc(t.ctaLabel)}</a>` : ""}
        </article>
      `;
    })
    .join("");

  return `
    <section class="panel coaching-panel">
      <div class="coaching-header">
        <div>
          <h3 class="brawl-title coaching-heading">${BV.esc(title)}</h3>
          <p class="coaching-sub">${BV.esc(subtitle)}</p>
        </div>
        <span class="stat-chip chip-pick">ACTION PLAN</span>
      </div>
      <div class="coaching-grid">${cardsHtml}</div>
    </section>
  `;
}

// ============================================================================
// Rich Match Rendering (Summary Analytics, Filter Pills, Team Previews & Details)
// ============================================================================
function renderParticipantButton(pl) {
  const selfCls = pl.is_self ? "mp-self" : "";
  const powerTag = pl.power ? `<span class="mp-lv ${pl.power >= 11 ? "lv11" : "lv-low"}">LV ${pl.power}</span>` : "";
  const trophyTag = pl.trophies ? `<span class="mp-trophies">🏆 ${pl.trophies.toLocaleString()}</span>` : "";
  const spTag = pl.is_star_player ? `<span class="sp-badge">★ SP</span>` : "";
  return `
    <button type="button" class="match-player-btn ${selfCls}" data-player-tag="${BV.esc(pl.tag)}">
      ${pl.portrait ? `<img src="${BV.resolvePortraitUrl(pl.portrait, pl.brawler_id)}" alt="${BV.esc(pl.brawler)}" onerror="this.onerror=null;this.style.display='none'" />` : `<div class="match-img-empty">?</div>`}
      <div class="mp-info">
        <div class="mp-name-line">
          <strong>${BV.esc(pl.name)}</strong>
          ${spTag}
        </div>
        <div class="mp-sub-line">
          <span>${BV.esc(pl.brawler || "Brawler")}</span>
          ${powerTag}
          ${trophyTag}
        </div>
      </div>
      <span class="mp-arrow">→</span>
    </button>
  `;
}

function renderMatchDetails(em) {
  const teams = em.teams || [];
  const players = em.players || [];

  const diffPowerText =
    em.allyAvgPower != null && em.enemyAvgPower != null
      ? `Lv ${em.allyAvgPower} vs Lv ${em.enemyAvgPower}`
      : "--";
  const diffTrophyText =
    em.allyAvgTrophies != null && em.enemyAvgTrophies != null
      ? `${em.allyAvgTrophies.toLocaleString()} vs ${em.enemyAvgTrophies.toLocaleString()}`
      : em.lobbyAvgTrophies != null
        ? `${em.lobbyAvgTrophies.toLocaleString()} 🏆`
        : "--";

  const statsStrip = `
    <div class="match-analysis-grid">
      <div class="ma-box"><span>Played</span><strong>${BV.esc(em.timeAgo || "Recent")}</strong></div>
      <div class="ma-box"><span>Duration</span><strong>${BV.esc(em.durationLabel || "--")}</strong></div>
      <div class="ma-box"><span>Lobby Avg 🏆</span><strong>${em.lobbyAvgTrophies != null ? `${em.lobbyAvgTrophies.toLocaleString()} 🏆` : "--"}</strong></div>
      <div class="ma-box"><span>Team Power</span><strong>${BV.esc(diffPowerText)}</strong></div>
      <div class="ma-box"><span>Team Avg 🏆</span><strong>${BV.esc(diffTrophyText)}</strong></div>
      <div class="ma-box"><span>Star Player</span><strong>${BV.esc(em.starPlayerName || "N/A")}</strong></div>
    </div>
    <div class="match-judge-banner ${em.verdictCls}">
      <strong>${BV.esc(em.verdict)}:</strong> ${BV.esc(em.judgmentText)}
    </div>
  `;

  if (teams.length >= 2) {
    const teamCards = teams
      .map((team, idx) => {
        const avgP = idx === 0 ? em.allyAvgPower : em.enemyAvgPower;
        const avgT = idx === 0 ? em.allyAvgTrophies : em.enemyAvgTrophies;
        const metaTxt = [avgP ? `Avg Lv ${avgP}` : "", avgT ? `Avg ${avgT.toLocaleString()} 🏆` : ""]
          .filter(Boolean)
          .join(" • ");
        const label = teams.length === 2 ? (idx === 0 ? "YOUR TEAM" : "OPPONENTS") : `TEAM ${idx + 1}`;
        const sideCls = teams.length === 2 ? (idx === 0 ? "md-blue" : "md-red") : "";
        return `
          <div class="match-team-col ${sideCls}">
            <div class="match-team-lbl">
              <span>${label}</span>
              ${metaTxt ? `<span class="match-team-avg">${BV.esc(metaTxt)}</span>` : ""}
            </div>
            <div class="match-team-list">${team.map(renderParticipantButton).join("")}</div>
          </div>
        `;
      })
      .join("");
    return `${statsStrip}<div class="match-teams-grid">${teamCards}</div><div class="match-detail-meta">Tap any player above to inspect &amp; judge their profile</div>`;
  }

  if (players.length) {
    return `${statsStrip}<div class="match-team-list">${players.map(renderParticipantButton).join("")}</div><div class="match-detail-meta">Tap any player above to inspect &amp; judge their profile</div>`;
  }

  return `${statsStrip}<div class="match-detail-meta">Detailed lobby roster is not available for this match.</div>`;
}

function renderTeamPreviewMini(em) {
  const teams = em.teams || [];
  if (teams.length !== 2) return "";
  const mkImgs = (t) =>
    t
      .slice(0, 3)
      .map((pl) =>
        pl.portrait
          ? `<img src="${BV.resolvePortraitUrl(pl.portrait, pl.brawler_id)}" alt="${BV.esc(pl.brawler)}" title="${BV.esc(`${pl.name} (${pl.brawler} Lv${pl.power})`)}" class="${pl.is_self ? "mini-self" : ""}" onerror="this.onerror=null;this.style.display='none'" />`
          : ""
      )
      .join("");
  return `
    <div class="match-mini-versus" aria-hidden="true">
      <div class="mmv-side mmv-ally">${mkImgs(teams[0])}</div>
      <span class="mmv-vs">VS</span>
      <div class="mmv-side mmv-enemy">${mkImgs(teams[1])}</div>
    </div>
  `;
}

function renderMatchesSummaryBlock(enriched) {
  const netTrophies = enriched.reduce((sum, m) => sum + (typeof m.trophy_change === "number" ? m.trophy_change : 0), 0);
  const lobbies = enriched.map((m) => m.lobbyAvgTrophies).filter((x) => x != null);
  const avgLobby = lobbies.length ? Math.round(lobbies.reduce((a, b) => a + b, 0) / lobbies.length) : null;
  const durations = enriched.map((m) => m.duration).filter((d) => typeof d === "number" && d > 0);
  const avgDur = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
  const high1kCount = enriched.filter((m) => m.lobbyAvgTrophies != null && m.lobbyAvgTrophies >= 1000).length;
  const upsetWins = enriched.filter((m) => m.verdict.includes("UPSET")).length;

  let streakType = enriched[0]?.result || "";
  let streakLen = 0;
  for (const m of enriched) {
    if (m.result === streakType) streakLen += 1;
    else break;
  }
  const streakTxt =
    streakType === "victory" ? `${streakLen}W 🔥` : streakType === "defeat" ? `${streakLen}L ❄️` : "--";

  // Top played brawlers in recent matches
  const bMap = new Map();
  enriched.forEach((m) => {
    if (!m.brawler) return;
    const cur = bMap.get(m.brawler) || { name: m.brawler, portrait: m.portrait, w: 0, l: 0, sp: 0 };
    if (m.result === "victory") cur.w += 1;
    else if (m.result === "defeat") cur.l += 1;
    if (m.star_player) cur.sp += 1;
    bMap.set(m.brawler, cur);
  });
  const topBrawlers = Array.from(bMap.values())
    .sort((a, b) => b.w + b.l - (a.w + a.l))
    .slice(0, 5);

  const modes = Array.from(new Set(enriched.map((m) => m.mode).filter(Boolean)));
  const winsCount = enriched.filter((m) => m.result === "victory").length;
  const lossCount = enriched.filter((m) => m.result === "defeat").length;
  const spCount = enriched.filter((m) => m.star_player).length;

  return `
    <div class="match-analytics-panel">
      <div class="ma-kpi-strip">
        <div class="ma-kpi">
          <span>Net Trophies</span>
          <strong class="${netTrophies >= 0 ? "green-text" : "red-text"}">${netTrophies >= 0 ? "+" : ""}${netTrophies} 🏆</strong>
        </div>
        <div class="ma-kpi">
          <span>Avg Lobby 🏆</span>
          <strong class="gold-text">${avgLobby != null ? `${avgLobby.toLocaleString()} 🏆` : "N/A"}</strong>
        </div>
        <div class="ma-kpi">
          <span>Avg Duration</span>
          <strong>${avgDur ? formatDuration(avgDur) : "N/A"}</strong>
        </div>
        <div class="ma-kpi">
          <span>Current Form</span>
          <strong>${streakTxt}</strong>
        </div>
        <div class="ma-kpi">
          <span>1k+ Lobbies</span>
          <strong>${high1kCount} / ${enriched.length}</strong>
        </div>
        <div class="ma-kpi">
          <span>Upset Wins</span>
          <strong class="gold-text">${upsetWins}</strong>
        </div>
      </div>

      ${
        topBrawlers.length
          ? `<div class="recent-brawlers-strip">
              <span class="rbs-label">RECENT PICKS:</span>
              ${topBrawlers
                .map((b) => {
                  const tot = Math.max(1, b.w + b.l);
                  const wr = Math.round((b.w / tot) * 100);
                  return `<span class="rbs-chip">
                    ${b.portrait ? `<img src="${BV.resolvePortraitUrl(b.portrait, b.brawler_id)}" alt="" onerror="this.onerror=null;this.style.display='none'" />` : ""}
                    <strong>${BV.esc(b.name)}</strong>
                    <span class="${wr >= 55 ? "green-text" : wr < 45 ? "red-text" : ""}">${b.w}W-${b.l}L (${wr}%)</span>
                    ${b.sp ? `<span class="gold-text">★${b.sp}</span>` : ""}
                  </span>`;
                })
                .join("")}
            </div>`
          : ""
      }

      <div class="match-filter-bar">
        <div class="filter-pills">
          <button type="button" class="filter-pill ${LOOKUP_STATE.matchFilter === "all" ? "active" : ""}" data-mfilter="all">All (${enriched.length})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.matchFilter === "win" ? "active" : ""}" data-mfilter="win">Wins (${winsCount})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.matchFilter === "loss" ? "active" : ""}" data-mfilter="loss">Losses (${lossCount})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.matchFilter === "sp" ? "active" : ""}" data-mfilter="sp">★ Star Player (${spCount})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.matchFilter === "high" ? "active" : ""}" data-mfilter="high">1k+ Lobbies (${high1kCount})</button>
        </div>
        <select id="match-mode-filter" class="select-input match-mode-select">
          <option value="">All Modes</option>
          ${modes
            .map(
              (mo) =>
                `<option value="${BV.esc(mo)}" ${LOOKUP_STATE.matchMode === mo ? "selected" : ""}>${BV.esc(BV.formatMode(mo))}</option>`
            )
            .join("")}
        </select>
      </div>
    </div>
  `;
}

function renderPlayerSubTab() {
  const container = document.getElementById("player-sub-content");
  const p = LOOKUP_STATE.lastPlayer;
  if (!container || !p) return;

  if (LOOKUP_STATE.subTab === "matches") {
    const rawMatches = p.battle_stats?.recent_matches || [];
    if (!rawMatches.length) {
      container.innerHTML = `<div class="empty-card">No recent matches in battlelog.</div>`;
      return;
    }

    const enrichedAll = rawMatches.map(enrichMatch);
    const filtered = enrichedAll.filter((em) => {
      if (LOOKUP_STATE.matchFilter === "win" && em.result !== "victory") return false;
      if (LOOKUP_STATE.matchFilter === "loss" && em.result !== "defeat") return false;
      if (LOOKUP_STATE.matchFilter === "sp" && !em.star_player) return false;
      if (LOOKUP_STATE.matchFilter === "high" && !(em.lobbyAvgTrophies != null && em.lobbyAvgTrophies >= 1000)) return false;
      if (LOOKUP_STATE.matchMode && em.mode !== LOOKUP_STATE.matchMode) return false;
      return true;
    });

    const summaryHtml = renderMatchesSummaryBlock(enrichedAll);
    const listHtml = filtered.length
      ? `<div class="match-list">${filtered
          .map((em, idx) => {
            const resClass = em.result === "victory" ? "res-win" : em.result === "defeat" ? "res-loss" : "res-draw";
            const resLabel =
              em.rank != null
                ? `#${em.rank} ${em.result === "victory" ? "WIN" : "LOSS"}`
                : em.result === "victory"
                  ? "WIN"
                  : em.result === "defeat"
                    ? "LOSS"
                    : em.result === "draw"
                      ? "DRAW"
                      : "OTHER";
            const trophyChip =
              typeof em.trophy_change === "number"
                ? `<span class="match-trophy ${em.trophy_change >= 0 ? "pos" : "neg"}">${em.trophy_change >= 0 ? "+" : ""}${em.trophy_change} 🏆</span>`
                : "";
            const selfMeta = [
              em.selfPower ? `LV ${em.selfPower}` : "",
              em.selfTrophies ? `${em.selfTrophies.toLocaleString()} 🏆` : "",
            ]
              .filter(Boolean)
              .join(" • ");

            return `
              <div class="match-card ${resClass}" data-match-idx="${idx}">
                <button type="button" class="match-row match-row-toggle" aria-expanded="false">
                  ${em.portrait ? `<img src="${BV.resolvePortraitUrl(em.portrait, em.brawler_id)}" alt="${BV.esc(em.brawler)}" onerror="this.onerror=null;this.style.display='none'" />` : `<div class="match-img-empty">?</div>`}
                  <div class="match-info">
                    <div class="match-title">
                      <strong>${BV.esc(em.brawler || "Brawler")}</strong>
                      ${selfMeta ? `<span class="match-self-chip">${BV.esc(selfMeta)}</span>` : ""}
                      <span class="match-verdict-chip ${em.verdictCls}">${BV.esc(em.verdict)}</span>
                      ${em.lobbyTier ? `<span class="lobby-tier-chip ${em.lobbyTierCls}">${BV.esc(em.lobbyAvgTrophies.toLocaleString())} 🏆 avg</span>` : ""}
                    </div>
                    <div class="match-map">
                      <strong>${BV.esc(BV.formatMode(em.mode))}</strong> • ${BV.esc(em.map)} • ${BV.esc(formatBattleType(em.type))}
                      ${em.durationLabel ? ` • ⏱ ${BV.esc(em.durationLabel)}` : ""}
                      ${em.timeAgo ? ` • ${BV.esc(em.timeAgo)}` : ""}
                    </div>
                    ${renderTeamPreviewMini(em)}
                  </div>
                  <div class="match-right">
                    <span class="match-res-badge ${resClass}">${resLabel}</span>
                    ${trophyChip}
                    <span class="match-chevron">▾</span>
                  </div>
                </button>
                <div class="match-details hidden">${renderMatchDetails(em)}</div>
              </div>
            `;
          })
          .join("")}</div>`
      : `<div class="empty-card">No matches match this filter.</div>`;

    container.innerHTML = `${summaryHtml}${listHtml}`;

    container.querySelectorAll("[data-mfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        LOOKUP_STATE.matchFilter = btn.dataset.mfilter;
        renderPlayerSubTab();
      });
    });

    const modeSel = document.getElementById("match-mode-filter");
    if (modeSel) {
      modeSel.addEventListener("change", (e) => {
        LOOKUP_STATE.matchMode = e.target.value;
        renderPlayerSubTab();
      });
    }

    container.querySelectorAll(".match-row-toggle").forEach((toggleBtn) => {
      toggleBtn.addEventListener("click", () => {
        const card = toggleBtn.closest(".match-card");
        const details = card.querySelector(".match-details");
        const isOpen = !details.classList.contains("hidden");
        details.classList.toggle("hidden", isOpen);
        card.classList.toggle("open", !isOpen);
        toggleBtn.setAttribute("aria-expanded", String(!isOpen));
      });
    });

    container.querySelectorAll(".match-player-btn").forEach((playerBtn) => {
      playerBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const targetTag = playerBtn.dataset.playerTag;
        if (!targetTag) return;
        setLookupType("player");
        document.getElementById("lookup-tag-input").value = targetTag;
        runLookup("player", targetTag);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  } else {
    const brawlers = p.brawlers || [];
    container.innerHTML = `<div class="player-brawler-grid">${brawlers
      .map(
        (b) => `
          <div class="pb-card ${b.power >= 11 ? "tile-lv11" : ""}">
            <span class="pb-power ${b.power >= 11 ? "lv11" : ""}">LV ${b.power}</span>
            <img
              src="${BV.resolvePortraitUrl(b.portrait, b.id)}"
              alt="${BV.esc(b.name)}"
              loading="lazy"
              onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'"
            />
            <div class="pb-name">${BV.esc(b.name)}</div>
            <div class="pb-trophies">🏆 ${(b.trophies || 0).toLocaleString()}</div>
          </div>
        `
      )
      .join("")}</div>`;
  }
}

// ============================================================================
// Personal Goal Roadmap ("What Should I Do Next?")
// ============================================================================
function renderGoalRoadmap(p, rating) {
  const trophies = p.trophies || 0;
  const p11 = p.power11_count || 0;
  const v3 = p.victories_3v3 || 0;
  const maxTier = p.max_tier_brawlers || 0;
  const bs = p.battle_stats || {};
  const wr = bs.win_rate ?? 0;
  const spRate = bs.star_player_rate ?? 0;
  const share3v3 = rating.share_3v3_pct ?? 50;
  const brawlers = p.brawlers || [];

  const stages = [
    {
      num: 1,
      name: "Stage 1: Competitive Foundation",
      tag: "25K • 12 LV11",
      goals: [
        { label: "Reach 25,000 🏆 Trophies", cur: trophies, target: 25000, done: trophies >= 25000, fmt: (v) => `${v.toLocaleString()} / 25,000` },
        { label: "Max 12 Level 11 Brawlers (Mythic+ pool)", cur: p11, target: 12, done: p11 >= 12, fmt: (v) => `${v} / 12` },
        { label: "Hit 1,500 3v3 Victories", cur: v3, target: 1500, done: v3 >= 1500, fmt: (v) => `${v.toLocaleString()} / 1,500` },
        { label: "55%+ of Wins from 3v3 (not Showdown)", cur: share3v3, target: 55, done: share3v3 >= 55, fmt: (v) => `${v}% / 55%` },
      ],
    },
    {
      num: 2,
      name: "Stage 2: 50K Trophy Milestone",
      tag: "50K • 35 LV11",
      goals: [
        { label: "Cross 50,000 🏆 Milestone", cur: trophies, target: 50000, done: trophies >= 50000, fmt: (v) => `${v.toLocaleString()} / 50,000` },
        { label: "Max 35 Level 11 Brawlers", cur: p11, target: 35, done: p11 >= 35, fmt: (v) => `${v} / 35` },
        { label: "Hit 5,000 3v3 Victories", cur: v3, target: 5000, done: v3 >= 5000, fmt: (v) => `${v.toLocaleString()} / 5,000` },
        { label: "Push 10 Brawlers to 1,000+ 🏆", cur: maxTier, target: 10, done: maxTier >= 10, fmt: (v) => `${v} / 10` },
      ],
    },
    {
      num: 3,
      name: "Stage 3: Competitive Legendary Tier",
      tag: "75K • 55 LV11",
      goals: [
        { label: "Reach 75,000 🏆 Competitive Mark", cur: trophies, target: 75000, done: trophies >= 75000, fmt: (v) => `${v.toLocaleString()} / 75,000` },
        { label: "Max 55 Level 11 Brawlers", cur: p11, target: 55, done: p11 >= 55, fmt: (v) => `${v} / 55` },
        { label: "Hit 10,000 3v3 Victories", cur: v3, target: 10000, done: v3 >= 10000, fmt: (v) => `${v.toLocaleString()} / 10,000` },
        { label: "Push 25 Brawlers to 1,000+ 🏆", cur: maxTier, target: 25, done: maxTier >= 25, fmt: (v) => `${v} / 25` },
      ],
    },
    {
      num: 4,
      name: "Stage 4: Masters / Esports Ceiling",
      tag: "100K • 65 LV11",
      goals: [
        { label: "Reach 100,000 🏆 Trophies", cur: trophies, target: 100000, done: trophies >= 100000, fmt: (v) => `${v.toLocaleString()} / 100,000` },
        { label: "Max 65+ Level 11 Brawlers", cur: p11, target: 65, done: p11 >= 65, fmt: (v) => `${v} / 65` },
        { label: "Hit 15,000 3v3 Victories", cur: v3, target: 15000, done: v3 >= 15000, fmt: (v) => `${v.toLocaleString()} / 15,000` },
        { label: "45+ Brawlers at 1k+ & 25%+ Star Player", cur: maxTier, target: 45, done: maxTier >= 45 && spRate >= 25, fmt: (v) => `${v}/45 • ${spRate}% SP` },
      ],
    },
  ];

  // Determine active stage (first incomplete stage)
  let currentStageIdx = stages.findIndex((st) => st.goals.some((g) => !g.done));
  if (currentStageIdx === -1) currentStageIdx = stages.length - 1;

  // Build "This Week's 3-Step Checklist" from real brawlers on the account
  const nearMax = brawlers
    .filter((b) => b.power === 10 || b.power === 9)
    .sort((a, b) => b.power - a.power || b.trophies - a.trophies);
  const near1k = brawlers
    .filter((b) => b.trophies >= 750 && b.trophies < 1000)
    .sort((a, b) => b.trophies - a.trophies);
  const easyFarm = brawlers
    .filter((b) => b.trophies < 600)
    .sort((a, b) => (b.power >= 9 ? 1 : 0) - (a.power >= 9 ? 1 : 0) || a.trophies - b.trophies);

  const weeklyTasks = [];
  if (nearMax.length) {
    const pick = nearMax[0];
    const cost = calcCostTo11(pick.power);
    weeklyTasks.push(
      `<strong>Upgrade Priority:</strong> Finish <strong>${BV.esc(pick.name)}</strong> (Lv ${pick.power} → 11: ${cost.coins.toLocaleString()} Coins / ${cost.pp.toLocaleString()} PP) and equip its pro build.`
    );
  } else {
    weeklyTasks.push(`<strong>Upgrade Priority:</strong> Open the <a href="/training/?tab=upgrade" style="color:var(--gold);">Upgrade Guide</a> and push your #1 S-tier brawler straight to Lv 11.`);
  }

  if (near1k.length) {
    const pick = near1k[0];
    weeklyTasks.push(
      `<strong>1,000 🏆 Push Target:</strong> Push <strong>${BV.esc(pick.name)}</strong> (${pick.trophies.toLocaleString()} → 1,000 🏆, only ${1000 - pick.trophies} trophies left) on its best map.`
    );
  } else if (easyFarm.length) {
    const names = easyFarm.slice(0, 3).map((b) => `${BV.esc(b.name)} (${b.trophies} 🏆)`).join(", ");
    weeklyTasks.push(`<strong>Fastest Trophy Gain:</strong> Farm ${names} up to 600 🏆 in 3v3 modes to climb toward your next milestone.`);
  }

  if (share3v3 < 55) {
    weeklyTasks.push(`<strong>Fix 3v3 Ratio:</strong> Play 3v3 modes (Brawl Ball / Knockout / Hot Zone) instead of Showdown to raise 3v3 share from ${share3v3}% → 55%+ and remove your rating penalty.`);
  } else if (wr < 55) {
    weeklyTasks.push(`<strong>Stabilize Win Rate:</strong> Stop solo-queuing on tilt — pair up with a teammate and use <a href="/drafting/" style="color:var(--gold);">Ranked Drafting</a> to lift recent WR from ${wr}% → 60%+.`);
  } else {
    weeklyTasks.push(`<strong>Competitive Edge:</strong> Queue Ranked with <a href="/drafting/" style="color:var(--gold);">BrawlVault Drafting</a> &amp; <a href="/counters/" style="color:var(--gold);">Counter Picker</a> to maintain your ${wr}% win rate.`);
  }

  const stagesHtml = stages
    .map((st, idx) => {
      const doneCount = st.goals.filter((g) => g.done).length;
      const pct = Math.round((doneCount / st.goals.length) * 100);
      const isDone = doneCount === st.goals.length;
      const isActive = idx === currentStageIdx && !isDone;
      const statusCls = isDone ? "rm-done" : isActive ? "rm-active" : "rm-locked";
      const statusBadge = isDone ? "✓ COMPLETED" : isActive ? "★ CURRENT GOAL" : "UP NEXT";

      return `
        <div class="roadmap-stage ${statusCls}">
          <div class="rm-stage-head">
            <div>
              <div class="rm-stage-num">STAGE ${st.num} • ${st.tag}</div>
              <h4 class="rm-stage-title">${BV.esc(st.name)}</h4>
            </div>
            <span class="rm-status-pill">${statusBadge}</span>
          </div>
          <div class="rm-progress-row">
            <div class="rb-track"><div class="rb-fill" style="width:${pct}%"></div></div>
            <span>${doneCount}/${st.goals.length}</span>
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
    <section class="panel roadmap-panel">
      <div class="coaching-header">
        <div>
          <div class="verdict-eyebrow">PERSONAL GOAL ROADMAP • STEP-BY-STEP PROGRESSION</div>
          <h3 class="brawl-title coaching-heading">🗺 WHAT YOU SHOULD DO NEXT</h3>
        </div>
        <span class="stat-chip chip-pick">STAGE ${currentStageIdx + 1} OF 4</span>
      </div>

      <div class="weekly-focus-box">
        <div class="wf-title">⚡ THIS WEEK'S 3-STEP CHECKLIST FOR ${BV.esc(p.name.toUpperCase())}</div>
        <ol class="wf-list">
          ${weeklyTasks.map((t) => `<li>${t}</li>`).join("")}
        </ol>
      </div>

      <div class="roadmap-grid">${stagesHtml}</div>
    </section>
  `;
}

// ============================================================================
// Feature #6: Trophy & Rating Progress Tracker (SQLite + localStorage + SVG Chart)
// ============================================================================
function syncAndGetPlayerHistory(p, rating) {
  const norm = BV.normalizeTag(p.tag);
  const key = `bv_history_${norm}`;
  const today = new Date().toISOString().slice(0, 10);
  const currentSnap = {
    day: today,
    ts: Math.floor(Date.now() / 1000),
    trophies: p.trophies || 0,
    victories_3v3: p.victories_3v3 || 0,
    power11_count: p.power11_count || 0,
    max_tier_brawlers: p.max_tier_brawlers || 0,
    rating_score: rating.score,
  };

  let localList = [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) localList = JSON.parse(raw) || [];
  } catch {
    localList = [];
  }

  // Merge Pi server snapshots + browser snapshots by day
  const byDay = new Map();
  (p.history || []).forEach((s) => s && s.day && byDay.set(s.day, s));
  localList.forEach((s) => s && s.day && byDay.set(s.day, s));
  byDay.set(today, currentSnap);

  const merged = Array.from(byDay.values())
    .sort((a, b) => String(a.day).localeCompare(String(b.day)))
    .slice(-30);

  try {
    localStorage.setItem(key, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
  return merged;
}

function renderProgressTrackerSection(history, metric) {
  const cfg = {
    trophies: { label: "Trophies 🏆", key: "trophies", fmt: (v) => v.toLocaleString(), color: "#ffc928" },
    rating_score: { label: "Strict Rating /10", key: "rating_score", fmt: (v) => `${Number(v).toFixed(1)}`, color: "#2ee59d" },
    power11_count: { label: "Level 11 Brawlers", key: "power11_count", fmt: (v) => `${v}`, color: "#22b8ff" },
  }[metric] || { label: "Trophies 🏆", key: "trophies", fmt: (v) => v.toLocaleString(), color: "#ffc928" };

  const vals = history.map((h) => Number(h[cfg.key] ?? 0));
  const first = history[0];
  const last = history[history.length - 1];
  const delta = history.length >= 2 ? Number((vals[vals.length - 1] - vals[0]).toFixed(1)) : 0;
  const deltaStr =
    metric === "rating_score"
      ? `${delta >= 0 ? "+" : ""}${delta.toFixed(1)} pts`
      : `${delta >= 0 ? "+" : ""}${Math.round(delta).toLocaleString()}`;

  let chartSvg = "";
  if (history.length >= 2) {
    const w = 640;
    const h = 165;
    const padX = 36;
    const padY = 20;
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(maxV - minV, metric === "rating_score" ? 0.5 : metric === "power11_count" ? 5 : 50);

    const pts = vals.map((v, i) => {
      const x = padX + (i / (vals.length - 1)) * (w - padX * 2);
      const y = h - padY - ((v - minV) / span) * (h - padY * 2);
      return { x, y, v, day: history[i].day };
    });

    const linePath = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${h - padY} L${pts[0].x.toFixed(1)},${h - padY} Z`;

    chartSvg = `
      <svg class="progress-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${BV.esc(cfg.label)} history chart">
        <defs>
          <linearGradient id="progGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${cfg.color}" stop-opacity="0.35" />
            <stop offset="100%" stop-color="${cfg.color}" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <line x1="${padX}" y1="${padY}" x2="${w - padX}" y2="${padY}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="4 4" />
        <line x1="${padX}" y1="${h - padY}" x2="${w - padX}" y2="${h - padY}" stroke="rgba(255,255,255,0.12)" />
        <path d="${areaPath}" fill="url(#progGrad)" />
        <path d="${linePath}" fill="none" stroke="${cfg.color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        ${pts
          .map(
            (pt) =>
              `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="${cfg.color}" stroke="#0b0f26" stroke-width="2"><title>${BV.esc(pt.day)}: ${BV.esc(cfg.fmt(pt.v))}</title></circle>`
          )
          .join("")}
      </svg>
      <div class="progress-axis-row">
        <span>${BV.esc(first.day)} (${BV.esc(cfg.fmt(vals[0]))})</span>
        <span>Latest: <strong>${BV.esc(last.day)} (${BV.esc(cfg.fmt(vals[vals.length - 1]))})</strong></span>
      </div>
    `;
  } else {
    chartSvg = `
      <div class="progress-first-day">
        <strong>📍 Snapshot #1 saved for ${BV.esc(last?.day || "today")}!</strong>
        <span>Every time you check this tag on a new day, BrawlVault logs Trophies, Strict Rating, and Level 11s and plots your growth curve automatically.</span>
      </div>
    `;
  }

  return `
    <div class="progress-top-row">
      <div>
        <div class="verdict-eyebrow">DAILY PROGRESS TRACKER • ${history.length} SNAPSHOT${history.length === 1 ? "" : "S"}</div>
        <h3 class="brawl-title coaching-heading">📈 ACCOUNT PROGRESS OVER TIME</h3>
      </div>
      <div class="filter-pills">
        <button type="button" class="filter-pill ${metric === "trophies" ? "active" : ""}" data-hmetric="trophies">Trophies</button>
        <button type="button" class="filter-pill ${metric === "rating_score" ? "active" : ""}" data-hmetric="rating_score">Rating</button>
        <button type="button" class="filter-pill ${metric === "power11_count" ? "active" : ""}" data-hmetric="power11_count">Lv 11s</button>
      </div>
    </div>
    <div class="progress-kpis">
      <div class="ma-kpi"><span>Current ${BV.esc(cfg.label)}</span><strong>${BV.esc(cfg.fmt(vals[vals.length - 1] ?? 0))}</strong></div>
      <div class="ma-kpi"><span>Change (${history.length}d tracked)</span><strong class="${delta >= 0 ? "green-text" : "red-text"}">${BV.esc(deltaStr)}</strong></div>
      <div class="ma-kpi"><span>First Tracked</span><strong>${BV.esc(first?.day || "Today")}</strong></div>
    </div>
    ${chartSvg}
  `;
}

// ============================================================================
// Feature #1: 1v1 Player Account Battle / Compare
// ============================================================================
function renderCompareResult(p1, p2) {
  const r1 = computeStrictPlayerRating(p1);
  const r2 = computeStrictPlayerRating(p2);
  const bs1 = p1.battle_stats || {};
  const bs2 = p2.battle_stats || {};

  const ri1 = p1.ranked_info || {};
  const ri2 = p2.ranked_info || {};
  const rkVal1 = ri1.is_live_verified ? ri1.tier_index : null;
  const rkVal2 = ri2.is_live_verified ? ri2.tier_index : null;
  const fmtRank = (ri) => {
    if (!ri || !ri.tier_name) return "N/A";
    const st = BV.getRankedDivisionStyle?.(ri.division) || { icon: "" };
    return `${st.icon} ${ri.tier_name}`.trim();
  };

  const rows = [
    { label: "Strict BrawlVault Rating", v1: r1.score, v2: r2.score, fmt: (v) => `${v.toFixed(1)} / 10` },
    { label: "Ranked Tier", v1: rkVal1, v2: rkVal2, fmt: (_, side) => fmtRank(side === 1 ? ri1 : ri2) },
    { label: "Trophies", v1: p1.trophies || 0, v2: p2.trophies || 0, fmt: (v) => `🏆 ${v.toLocaleString()}` },
    { label: "Peak Trophies", v1: p1.highest_trophies || 0, v2: p2.highest_trophies || 0, fmt: (v) => v.toLocaleString() },
    { label: "3v3 Victories", v1: p1.victories_3v3 || 0, v2: p2.victories_3v3 || 0, fmt: (v) => v.toLocaleString() },
    { label: "3v3 Share (%)", v1: r1.share_3v3_pct, v2: r2.share_3v3_pct, fmt: (v) => `${v}%` },
    { label: "Level 11 Brawlers", v1: p1.power11_count || 0, v2: p2.power11_count || 0, fmt: (v) => `${v}` },
    { label: "1,000+ Trophy Brawlers", v1: p1.max_tier_brawlers || 0, v2: p2.max_tier_brawlers || 0, fmt: (v) => `${v}` },
    { label: "Tracked Win Rate", v1: bs1.win_rate ?? null, v2: bs2.win_rate ?? null, fmt: (v) => (v != null ? `${v}%` : "N/A") },
    { label: "Star Player Rate", v1: bs1.star_player_rate ?? null, v2: bs2.star_player_rate ?? null, fmt: (v) => (v != null ? `${v}%` : "N/A") },
  ];

  let p1Wins = 0;
  let p2Wins = 0;
  rows.forEach((row) => {
    if (row.v1 == null || row.v2 == null) return;
    if (row.v1 > row.v2) p1Wins += 1;
    else if (row.v2 > row.v1) p2Wins += 1;
  });

  const isTie = r1.score === r2.score && p1Wins === p2Wins;
  const winner = isTie
    ? { p: null, r: null, side: 0, margin: 0 }
    : r1.score > r2.score || (r1.score === r2.score && p1Wins > p2Wins)
      ? { p: p1, r: r1, side: 1, margin: Number((r1.score - r2.score).toFixed(1)) }
      : { p: p2, r: r2, side: 2, margin: Number((r2.score - r1.score).toFixed(1)) };

  const shareUrl = `${window.location.origin}/lookup/?p1=${encodeURIComponent(p1.tag)}&p2=${encodeURIComponent(p2.tag)}`;

  const resultEl = document.getElementById("lookup-result");
  resultEl.innerHTML = `
    <section class="panel compare-hero">
      <div class="compare-banner-top">
        <span class="verdict-eyebrow">⚔ 1V1 ACCOUNT BATTLE • LIVE COMMUNITY BENCHMARK</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" id="download-compare-png" class="btn btn-gold btn-sm" title="Download shareable 1v1 Battle Winner PNG">⬇ Battle PNG</button>
          <button type="button" id="copy-compare-link" class="btn btn-ghost btn-sm">🔗 Copy 1v1 Link</button>
        </div>
      </div>

      <div class="compare-players-row">
        <button type="button" class="cmp-player-card ${winner.side === 1 ? "cmp-winner" : ""}" data-inspect-tag="${BV.esc(p1.tag)}">
          ${winner.side === 1 ? '<span class="cmp-crown">👑 WINNER</span>' : isTie ? '<span class="cmp-crown">🤝 TIE</span>' : ""}
          <img src="${BV.resolveProfileIconUrl(p1.icon_id)}" alt="" class="cmp-player-icon" onerror="this.onerror=null;this.style.display='none'" />
          <h3 class="brawl-title">${BV.esc(p1.name)}</h3>
          <div class="profile-tag">${BV.esc(p1.tag)}</div>
          <div class="cmp-big-score">${r1.score.toFixed(1)}<small>/10</small></div>
          <span class="rating-grade">${BV.esc(r1.grade)}</span>
        </button>

        <div class="cmp-vs-center">
          <div class="brawl-title cmp-vs-text">${isTie ? "TIE" : "VS"}</div>
          <div class="cmp-tally">${p1Wins} – ${p2Wins}</div>
          <div class="muted-tag">Categories Won</div>
        </div>

        <button type="button" class="cmp-player-card ${winner.side === 2 ? "cmp-winner" : ""}" data-inspect-tag="${BV.esc(p2.tag)}">
          ${winner.side === 2 ? '<span class="cmp-crown">👑 WINNER</span>' : isTie ? '<span class="cmp-crown">🤝 TIE</span>' : ""}
          <img src="${BV.resolveProfileIconUrl(p2.icon_id)}" alt="" class="cmp-player-icon" onerror="this.onerror=null;this.style.display='none'" />
          <h3 class="brawl-title">${BV.esc(p2.name)}</h3>
          <div class="profile-tag">${BV.esc(p2.tag)}</div>
          <div class="cmp-big-score">${r2.score.toFixed(1)}<small>/10</small></div>
          <span class="rating-grade">${BV.esc(r2.grade)}</span>
        </button>
      </div>

      <div class="cmp-verdict-line">
        ${
          isTie
            ? `<strong>VERDICT:</strong> Dead heat! <strong>${BV.esc(p1.name)}</strong> and <strong>${BV.esc(p2.name)}</strong> tied at ${r1.score.toFixed(1)}/10 (${p1Wins}–${p2Wins} across categories).`
            : `<strong>VERDICT:</strong> <strong>${BV.esc(winner.p.name)}</strong> wins this 1v1${
                winner.margin >= 1.5
                  ? ` convincingly (+${winner.margin} rating pts ahead) — not even close.`
                  : winner.margin >= 0.4
                    ? ` by +${winner.margin} rating pts (${p1Wins}–${p2Wins} across categories).`
                    : ` in a razor-close matchup (${p1Wins}–${p2Wins} across categories).`
              }`
        }
      </div>

      <div class="cmp-table">
        ${rows
          .map((row) => {
            const comparable = row.v1 != null && row.v2 != null;
            const w1 = comparable && row.v1 > row.v2 ? "cmp-cell-win" : "";
            const w2 = comparable && row.v2 > row.v1 ? "cmp-cell-win" : "";
            return `
              <div class="cmp-row">
                <div class="cmp-val cmp-left ${w1}">${BV.esc(row.fmt(row.v1, 1))}</div>
                <div class="cmp-cat">${BV.esc(row.label)}</div>
                <div class="cmp-val cmp-right ${w2}">${BV.esc(row.fmt(row.v2, 2))}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    </section>
  `;

  const dlCompareBtn = document.getElementById("download-compare-png");
  if (dlCompareBtn) {
    dlCompareBtn.addEventListener("click", () =>
      downloadCompareBattlePng(p1, p2, r1, r2, rows, p1Wins, p2Wins, isTie, winner, dlCompareBtn)
    );
  }

  document.getElementById("copy-compare-link").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(shareUrl);
      if (btn) {
        btn.textContent = "✓ Link Copied!";
        setTimeout(() => { btn.textContent = "🔗 Copy 1v1 Link"; }, 2200);
      }
    } catch {
      prompt("Copy this 1v1 share link:", shareUrl);
    }
  });

  resultEl.querySelectorAll("[data-inspect-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.inspectTag;
      setLookupType("player");
      document.getElementById("lookup-tag-input").value = tag;
      runLookup("player", tag);
    });
  });
}

// ============================================================================
// Render Player & Club Profiles
// ============================================================================
// ============================================================================
// Dynamic Brawler Explorer (Search, Filter, Sort & Live Inspect Drawer)
// ============================================================================
function renderBrawlerExplorerBody(p) {
  const all = p.brawlers || [];
  const q = LOOKUP_STATE.brawlerSearch.trim().toUpperCase();

  let list = all.filter((b) => {
    if (q && !(b.name || "").toUpperCase().includes(q)) return false;
    if (LOOKUP_STATE.brawlerFilter === "lv11" && (b.power || 0) < 11) return false;
    if (LOOKUP_STATE.brawlerFilter === "1k" && (b.trophies || 0) < 1000) return false;
    if (LOOKUP_STATE.brawlerFilter === "near1k" && !((b.trophies || 0) >= 750 && (b.trophies || 0) < 1000)) return false;
    if (LOOKUP_STATE.brawlerFilter === "upgrade" && !(b.power === 9 || b.power === 10)) return false;
    return true;
  });

  if (LOOKUP_STATE.brawlerSort === "power") {
    list = [...list].sort((a, b) => (b.power || 0) - (a.power || 0) || (b.trophies || 0) - (a.trophies || 0));
  } else if (LOOKUP_STATE.brawlerSort === "highest") {
    list = [...list].sort((a, b) => (b.highest_trophies || 0) - (a.highest_trophies || 0));
  } else if (LOOKUP_STATE.brawlerSort === "name") {
    list = [...list].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  } else {
    list = [...list].sort((a, b) => (b.trophies || 0) - (a.trophies || 0) || (b.power || 0) - (a.power || 0));
  }

  let drawerHtml = "";
  if (LOOKUP_STATE.selectedBrawler) {
    const sb = all.find((x) => x.name === LOOKUP_STATE.selectedBrawler);
    if (sb) {
      const cost = (sb.power || 1) < 11 ? calcCostTo11(sb.power || 1) : { coins: 0, pp: 0 };
      const spTxt = (sb.star_powers || []).join(", ") || "None owned";
      const gdTxt = (sb.gadgets || []).join(", ") || "None owned";
      const grTxt = (sb.gears || []).join(", ") || "None owned";
      drawerHtml = `
        <div class="brawler-inspect-drawer dyn-fade">
          <div class="bid-head">
            <div class="bid-ident">
              <img src="${BV.resolvePortraitUrl(sb.portrait, sb.id)}" alt="${BV.esc(sb.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${sb.id}.png'" />
              <div>
                <h4 class="brawl-title" style="font-size:18px;">${BV.esc(sb.name)}</h4>
                <span class="muted-tag">Level ${sb.power || 1} • 🏆 ${(sb.trophies || 0).toLocaleString()} (Peak ${(sb.highest_trophies || 0).toLocaleString()})</span>
              </div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <a href="/counters/?brawler=${encodeURIComponent(sb.name)}" class="btn btn-blue btn-sm" style="text-decoration:none;">⚔ Counters</a>
              <button type="button" id="close-brawler-drawer" class="btn btn-ghost btn-sm">✕</button>
            </div>
          </div>
          <div class="bid-grid">
            <div class="ma-box"><span>Star Powers</span><strong>${BV.esc(spTxt)}</strong></div>
            <div class="ma-box"><span>Gadgets</span><strong>${BV.esc(gdTxt)}</strong></div>
            <div class="ma-box"><span>Gears</span><strong>${BV.esc(grTxt)}</strong></div>
            <div class="ma-box"><span>To Level 11</span><strong>${(sb.power || 1) >= 11 ? "✓ Maxed" : `🪙 ${cost.coins.toLocaleString()} / ${cost.pp.toLocaleString()} PP`}</strong></div>
          </div>
        </div>
      `;
    }
  }

  return `
    ${drawerHtml}
    <div class="player-brawler-grid">
      ${
        list.length
          ? list
              .map(
                (b) => `
                  <button type="button" class="pb-card ${(b.power || 0) >= 11 ? "tile-lv11" : ""} ${LOOKUP_STATE.selectedBrawler === b.name ? "cp-tile-active" : ""}" data-inspect-b="${BV.esc(b.name)}">
                    <span class="pb-power ${(b.power || 0) >= 11 ? "lv11" : ""}">LV ${b.power || 1}</span>
                    <img src="${BV.resolvePortraitUrl(b.portrait, b.id)}" alt="${BV.esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                    <div class="pb-name">${BV.esc(b.name)}</div>
                    <div class="pb-trophies">🏆 ${(b.trophies || 0).toLocaleString()}</div>
                  </button>
                `
              )
              .join("")
          : `<div class="empty-card">No brawlers match this filter.</div>`
      }
    </div>
  `;
}

function renderBrawlerExplorer(p) {
  const all = p.brawlers || [];
  const lv11Cnt = all.filter((b) => (b.power || 0) >= 11).length;
  const k1Cnt = all.filter((b) => (b.trophies || 0) >= 1000).length;
  const near1kCnt = all.filter((b) => (b.trophies || 0) >= 750 && (b.trophies || 0) < 1000).length;
  const upgCnt = all.filter((b) => b.power === 9 || b.power === 10).length;

  return `
    <div class="dyn-fade">
      <div class="explorer-toolbar">
        <div class="filter-pills">
          <button type="button" class="filter-pill ${LOOKUP_STATE.brawlerFilter === "all" ? "active" : ""}" data-bfilter="all">All (${all.length})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.brawlerFilter === "lv11" ? "active" : ""}" data-bfilter="lv11">Lv 11 (${lv11Cnt})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.brawlerFilter === "1k" ? "active" : ""}" data-bfilter="1k">1k+ (${k1Cnt})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.brawlerFilter === "near1k" ? "active" : ""}" data-bfilter="near1k">750–999 (${near1kCnt})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.brawlerFilter === "upgrade" ? "active" : ""}" data-bfilter="upgrade">Lv 9–10 (${upgCnt})</button>
        </div>
        <div class="explorer-controls">
          <input type="search" id="brawler-exp-search" class="search-input" placeholder="Search brawler..." value="${BV.esc(LOOKUP_STATE.brawlerSearch)}" />
          <select id="brawler-exp-sort" class="select-input">
            <option value="trophies" ${LOOKUP_STATE.brawlerSort === "trophies" ? "selected" : ""}>Sort: Trophies ↓</option>
            <option value="power" ${LOOKUP_STATE.brawlerSort === "power" ? "selected" : ""}>Sort: Power ↓</option>
            <option value="highest" ${LOOKUP_STATE.brawlerSort === "highest" ? "selected" : ""}>Sort: Peak 🏆 ↓</option>
            <option value="name" ${LOOKUP_STATE.brawlerSort === "name" ? "selected" : ""}>Sort: Name A–Z</option>
          </select>
        </div>
      </div>
      <div id="brawler-exp-body">${renderBrawlerExplorerBody(p)}</div>
    </div>
  `;
}

function formatCoachMarkdown(raw) {
  const safe = BV.esc(String(raw || "").trim());
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;

  const inlineFmt = (s) =>
    s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");

  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      continue;
    }
    if (/^#{1,3}\s+/.test(t)) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<h4 class="ai-coach-h">${inlineFmt(t.replace(/^#{1,3}\s+/, ""))}</h4>`);
    } else if (/^[-*•]\s+/.test(t) || /^\d+\.\s+/.test(t)) {
      if (!inList) {
        out.push('<ul class="ai-coach-ul">');
        inList = true;
      }
      out.push(`<li>${inlineFmt(t.replace(/^([-*•]|\d+\.)\s+/, ""))}</li>`);
    } else {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<p class="ai-coach-p">${inlineFmt(t)}</p>`);
    }
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

function renderAiCoachPanel(targetType, tag, name) {
  if (!BV.getAuthUser()) {
    return BV.renderAiAuthGate(
      "Sign in with Google to Use AI Coach",
      "Unlock live Vault AI coaching for any Player or Clan — 100% free with a Google account. Your Brawl Stars #TAG also syncs across all tabs."
    );
  }

  const prompts =
    targetType === "club"
      ? [
          { label: "Full Clan Audit", q: "" },
          { label: "Recruiting Plan", q: "Give a concrete recruiting & kick plan to raise this clan above the 50k trophy average." },
          { label: "Mega Pig & Leadership", q: "How should we organize Mega Pig and leadership roles based on this clan's stats?" },
          { label: "Honest Roast", q: "Roast this clan brutally but accurately using its real trophy stats, then give 2 fixes." },
        ]
      : [
          { label: "Full Breakdown", q: "" },
          { label: "Best 3 Brawlers to Push", q: "Which exact 3 brawlers on my account should I push or upgrade first this week and why?" },
          { label: "Fix My Recent Losses", q: "Analyze my recent match history and tell me why I am losing games and what to change." },
          { label: "Honest Roast", q: "Roast my account brutally using my real stats vs the 50k average, then tell me how to fix it." },
        ];

  return `
    <section class="panel ai-coach-panel">
      <div class="coaching-header">
        <div>
          <div class="verdict-eyebrow">✦ AI COACH • LIVE DATA ANALYSIS</div>
          <h3 class="brawl-title coaching-heading">Personalized AI Coaching for ${BV.esc(name)}</h3>
        </div>
        <span id="ai-coach-status-badge" class="stat-chip">READY</span>
      </div>

      <div class="ai-coach-prompts">
        ${prompts
          .map(
            (pr) =>
              `<button type="button" class="filter-pill ai-prompt-btn" data-ai-q="${BV.esc(pr.q)}">${BV.esc(pr.label)}</button>`
          )
          .join("")}
      </div>

      <form id="ai-coach-form" class="tag-input-row">
        <input
          type="text"
          id="ai-coach-input"
          class="search-input tag-field"
          style="text-transform:none;"
          maxlength="240"
          placeholder="Ask AI Coach anything about ${BV.esc(name)}..."
        />
        <button type="submit" id="ai-coach-send" class="btn btn-gold btn-sm">Ask AI Coach</button>
      </form>

      <div id="ai-coach-output" class="ai-coach-output">
        <div class="muted-tag">Generating personalized AI coaching...</div>
      </div>
    </section>
  `;
}

async function runAiCoachQuery(targetType, tag, question = "") {
  const outEl = document.getElementById("ai-coach-output");
  const badgeEl = document.getElementById("ai-coach-status-badge");
  const sendBtn = document.getElementById("ai-coach-send");
  if (!outEl) return;

  if (badgeEl) badgeEl.textContent = "THINKING...";
  if (sendBtn) sendBtn.disabled = true;
  outEl.innerHTML = `<div class="muted-tag">Analyzing live stats &amp; meta with AI Coach...</div>`;

  try {
    const res = await BV.apiFetch("/api/v1/coach", {
      method: "POST",
      body: JSON.stringify({ target_type: targetType, tag, question }),
    });
    if (res.ai_enabled && res.response) {
      if (badgeEl) badgeEl.textContent = "AI LIVE";
      outEl.innerHTML = `<div class="ai-coach-prose dyn-fade">${formatCoachMarkdown(res.response)}</div>`;
    } else {
      if (badgeEl) badgeEl.textContent = "DATA MODE";
      outEl.innerHTML = `
        <div class="muted-tag">
          Vault AI is temporarily unavailable (${BV.esc(res.message || "try again shortly")}). Your full data-driven coaching breakdown is ready below.
        </div>
      `;
    }
  } catch (err) {
    if (badgeEl) badgeEl.textContent = "DATA MODE";
    outEl.innerHTML = `<div class="muted-tag">AI Coach temporarily unavailable (${BV.esc(err.message || "error")}). Use the data-driven Action Plan below.</div>`;
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

function bindAiCoachHandlers(targetType, tag) {
  if (!BV.getAuthUser()) return;
  const form = document.getElementById("ai-coach-form");
  const input = document.getElementById("ai-coach-input");
  if (form && input) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      runAiCoachQuery(targetType, tag, input.value.trim());
    });
  }
  document.querySelectorAll(".ai-prompt-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.aiQ || "";
      if (input) input.value = q;
      runAiCoachQuery(targetType, tag, q);
    });
  });
  runAiCoachQuery(targetType, tag, "");
}

function renderDynamicPlayerWorkspace() {
  const container = document.getElementById("player-sub-content");
  const p = LOOKUP_STATE.lastPlayer;
  const rating = LOOKUP_STATE.lastRating;
  const verdict = LOOKUP_STATE.lastVerdict;
  if (!container || !p || !rating) return;

  if (LOOKUP_STATE.subTab === "overview") {
    container.innerHTML = `
      <div class="overview-stack dyn-fade">
        ${renderVerdictCard("BRAWLVAULT JUDGE • LIVE COMMUNITY BENCHMARK", verdict)}
        <section class="panel progress-panel" id="progress-tracker-panel">
          ${renderProgressTrackerSection(LOOKUP_STATE.lastHistory, LOOKUP_STATE.historyMetric)}
        </section>
      </div>
    `;
    const bindProgress = () => {
      const panel = document.getElementById("progress-tracker-panel");
      if (!panel) return;
      panel.querySelectorAll("[data-hmetric]").forEach((btn) => {
        btn.addEventListener("click", () => {
          LOOKUP_STATE.historyMetric = btn.dataset.hmetric;
          panel.innerHTML = renderProgressTrackerSection(LOOKUP_STATE.lastHistory, LOOKUP_STATE.historyMetric);
          bindProgress();
        });
      });
    };
    bindProgress();
    return;
  }

  if (LOOKUP_STATE.subTab === "roadmap") {
    container.innerHTML = `
      <div class="overview-stack dyn-fade">
        ${renderGoalRoadmap(p, rating)}
      </div>
    `;
    return;
  }

  if (LOOKUP_STATE.subTab === "mappool") {
    container.innerHTML = `<div id="lookup-mappool-slot"></div>`;
    const slot = document.getElementById("lookup-mappool-slot");
    if (window.BVMapPool) {
      window.BVMapPool.mount(slot, p);
    } else {
      slot.innerHTML = `<div class="empty-card error-card">Map Pool module failed to load. Please refresh the page.</div>`;
    }
    return;
  }

  if (LOOKUP_STATE.subTab === "draftgrade") {
    renderDraftGraderSubTab(container, p);
    return;
  }

  if (LOOKUP_STATE.subTab === "session") {
    renderSessionSubTab(container, p);
    return;
  }

  if (LOOKUP_STATE.subTab === "coach") {
    container.innerHTML = `
      <div class="overview-stack dyn-fade">
        ${renderAiCoachPanel("player", p.tag, p.name)}
        ${renderCoachingSection(
          "DATA ACTION PLAN",
          "Competitive benchmarks across trophies, 3v3 wins, Lv 11 roster depth, and 1k+ mastery.",
          generatePlayerCoaching(p, rating)
        )}
      </div>
    `;
    bindAiCoachHandlers("player", p.tag);
    return;
  }

  if (LOOKUP_STATE.subTab === "brawlers") {
    container.innerHTML = renderBrawlerExplorer(p);
    const bindBodyEvents = () => {
      const bodyEl = document.getElementById("brawler-exp-body");
      if (!bodyEl) return;
      bodyEl.querySelectorAll("[data-inspect-b]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const nm = btn.dataset.inspectB;
          LOOKUP_STATE.selectedBrawler = LOOKUP_STATE.selectedBrawler === nm ? null : nm;
          bodyEl.innerHTML = renderBrawlerExplorerBody(p);
          bindBodyEvents();
        });
      });
      const closeDr = document.getElementById("close-brawler-drawer");
      if (closeDr) {
        closeDr.addEventListener("click", () => {
          LOOKUP_STATE.selectedBrawler = null;
          bodyEl.innerHTML = renderBrawlerExplorerBody(p);
          bindBodyEvents();
        });
      }
    };
    const refreshBody = () => {
      const bodyEl = document.getElementById("brawler-exp-body");
      if (!bodyEl) return;
      bodyEl.innerHTML = renderBrawlerExplorerBody(p);
      bindBodyEvents();
    };
    container.querySelectorAll("[data-bfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        LOOKUP_STATE.brawlerFilter = btn.dataset.bfilter;
        container.querySelectorAll("[data-bfilter]").forEach((b) => b.classList.toggle("active", b === btn));
        refreshBody();
      });
    });
    const sInput = document.getElementById("brawler-exp-search");
    if (sInput) {
      sInput.addEventListener("input", (e) => {
        LOOKUP_STATE.brawlerSearch = e.target.value;
        refreshBody();
      });
    }
    const sortSel = document.getElementById("brawler-exp-sort");
    if (sortSel) {
      sortSel.addEventListener("change", (e) => {
        LOOKUP_STATE.brawlerSort = e.target.value;
        refreshBody();
      });
    }
    bindBodyEvents();
    return;
  }

  // Default: "matches"
  renderPlayerSubTab();
}

function renderPlayerProfile(p) {
  LOOKUP_STATE.lastPlayer = p;
  LOOKUP_STATE.subTab = "overview";
  LOOKUP_STATE.matchFilter = "all";
  LOOKUP_STATE.matchMode = "";
  LOOKUP_STATE.brawlerSearch = "";
  LOOKUP_STATE.brawlerFilter = "all";
  LOOKUP_STATE.selectedBrawler = null;

  const rating = computeStrictPlayerRating(p);
  LOOKUP_STATE.lastRating = rating;
  const history = syncAndGetPlayerHistory(p, rating);
  LOOKUP_STATE.lastHistory = history;

  const bs = p.battle_stats || {};
  const enrichedMatches = (bs.recent_matches || []).map(enrichMatch);
  LOOKUP_STATE.lastEnrichedMatches = enrichedMatches;
  const verdict = buildPlayerVerdict(p, rating, enrichedMatches);
  LOOKUP_STATE.lastVerdict = verdict;

  saveRecentLookup("player", p.tag, p.name);

  const savedTag = BV.getSavedTag();
  const isSaved = savedTag === BV.normalizeTag(p.tag);

  const breakdownHtml = (rating.breakdown || [])
    .map((b) => {
      const pct = Math.min(100, Math.round((b.score / Math.max(b.max, 0.1)) * 100));
      return `
        <div class="rb-row">
          <div class="rb-head">
            <span>${BV.esc(b.label)}</span>
            <strong>${b.score} / ${b.max}</strong>
          </div>
          <div class="rb-track"><div class="rb-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    })
    .join("");

  const clubHtml = p.club
    ? `<button type="button" id="jump-club-btn" class="club-link-pill">🛡 ${BV.esc(p.club.name)} (${BV.esc(p.club.tag)}) →</button>`
    : `<span class="muted-tag">No Club</span>`;

  const battleMeBtn =
    savedTag && !isSaved
      ? `<button type="button" id="battle-vs-me-btn" class="btn btn-blue btn-sm">⚔ Battle vs Me</button>`
      : "";

  const cb = p.community_benchmark;
  const benchTrophies = cb?.median_trophies || 35000;
  const diffBench = (p.trophies || 0) - benchTrophies;
  const benchLbl = cb?.is_live
    ? `vs Community (${benchTrophies.toLocaleString()})`
    : `vs Community Avg`;
  const ratingHeadLbl = cb?.is_live && cb?.trophy_top_pct
    ? `COMPETITIVE RATING • TOP ${cb.trophy_top_pct}% (${cb.sample_players} PLAYERS)`
    : `COMPETITIVE RATING`;

  const ri = p.ranked_info || {};
  const rkStyle = BV.getRankedDivisionStyle ? BV.getRankedDivisionStyle(ri.division) : { icon: "⚔", color: "#f5b727" };
  const rankedPillHtml = BV.renderRankedBadgeHtml ? BV.renderRankedBadgeHtml(ri, true) : "";
  const rankedTileSub = ri.is_live_verified
    ? `Ranked (${ri.ranked_score ?? "--"}/100${ri.ranked_games ? ` • ${ri.ranked_win_rate ?? "--"}% WR` : ""})`
    : `Ranked (Est. • Play Ranked)`;
  const rankedTileVal = ri.tier_name ? `${rkStyle.icon} ${ri.tier_name}` : "Unranked";

  const resultEl = document.getElementById("lookup-result");
  resultEl.innerHTML = `
    <div class="profile-hero dyn-fade">
      <div class="profile-main">
        <div class="profile-top-row">
          <div class="profile-ident-row">
            <img src="${BV.resolveProfileIconUrl(p.icon_id)}" alt="${BV.esc(p.name)}" class="profile-icon-lg" onerror="this.onerror=null;this.style.display='none'" />
            <div>
              <h2 class="brawl-title profile-name">${BV.esc(p.name)}</h2>
              <div class="profile-tag-row">
                <span class="profile-tag">${BV.esc(p.tag)}</span>
                ${rankedPillHtml}
                ${clubHtml}
              </div>
            </div>
          </div>
          <div class="profile-actions">
            ${battleMeBtn}
            <button type="button" id="download-card-btn" class="btn btn-ghost btn-sm" title="Download PNG Battle Card for Discord/TikTok">⬇ Card PNG</button>
            <a href="/training/?player=${encodeURIComponent(p.tag)}" class="btn btn-gold btn-sm" style="text-decoration:none;">✦ Personal Training &amp; AI Coach →</a>
            <button type="button" id="save-my-tag-btn" class="btn ${isSaved ? "btn-blue" : "btn-ghost"} btn-sm">
              ${isSaved ? "✓ Saved ID" : "★ Save ID"}
            </button>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat-tile"><span>Trophies</span><strong class="gold-text">🏆 ${(p.trophies || 0).toLocaleString()}</strong></div>
          <div class="stat-tile" title="${ri.is_live_verified ? `Live from Ranked battlelog (${ri.elo_range || ""} Elo${ri.peak_name ? ` • Peak: ${ri.peak_name}` : ""})` : "Estimated from Lv 11 depth & rating — play 1 Ranked game to verify live rank"}"><span>${BV.esc(rankedTileSub)}</span><strong style="color:${rkStyle.color};">${BV.esc(rankedTileVal)}</strong></div>
          <div class="stat-tile"><span>${BV.esc(benchLbl)}</span><strong class="${diffBench >= 0 ? "green-text" : "red-text"}">${formatSignedTrophies(diffBench)}</strong></div>
          <div class="stat-tile"><span>Peak Trophies</span><strong>${(p.highest_trophies || 0).toLocaleString()}</strong></div>
          <div class="stat-tile"><span>3v3 Wins (${rating.share_3v3_pct}%)</span><strong>${(p.victories_3v3 || 0).toLocaleString()}</strong></div>
          <div class="stat-tile" title="Cumulative win rate across ${bs.matches_analyzed || 0} tracked matches${bs.tracked_since ? ` since ${bs.tracked_since}` : ""}. Grows automatically every time you check your tag (Supercell API returns the latest 25 per fetch)."><span>Tracked WR (${bs.matches_analyzed || 0}g)</span><strong class="${(bs.win_rate ?? 50) >= 55 ? "green-text" : "red-text"}">${bs.win_rate != null ? `${bs.win_rate}%` : "N/A"}</strong></div>
          <div class="stat-tile"><span>Star Player</span><strong class="gold-text">${bs.star_player_rate != null ? `${bs.star_player_rate}%` : "N/A"}</strong></div>
          <div class="stat-tile"><span>Level 11s${cb?.is_live && cb?.lv11_top_pct ? ` (Top ${cb.lv11_top_pct}%)` : ""}</span><strong class="green-text">${p.power11_count || 0} / ${p.brawlers_owned || 0}</strong></div>
          <div class="stat-tile"><span>1,000+ Brawlers</span><strong>${p.max_tier_brawlers || 0}</strong></div>
        </div>
      </div>

      <div class="rating-card ${scoreColorClass(rating.score)}">
        <div class="rating-label">${BV.esc(ratingHeadLbl)}</div>
        ${renderRatingRing(rating.score, rating.grade)}
        <div class="rating-breakdown">${breakdownHtml}</div>
      </div>
    </div>

    <!-- Dynamic Workspace Tabs -->
    <nav class="lookup-dyn-tabs" aria-label="Player sections">
      <button type="button" class="lookup-dyn-tab active" data-sub="overview">Overview &amp; Progress</button>
      <button type="button" class="lookup-dyn-tab" data-sub="matches">Matches <span class="lookup-dyn-count">${enrichedMatches.length}</span></button>
      <button type="button" class="lookup-dyn-tab" data-sub="draftgrade">📊 Draft Grader <span id="draft-iq-tab-pill" class="lookup-dyn-count">AI</span></button>
      <button type="button" class="lookup-dyn-tab" data-sub="session">🔥 Session &amp; Tilt</button>
      <button type="button" class="lookup-dyn-tab" data-sub="brawlers">Brawlers <span class="lookup-dyn-count">${p.brawlers_owned}</span></button>
      <button type="button" class="lookup-dyn-tab" data-sub="mappool">🗺 Ranked Map Pool</button>
    </nav>

    <div id="player-sub-content"></div>
  `;

  document.getElementById("save-my-tag-btn").addEventListener("click", (e) => {
    BV.setSavedTag(p.tag);
    BV.setCachedProfile(p);
    e.currentTarget.textContent = "✓ Saved ID";
    e.currentTarget.className = "btn btn-blue btn-sm";
  });

  const dlCardBtn = document.getElementById("download-card-btn");
  if (dlCardBtn) {
    dlCardBtn.addEventListener("click", () => downloadPlayerCardPng(p, rating, verdict, dlCardBtn));
  }

  const battleBtn = document.getElementById("battle-vs-me-btn");
  if (battleBtn && savedTag) {
    battleBtn.addEventListener("click", () => {
      setLookupType("compare");
      document.getElementById("lookup-tag-input").value = savedTag;
      document.getElementById("lookup-tag-input-2").value = p.tag;
      runCompare(savedTag, p.tag);
    });
  }

  const clubBtn = document.getElementById("jump-club-btn");
  if (clubBtn && p.club) {
    clubBtn.addEventListener("click", () => {
      setLookupType("club");
      document.getElementById("lookup-tag-input").value = p.club.tag;
      runLookup("club", p.club.tag);
    });
  }

  document.querySelectorAll(".lookup-dyn-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      LOOKUP_STATE.subTab = btn.dataset.sub;
      document.querySelectorAll(".lookup-dyn-tab").forEach((b) => b.classList.toggle("active", b === btn));
      renderDynamicPlayerWorkspace();
    });
  });

  renderDynamicPlayerWorkspace();
  prefetchPlayerDraftGrades(p.tag);
}

function getDraftGradesKey(tag) {
  return String(tag || "").replace(/^#/, "").trim().toUpperCase();
}

async function fetchPlayerDraftGrades(tag) {
  const key = getDraftGradesKey(tag);
  if (!key) return null;
  if (LOOKUP_STATE.draftGradesCache[key]) return LOOKUP_STATE.draftGradesCache[key];
  const data = await BV.apiFetch(`/api/v1/player/${encodeURIComponent(key)}/draft-grades`);
  LOOKUP_STATE.draftGradesCache[key] = data;
  return data;
}

function prefetchPlayerDraftGrades(tag) {
  const key = getDraftGradesKey(tag);
  if (!key) return;
  fetchPlayerDraftGrades(tag)
    .then((data) => {
      if (!data || getDraftGradesKey(LOOKUP_STATE.lastPlayer?.tag) !== key) return;
      const pill = document.getElementById("draft-iq-tab-pill");
      if (pill && data.graded_count > 0) {
        pill.textContent = `IQ ${data.draft_iq}`;
      }
      if (LOOKUP_STATE.subTab === "draftgrade") {
        const cont = document.getElementById("player-sub-content");
        if (cont) renderDraftGraderHtml(cont, data);
      }
    })
    .catch(() => {});
}

function renderDraftGraderSubTab(container, p) {
  const key = getDraftGradesKey(p.tag);
  const cached = LOOKUP_STATE.draftGradesCache[key];
  if (cached) {
    renderDraftGraderHtml(container, cached);
    return;
  }
  container.innerHTML = `<div class="empty-card dyn-fade">🧠 Grading recent Ranked 3v3 drafts with Draft AI v3...</div>`;
  fetchPlayerDraftGrades(p.tag)
    .then((data) => {
      if (LOOKUP_STATE.subTab !== "draftgrade" || getDraftGradesKey(LOOKUP_STATE.lastPlayer?.tag) !== key) return;
      const pill = document.getElementById("draft-iq-tab-pill");
      if (pill && data?.graded_count > 0) pill.textContent = `IQ ${data.draft_iq}`;
      renderDraftGraderHtml(container, data);
    })
    .catch((err) => {
      if (LOOKUP_STATE.subTab !== "draftgrade") return;
      container.innerHTML = `<div class="empty-card error-card">${BV.esc(err?.message || "Could not grade recent drafts right now.")}</div>`;
    });
}

function renderDraftGraderHtml(container, data) {
  if (!data || !data.graded_count) {
    container.innerHTML = `
      <div class="empty-card dyn-fade">
        No 3v3 Ranked matches found in the latest battlelog yet. Play a Ranked match and check back — BrawlVault automatically saves and grades your Ranked draft history!
      </div>
    `;
    return;
  }

  const gradeCls = (g) => {
    const u = String(g || "B").toUpperCase();
    if (u === "S") return "dg-s";
    if (u === "A") return "dg-a";
    if (u === "B") return "dg-b";
    if (u === "C") return "dg-c";
    return "dg-df";
  };

  const gc = data.grade_counts || {};
  const distHtml = ["S", "A", "B", "C", "D", "F"]
    .filter((k) => (gc[k] || 0) > 0)
    .map((k) => `<span class="dg-dist-pill ${gradeCls(k)}">${k}: ${gc[k]}</span>`)
    .join("");

  const sourceNotice = data.source === "3v3_fallback"
    ? `<div class="dg-source-note">No Ranked games in last 25 battles — showing Draft AI grades on recent 3v3 team comps. Play Ranked to build your permanent Ranked Draft IQ history!</div>`
    : `<div class="dg-source-note">Auto-graded by Draft AI v3 across ${data.graded_count} saved Ranked 3v3 drafts (cumulative history grows every lookup).</div>`;

  const matchesHtml = (data.matches || [])
    .map((m) => {
      const resUp = String(m.result || "unknown").toUpperCase();
      const resCls = resUp === "VICTORY" ? "dg-win" : resUp === "DEFEAT" ? "dg-loss" : "dg-draw";
      const renderTeam = (teamArr, isAlly) =>
        (teamArr || [])
          .map((t) => {
            const isSelf = isAlly && t.name === m.player_brawler;
            const isMvp = isAlly && t.name === m.mvp_pick;
            const isWeak = isAlly && t.name === m.weak_pick && m.weak_pick !== m.mvp_pick;
            const tag = isMvp ? `<span class="dg-ptag dg-ptag-mvp">MVP</span>` : isWeak ? `<span class="dg-ptag dg-ptag-weak">RISK</span>` : "";
            return `
              <div class="dg-brawler ${isSelf ? "dg-b-self" : ""}" title="${BV.esc(t.name)}${isSelf ? " (Your Pick)" : ""}">
                <img src="${BV.esc(t.portrait || "")}" alt="${BV.esc(t.name)}" loading="lazy" />
                <span>${BV.esc(t.name)}</span>
                ${tag}
              </div>
            `;
          })
          .join("");

      const replayParams = new URLSearchParams({
        mode: m.mode || "",
        map: m.map || "",
        blue: (m.ally_picks || []).join(","),
        red: (m.enemy_picks || []).join(","),
      });

      return `
        <div class="dg-match-card">
          <div class="dg-match-left">
            <div class="dg-grade-badge ${gradeCls(m.grade)}">${BV.esc(m.grade)}</div>
            <div class="dg-prob">${Number(m.draft_win_prob || 50).toFixed(1)}%</div>
          </div>
          <div class="dg-match-body">
            <div class="dg-match-head">
              <div class="dg-map-title">
                <strong>${BV.esc(m.map)}</strong>
                <span class="dg-mode-chip">${BV.esc(BV.formatMode(m.mode))}</span>
                <span class="dg-res-pill ${resCls}">${resUp}</span>
              </div>
              <a class="dg-replay-link" href="/drafting/?${replayParams.toString()}">Open in Drafter →</a>
            </div>
            <div class="dg-teams-row">
              <div class="dg-team dg-team-ally">${renderTeam(m.ally_team, true)}</div>
              <span class="dg-vs">VS</span>
              <div class="dg-team dg-team-enemy">${renderTeam(m.enemy_team, false)}</div>
            </div>
            <div class="dg-match-foot">
              ${m.mvp_pick ? `<span>👑 Best Pick: <strong>${BV.esc(m.mvp_pick)}</strong></span>` : ""}
              ${m.weak_pick && m.weak_pick !== m.mvp_pick ? `<span>⚠ Weakest Link: <strong>${BV.esc(m.weak_pick)}</strong></span>` : ""}
              ${m.battle_time ? `<span class="muted-tag">${BV.esc(formatTimeAgo(m.battle_time))}</span>` : ""}
            </div>
            ${m.suggested_fix ? `
              <div class="dg-fix-callout">
                <span>💡 <strong>What should we have picked?</strong> Swap <b>${BV.esc(m.suggested_fix.replace_brawler)}</b> → <b class="green-text">${BV.esc(m.suggested_fix.with_brawler)}${m.suggested_fix.is_lv11 ? " ★11" : ""}</b> to jump <b>${m.suggested_fix.old_win_prob}% → ${m.suggested_fix.new_win_prob}% (+${m.suggested_fix.gain_pct}% • Grade ${BV.esc(m.suggested_fix.new_grade)})</b></span>
              </div>
            ` : ""}
          </div>
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="overview-stack dyn-fade">
      <section class="panel dg-hero-panel">
        <div class="dg-hero-top">
          <div class="dg-iq-block">
            <div class="dg-grade-lg ${gradeCls(data.overall_grade)}">${BV.esc(data.overall_grade || "-")}</div>
            <div>
              <div class="verdict-eyebrow" style="margin:0 0 2px;">🧠 POST-MATCH DRAFT GRADER</div>
              <div class="dg-iq-title">Draft IQ <strong class="gold-text">${data.draft_iq}</strong><span>/100</span></div>
              <div class="dg-dist-row">${distHtml}</div>
            </div>
          </div>
          <div class="dg-kpis">
            <div class="dg-kpi"><span>Avg Draft Edge</span><strong>${data.avg_draft_win_prob}%</strong></div>
            <div class="dg-kpi"><span>Outdraft Win Rate</span><strong class="green-text">${data.outdraft_win_rate != null ? `${data.outdraft_win_rate}% (${data.outdraft_games}g)` : "N/A"}</strong></div>
            <div class="dg-kpi"><span>Underdog Win Rate</span><strong>${data.underdog_win_rate != null ? `${data.underdog_win_rate}% (${data.underdog_games}g)` : "N/A"}</strong></div>
            <button type="button" id="dg-share-discord-btn" class="btn btn-ghost btn-sm" style="align-self:center;">📣 Share to Discord</button>
          </div>
        </div>
        ${sourceNotice}
      </section>
      <div class="dg-match-list">${matchesHtml}</div>
    </div>
  `;

  document.getElementById("dg-share-discord-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const savedHook = localStorage.getItem("bv_discord_webhook") || "";
    const hook = window.prompt("Paste your Club/Server Discord Webhook URL (saved locally):", savedHook);
    if (!hook || !hook.trim()) return;
    localStorage.setItem("bv_discord_webhook", hook.trim());
    btn.disabled = true;
    btn.textContent = "Posting...";
    try {
      const topMatch = (data.matches || [])[0];
      await BV.apiFetch("/api/v1/discord/share", {
        method: "POST",
        body: JSON.stringify({
          webhook_url: hook.trim(),
          title: `🧠 ${data.player_name} (${data.tag}) — Draft IQ ${data.draft_iq}/100 (Grade ${data.overall_grade})`,
          description: `Graded across **${data.graded_count}** Ranked 3v3 drafts by BrawlVault Draft AI v3.`,
          fields: [
            { name: "Avg Draft Edge", value: `${data.avg_draft_win_prob}%`, inline: true },
            { name: "Outdraft WR", value: data.outdraft_win_rate != null ? `${data.outdraft_win_rate}% (${data.outdraft_games}g)` : "N/A", inline: true },
            { name: "Latest Graded Draft", value: topMatch ? `${topMatch.map}: Grade **${topMatch.grade}** (${topMatch.draft_win_prob}%) — ${String(topMatch.result || "").toUpperCase()}` : "N/A", inline: false },
          ],
          color: data.draft_iq >= 75 ? 0x2EE59D : 0xFFC928,
        }),
      });
      btn.textContent = "✓ Posted!";
    } catch (err) {
      alert(err?.message || "Could not post to Discord.");
      btn.textContent = "📣 Share to Discord";
    } finally {
      btn.disabled = false;
    }
  });
}

function renderSessionSubTab(container, p) {
  const key = getDraftGradesKey(p.tag);
  const cached = LOOKUP_STATE.sessionCache[key];
  if (cached) {
    renderSessionHtml(container, cached);
    return;
  }
  container.innerHTML = `<div class="empty-card dyn-fade">🔥 Analyzing your Ranked streak, Tilt meter, Best Modes &amp; Best Maps...</div>`;
  BV.apiFetch(`/api/v1/player/${encodeURIComponent(key)}/session`)
    .then((data) => {
      LOOKUP_STATE.sessionCache[key] = data;
      if (LOOKUP_STATE.subTab === "session" && getDraftGradesKey(LOOKUP_STATE.lastPlayer?.tag) === key) {
        renderSessionHtml(container, data);
      }
    })
    .catch((err) => {
      if (LOOKUP_STATE.subTab === "session") {
        container.innerHTML = `<div class="empty-card error-card">${BV.esc(err?.message || "Could not load session analytics.")}</div>`;
      }
    });
}

function renderSessionHtml(container, s) {
  if (!s || !s.total_tracked) {
    container.innerHTML = `<div class="empty-card">No decided battles tracked yet for this player.</div>`;
    return;
  }
  const dotsHtml = (s.recent_dots || [])
    .map((d) => `<span class="sess-dot ${d === "W" ? "sd-w" : "sd-l"}">${d}</span>`)
    .join("");

  const renderStatRows = (arr, labelFn) =>
    arr && arr.length
      ? arr
          .map((item) => `
            <div class="sess-row">
              <span>${BV.esc(labelFn(item))}</span>
              <strong class="${item.win_rate >= 55 ? "green-text" : item.win_rate <= 44 ? "red-text" : ""}">${item.win_rate}% <small>(${item.wins}W-${item.losses}L)</small></strong>
            </div>
          `)
          .join("")
      : `<div class="muted-tag">Need 2+ games for breakdown</div>`;

  const brawlersHtml = (s.top_brawlers || [])
    .map((b) => `
      <div class="sess-brawler-chip">
        <img src="${BV.esc(b.portrait || "")}" alt="${BV.esc(b.brawler)}" loading="lazy" />
        <div>
          <strong>${BV.esc(b.brawler)}</strong>
          <span>${b.win_rate}% (${b.wins}W-${b.losses}L)${b.star_players ? ` • ★${b.star_players}` : ""}</span>
        </div>
      </div>
    `)
    .join("") || `<div class="muted-tag">Play 2+ games on a brawler to track form.</div>`;

  container.innerHTML = `
    <div class="overview-stack dyn-fade">
      <section class="panel sess-hero sess-tone-${BV.esc(s.status_tone || "neutral")}">
        <div class="sess-hero-head">
          <div>
            <div class="sess-badge">${BV.esc(s.status_label)}</div>
            <p class="sess-advice">${BV.esc(s.advice)}</p>
          </div>
          <div class="sess-kpis">
            <div class="dg-kpi"><span>Current Streak</span><strong>${s.streak_len > 0 ? `${s.streak_len}${s.streak_type === "victory" ? "W 🔥" : "L 🧊"}` : "—"}</strong></div>
            <div class="dg-kpi"><span>Last 10 Games</span><strong>${s.last10_wins}W-${s.last10_losses}L (${s.last10_wr ?? "--"}%)</strong></div>
            <div class="dg-kpi"><span>Tracked Sample</span><strong>${s.total_tracked} games</strong></div>
          </div>
        </div>
        <div class="sess-dots-row"><span class="muted-tag" style="font-size:11px;margin-right:4px;">Latest:</span>${dotsHtml}</div>
      </section>

      <div class="sess-grid">
        <section class="panel sess-card">
          <div class="verdict-eyebrow">🏆 YOUR BEST MODES</div>
          ${renderStatRows(s.best_modes, (x) => BV.formatMode(x.mode))}
        </section>
        <section class="panel sess-card">
          <div class="verdict-eyebrow">⚠ MODES TO AVOID / DRILL</div>
          ${renderStatRows(s.worst_modes, (x) => BV.formatMode(x.mode))}
        </section>
        <section class="panel sess-card">
          <div class="verdict-eyebrow">🗺 BEST PERSONAL MAPS</div>
          ${renderStatRows(s.best_maps, (x) => `${x.map} (${BV.formatMode(x.mode)})`)}
        </section>
        <section class="panel sess-card">
          <div class="verdict-eyebrow">💀 TOUGHEST MAPS</div>
          ${renderStatRows(s.worst_maps, (x) => `${x.map} (${BV.formatMode(x.mode)})`)}
        </section>
      </div>

      <section class="panel sess-card">
        <div class="verdict-eyebrow">★ TOP FORM BRAWLERS (RECENT TRACKED)</div>
        <div class="sess-brawler-grid">${brawlersHtml}</div>
      </section>
    </div>
  `;
}

async function runTeamScout(rawTags) {
  const tags = (rawTags || []).map((t) => String(t || "").trim()).filter((t) => t.length >= 4);
  const resEl = document.getElementById("lookup-result");
  if (!tags.length) {
    resEl.innerHTML = `<div class="empty-card error-card">Enter at least 1 enemy Brawl Stars #TAG (up to 3 for a full Scrim Scouting Report).</div>`;
    return;
  }
  resEl.innerHTML = `<div class="empty-card dyn-fade">🕵️ Scouting enemy roster (${tags.length} player${tags.length > 1 ? "s" : ""}) — scanning Lv11 comfort carries &amp; weak maps...</div>`;
  try {
    const data = await BV.apiFetch("/api/v1/scout/team", {
      method: "POST",
      body: JSON.stringify({ tags }),
    });
    const playersHtml = (data.players || [])
      .map((pl) => `
        <div class="scout-player-card">
          <div class="scout-p-head">
            <img src="${BV.resolveProfileIconUrl(pl.icon_id)}" alt="" class="scout-p-icon" onerror="this.style.display='none'" />
            <div>
              <strong>${BV.esc(pl.name)}</strong>
              <span class="muted-tag">${BV.esc(pl.tag)} • 🏆 ${(pl.trophies || 0).toLocaleString()} • ${pl.power11_count} Lv11s</span>
            </div>
          </div>
          <div class="scout-mains-row">
            ${(pl.top_mains || [])
              .map((m) => `<span class="dg-brawler"><img src="${BV.esc(m.portrait)}" alt="" /><span>${BV.esc(m.name)} (${m.peak})</span></span>`)
              .join("")}
          </div>
        </div>
      `)
      .join("");

    const bansHtml = (data.target_bans || [])
      .map((b) => `
        <div class="scout-ban-card">
          <img src="${BV.esc(b.portrait)}" alt="${BV.esc(b.brawler)}" />
          <div>
            <strong>🚫 BAN ${BV.esc(b.brawler)}</strong>
            <div class="muted-tag" style="font-size:11.5px;">${BV.esc(b.reason)}</div>
            <div style="font-size:11px;color:#7dd3fc;margin-top:2px;">Played by: ${BV.esc((b.owners || []).join(", "))}</div>
          </div>
        </div>
      `)
      .join("") || `<div class="muted-tag">No Lv11 comfort carries found.</div>`;

    const weakMapsHtml = (data.weak_maps || [])
      .map((m) => `
        <div class="scout-map-row">
          <div>
            <strong>${BV.esc(m.map)}</strong> <span class="dg-mode-chip">${BV.esc(BV.formatMode(m.mode))}</span>
            <div class="muted-tag" style="font-size:11px;margin-top:2px;">Missing top meta Lv11s: <b>${BV.esc((m.missing_meta || []).join(", ") || "None")}</b></div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="dg-res-pill ${m.coverage_pct <= 45 ? "dg-loss" : "dg-draw"}">${m.coverage_pct}% Lv11 cov</span>
            <a class="dg-replay-link" href="/drafting/?mode=${encodeURIComponent(m.mode)}&map=${encodeURIComponent(m.map)}">Draft →</a>
          </div>
        </div>
      `)
      .join("");

    resEl.innerHTML = `
      <div class="overview-stack dyn-fade">
        <section class="panel dg-hero-panel">
          <div class="verdict-eyebrow">🕵️ ENEMY TEAM / SCRIM SCOUTING REPORT</div>
          <h2 class="brawl-title" style="font-size:20px;margin:4px 0 8px;">${data.players.length}-Player Enemy Squad • Avg 🏆 ${(data.avg_trophies || 0).toLocaleString()} • ${data.unique_squad_lv11} Combined Lv11s</h2>
          <div class="scout-players-grid">${playersHtml}</div>
        </section>

        <section class="panel sess-card">
          <div class="verdict-eyebrow">🚫 TOP TARGET-BANS VS THIS SQUAD (COMFORT ONE-TRICKS)</div>
          <div class="scout-bans-grid">${bansHtml}</div>
        </section>

        <section class="panel sess-card">
          <div class="verdict-eyebrow">🗺 ENEMY WEAKEST RANKED MAPS (EXPLOIT THEIR LV11 GAPS)</div>
          <div class="scout-maps-list">${weakMapsHtml}</div>
        </section>
      </div>
    `;
  } catch (err) {
    resEl.innerHTML = `<div class="empty-card error-card">${BV.esc(err?.message || "Could not build team scouting report.")}</div>`;
  }
}

function renderClubMembersListHtml(c) {
  const all = c.members || [];
  const q = LOOKUP_STATE.clubSearch.trim().toLowerCase();
  let list = all.filter((m) => {
    if (q && !(m.name || "").toLowerCase().includes(q) && !(m.tag || "").toLowerCase().includes(q)) return false;
    if (LOOKUP_STATE.clubFilter === "80k" && (m.trophies || 0) < 80000) return false;
    if (LOOKUP_STATE.clubFilter === "50k" && (m.trophies || 0) < 50000) return false;
    if (LOOKUP_STATE.clubFilter === "under50" && (m.trophies || 0) >= 50000) return false;
    if (LOOKUP_STATE.clubFilter === "under30" && (m.trophies || 0) >= 30000) return false;
    if (LOOKUP_STATE.clubFilter === "leaders" && !["president", "vicePresident", "senior"].includes(m.role)) return false;
    return true;
  });

  if (LOOKUP_STATE.clubSort === "trophies_asc") {
    list = [...list].sort((a, b) => (a.trophies || 0) - (b.trophies || 0));
  } else if (LOOKUP_STATE.clubSort === "role") {
    const order = { president: 0, vicePresident: 1, senior: 2, member: 3 };
    list = [...list].sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || (b.trophies || 0) - (a.trophies || 0));
  } else {
    list = [...list].sort((a, b) => (b.trophies || 0) - (a.trophies || 0));
  }

  return list.length
    ? list
        .map((m, idx) => {
          const tr = m.trophies || 0;
          let mTag = `<span class="mj-pill mj-avg">50K TIER</span>`;
          if (tr >= 80000) mTag = `<span class="mj-pill mj-elite">ACE 80K+</span>`;
          else if (tr >= 60000) mTag = `<span class="mj-pill mj-good">ABOVE 50K</span>`;
          else if (tr < 30000) mTag = `<span class="mj-pill mj-low">UNDER 30K</span>`;
          else if (tr < 50000) mTag = `<span class="mj-pill mj-warn">BELOW 50K</span>`;
          return `
            <div class="club-member-row-wrap">
              <button type="button" class="club-member-row" data-tag="${BV.esc(m.tag || "")}">
                <span class="member-rank">#${idx + 1}</span>
                <div class="member-info">
                  <div class="member-name-row">
                    <strong>${BV.esc(m.name || "Member")}</strong>
                    ${mTag}
                  </div>
                  <span class="member-meta">${BV.esc(m.tag || "")} • ${BV.esc(m.role || "member")}</span>
                </div>
                <span class="member-trophies">🏆 ${tr.toLocaleString()}</span>
              </button>
              <button type="button" class="btn btn-ghost btn-sm club-member-1v1-btn" data-1v1-tag="${BV.esc(m.tag || "")}" title="Launch 1v1 Battle vs ${BV.esc(m.name || "Member")}">⚔ 1v1</button>
            </div>
          `;
        })
        .join("")
    : `<div class="empty-card">No clan members match this filter.</div>`;
}

function launchClubmate1v1(memberTag) {
  const target = BV.normalizeTag(memberTag);
  if (!target) return;
  const saved = BV.getSavedTag();
  setLookupType("compare");
  const inp1 = document.getElementById("lookup-tag-input");
  const inp2 = document.getElementById("lookup-tag-input-2");
  if (saved && saved !== target) {
    if (inp1) inp1.value = saved;
    if (inp2) inp2.value = target;
    runCompare(saved, target);
  } else {
    if (inp1) inp1.value = target;
    if (inp2) {
      inp2.value = "";
      inp2.focus();
    }
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderClubCompareCard(c1, c2) {
  const r1 = computeStrictClubRating(c1);
  const r2 = computeStrictClubRating(c2);
  const m1 = c1.members || [];
  const m2 = c2.members || [];
  const top5Avg = (ms) => {
    const sorted = [...ms].sort((a, b) => (b.trophies || 0) - (a.trophies || 0)).slice(0, 5);
    return sorted.length ? Math.round(sorted.reduce((a, x) => a + (x.trophies || 0), 0) / sorted.length) : 0;
  };
  const cntAbove = (ms, th) => ms.filter((x) => (x.trophies || 0) >= th).length;

  const rows = [
    { label: "Strict Clan Rating", v1: r1.score, v2: r2.score, fmt: (v) => `${v.toFixed(1)} / 10` },
    { label: "Total Trophies", v1: c1.trophies || 0, v2: c2.trophies || 0, fmt: (v) => `🏆 ${v.toLocaleString()}` },
    { label: "Average Member 🏆", v1: c1.avg_trophies || 0, v2: c2.avg_trophies || 0, fmt: (v) => v.toLocaleString() },
    { label: "Top 5 Carries Avg", v1: top5Avg(m1), v2: top5Avg(m2), fmt: (v) => v.toLocaleString() },
    { label: "Members", v1: c1.member_count || m1.length, v2: c2.member_count || m2.length, fmt: (v) => `${v} / 30` },
    { label: "50k+ Carries", v1: cntAbove(m1, 50000), v2: cntAbove(m2, 50000), fmt: (v) => `${v}` },
    { label: "80k+ Aces", v1: cntAbove(m1, 80000), v2: cntAbove(m2, 80000), fmt: (v) => `${v}` },
  ];

  let w1 = 0;
  let w2 = 0;
  rows.forEach((row) => {
    if (row.v1 > row.v2) w1 += 1;
    else if (row.v2 > row.v1) w2 += 1;
  });
  const isTie = r1.score === r2.score && w1 === w2;
  const winSide = isTie ? 0 : r1.score > r2.score || (r1.score === r2.score && w1 > w2) ? 1 : 2;

  return `
    <div class="compare-hero dyn-fade" style="margin-top:12px;">
      <div class="compare-players-row">
        <div class="cmp-player-card ${winSide === 1 ? "cmp-winner" : ""}">
          ${winSide === 1 ? '<span class="cmp-crown">👑 WINNER</span>' : isTie ? '<span class="cmp-crown">🤝 TIE</span>' : ""}
          <h3 class="brawl-title">🛡 ${BV.esc(c1.name)}</h3>
          <div class="profile-tag">${BV.esc(c1.tag)}</div>
          <div class="cmp-big-score">${r1.score.toFixed(1)}<small>/10</small></div>
          <span class="rating-grade">${BV.esc(r1.grade)}</span>
        </div>
        <div class="cmp-vs-center">
          <div class="brawl-title cmp-vs-text">${isTie ? "TIE" : "VS"}</div>
          <div class="cmp-tally">${w1} – ${w2}</div>
          <div class="muted-tag">Categories Won</div>
        </div>
        <div class="cmp-player-card ${winSide === 2 ? "cmp-winner" : ""}">
          ${winSide === 2 ? '<span class="cmp-crown">👑 WINNER</span>' : isTie ? '<span class="cmp-crown">🤝 TIE</span>' : ""}
          <h3 class="brawl-title">🛡 ${BV.esc(c2.name)}</h3>
          <div class="profile-tag">${BV.esc(c2.tag)}</div>
          <div class="cmp-big-score">${r2.score.toFixed(1)}<small>/10</small></div>
          <span class="rating-grade">${BV.esc(r2.grade)}</span>
        </div>
      </div>
      <div class="cmp-table" style="margin-top:12px;">
        ${rows
          .map((row) => {
            const c1Win = row.v1 > row.v2 ? "cmp-cell-win" : "";
            const c2Win = row.v2 > row.v1 ? "cmp-cell-win" : "";
            return `
              <div class="cmp-row">
                <div class="cmp-val cmp-left ${c1Win}">${BV.esc(row.fmt(row.v1))}</div>
                <div class="cmp-cat">${BV.esc(row.label)}</div>
                <div class="cmp-val cmp-right ${c2Win}">${BV.esc(row.fmt(row.v2))}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function renderDynamicClubWorkspace() {
  const container = document.getElementById("club-sub-content");
  const c = LOOKUP_STATE.lastClub;
  const rating = LOOKUP_STATE.lastRating;
  const verdict = LOOKUP_STATE.lastVerdict;
  if (!container || !c || !rating || !verdict) return;

  const totalCount = Math.max(1, c.member_count || (c.members || []).length);

  if (LOOKUP_STATE.clubTab === "compare") {
    container.innerHTML = `
      <section class="panel dyn-fade">
        <div class="verdict-eyebrow" style="margin-bottom:4px;">⚔ CLAN VS. CLAN SCANNER</div>
        <h3 class="brawl-title" style="font-size:19px;margin:0 0 8px;">Compare ${BV.esc(c.name)} Against Any Rival Clan</h3>
        <form id="club-compare-form" class="tag-input-row" style="max-width:460px;">
          <input type="text" id="club-compare-tag-input" class="search-input tag-field" placeholder="Enter Rival Clan Tag (e.g. #2PP...)" autocomplete="off" autocapitalize="characters" spellcheck="false" />
          <button type="submit" id="club-compare-btn" class="btn btn-gold btn-sm">⚔ Compare Clans</button>
        </form>
        <div id="club-compare-result" style="margin-top:12px;">
          ${LOOKUP_STATE.lastCompareClub ? renderClubCompareCard(c, LOOKUP_STATE.lastCompareClub) : `<div class="muted-tag">Enter another Clan #TAG above for a full side-by-side trophy, Top-5 carry, and rating breakdown.</div>`}
        </div>
      </section>
    `;
    document.getElementById("club-compare-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const inp = document.getElementById("club-compare-tag-input");
      const btn = document.getElementById("club-compare-btn");
      const out = document.getElementById("club-compare-result");
      const norm = BV.normalizeTag(inp?.value || "");
      if (!norm || norm.length < 4) {
        if (out) out.innerHTML = `<div class="empty-card error-card">Enter a valid Brawl Stars Clan tag.</div>`;
        return;
      }
      if (btn) { btn.disabled = true; btn.textContent = "..."; }
      if (out) out.innerHTML = BV.renderSkeleton ? BV.renderSkeleton("profile") : `<div class="empty-card">Loading rival clan ${BV.esc(norm)}...</div>`;
      try {
        const rival = await BV.apiFetch(`/api/v1/club/${encodeURIComponent(BV.tagForUrl(norm))}`);
        LOOKUP_STATE.lastCompareClub = rival;
        if (out) out.innerHTML = renderClubCompareCard(c, rival);
      } catch (err) {
        if (out) out.innerHTML = `<div class="empty-card error-card">${BV.esc(err?.message || "Could not load rival clan.")}</div>`;
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "⚔ Compare Clans"; }
      }
    });
    return;
  }

  if (LOOKUP_STATE.clubTab === "overview") {
    const membersSorted = [...(c.members || [])].sort((a, b) => (b.trophies || 0) - (a.trophies || 0));
    const top5 = membersSorted.slice(0, 5);
    const aces80k = membersSorted.filter((m) => (m.trophies || 0) >= 80000).length;
    const carries50k = membersSorted.filter((m) => (m.trophies || 0) >= 50000).length;
    const under30k = membersSorted.filter((m) => (m.trophies || 0) < 30000).length;
    const openSlots = Math.max(0, 30 - (c.member_count || membersSorted.length));
    const spread = top5.length && membersSorted.length > 1
      ? Math.max(0, (top5[0].trophies || 0) - (membersSorted[membersSorted.length - 1].trophies || 0))
      : 0;

    const tierBarHtml = `
      <div class="club-dist-wrap">
        <div class="club-dist-bar">
          ${verdict.buckets
            .filter((b) => b.count > 0)
            .map(
              (b) =>
                `<div class="club-dist-seg ${b.cls}" style="width:${(b.count / totalCount) * 100}%" title="${b.label}: ${b.count} members"></div>`
            )
            .join("")}
        </div>
        <div class="club-dist-legend">
          ${verdict.buckets
            .map((b) => `<span class="cdl-item ${b.cls}">${b.label}: <strong>${b.count}</strong></span>`)
            .join("")}
        </div>
      </div>
    `;

    const carriesHtml = top5.length
      ? `
        <section class="panel dyn-fade">
          <div class="coaching-header" style="margin-bottom:10px;">
            <div>
              <div class="verdict-eyebrow" style="margin:0;">🛡 CLAN ROSTER RANKED SCANNER</div>
              <h3 class="brawl-title coaching-heading">Top 5 Clan Carries &amp; Roster Health</h3>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="stat-chip chip-pick">80k+ Aces: ${aces80k}</span>
              <span class="stat-chip">50k+ Carries: ${carries50k}</span>
              <span class="stat-chip">&lt;30k Slots: ${under30k}</span>
              <span class="stat-chip">Open: ${openSlots}</span>
            </div>
          </div>
          <div class="club-carries-grid">
            ${top5
              .map((m, idx) => {
                const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
                return `
                  <div class="club-carry-card">
                    <button type="button" class="club-carry-main" data-inspect-clubmate="${BV.esc(m.tag || "")}">
                      <span class="club-carry-rank">${medal}</span>
                      <div style="min-width:0;text-align:left;">
                        <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${BV.esc(m.name || "Member")}</strong>
                        <span class="muted-tag" style="font-size:11px;">🏆 ${(m.trophies || 0).toLocaleString()} • ${BV.esc(m.role || "member")}</span>
                      </div>
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm" data-1v1-tag="${BV.esc(m.tag || "")}" title="1v1 Battle vs ${BV.esc(m.name || "Member")}">⚔ 1v1</button>
                  </div>
                `;
              })
              .join("")}
          </div>
          <div class="muted-tag" style="margin-top:10px;font-size:12px;">
            Trophy spread (Top #1 vs Bottom): <strong>${spread.toLocaleString()} 🏆</strong> • Tap any carry to inspect their Lv 11s &amp; Ranked Tier, or tap <strong>⚔ 1v1</strong> to battle them.
          </div>
        </section>
      `
      : "";

    container.innerHTML = `
      <div class="overview-stack dyn-fade">
        ${renderVerdictCard("CLAN JUDGE • LIVE COMMUNITY BENCHMARK", verdict, tierBarHtml)}
        ${carriesHtml}
      </div>
    `;
    container.querySelectorAll("[data-inspect-clubmate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mTag = btn.dataset.inspectClubmate;
        if (!mTag) return;
        setLookupType("player");
        document.getElementById("lookup-tag-input").value = mTag;
        runLookup("player", mTag);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
    container.querySelectorAll("[data-1v1-tag]").forEach((btn) => {
      btn.addEventListener("click", () => launchClubmate1v1(btn.dataset["1v1Tag"]));
    });
    return;
  }

  if (LOOKUP_STATE.clubTab === "coach") {
    container.innerHTML = `
      <div class="overview-stack dyn-fade">
        ${renderAiCoachPanel("club", c.tag, c.name)}
        ${renderCoachingSection(
          "CLAN DATA ACTION PLAN",
          "Recruiting, median vs average health, and trophy spread targets anchored to live community benchmarks.",
          generateClubCoaching(c, rating)
        )}
      </div>
    `;
    bindAiCoachHandlers("club", c.tag);
    return;
  }

  const all = c.members || [];
  container.innerHTML = `
    <div class="dyn-fade">
      <div class="explorer-toolbar">
        <div class="filter-pills">
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "all" ? "active" : ""}" data-cfilter="all">All (${all.length})</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "80k" ? "active" : ""}" data-cfilter="80k">80k+</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "50k" ? "active" : ""}" data-cfilter="50k">50k+</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "under50" ? "active" : ""}" data-cfilter="under50">&lt;50k</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "under30" ? "active" : ""}" data-cfilter="under30">&lt;30k</button>
          <button type="button" class="filter-pill ${LOOKUP_STATE.clubFilter === "leaders" ? "active" : ""}" data-cfilter="leaders">Leaders</button>
        </div>
        <div class="explorer-controls">
          <input type="search" id="club-exp-search" class="search-input" placeholder="Search member..." value="${BV.esc(LOOKUP_STATE.clubSearch)}" />
          <select id="club-exp-sort" class="select-input">
            <option value="trophies_desc" ${LOOKUP_STATE.clubSort === "trophies_desc" ? "selected" : ""}>Trophies ↓</option>
            <option value="trophies_asc" ${LOOKUP_STATE.clubSort === "trophies_asc" ? "selected" : ""}>Trophies ↑</option>
            <option value="role" ${LOOKUP_STATE.clubSort === "role" ? "selected" : ""}>Role</option>
          </select>
        </div>
      </div>
      <div class="club-member-list" id="club-exp-list">${renderClubMembersListHtml(c)}</div>
    </div>
  `;

  const bindMemberRows = () => {
    const listEl = document.getElementById("club-exp-list");
    if (!listEl) return;
    listEl.querySelectorAll(".club-member-row").forEach((row) => {
      row.addEventListener("click", () => {
        const mTag = row.dataset.tag;
        if (!mTag) return;
        setLookupType("player");
        document.getElementById("lookup-tag-input").value = mTag;
        runLookup("player", mTag);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
    listEl.querySelectorAll("[data-1v1-tag]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        launchClubmate1v1(btn.dataset["1v1Tag"]);
      });
    });
  };
  const refreshMembers = () => {
    const listEl = document.getElementById("club-exp-list");
    if (!listEl) return;
    listEl.innerHTML = renderClubMembersListHtml(c);
    bindMemberRows();
  };

  container.querySelectorAll("[data-cfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      LOOKUP_STATE.clubFilter = btn.dataset.cfilter;
      container.querySelectorAll("[data-cfilter]").forEach((b) => b.classList.toggle("active", b === btn));
      refreshMembers();
    });
  });
  const sEl = document.getElementById("club-exp-search");
  if (sEl) {
    sEl.addEventListener("input", (e) => {
      LOOKUP_STATE.clubSearch = e.target.value;
      refreshMembers();
    });
  }
  const sortEl = document.getElementById("club-exp-sort");
  if (sortEl) {
    sortEl.addEventListener("change", (e) => {
      LOOKUP_STATE.clubSort = e.target.value;
      refreshMembers();
    });
  }
  bindMemberRows();
}

function renderClubProfile(c) {
  LOOKUP_STATE.lastClub = c;
  LOOKUP_STATE.lastCompareClub = null;
  LOOKUP_STATE.clubTab = "overview";
  LOOKUP_STATE.clubSearch = "";
  LOOKUP_STATE.clubFilter = "all";
  LOOKUP_STATE.clubSort = "trophies_desc";

  const rating = computeStrictClubRating(c);
  const verdict = buildClubVerdict(c, rating);
  LOOKUP_STATE.lastRating = rating;
  LOOKUP_STATE.lastVerdict = verdict;

  saveRecentLookup("club", c.tag, c.name);

  const breakdownHtml = (rating.breakdown || [])
    .map((b) => {
      const pct = Math.min(100, Math.round((b.score / Math.max(b.max, 0.1)) * 100));
      return `
        <div class="rb-row">
          <div class="rb-head">
            <span>${BV.esc(b.label)}</span>
            <strong>${b.score} / ${b.max}</strong>
          </div>
          <div class="rb-track"><div class="rb-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    })
    .join("");

  const cb = c.community_benchmark;
  const benchTrophies = cb?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
  const benchLbl = cb?.is_live ? `vs Community (${benchTrophies.toLocaleString()})` : "vs Community Avg";
  const memberCount = c.member_count || (c.members || []).length || 0;

  const resultEl = document.getElementById("lookup-result");
  resultEl.innerHTML = `
    <div class="profile-hero dyn-fade">
      <div class="profile-main">
        <div class="profile-top-row">
          <div>
            <h2 class="brawl-title profile-name">🛡 ${BV.esc(c.name)}</h2>
            <div class="profile-tag-row">
              <span class="profile-tag">${BV.esc(c.tag)}</span>
              <span class="stat-chip">${BV.esc(String(c.type || "open").toUpperCase())}</span>
            </div>
          </div>
          <div class="profile-actions">
            <a href="/training/?club=${encodeURIComponent(c.tag)}" class="btn btn-gold btn-sm" style="text-decoration:none;">✦ Clan AI Coach →</a>
          </div>
        </div>
        ${c.description ? `<p class="club-desc">${BV.esc(c.description)}</p>` : ""}
        <div class="stats-grid">
          <div class="stat-tile"><span>Total Trophies</span><strong class="gold-text">🏆 ${(c.trophies || 0).toLocaleString()}</strong></div>
          <div class="stat-tile"><span>Avg Member 🏆</span><strong>${(c.avg_trophies || 0).toLocaleString()}</strong></div>
          <div class="stat-tile"><span>${BV.esc(benchLbl)}</span><strong class="${verdict.diff50k >= 0 ? "green-text" : "red-text"}">${formatSignedTrophies(verdict.diff50k)}</strong></div>
          <div class="stat-tile"><span>Median 🏆</span><strong>${(verdict.median || 0).toLocaleString()}</strong></div>
          <div class="stat-tile"><span>Members</span><strong class="green-text">${memberCount} / 30</strong></div>
          <div class="stat-tile"><span>Mega Pig Cap</span><strong>${memberCount * 15} / 450</strong></div>
        </div>
      </div>

      <div class="rating-card ${scoreColorClass(rating.score)}">
        <div class="rating-label">COMPETITIVE CLAN RATING</div>
        ${renderRatingRing(rating.score, rating.grade)}
        <div class="rating-breakdown">${breakdownHtml}</div>
      </div>
    </div>

    <nav class="lookup-dyn-tabs" aria-label="Clan sections">
      <button type="button" class="lookup-dyn-tab active" data-ctab="overview">Overview &amp; Scanner</button>
      <button type="button" class="lookup-dyn-tab" data-ctab="members">Members <span class="lookup-dyn-count">${memberCount} / 30</span></button>
      <button type="button" class="lookup-dyn-tab" data-ctab="compare">⚔ Clan vs Clan</button>
    </nav>

    <div id="club-sub-content"></div>
  `;

  document.querySelectorAll("[data-ctab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      LOOKUP_STATE.clubTab = btn.dataset.ctab;
      document.querySelectorAll("[data-ctab]").forEach((b) => b.classList.toggle("active", b === btn));
      renderDynamicClubWorkspace();
    });
  });

  renderDynamicClubWorkspace();
}

let lookupReqId = 0;

async function runLookup(type, rawTag) {
  const norm = BV.normalizeTag(rawTag);
  const input = document.getElementById("lookup-tag-input");
  const btn = document.getElementById("lookup-btn");
  const resultEl = document.getElementById("lookup-result");

  if (!norm || norm.length < 4) {
    resultEl.innerHTML = `<div class="empty-card error-card">Please enter a valid Brawl Stars tag (e.g. #2PP).</div>`;
    return;
  }

  const reqId = ++lookupReqId;
  input.value = norm;
  btn.disabled = true;
  btn.textContent = "Searching...";
  resultEl.innerHTML = typeof BV.renderSkeleton === "function"
    ? BV.renderSkeleton("profile")
    : `<div class="empty-card">Fetching live ${type} data for ${BV.esc(norm)}...</div>`;

  try {
    if (type === "club") {
      const data = await BV.apiFetch(`/api/v1/club/${encodeURIComponent(BV.tagForUrl(norm))}`);
      if (reqId !== lookupReqId) return;
      renderClubProfile(data);
    } else {
      const data = await BV.fetchPlayer(norm, true);
      if (reqId !== lookupReqId) return;
      renderPlayerProfile(data);
    }
  } catch (err) {
    if (reqId !== lookupReqId) return;
    resultEl.innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Lookup failed.")}</div>`;
  } finally {
    if (reqId === lookupReqId) {
      btn.disabled = false;
      btn.textContent = LOOKUP_STATE.type === "compare" ? "Battle" : "Search";
    }
  }
}

async function runCompare(rawTag1, rawTag2) {
  const t1 = BV.normalizeTag(rawTag1);
  const t2 = BV.normalizeTag(rawTag2);
  const input1 = document.getElementById("lookup-tag-input");
  const input2 = document.getElementById("lookup-tag-input-2");
  const btn = document.getElementById("lookup-btn");
  const resultEl = document.getElementById("lookup-result");

  if (!t1 || t1.length < 4 || !t2 || t2.length < 4) {
    resultEl.innerHTML = `<div class="empty-card error-card">Enter two valid Brawl Stars player tags to start a 1v1 Battle (e.g. #2PP and #800).</div>`;
    return;
  }

  const reqId = ++lookupReqId;
  input1.value = t1;
  input2.value = t2;
  btn.disabled = true;
  btn.textContent = "Battling...";
  resultEl.innerHTML = `<div class="empty-card">Comparing ${BV.esc(t1)} vs ${BV.esc(t2)} live...</div>`;

  try {
    const [p1, p2] = await Promise.all([BV.fetchPlayer(t1, true), BV.fetchPlayer(t2, true)]);
    if (reqId !== lookupReqId) return;
    renderCompareResult(p1, p2);
  } catch (err) {
    if (reqId !== lookupReqId) return;
    resultEl.innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Could not compare those two player tags.")}</div>`;
  } finally {
    if (reqId === lookupReqId) {
      btn.disabled = false;
      btn.textContent = LOOKUP_STATE.type === "compare" ? "Battle" : "Search";
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  renderRecentSearches();
  document.querySelectorAll(".lookup-type-btn").forEach((btn) => {
    btn.addEventListener("click", () => setLookupType(btn.dataset.type));
  });

  document.getElementById("lookup-demo-btn")?.addEventListener("click", () => {
    const pro1 = BV.DEMO_PRO_TAG || "#9PJC0YYJ0";
    const pro2 = BV.DEMO_RIVAL_TAG || "#JQ8VYYJ98";
    if (LOOKUP_STATE.type === "compare") {
      document.getElementById("lookup-tag-input").value = pro1;
      document.getElementById("lookup-tag-input-2").value = pro2;
      runCompare(pro1, pro2);
    } else if (LOOKUP_STATE.type === "scout") {
      document.getElementById("lookup-tag-input").value = pro1;
      document.getElementById("lookup-tag-input-2").value = pro2;
      runTeamScout([pro1, pro2]);
    } else {
      setLookupType("player");
      document.getElementById("lookup-tag-input").value = pro1;
      runLookup("player", pro1);
    }
  });

  document.getElementById("lookup-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if (LOOKUP_STATE.type === "compare") {
      runCompare(
        document.getElementById("lookup-tag-input").value,
        document.getElementById("lookup-tag-input-2").value
      );
    } else if (LOOKUP_STATE.type === "scout") {
      runTeamScout([
        document.getElementById("lookup-tag-input").value,
        document.getElementById("lookup-tag-input-2").value,
        document.getElementById("lookup-tag-input-3")?.value || "",
      ]);
    } else {
      runLookup(LOOKUP_STATE.type, document.getElementById("lookup-tag-input").value);
    }
  });

  const tagInp1 = document.getElementById("lookup-tag-input");
  const tagInp2 = document.getElementById("lookup-tag-input-2");

  // Allow the global top-bar search to load directly into Lookup without page reload
  window.__bvLookupPlayer = (tag) => {
    setLookupType("player");
    if (tagInp1) tagInp1.value = tag;
    runLookup("player", tag);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (typeof BV.attachPlayerTagAutocomplete === "function") {
    BV.attachPlayerTagAutocomplete(tagInp1, {
      isEnabled: () => LOOKUP_STATE.type === "player" || LOOKUP_STATE.type === "compare",
      onConfirm: (tag) => {
        if (LOOKUP_STATE.type === "compare") {
          const t2 = tagInp2?.value?.trim() || "";
          if (t2.length >= 4) runCompare(tag, t2);
          else tagInp2?.focus();
        } else {
          runLookup("player", tag);
        }
      },
    });
    BV.attachPlayerTagAutocomplete(tagInp2, {
      isEnabled: () => LOOKUP_STATE.type === "compare",
      onConfirm: (tag) => {
        runCompare(tagInp1?.value || "", tag);
      },
    });
  }

  const params = new URLSearchParams(window.location.search);
  const qClub = params.get("club");
  const qPlayer = params.get("player");
  const qP1 = params.get("p1");
  const qP2 = params.get("p2");
  const qMode = params.get("mode");

  if (qP1 && qP2) {
    setLookupType("compare");
    runCompare(qP1, qP2);
  } else if (qMode === "compare") {
    setLookupType("compare");
    const saved = BV.getSavedTag();
    if (saved) document.getElementById("lookup-tag-input").value = saved;
  } else if (qClub) {
    setLookupType("club");
    runLookup("club", qClub);
  } else if (qPlayer) {
    setLookupType("player");
    runLookup("player", qPlayer);
  } else {
    const saved = BV.getSavedTag();
    if (saved) {
      document.getElementById("lookup-tag-input").value = saved;
      runLookup("player", saved);
    }
    const maybeLoadSyncedTag = () => {
      const synced = BV.getSavedTag();
      const inp = document.getElementById("lookup-tag-input");
      if (synced && inp && !inp.value && LOOKUP_STATE.type === "player" && !LOOKUP_STATE.lastPlayer) {
        inp.value = synced;
        runLookup("player", synced);
      }
    };
    BV.authReady.then(maybeLoadSyncedTag);
    BV.onAuthChange(maybeLoadSyncedTag);
  }
});


// ==================== DOWNLOADABLE PLAYER BATTLE CARD (PNG) ====================
function loadCanvasImage(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      done(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      done(null);
    };
    img.src = url;
  });
}

async function downloadPlayerCardPng(p, rating, verdict, btnEl) {
  const prevLabel = btnEl ? btnEl.textContent : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "⏳ Rendering...";
  }
  try {
    const W = 1080;
    const H = 560;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const top3 = [...(p.brawlers || [])].sort((a, b) => (b.trophies || 0) - (a.trophies || 0)).slice(0, 3);
    const favBrawler = top3[0] || null;
    const iconId = Number(p.icon_id) || 28000000;
    const iconProxyUrl = `${BV.CLEAN_BASE_URL}/api/v1/icon/${iconId}.png`;
    const brawlerLocalUrl = favBrawler?.id ? `/assets/brawlers/${favBrawler.id}.png` : "";

    const [profileIconImg, favBrawlerImg] = await Promise.all([
      loadCanvasImage(iconProxyUrl),
      loadCanvasImage(brawlerLocalUrl),
    ]);

    const roundRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const drawClippedImage = (img, x, y, w, h, r) => {
      ctx.save();
      roundRect(x, y, w, h, r);
      ctx.clip();
      const scale = Math.max(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    };

    // Dark matte obsidian background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#09090d");
    bg.addColorStop(1, "#12131c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W - 180, 120, 20, W - 180, 120, 320);
    glow.addColorStop(0, "rgba(255, 201, 40, 0.13)");
    glow.addColorStop(1, "rgba(255, 201, 40, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Outer border frame
    roundRect(22, 22, W - 44, H - 44, 22);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Brand header
    ctx.fillStyle = "#ffc928";
    ctx.font = "800 17px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("★  BRAWLVAULT  •  BATTLE CARD", 54, 62);

    ctx.fillStyle = "#7b849b";
    ctx.font = "600 15px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("brawlvault.online", W - 54, 62);
    ctx.textAlign = "left";

    // ==================== BRAWL STARS BATTLE CARD BANNER ====================
    const bcX = 54;
    const bcY = 82;
    const bcW = 704;
    const bcH = 108;

    roundRect(bcX, bcY, bcW, bcH, 16);
    const bcGrad = ctx.createLinearGradient(bcX, bcY, bcX + bcW, bcY + bcH);
    bcGrad.addColorStop(0, "#171b2d");
    bcGrad.addColorStop(0.55, "#111422");
    bcGrad.addColorStop(1, "#1e1a14");
    ctx.fillStyle = bcGrad;
    ctx.fill();

    // Diagonal Brawl Stars Battle Card accent slash
    ctx.save();
    roundRect(bcX, bcY, bcW, bcH, 16);
    ctx.clip();
    ctx.fillStyle = "rgba(255, 201, 40, 0.08)";
    ctx.beginPath();
    ctx.moveTo(bcX + bcW - 150, bcY);
    ctx.lineTo(bcX + bcW, bcY);
    ctx.lineTo(bcX + bcW, bcY + bcH);
    ctx.lineTo(bcX + bcW - 210, bcY + bcH);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    roundRect(bcX, bcY, bcW, bcH, 16);
    ctx.strokeStyle = "rgba(255, 201, 40, 0.42)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Battle Card Slot 1: Player Profile Icon
    const iconX = bcX + 16;
    const iconY = bcY + 15;
    const iconSz = 78;
    roundRect(iconX, iconY, iconSz, iconSz, 14);
    ctx.fillStyle = "#0b0d14";
    ctx.fill();
    if (profileIconImg) {
      drawClippedImage(profileIconImg, iconX, iconY, iconSz, iconSz, 14);
    } else {
      ctx.fillStyle = "#ffc928";
      ctx.font = "800 32px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("★", iconX + iconSz / 2, iconY + 50);
      ctx.textAlign = "left";
    }
    roundRect(iconX, iconY, iconSz, iconSz, 14);
    ctx.strokeStyle = "#ffc928";
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Battle Card Slot 2: Favorite / #1 Top Brawler Portrait
    let textStartX = iconX + iconSz + 18;
    if (favBrawlerImg) {
      const bX = iconX + iconSz + 12;
      const bY = bcY + 15;
      const bSz = 78;
      roundRect(bX, bY, bSz, bSz, 14);
      ctx.fillStyle = "#0b0d14";
      ctx.fill();
      drawClippedImage(favBrawlerImg, bX, bY, bSz, bSz, 14);
      roundRect(bX, bY, bSz, bSz, 14);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Tiny LV pill at bottom of main brawler icon
      roundRect(bX + 10, bY + bSz - 19, bSz - 20, 17, 6);
      ctx.fillStyle = "rgba(9, 11, 20, 0.88)";
      ctx.fill();
      ctx.fillStyle = "#2ee59d";
      ctx.font = "800 10px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`MAIN • LV${favBrawler.power || 11}`, bX + bSz / 2, bY + bSz - 7);
      ctx.textAlign = "left";
      textStartX = bX + bSz + 18;
    }

    // Player Name (in their real Brawl Stars in-game name color!) + Tag + Club + Exp
    const rawColor = String(p.name_color || "").trim();
    const safeNameColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#f8fafc";
    const textMaxW = bcX + bcW - textStartX - 18;

    ctx.fillStyle = safeNameColor;
    ctx.font = "800 34px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(String(p.name || "Player").slice(0, 22), textStartX, bcY + 50, textMaxW);

    const clubText = p.club?.name ? `  •  🛡 ${p.club.name}` : "";
    const rkText = p.ranked_info?.tier_name ? `  •  ${BV.getRankedDivisionStyle?.(p.ranked_info.division)?.icon || "⚔"} ${p.ranked_info.tier_name}` : "";
    const expText = p.exp_level ? `  •  XP ${p.exp_level}` : "";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 16px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(`${p.tag || ""}${rkText}${clubText}${expText}`, textStartX, bcY + 80, textMaxW);

    // Strict Rating Ring on the right
    const cx = W - 180;
    const cy = 195;
    const radius = 84;
    const score = Number(rating?.score || 0);
    const pct = Math.max(0, Math.min(1, score / 10));
    const ringColor = score >= 7.8 ? "#2ee59d" : score >= 5.2 ? "#ffc928" : "#ff4d6d";

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 14;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 42px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(score.toFixed(1), cx, cy + 8);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 15px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("OUT OF 10", cx, cy + 34);
    ctx.fillStyle = ringColor;
    ctx.font = "800 15px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(String(rating?.grade || "").slice(0, 22), cx, cy + 114, 240);
    ctx.textAlign = "left";

    // 6 KPI tiles
    const bs = p.battle_stats || {};
    const cb = p.community_benchmark;
    const benchTrophies = cb?.median_trophies || DEFAULT_BENCHMARK_TROPHIES;
    const benchK = Math.round(benchTrophies / 1000);
    const diffBench = (p.trophies || 0) - benchTrophies;
    const tiles = [
      { lbl: "TROPHIES", val: `🏆 ${(p.trophies || 0).toLocaleString()}`, col: "#ffc928" },
      { lbl: cb?.is_live ? `VS ${benchK}K COMM AVG` : `VS ${benchK}K AVG`, val: `${diffBench >= 0 ? "+" : "-"}${Math.abs(diffBench).toLocaleString()}`, col: diffBench >= 0 ? "#2ee59d" : "#ff4d6d" },
      { lbl: "3V3 WINS", val: `${(p.victories_3v3 || 0).toLocaleString()} (${rating?.share_3v3_pct ?? 0}%)`, col: "#f8fafc" },
      { lbl: "LEVEL 11s", val: `${p.power11_count || 0} / ${p.brawlers_owned || 0}`, col: "#2ee59d" },
      { lbl: `TRACKED WR (${bs.matches_analyzed || 0}G)`, val: bs.win_rate != null ? `${bs.win_rate}%` : "N/A", col: (bs.win_rate ?? 50) >= 55 ? "#2ee59d" : "#ff4d6d" },
      { lbl: "1,000+ BRAWLERS", val: String(p.max_tier_brawlers || 0), col: "#38bdf8" },
    ];

    const tileW = 224;
    const tileH = 88;
    const gap = 16;
    tiles.forEach((t, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = 54 + col * (tileW + gap);
      const y = 208 + row * (tileH + gap);
      roundRect(x, y, tileW, tileH, 14);
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#8a94ad";
      ctx.font = "700 12px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(t.lbl, x + 16, y + 28, tileW - 32);

      ctx.fillStyle = t.col;
      ctx.font = "800 24px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(t.val, x + 16, y + 64, tileW - 32);
    });

    // Top 3 Mains footer strip
    roundRect(54, 428, W - 108, 80, 14);
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.stroke();

    ctx.fillStyle = "#8a94ad";
    ctx.font = "800 13px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("TOP 3 BRAWLERS", 74, 455);

    const mainsLine = top3.length
      ? top3.map((b, i) => `#${i + 1} ${b.name || "Brawler"} (${(b.trophies || 0).toLocaleString()} 🏆 • Lv${b.power || 1})`).join("    •    ")
      : "No brawlers found";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 19px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(mainsLine, 74, 488, W - 148);

    const link = document.createElement("a");
    const safeName = String(p.name || "player").replace(/[^a-zA-Z0-9_-]/g, "_");
    link.download = `BrawlVault_${safeName}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = prevLabel || "⬇ Card PNG";
    }
  }
}

async function downloadCompareBattlePng(p1, p2, r1, r2, rows, p1Wins, p2Wins, isTie, winner, btnEl) {
  const prevLabel = btnEl ? btnEl.textContent : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "⏳ Rendering...";
  }
  try {
    const W = 1160;
    const H = 680;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const topBrawlerOf = (p) =>
      [...(p.brawlers || [])].sort((a, b) => (b.trophies || 0) - (a.trophies || 0))[0] || null;
    const fav1 = topBrawlerOf(p1);
    const fav2 = topBrawlerOf(p2);

    const icon1Url = `${BV.CLEAN_BASE_URL}/api/v1/icon/${Number(p1.icon_id) || 28000000}.png`;
    const icon2Url = `${BV.CLEAN_BASE_URL}/api/v1/icon/${Number(p2.icon_id) || 28000000}.png`;
    const b1Url = fav1?.id ? `/assets/brawlers/${fav1.id}.png` : "";
    const b2Url = fav2?.id ? `/assets/brawlers/${fav2.id}.png` : "";

    const [icon1Img, icon2Img, b1Img, b2Img] = await Promise.all([
      loadCanvasImage(icon1Url),
      loadCanvasImage(icon2Url),
      loadCanvasImage(b1Url),
      loadCanvasImage(b2Url),
    ]);

    const roundRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const drawClippedImage = (img, x, y, w, h, r) => {
      ctx.save();
      roundRect(x, y, w, h, r);
      ctx.clip();
      const scale = Math.max(w / img.width, h / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      ctx.restore();
    };

    // Dark matte obsidian canvas background
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#09090d");
    bg.addColorStop(1, "#12131c");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle side glows (gold on winner side, cool blue/rose otherwise)
    const leftGlowX = 270;
    const rightGlowX = W - 270;
    const gL = ctx.createRadialGradient(leftGlowX, 190, 20, leftGlowX, 190, 320);
    gL.addColorStop(0, winner.side === 1 || isTie ? "rgba(255, 201, 40, 0.14)" : "rgba(56, 189, 248, 0.08)");
    gL.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gL;
    ctx.fillRect(0, 0, W, H);

    const gR = ctx.createRadialGradient(rightGlowX, 190, 20, rightGlowX, 190, 320);
    gR.addColorStop(0, winner.side === 2 || isTie ? "rgba(255, 201, 40, 0.14)" : "rgba(251, 113, 133, 0.08)");
    gR.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gR;
    ctx.fillRect(0, 0, W, H);

    // Outer border frame
    roundRect(22, 22, W - 44, H - 44, 22);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Brand header
    ctx.fillStyle = "#ffc928";
    ctx.font = "800 17px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("★  BRAWLVAULT  •  1V1 ACCOUNT BATTLE", 52, 60);

    ctx.fillStyle = "#7b849b";
    ctx.font = "600 15px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("brawlvault.online/lookup", W - 52, 60);
    ctx.textAlign = "left";

    // Draw player battle card helper
    const drawPlayerPanel = (x, y, w, h, p, r, iconImg, favImg, isWin, isTieState) => {
      roundRect(x, y, w, h, 18);
      const cardGrad = ctx.createLinearGradient(x, y, x + w, y + h);
      cardGrad.addColorStop(0, isWin ? "#1d1a12" : "#151824");
      cardGrad.addColorStop(1, "#10121b");
      ctx.fillStyle = cardGrad;
      ctx.fill();

      ctx.strokeStyle = isWin
        ? "rgba(255, 201, 40, 0.72)"
        : isTieState
          ? "rgba(56, 189, 248, 0.45)"
          : "rgba(255, 255, 255, 0.12)";
      ctx.lineWidth = isWin ? 2.5 : 1.5;
      ctx.stroke();

      // Winner / Tie pill badge
      if (isWin || isTieState) {
        const pillW = isWin ? 136 : 96;
        const pillX = x + w - pillW - 16;
        const pillY = y + 14;
        roundRect(pillX, pillY, pillW, 26, 999);
        ctx.fillStyle = isWin ? "rgba(255, 201, 40, 0.18)" : "rgba(56, 189, 248, 0.16)";
        ctx.fill();
        ctx.strokeStyle = isWin ? "rgba(255, 201, 40, 0.65)" : "rgba(56, 189, 248, 0.5)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = isWin ? "#ffc928" : "#38bdf8";
        ctx.font = "800 12px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(isWin ? "👑 WINNER" : "🤝 TIE", pillX + pillW / 2, pillY + 17);
        ctx.textAlign = "left";
      }

      // Profile Icon
      const iX = x + 18;
      const iY = y + 20;
      const iSz = 74;
      roundRect(iX, iY, iSz, iSz, 14);
      ctx.fillStyle = "#0b0d14";
      ctx.fill();
      if (iconImg) {
        drawClippedImage(iconImg, iX, iY, iSz, iSz, 14);
      } else {
        ctx.fillStyle = "#ffc928";
        ctx.font = "800 30px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("★", iX + iSz / 2, iY + 48);
        ctx.textAlign = "left";
      }
      roundRect(iX, iY, iSz, iSz, 14);
      ctx.strokeStyle = isWin ? "#ffc928" : "rgba(255,255,255,0.22)";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Mini Main Brawler badge overlapping bottom-right of Profile Icon
      if (favImg) {
        const mSz = 32;
        const mX = iX + iSz - mSz + 8;
        const mY = iY + iSz - mSz + 6;
        roundRect(mX, mY, mSz, mSz, 8);
        ctx.fillStyle = "#090b12";
        ctx.fill();
        drawClippedImage(favImg, mX, mY, mSz, mSz, 8);
        roundRect(mX, mY, mSz, mSz, 8);
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Player name + tag + club
      const nameX = iX + iSz + 18;
      const nameMaxW = x + w - nameX - 18;
      const rawColor = String(p.name_color || "").trim();
      const safeNameColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : "#f8fafc";
      ctx.fillStyle = safeNameColor;
      ctx.font = "800 26px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(String(p.name || "Player").slice(0, 20), nameX, y + 66, nameMaxW);

      const clubTxt = p.club?.name ? ` • 🛡 ${p.club.name}` : "";
      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 13px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(`${p.tag || ""}${clubTxt}`, nameX, y + 89, nameMaxW);

      // Divider
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 18, y + 114);
      ctx.lineTo(x + w - 18, y + 114);
      ctx.stroke();

      // Big Score + Grade
      const sc = Number(r?.score || 0);
      const scoreColor = sc >= 7.8 ? "#2ee59d" : sc >= 5.2 ? "#ffc928" : "#ff4d6d";
      ctx.fillStyle = scoreColor;
      ctx.font = "800 44px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(sc.toFixed(1), x + 22, y + 166);

      ctx.fillStyle = "#7b849b";
      ctx.font = "700 18px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText("/ 10", x + 100, y + 164);

      // Grade pill right-aligned
      const gradeStr = String(r?.grade || "").slice(0, 18);
      ctx.font = "800 12px 'Plus Jakarta Sans', system-ui, sans-serif";
      const gW = Math.min(180, ctx.measureText(gradeStr).width + 24);
      const gX = x + w - gW - 18;
      const gY = y + 138;
      roundRect(gX, gY, gW, 28, 999);
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = scoreColor;
      ctx.textAlign = "center";
      ctx.fillText(gradeStr, gX + gW / 2, gY + 18, gW - 12);
      ctx.textAlign = "left";
    };

    const cardY = 82;
    const cardW = 436;
    const cardH = 186;
    drawPlayerPanel(52, cardY, cardW, cardH, p1, r1, icon1Img, b1Img, winner.side === 1, isTie);
    drawPlayerPanel(W - 52 - cardW, cardY, cardW, cardH, p2, r2, icon2Img, b2Img, winner.side === 2, isTie);

    // Center VS / Category Tally column
    const midX = W / 2;
    ctx.textAlign = "center";
    ctx.fillStyle = isTie ? "#38bdf8" : "#ffc928";
    ctx.font = "800 40px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(isTie ? "TIE" : "VS", midX, cardY + 76);

    roundRect(midX - 66, cardY + 94, 132, 46, 12);
    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 24px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText(`${p1Wins}  –  ${p2Wins}`, midX, cardY + 125);

    ctx.fillStyle = "#8a94ad";
    ctx.font = "700 11px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.fillText("CATEGORIES WON", midX, cardY + 158);

    if (!isTie && winner.margin > 0) {
      ctx.fillStyle = "#2ee59d";
      ctx.font = "800 12px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillText(`+${winner.margin} RATING PTS`, midX, cardY + 178);
    }
    ctx.textAlign = "left";

    // Head-to-Head Category Table (skip first row since Rating is already in hero cards)
    const tableRows = (rows || []).filter((r) => r.label !== "Strict BrawlVault Rating").slice(0, 7);
    const tblX = 52;
    const tblY = 288;
    const tblW = W - 104;
    const rowH = 40;
    const tblH = tableRows.length * rowH + 14;

    roundRect(tblX, tblY, tblW, tblH, 16);
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    tableRows.forEach((row, idx) => {
      const ry = tblY + 7 + idx * rowH;
      if (idx > 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.05)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tblX + 16, ry);
        ctx.lineTo(tblX + tblW - 16, ry);
        ctx.stroke();
      }

      const comparable = row.v1 != null && row.v2 != null;
      const w1 = comparable && row.v1 > row.v2;
      const w2 = comparable && row.v2 > row.v1;

      if (w1) {
        roundRect(tblX + 14, ry + 5, 290, rowH - 10, 8);
        ctx.fillStyle = "rgba(46, 229, 157, 0.11)";
        ctx.fill();
      } else if (w2) {
        roundRect(tblX + tblW - 304, ry + 5, 290, rowH - 10, 8);
        ctx.fillStyle = "rgba(46, 229, 157, 0.11)";
        ctx.fill();
      }

      ctx.font = w1 ? "800 17px 'Plus Jakarta Sans', system-ui, sans-serif" : "600 16px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillStyle = w1 ? "#2ee59d" : "#cbd5e1";
      ctx.textAlign = "left";
      ctx.fillText(String(row.fmt(row.v1, 1)), tblX + 28, ry + 26, 260);

      ctx.font = "700 13px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillStyle = "#8a94ad";
      ctx.textAlign = "center";
      ctx.fillText(String(row.label).toUpperCase(), midX, ry + 25, 360);

      ctx.font = w2 ? "800 17px 'Plus Jakarta Sans', system-ui, sans-serif" : "600 16px 'Plus Jakarta Sans', system-ui, sans-serif";
      ctx.fillStyle = w2 ? "#2ee59d" : "#cbd5e1";
      ctx.textAlign = "right";
      ctx.fillText(String(row.fmt(row.v2, 2)), tblX + tblW - 28, ry + 26, 260);
    });
    ctx.textAlign = "left";

    // Verdict Footer Strip
    const vY = tblY + tblH + 16;
    const vH = 54;
    roundRect(tblX, vY, tblW, vH, 14);
    ctx.fillStyle = isTie ? "rgba(56, 189, 248, 0.08)" : "rgba(255, 201, 40, 0.09)";
    ctx.fill();
    ctx.strokeStyle = isTie ? "rgba(56, 189, 248, 0.35)" : "rgba(255, 201, 40, 0.35)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const verdictTxt = isTie
      ? `VERDICT: Dead heat! ${p1.name} & ${p2.name} tied at ${r1.score.toFixed(1)}/10 (${p1Wins}–${p2Wins} across categories).`
      : `VERDICT: ${winner.p.name} wins this 1v1${
          winner.margin >= 1.5
            ? ` convincingly (+${winner.margin} rating pts ahead, ${p1Wins}–${p2Wins} categories).`
            : winner.margin >= 0.4
              ? ` by +${winner.margin} rating pts (${p1Wins}–${p2Wins} across categories).`
              : ` in a razor-close matchup (${p1Wins}–${p2Wins} across categories).`
        }`;

    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 16px 'Plus Jakarta Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(verdictTxt, midX, vY + 33, tblW - 40);
    ctx.textAlign = "left";

    const link = document.createElement("a");
    const s1 = String(p1.name || "p1").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 18);
    const s2 = String(p2.name || "p2").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 18);
    link.download = `BrawlVault_1v1_${s1}_vs_${s2}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = prevLabel || "⬇ Battle PNG";
    }
  }
}
