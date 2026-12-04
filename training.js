// ============================================================================
// BrawlVault Personal Training Hub (1-on-1 Ranked Training Ground)
// ============================================================================

function getTrainingStatsStorageKey() {
  const uid = BV.getAuthUser()?.id || "guest";
  return `bv_training_draft_quiz_v2:${uid}`;
}

const TR_STATE = {
  drill: "ai-coach",
  quizKind: "pick", // "pick" | "ban" | "build" | "lastpick"
  mode: "all",
  phase: "all",
  question: null,
  answered: false,
  selectedName: null,
  loading: false,
  quizInitialized: false,
  stats: loadTrainingStats(),
  recentAttempts: [],
  weakModes: [],
  sparringLoading: false,
  sparringText: "",
  sparringError: "",
  sparringNeedsAuth: false,
  leaderboardScope: "friends",
  leaderboardData: null,
  leaderboardLoading: false,
  leaderboardError: "",
};

function getWeakestModeEntry() {
  if (Array.isArray(TR_STATE.weakModes) && TR_STATE.weakModes.length) {
    return TR_STATE.weakModes[0];
  }
  // Fallback from recent attempts if user has < 2 attempts in any mode
  const byMode = new Map();
  for (const a of TR_STATE.recentAttempts || []) {
    if (!a?.mode) continue;
    const rec = byMode.get(a.mode) || { mode: a.mode, correct: 0, total: 0 };
    rec.total += 1;
    if (a.is_correct) rec.correct += 1;
    byMode.set(a.mode, rec);
  }
  const list = Array.from(byMode.values())
    .map((m) => ({ ...m, accuracy: Math.round((m.correct / Math.max(1, m.total)) * 100) }))
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
  return list[0] || null;
}

function startWeakestModeDrill(modeId) {
  if (!modeId) return;
  TR_STATE.mode = modeId;
  TR_STATE.drill = "draft-quiz";
  TR_STATE.quizInitialized = true;
  document.querySelectorAll("[data-drill]").forEach((b) => {
    b.classList.toggle("active", b.dataset.drill === "draft-quiz");
  });
  document.getElementById("training-coach-panel")?.classList.add("hidden");
  document.getElementById("training-workspace")?.classList.remove("hidden");
  loadNextDraftQuestion();
}

let lbReqSeq = 0;
async function loadTrainingLeaderboard(scope = TR_STATE.leaderboardScope) {
  const mySeq = ++lbReqSeq;
  TR_STATE.leaderboardScope = scope === "global" ? "global" : "friends";
  TR_STATE.leaderboardLoading = true;
  TR_STATE.leaderboardError = "";
  if (TR_STATE.drill === "leaderboard") renderTrainingWorkspace();
  try {
    await BV.authReady;
    const data = await BV.apiFetch(
      `/api/v1/training/leaderboard?scope=${encodeURIComponent(TR_STATE.leaderboardScope)}`
    );
    if (mySeq !== lbReqSeq) return;
    TR_STATE.leaderboardData = data;
  } catch (err) {
    if (mySeq !== lbReqSeq) return;
    TR_STATE.leaderboardError = err?.message || "Could not load Training Leaderboard right now.";
  } finally {
    if (mySeq === lbReqSeq) {
      TR_STATE.leaderboardLoading = false;
      if (TR_STATE.drill === "leaderboard") renderTrainingWorkspace();
    }
  }
}

async function runSparringReview() {
  await BV.authReady;
  if (!BV.getAuthUser()) {
    TR_STATE.sparringNeedsAuth = true;
    TR_STATE.sparringError = "";
    renderTrainingWorkspace();
    return;
  }
  TR_STATE.sparringNeedsAuth = false;
  TR_STATE.sparringLoading = true;
  TR_STATE.sparringError = "";
  renderTrainingWorkspace();
  const activeTag =
    (typeof COACH_STATE !== "undefined" && COACH_STATE.type === "player" && COACH_STATE.profile?.tag) ||
    BV.getSavedTag() ||
    "";
  try {
    const res = await BV.apiFetch("/api/v1/training/sparring-review", {
      method: "POST",
      body: JSON.stringify({ tag: activeTag }),
    });
    if (res.usage && typeof COACH_STATE !== "undefined") {
      COACH_STATE.usage = res.usage;
      if (typeof updateCoachQuotaBadge === "function") updateCoachQuotaBadge();
    }
    if (res.ai_enabled && res.response) {
      TR_STATE.sparringText = res.response;
    } else {
      TR_STATE.sparringError = res.message || "Could not generate your Sparring Review right now.";
    }
  } catch (err) {
    if (err?.status === 401) {
      TR_STATE.sparringNeedsAuth = true;
    } else {
      TR_STATE.sparringError = err.message || "Could not reach Vault AI Sparring Review.";
    }
  } finally {
    TR_STATE.sparringLoading = false;
    renderTrainingWorkspace();
  }
}

async function syncTrainingStatsFromServer() {
  TR_STATE.stats = loadTrainingStats();
  try {
    const res = await BV.apiFetch("/api/v1/training/stats");
    if (res && typeof res.total === "number") {
      TR_STATE.stats = {
        streak: res.streak || 0,
        best: Math.max(res.best || 0, TR_STATE.stats.best || 0),
        correct: res.correct || 0,
        total: res.total || 0,
      };
      saveTrainingStats();
      TR_STATE.recentAttempts = Array.isArray(res.recent_attempts) ? res.recent_attempts : [];
      TR_STATE.weakModes = Array.isArray(res.weak_modes) ? res.weak_modes : [];
      updateScoreHeader();
      if (TR_STATE.drill !== "ai-coach") renderTrainingWorkspace();
    }
  } catch {
    updateScoreHeader();
  }
}

function loadTrainingStats() {
  try {
    const raw = localStorage.getItem(getTrainingStatsStorageKey());
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      streak: Number(parsed.streak || 0),
      best: Number(parsed.best || 0),
      correct: Number(parsed.correct || 0),
      total: Number(parsed.total || 0),
    };
  } catch {
    return { streak: 0, best: 0, correct: 0, total: 0 };
  }
}

function saveTrainingStats() {
  try {
    localStorage.setItem(getTrainingStatsStorageKey(), JSON.stringify(TR_STATE.stats));
  } catch {
    // ignore storage errors
  }
  updateScoreHeader();
}

function updateScoreHeader() {
  const s = TR_STATE.stats;
  const stEl = document.getElementById("tr-streak");
  const bEl = document.getElementById("tr-best");
  const aEl = document.getElementById("tr-acc");
  if (stEl) stEl.textContent = String(s.streak);
  if (bEl) bEl.textContent = String(s.best);
  if (aEl) aEl.textContent = s.total > 0 ? `${Math.round((s.correct / s.total) * 100)}%` : "--%";
}

const QUIZ_MODES = [
  { id: "all", label: "All Modes" },
  { id: "gemGrab", label: "Gem Grab" },
  { id: "brawlBall", label: "Brawl Ball" },
  { id: "knockout", label: "Knockout" },
  { id: "bounty", label: "Bounty" },
  { id: "hotZone", label: "Hot Zone" },
  { id: "heist", label: "Heist" },
];

const QUIZ_PHASES = [
  { id: "all", label: "All Phases (#1–#6)" },
  { id: "first", label: "1st Pick (#1)" },
  { id: "mid", label: "Mid Draft (#2–#5)" },
  { id: "last", label: "Last Pick (#6)" },
];

let quizLoadSeq = 0;

async function loadNextDraftQuestion() {
  const mySeq = ++quizLoadSeq;
  TR_STATE.loading = true;
  TR_STATE.answered = false;
  TR_STATE.selectedName = null;
  renderTrainingWorkspace();

  try {
    const params = new URLSearchParams();
    if (TR_STATE.mode && TR_STATE.mode !== "all") params.set("mode", TR_STATE.mode);
    let q;
    if (TR_STATE.quizKind === "ban" || TR_STATE.quizKind === "build") {
      params.set("kind", TR_STATE.quizKind);
      q = await BV.apiFetch(`/api/v1/training/drill?${params.toString()}`);
    } else {
      const ph = TR_STATE.quizKind === "lastpick" ? "last" : TR_STATE.phase;
      if (ph && ph !== "all") params.set("phase", ph);
      const qs = params.toString() ? `?${params.toString()}` : "";
      q = await BV.apiFetch(`/api/v1/training/draft-quiz${qs}`);
    }
    if (mySeq !== quizLoadSeq) return;
    TR_STATE.question = q;
  } catch (err) {
    if (mySeq !== quizLoadSeq) return;
    TR_STATE.question = { error: err.message || "Could not load a verified pro draft right now." };
  } finally {
    if (mySeq === quizLoadSeq) {
      TR_STATE.loading = false;
      renderTrainingWorkspace();
    }
  }
}

function handleQuizAnswer(selectedKey) {
  if (TR_STATE.answered || !TR_STATE.question) return;
  TR_STATE.answered = true;
  TR_STATE.selectedName = selectedKey;

  const expectedKey = TR_STATE.question.correct_key || TR_STATE.question.correct_brawler;
  const isRight = selectedKey === expectedKey;
  TR_STATE.stats.total += 1;
  if (isRight) {
    TR_STATE.stats.correct += 1;
    TR_STATE.stats.streak += 1;
    if (TR_STATE.stats.streak > TR_STATE.stats.best) {
      TR_STATE.stats.best = TR_STATE.stats.streak;
    }
  } else {
    TR_STATE.stats.streak = 0;
  }
  saveTrainingStats();
  renderTrainingWorkspace();

  BV.apiFetch("/api/v1/training/attempt", {
    method: "POST",
    body: JSON.stringify({
      drill: TR_STATE.quizKind === "pick" ? TR_STATE.drill : `drill-${TR_STATE.quizKind}`,
      map: TR_STATE.question.map || "Ranked",
      mode: TR_STATE.question.mode || "gemGrab",
      picked_brawler: String(selectedKey || "").slice(0, 40),
      correct_brawler: String(expectedKey || "").slice(0, 40),
      is_correct: isRight,
    }),
  })
    .then((res) => {
      if (res && typeof res.total === "number") {
        TR_STATE.stats = {
          streak: res.streak || 0,
          best: res.best || 0,
          correct: res.correct || 0,
          total: res.total || 0,
        };
        TR_STATE.recentAttempts = Array.isArray(res.recent_attempts) ? res.recent_attempts : [];
        TR_STATE.weakModes = Array.isArray(res.weak_modes) ? res.weak_modes : [];
        saveTrainingStats();
        renderTrainingWorkspace();
      }
    })
    .catch(() => { });
}

function renderTeamPill(b, sideClass) {
  return `
    <div class="quiz-pick-chip ${sideClass}">
      <img src="${BV.resolvePortraitUrl(b.portrait, b.id)}" alt="${BV.esc(b.name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
      <div>
        <strong>${BV.esc(b.name)}</strong>
        <span>${BV.esc(b.class_name || "")}</span>
      </div>
    </div>
  `;
}

function renderTrainingWorkspace() {
  const ws = document.getElementById("training-workspace");
  if (!ws) return;

  if (TR_STATE.drill === "leaderboard") {
    const scope = TR_STATE.leaderboardScope;
    const data = TR_STATE.leaderboardData;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    const needsAuth = scope === "friends" && (!BV.getAuthUser() || data?.requires_auth);

    let bodyHtml = "";
    if (needsAuth) {
      bodyHtml = `
        ${BV.renderAiAuthGate(
          "Sign in for Friends Training Leaderboard",
          "Sign in with Google to compare your Draft Trainer streak and accuracy against your BrawlVault friends."
        )}
        <div style="margin-top:12px;text-align:center;">
          <button type="button" id="lb-switch-global-btn" class="btn btn-ghost btn-sm">🌍 View Global Top Trainers Instead →</button>
        </div>
      `;
    } else if (TR_STATE.leaderboardLoading) {
      bodyHtml = `<div class="ai-coach-output"><div class="ai-loading-pulse"><span class="pulse-dot"></span>Loading ${scope === "friends" ? "Friends" : "Global"} Training Leaderboard...</div></div>`;
    } else if (TR_STATE.leaderboardError) {
      bodyHtml = `<div class="empty-card error-card">${BV.esc(TR_STATE.leaderboardError)}</div>`;
    } else if (!entries.length) {
      bodyHtml = `<div class="empty-card">No training scores recorded yet! Complete 3+ rounds in <strong>🎯 Draft Trainer</strong> to appear on the leaderboard.</div>`;
    } else {
      const rankBadge = (idx) =>
        idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
      bodyHtml = `
        <div class="tr-lb-list">
          ${entries
            .map((e, idx) => {
              const tagLink = e.brawl_tag
                ? `<a href="/lookup/?player=${encodeURIComponent(e.brawl_tag)}" class="tr-lb-tag">${BV.esc(e.brawl_tag)}${e.tag_verified ? " ✓" : ""}</a>`
                : `<span class="muted-tag" style="font-size:11px;">No tag linked</span>`;
              const avatarHtml = e.avatar_url
                ? `<img src="${BV.esc(e.avatar_url)}" alt="" class="tr-lb-avatar" referrerpolicy="no-referrer" onerror="this.style.display='none'" />`
                : `<span class="tr-lb-avatar tr-lb-avatar-fallback">${BV.esc((e.display_name || "P").slice(0, 1).toUpperCase())}</span>`;
              return `
                <div class="tr-lb-row ${e.is_self ? "tr-lb-self" : ""}">
                  <div class="tr-lb-rank">${rankBadge(idx)}</div>
                  <div class="tr-lb-user">
                    ${avatarHtml}
                    <div class="tr-lb-ident">
                      <strong>${BV.esc(e.display_name)}${e.is_self ? ' <span class="lv11-chip">YOU</span>' : ""}</strong>
                      ${tagLink}
                    </div>
                  </div>
                  <div class="tr-lb-metrics">
                    <div class="tr-lb-stat"><span>Best</span><strong class="gold-text">🔥 ${e.best}</strong></div>
                    <div class="tr-lb-stat"><span>Streak</span><strong>${e.streak}</strong></div>
                    <div class="tr-lb-stat"><span>Accuracy</span><strong class="${e.accuracy >= 65 ? "green-text" : ""}">${e.total > 0 ? `${e.accuracy}%` : "--"}</strong></div>
                    <div class="tr-lb-stat"><span>Drills</span><strong>${e.total}</strong></div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    }

    const addFriendsBanner =
      scope === "friends" && !needsAuth && !TR_STATE.leaderboardLoading && Number(data?.friend_count || 0) === 0
        ? `
          <div class="low-data-notice" style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <span>Add BrawlVault friends to compete head-to-head on streaks &amp; draft accuracy!</span>
            <button type="button" id="lb-open-friends-btn" class="btn btn-gold btn-sm">👥 Manage Friends</button>
          </div>
        `
        : "";

    ws.innerHTML = `
      <section class="panel dyn-fade">
        <div class="coaching-header" style="margin-bottom:12px;">
          <div>
            <div class="verdict-eyebrow">🏆 DRAFT TRAINER RANKINGS • STREAK &amp; ACCURACY</div>
            <h3 class="brawl-title coaching-heading">${scope === "friends" ? "Friends Training Leaderboard" : "Global Top Trainers"}</h3>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="filter-pill ${scope === "friends" ? "active" : ""}" data-lbscope="friends">👥 Friends</button>
            <button type="button" class="filter-pill ${scope === "global" ? "active" : ""}" data-lbscope="global">🌍 Global</button>
            <button type="button" id="lb-refresh-btn" class="btn btn-ghost btn-sm" title="Refresh leaderboard">↻</button>
          </div>
        </div>
        ${bodyHtml}
        ${addFriendsBanner}
      </section>
    `;

    ws.querySelectorAll("[data-lbscope]").forEach((btn) => {
      btn.addEventListener("click", () => loadTrainingLeaderboard(btn.dataset.lbscope));
    });
    document.getElementById("lb-refresh-btn")?.addEventListener("click", () => loadTrainingLeaderboard(scope));
    document.getElementById("lb-switch-global-btn")?.addEventListener("click", () => loadTrainingLeaderboard("global"));
    document.getElementById("lb-open-friends-btn")?.addEventListener("click", () => BV.openFriendsModal?.());
    return;
  }

  if (TR_STATE.drill === "sparring") {
    const missed = TR_STATE.recentAttempts.filter((a) => !a.is_correct);
    const weakest = getWeakestModeEntry();
    const activeProfile = typeof COACH_STATE !== "undefined" && COACH_STATE.type === "player" ? COACH_STATE.profile : null;
    const recentLosses = ((activeProfile?.battle_stats?.recent_matches) || []).filter(
      (m) => String(m.result || "").toLowerCase() === "defeat"
    );
    const activeTag = activeProfile?.tag || BV.getSavedTag() || "";
    const fmtMd =
      typeof formatCoachMarkdown === "function"
        ? formatCoachMarkdown
        : (t) => `<p class="ai-coach-p">${BV.esc(t).replace(/\n/g, "<br/>")}</p>`;

    ws.innerHTML = `
      <section class="panel dyn-fade">
        <div class="coaching-header" style="margin-bottom:12px;">
          <div>
            <div class="verdict-eyebrow">🧠 LIVE RECENT MATCHES + DRAFT TRAINER • VAULT AI</div>
            <h3 class="brawl-title coaching-heading">Vault AI Sparring Review</h3>
            <p class="coaching-sub">Analyzes your <strong>recent Brawl Stars match losses</strong>${activeTag ? ` (${BV.esc(activeTag)})` : ""} and your Draft Trainer mistakes for 1-on-1 Ranked fixes.</p>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${
              weakest
                ? `<button type="button" id="sparring-drill-weak-btn" class="btn btn-ghost btn-sm tr-weak-btn" data-weak-mode="${BV.esc(weakest.mode)}">🔥 Drill Weakest: ${BV.esc(BV.formatMode(weakest.mode))} (${weakest.accuracy}%)</button>`
                : ""
            }
            <button type="button" id="run-sparring-btn" class="btn btn-gold" ${TR_STATE.sparringLoading ? "disabled" : ""}>
              ${TR_STATE.sparringLoading ? "Analyzing..." : "✦ Analyze My Matches &amp; Drills"}
            </button>
          </div>
        </div>

        ${
          TR_STATE.weakModes.length
            ? `<div class="ai-coach-prompts" style="margin-bottom:12px;">${TR_STATE.weakModes
                .map((m) => `<button type="button" class="stat-chip tr-mode-drill-chip" data-drill-mode="${BV.esc(m.mode)}" title="Click to drill ${BV.esc(BV.formatMode(m.mode))}">${BV.esc(BV.formatMode(m.mode))}: ${m.accuracy}% (${m.correct}/${m.total}) →</button>`)
                .join("")}</div>`
            : ""
        }

        ${
          TR_STATE.sparringNeedsAuth || !BV.getAuthUser()
            ? BV.renderAiAuthGate(
                "Sign in for Vault AI Sparring Review",
                "Sign in with Google to get personalized 1-on-1 feedback on your recent Brawl Stars match losses and Draft Trainer misses."
              )
            : TR_STATE.sparringLoading
            ? `<div class="ai-coach-output"><div class="muted-tag">Analyzing your recent Brawl Stars matches &amp; Draft Trainer log with Vault AI...</div></div>`
            : TR_STATE.sparringError
              ? `<div class="ai-coach-output"><div class="muted-tag">${BV.esc(TR_STATE.sparringError)}</div></div>`
              : TR_STATE.sparringText
                ? `<div class="ai-coach-output dyn-fade"><div class="ai-coach-prose">${fmtMd(TR_STATE.sparringText)}</div></div>`
                : `<div class="ai-coach-output"><div class="muted-tag">${
                    activeTag || TR_STATE.stats.total > 0
                      ? `Ready to analyze ${activeTag ? `recent matches for <strong>${BV.esc(activeTag)}</strong>` : ""}${activeTag && TR_STATE.stats.total > 0 ? " + " : ""}${TR_STATE.stats.total > 0 ? `<strong>${TR_STATE.stats.total}</strong> Draft Trainer rounds` : ""}. Click <strong>✦ Analyze My Matches &amp; Drills</strong> above!`
                      : `Save your Brawl Stars <strong>#TAG</strong> (top-right profile) or play a few rounds in <strong>🎯 Draft Trainer</strong>, then click Analyze!`
                  }</div></div>`
        }

        ${
          recentLosses.length
            ? `
          <div class="rot-comp-label" style="margin:16px 0 8px;">YOUR RECENT LIVE LOSSES (${recentLosses.length})</div>
          <div class="quiz-options-grid">
            ${recentLosses
              .slice(0, 6)
              .map(
                (m) => `
                  <div class="quiz-pick-chip" style="justify-content:space-between;">
                    <div>
                      <strong>${BV.esc(m.map || "Map")} (${BV.esc(BV.formatMode(m.mode || ""))})</strong>
                      <span>Played <strong>${BV.esc(m.brawler || "")}</strong></span>
                    </div>
                    <span class="quiz-badge-no">DEFEAT</span>
                  </div>
                `
              )
              .join("")}
          </div>
        `
            : ""
        }

        ${
          missed.length
            ? `
          <div class="rot-comp-label" style="margin:16px 0 8px;">DRAFT TRAINER MISSES (${missed.length})</div>
          <div class="quiz-options-grid">
            ${missed
              .slice(0, 6)
              .map(
                (a) => `
                  <div class="quiz-pick-chip" style="justify-content:space-between;">
                    <div>
                      <strong>${BV.esc(a.map)} (${BV.esc(BV.formatMode(a.mode))})</strong>
                      <span>You picked <strong>${BV.esc(a.picked_brawler)}</strong> • Pro won with <strong>${BV.esc(a.correct_brawler)}</strong></span>
                    </div>
                    <span class="quiz-badge-no">MISS</span>
                  </div>
                `
              )
              .join("")}
          </div>
        `
            : ""
        }
      </section>
    `;
    document.getElementById("run-sparring-btn")?.addEventListener("click", runSparringReview);
    document.getElementById("sparring-drill-weak-btn")?.addEventListener("click", (e) => {
      startWeakestModeDrill(e.currentTarget.dataset.weakMode);
    });
    ws.querySelectorAll("[data-drill-mode]").forEach((btn) => {
      btn.addEventListener("click", () => startWeakestModeDrill(btn.dataset.drillMode));
    });
    return;
  }

  const drillKindPills = [
    { id: "pick", label: "🎯 Pick Quiz (#1–#6)" },
    { id: "ban", label: "🚫 Ban Drill" },
    { id: "build", label: "⚙ Build Drill (SP/Gadget/Gears)" },
    { id: "lastpick", label: "⚔ 6th-Pick Counter Drill" },
  ]
    .map((d) => `<button type="button" class="filter-pill ${TR_STATE.quizKind === d.id ? "active" : ""}" data-qkind="${d.id}">${d.label}</button>`)
    .join("");

  const weakestMode = getWeakestModeEntry();
  const weakBtnHtml = weakestMode
    ? `<button type="button" class="filter-pill tr-weak-btn ${TR_STATE.mode === weakestMode.mode ? "active" : ""}" id="quiz-drill-weak-btn" data-weak-mode="${BV.esc(weakestMode.mode)}" title="Target your lowest-accuracy Ranked mode">🔥 Drill Weakest: ${BV.esc(BV.formatMode(weakestMode.mode))} (${weakestMode.accuracy}%)</button>`
    : "";

  const modePills =
    weakBtnHtml +
    QUIZ_MODES.map(
      (m) => `<button type="button" class="filter-pill ${TR_STATE.mode === m.id ? "active" : ""}" data-qmode="${m.id}">${BV.esc(m.label)}</button>`
    ).join("");
  const phasePills = QUIZ_PHASES.map(
    (p) => `<button type="button" class="filter-pill ${TR_STATE.phase === p.id ? "active" : ""}" data-qphase="${p.id}">${BV.esc(p.label)}</button>`
  ).join("");

  if (TR_STATE.loading) {
    ws.innerHTML = `
      <div class="ai-coach-prompts">${drillKindPills}</div>
      ${TR_STATE.quizKind === "pick" ? `<div class="ai-coach-prompts">${phasePills}</div>` : ""}
      ${TR_STATE.quizKind !== "build" ? `<div class="ai-coach-prompts">${modePills}</div>` : ""}
      <div class="empty-card">Generating live Ranked training drill...</div>
    `;
    bindModePills();
    return;
  }

  const q = TR_STATE.question;
  if (!q || q.error) {
    ws.innerHTML = `
      <div class="ai-coach-prompts">${drillKindPills}</div>
      <div class="empty-card error-card">
        ${BV.esc(q?.error || "Could not load training drill.")}
        <div style="margin-top:10px;"><button type="button" id="quiz-retry-btn" class="btn btn-gold btn-sm">Try Again</button></div>
      </div>
    `;
    bindModePills();
    document.getElementById("quiz-retry-btn")?.addEventListener("click", loadNextDraftQuestion);
    return;
  }

  // Dedicated clean renderer for Ban Drill & Contextual Build Drill!
  if (q.drill_kind === "ban" || q.drill_kind === "build") {
    const isRight = TR_STATE.answered && TR_STATE.selectedName === q.correct_key;
    const isBuild = q.drill_kind === "build";
    const optsHtml = (q.options || [])
      .map((opt) => {
        const key = isBuild ? opt.label : opt.brawler;
        const isCorrectOpt = key === q.correct_key;
        let cls = "";
        if (TR_STATE.answered) {
          if (isCorrectOpt) cls = "quiz-opt-correct";
          else if (key === TR_STATE.selectedName) cls = "quiz-opt-wrong";
          else cls = "quiz-opt-dim";
        }
        if (isBuild) {
          return `
            <button type="button" class="quiz-option-card build-drill-opt ${cls}" data-opt="${BV.esc(key)}" ${TR_STATE.answered ? "disabled" : ""}>
              <div class="quiz-opt-info" style="width:100%;">
                <strong class="quiz-opt-name" style="font-size:12.5px;line-height:1.4;">${BV.esc(opt.label)}</strong>
              </div>
              ${TR_STATE.answered && isCorrectOpt ? `<span class="quiz-badge-ok">✓ META BUILD</span>` : ""}
              ${TR_STATE.answered && !isCorrectOpt && key === TR_STATE.selectedName ? `<span class="quiz-badge-no">✕ PICKED</span>` : ""}
            </button>
          `;
        }
        return `
          <button type="button" class="quiz-option-card ${cls}" data-opt="${BV.esc(key)}" ${TR_STATE.answered ? "disabled" : ""}>
            <img src="${BV.resolvePortraitUrl(opt.portrait, opt.brawler_id)}" alt="${BV.esc(opt.brawler)}" loading="lazy" />
            <div class="quiz-opt-info">
              <strong class="quiz-opt-name">${BV.esc(opt.brawler)}</strong>
              <span class="quiz-opt-cls">${TR_STATE.answered ? BV.esc(opt.subtitle || "") : "Tap to Ban"}</span>
            </div>
            ${TR_STATE.answered && isCorrectOpt ? `<span class="quiz-badge-ok">✓ #1 BAN</span>` : ""}
            ${TR_STATE.answered && !isCorrectOpt && key === TR_STATE.selectedName ? `<span class="quiz-badge-no">✕ YOUR BAN</span>` : ""}
          </button>
        `;
      })
      .join("");

    const enemiesRow = isBuild && (q.enemy_picks || []).length
      ? `<div class="dg-team" style="margin:10px 0 6px;"><span class="muted-tag" style="font-size:11.5px;align-self:center;margin-right:4px;">Enemies:</span>${q.enemy_picks.map((e) => `<span class="dg-brawler"><img src="${BV.esc(e.portrait || "")}" alt="" /><span>${BV.esc(e.name)}</span></span>`).join("")}</div>`
      : "";

    ws.innerHTML = `
      <div class="ai-coach-prompts">${drillKindPills}</div>
      ${!isBuild ? `<div class="ai-coach-prompts">${modePills}</div>` : ""}
      <section class="panel quiz-arena dyn-fade">
        <div class="coaching-header" style="margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:12px;">
            ${isBuild && q.portrait ? `<img src="${BV.esc(q.portrait)}" alt="${BV.esc(q.brawler)}" style="width:48px;height:48px;border-radius:12px;border:2px solid var(--gold);" />` : ""}
            <div>
              <div class="verdict-eyebrow">${isBuild ? "⚙ CONTEXTUAL BUILD DRILL" : "🚫 PRIORITY BAN DRILL"} • ${BV.esc(BV.formatMode(q.mode).toUpperCase())}</div>
              <h2 class="brawl-title coaching-heading">${BV.esc(q.map)}${isBuild ? ` — ${BV.esc(q.brawler)}` : ""}</h2>
            </div>
          </div>
          <button type="button" id="quiz-skip-btn" class="btn btn-ghost btn-sm">Skip ↻</button>
        </div>
        <p class="ai-coach-p" style="margin-bottom:8px;">${BV.esc(q.prompt)}</p>
        ${enemiesRow}
        <div class="quiz-options-grid ${isBuild ? "build-drill-grid" : ""}">${optsHtml}</div>
        ${TR_STATE.answered ? `
          <div class="quiz-verdict ${isRight ? "qv-ok" : "qv-bad"} dyn-fade">
            <div>
              <div class="verdict-eyebrow">${isRight ? "✓ SPOT ON!" : "✕ REVIEW THE META READ"}</div>
              <p class="ai-coach-p" style="margin-top:4px;"><strong>${BV.esc(q.correct_reason)}</strong></p>
            </div>
            <button type="button" id="quiz-next-btn" class="btn btn-gold btn-sm">Next Drill →</button>
          </div>
        ` : ""}
      </section>
    `;
    bindModePills();
    ws.querySelectorAll(".quiz-option-card").forEach((btn) => {
      btn.addEventListener("click", () => handleQuizAnswer(btn.dataset.opt));
    });
    document.getElementById("quiz-next-btn")?.addEventListener("click", loadNextDraftQuestion);
    document.getElementById("quiz-skip-btn")?.addEventListener("click", loadNextDraftQuestion);
    return;
  }

  const isCorrectAnswer = TR_STATE.answered && TR_STATE.selectedName === q.correct_brawler;
  const correctOpt = (q.options || []).find((o) => o.is_correct);
  const pickSlot = q.pick_slot || 6;
  const phaseLabel = q.phase_label || `Pick #${pickSlot}`;
  const fpFlag = q.is_first_pick_team ? "1" : "0";
  const openInDraftUrl = `/drafting/?mode=${encodeURIComponent(q.mode)}&map=${encodeURIComponent(q.map)}&fp=${fpFlag}&blue=${encodeURIComponent((q.ally_picks || []).map((a) => a.name).join(","))}&red=${encodeURIComponent((q.enemy_picks || []).map((e) => e.name).join(","))}`;

  const optionsHtml = (q.options || [])
    .map((opt) => {
      let stateCls = "";
      if (TR_STATE.answered) {
        if (opt.is_correct) stateCls = "quiz-opt-correct";
        else if (opt.name === TR_STATE.selectedName) stateCls = "quiz-opt-wrong";
        else stateCls = "quiz-opt-dim";
      }
      const statsReveal = TR_STATE.answered
        ? `<div class="quiz-opt-stats"><span>${opt.map_win_rate}% Map WR</span><span>•</span><span>${opt.pick_rate}% PR</span></div>`
        : "";
      return `
        <button type="button" class="quiz-option-card ${stateCls}" data-opt="${BV.esc(opt.name)}" ${TR_STATE.answered ? "disabled" : ""}>
          <img src="${BV.resolvePortraitUrl(opt.portrait, opt.id)}" alt="${BV.esc(opt.name)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${opt.id}.png'" />
          <div class="quiz-opt-info">
            <strong class="quiz-opt-name">${BV.esc(opt.name)}</strong>
            <span class="quiz-opt-cls">${BV.esc(opt.class_name)}</span>
            ${statsReveal}
          </div>
          ${TR_STATE.answered && opt.is_correct ? `<span class="quiz-badge-ok">✓ PRO PICK</span>` : ""}
          ${TR_STATE.answered && !opt.is_correct && opt.name === TR_STATE.selectedName ? `<span class="quiz-badge-no">✕ YOUR PICK</span>` : ""}
        </button>
      `;
    })
    .join("");

  const verdictHtml = TR_STATE.answered
    ? `
      <div class="quiz-verdict ${isCorrectAnswer ? "qv-ok" : "qv-bad"} dyn-fade">
        <div>
          <div class="verdict-eyebrow">${isCorrectAnswer ? "✓ SPOT ON • PRO-LEVEL READ" : "✕ NOT QUITE • REVIEW THE MATCHUP"}</div>
          <p class="ai-coach-p" style="margin-top:4px;">
            The winning pro locked <strong>${BV.esc(q.correct_brawler)}</strong> (${correctOpt ? `${correctOpt.ai_win_prob}% AI win chance • ${correctOpt.map_win_rate}% map WR` : ""}) — <strong>${BV.esc(q.correct_reason)}</strong>.
            ${q.ai_top_pick && q.ai_top_pick !== q.correct_brawler ? ` (Vault AI's #1 overall suggestion here was <strong>${BV.esc(q.ai_top_pick)}</strong>.)` : ""}
          </p>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0;">
          <a href="${openInDraftUrl}" class="btn btn-ghost btn-sm" style="text-decoration:none;">Inspect in Drafting →</a>
          <button type="button" id="quiz-next-btn" class="btn btn-gold btn-sm">Next Pro Draft →</button>
        </div>
      </div>
    `
    : "";

  const enemyPicksHtml = (q.enemy_picks || []).length
    ? q.enemy_picks.map((e) => renderTeamPill(e, "qp-red")).join("")
    : `<div class="muted-tag" style="padding:10px 4px;">No enemy picks yet — you have 1st Pick! Choose the safest, lowest-counter map opener.</div>`;

  const promptLine =
    pickSlot === 1
      ? "WHICH BRAWLER IS THE SAFEST, STRONGEST 1ST PICK ON THIS MAP?"
      : pickSlot <= 5
        ? `WHICH BRAWLER IS THE BEST PICK #${pickSlot} FOR BLUE RIGHT NOW?`
        : "WHICH BRAWLER COMPLETES BLUE'S COMP & WINS THIS MATCHUP?";

  ws.innerHTML = `
    <div class="ai-coach-prompts">${drillKindPills}</div>
    ${TR_STATE.quizKind === "pick" ? `<div class="ai-coach-prompts">${phasePills}</div>` : ""}
    <div class="ai-coach-prompts">${modePills}</div>

    <section class="panel quiz-arena dyn-fade">
      <div class="coaching-header" style="margin-bottom:12px;">
        <div>
          <div class="verdict-eyebrow">${BV.esc(BV.formatMode(q.mode).toUpperCase())} • ${q.map_matches.toLocaleString()} PRO GAMES • ${BV.esc(phaseLabel.toUpperCase())}</div>
          <h2 class="brawl-title coaching-heading">${BV.esc(q.map)} — ${BV.esc(phaseLabel)}</h2>
        </div>
        <button type="button" id="quiz-skip-btn" class="btn btn-ghost btn-sm">Skip ↻</button>
      </div>

      <div class="quiz-board-with-map">
        <div class="quiz-map-box">
          <img
            src="${BV.resolveMapUrl(q.map)}"
            alt="${BV.esc(q.map)} map layout"
            class="quiz-map-img"
            loading="lazy"
            decoding="async"
            onerror="this.parentElement.style.display='none'"
          />
          <span class="quiz-map-caption">${BV.esc(q.map)}</span>
        </div>

        <div class="quiz-teams-grid">
          <div class="quiz-team-box quiz-blue">
            <div class="team-header"><span>YOUR TEAM (BLUE)</span><span class="pick-order-tag">${q.is_first_pick_team ? "1ST PICK SIDE" : "2ND PICK SIDE"}</span></div>
            <div class="quiz-picks-col">
              ${(q.ally_picks || []).map((a) => renderTeamPill(a, "qp-blue")).join("")}
              <div class="quiz-pick-chip qp-mystery">
                <div class="qp-qmark">${TR_STATE.answered ? "✓" : "?"}</div>
                <div>
                  <strong>${TR_STATE.answered ? BV.esc(q.correct_brawler) : `YOUR PICK #${pickSlot}`}</strong>
                  <span>${TR_STATE.answered ? "Verified Pro Winner" : BV.esc(phaseLabel)}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="quiz-team-box quiz-red">
            <div class="team-header"><span>ENEMY TEAM (RED)</span><span class="pick-order-tag">${(q.enemy_picks || []).length} LOCKED</span></div>
            <div class="quiz-picks-col">
              ${enemyPicksHtml}
            </div>
          </div>
        </div>
      </div>

      <div class="rot-comp-label" style="margin:14px 0 8px;">${promptLine}</div>
      <div class="quiz-options-grid">${optionsHtml}</div>

      ${verdictHtml}
    </section>

    ${TR_STATE.recentAttempts.length
      ? `
      <section class="panel dyn-fade">
        <div class="coaching-header" style="margin-bottom:10px;">
          <div>
            <div class="verdict-eyebrow">📊 SAVED 1-ON-1 TRAINING DATA</div>
            <h3 class="brawl-title coaching-heading">Recent Drills &amp; Mode Accuracy</h3>
          </div>
          <span class="stat-chip">${TR_STATE.stats.correct}/${TR_STATE.stats.total} CORRECT</span>
        </div>
        ${TR_STATE.weakModes.length
        ? `<div class="ai-coach-prompts" style="margin-bottom:10px;">${TR_STATE.weakModes
          .map(
            (m) =>
              `<button type="button" class="stat-chip tr-mode-drill-chip" data-qmode="${BV.esc(m.mode)}" title="Click to drill ${BV.esc(BV.formatMode(m.mode))}">${BV.esc(BV.formatMode(m.mode))}: ${m.accuracy}% (${m.correct}/${m.total}) →</button>`
          )
          .join("")}</div>`
        : ""
      }
        <div class="quiz-options-grid">
          ${TR_STATE.recentAttempts
        .slice(0, 6)
        .map(
          (a) => `
                <div class="quiz-pick-chip" style="justify-content:space-between;">
                  <div>
                    <strong>${BV.esc(a.map)} (${BV.esc(BV.formatMode(a.mode))})</strong>
                    <span>Picked: ${BV.esc(a.picked_brawler)} ${a.is_correct ? "" : `• Pro: ${BV.esc(a.correct_brawler)}`}</span>
                  </div>
                  <span class="${a.is_correct ? "quiz-badge-ok" : "quiz-badge-no"}">${a.is_correct ? "✓" : "✕"}</span>
                </div>
              `
        )
        .join("")}
        </div>
      </section>
    `
      : ""
    }
  `;

  bindModePills();
  ws.querySelectorAll(".quiz-option-card").forEach((btn) => {
    btn.addEventListener("click", () => handleQuizAnswer(btn.dataset.opt));
  });
  document.getElementById("quiz-next-btn")?.addEventListener("click", loadNextDraftQuestion);
  document.getElementById("quiz-skip-btn")?.addEventListener("click", loadNextDraftQuestion);
}

function bindModePills() {
  document.querySelectorAll("[data-qkind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.qkind || "pick";
      if (TR_STATE.quizKind === k) return;
      TR_STATE.quizKind = k;
      loadNextDraftQuestion();
    });
  });
  document.getElementById("quiz-drill-weak-btn")?.addEventListener("click", (e) => {
    const mode = e.currentTarget.dataset.weakMode;
    if (mode) {
      TR_STATE.mode = mode;
      loadNextDraftQuestion();
    }
  });
  document.querySelectorAll("[data-qmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      TR_STATE.mode = btn.dataset.qmode;
      loadNextDraftQuestion();
    });
  });
  document.querySelectorAll("[data-qphase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      TR_STATE.phase = btn.dataset.qphase;
      loadNextDraftQuestion();
    });
  });
}

function setActiveTrainingDrill(drillName) {
  TR_STATE.drill = drillName;
  document.querySelectorAll("[data-drill]").forEach((b) => {
    b.classList.toggle("active", b.dataset.drill === drillName);
  });
  const coachPanel = document.getElementById("training-coach-panel");
  const quizPanel = document.getElementById("training-workspace");
  if (drillName === "ai-coach") {
    coachPanel?.classList.remove("hidden");
    quizPanel?.classList.add("hidden");
  } else {
    coachPanel?.classList.add("hidden");
    quizPanel?.classList.remove("hidden");
    if (drillName === "draft-quiz" && !TR_STATE.quizInitialized) {
      TR_STATE.quizInitialized = true;
      loadNextDraftQuestion();
    } else if (drillName === "leaderboard") {
      loadTrainingLeaderboard(TR_STATE.leaderboardScope);
    } else {
      renderTrainingWorkspace();
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  updateScoreHeader();
  document.querySelectorAll("[data-drill]").forEach((btn) => {
    btn.addEventListener("click", () => setActiveTrainingDrill(btn.dataset.drill));
  });

  const params = new URLSearchParams(window.location.search);
  const qTab = (params.get("tab") || "").toLowerCase();
  if (qTab === "quiz" || qTab === "draft-quiz") {
    setActiveTrainingDrill("draft-quiz");
  } else if (qTab === "sparring") {
    setActiveTrainingDrill("sparring");
  } else if (qTab === "leaderboard") {
    setActiveTrainingDrill("leaderboard");
  } else {
    setActiveTrainingDrill("ai-coach");
  }

  await BV.authReady;
  syncTrainingStatsFromServer();
  BV.onAuthChange(() => {
    TR_STATE.sparringNeedsAuth = false;
    TR_STATE.sparringText = "";
    TR_STATE.sparringError = "";
    TR_STATE.leaderboardData = null;
    syncTrainingStatsFromServer();
    if (TR_STATE.drill === "leaderboard") {
      loadTrainingLeaderboard(TR_STATE.leaderboardScope);
    }
  });
});
