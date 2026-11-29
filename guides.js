// ============================================================================
// BrawlVault Community Match Guides (Powered by Supabase Auth + RLS)
// ============================================================================
// Paste your Supabase Project URL and public anon key below after creating
// your free project at https://supabase.com
const SUPABASE_URL = "https://fbyawujjntnqeiebekbd.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_A3dcfemnDJuiRcndoKerTA_s185fVRY";
// ============================================================================

const IS_CONFIGURED =
  !SUPABASE_URL.includes("REPLACE_WITH") && !SUPABASE_ANON_KEY.includes("REPLACE_WITH");

const sb = (window.BV && window.BV.sb) || (
  IS_CONFIGURED && window.supabase
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    : null
);

const GUIDES_STATE = {
  user: null,
  profile: null,
  isBackendAdmin: false,
  isBanned: false,
  banReason: "",
  guides: [],
  guidesLoaded: false,
  myVotes: new Set(),
  brawlers: [],
  mapsByMode: {},
  sort: "top",
  modeFilter: "",
  brawlerFilter: "",
  search: "",
};

async function verifyAdminAndBanStatus() {
  GUIDES_STATE.isBackendAdmin = false;
  GUIDES_STATE.isBanned = false;
  GUIDES_STATE.banReason = "";
  const banner = document.getElementById("guides-ban-banner");
  if (banner) banner.classList.add("hidden");

  if (!GUIDES_STATE.user) return;
  try {
    const [adm, ban] = await Promise.all([
      BV.apiFetch("/api/v1/admin/status").catch(() => ({ is_admin: false })),
      BV.apiFetch("/api/v1/bans/check").catch(() => ({ banned: false })),
    ]);
    GUIDES_STATE.isBackendAdmin = Boolean(adm && adm.is_admin);
    GUIDES_STATE.isBanned = Boolean(ban && ban.banned);
    GUIDES_STATE.banReason = ban?.reason || "";
    if (GUIDES_STATE.isBanned && banner) {
      banner.innerHTML = `<strong>Account Restricted:</strong> You are banned from publishing guides or using Vault AI. Reason: ${BV.esc(GUIDES_STATE.banReason || "Violation of community rules")}`;
      banner.classList.remove("hidden");
    }
  } catch {
    // ignore
  }
}

async function openAdminBansModal() {
  if (!GUIDES_STATE.isBackendAdmin) return;
  const modal = document.getElementById("admin-bans-modal");
  const body = document.getElementById("admin-bans-body");
  if (!modal || !body) return;
  modal.classList.remove("hidden");
  body.innerHTML = `<div class="muted-tag">Loading banned users from backend...</div>`;
  try {
    const res = await BV.apiFetch("/api/v1/admin/bans");
    const bans = res.bans || [];
    if (!bans.length) {
      body.innerHTML = `<div class="empty-card">No users are currently banned.</div>`;
      return;
    }
    body.innerHTML = bans
      .map(
        (b) => `
          <div class="quiz-pick-chip" style="justify-content:space-between;">
            <div style="min-width:0;">
              <strong>${BV.esc(b.display_name || "User")} <span class="muted-tag">(${BV.esc(b.user_id.slice(0, 8))}…)</span></strong>
              <span>Reason: ${BV.esc(b.reason || "N/A")}</span>
            </div>
            <button type="button" class="btn btn-ghost btn-sm admin-unban-btn" data-unban-uid="${BV.esc(b.user_id)}">Unban</button>
          </div>
        `
      )
      .join("");
    body.querySelectorAll(".admin-unban-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await BV.apiFetch("/api/v1/admin/unban", {
            method: "POST",
            body: JSON.stringify({ user_id: btn.dataset.unbanUid }),
          });
          openAdminBansModal();
        } catch (err) {
          alert(err.message || "Could not unban user.");
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    body.innerHTML = `<div class="empty-card error-card">${BV.esc(err.message || "Admin access denied.")}</div>`;
  }
}

async function adminBanAuthor(authorId, authorName) {
  if (!GUIDES_STATE.isBackendAdmin || !authorId) return;
  const reason = window.prompt(`Ban ${authorName || "this user"} from BrawlVault?\nEnter ban reason:`, "Spam / rule violation");
  if (reason === null) return;
  try {
    await BV.apiFetch("/api/v1/admin/ban", {
      method: "POST",
      body: JSON.stringify({
        user_id: authorId,
        display_name: authorName || "",
        reason: reason.trim() || "Violation of community rules",
      }),
    });
    alert(`✓ Banned ${authorName || authorId} (enforced on backend).`);
  } catch (err) {
    alert(err.message || "Ban failed (admin verification required).");
  }
}

// ============================================================================
// Content Moderation (Blocks illegal/scam/XSS/links & censors/blocks profanity)
// ============================================================================
const PROHIBITED_PATTERNS = [
  // External URLs, phishing, scam invites
  /(?:https?:\/\/|www\.|discord\.gg\/|t\.me\/|bit\.ly\/|tinyurl\.com\/)/i,
  // Scams, account selling, hacks/cheats, cybercrime
  /\b(?:free\s*gems?|gem\s*generator|brawl\s*hack|mod\s*apk|cheat\s*engine|account\s*for\s*sale|sell(?:ing)?\s*account|buy\s*account|cracked\s*account|steal\s*account|hack\s*account|ip\s*grabber|ddos|doxx?(?:ing)?|swat(?:ting)?|carding|phishing|ransomware|keylogger)\b/i,
  // Severe illegal / harmful / self-harm / illicit sales / violence
  /\b(?:csam|cp\s*links?|child\s*porn|pedophile|kill\s*yourself|kys|commit\s*suicide|bomb\s*making|how\s*to\s*make\s*a\s*bomb|buy\s*cocaine|buy\s*heroin|buy\s*meth|buy\s*fentanyl|sell\s*drugs|buy\s*drugs|buy\s*illegal\s*guns?|mass\s*shooting|terrorism|terrorist\s*attack)\b/i,
  // Script / HTML injection attempts
  /<\s*script|javascript:|onerror\s*=|onload\s*=/i,
];

const PROFANITY_WORDS = [
  // English profanity & severe slurs (matched on whole word boundaries)
  "fuck", "fucker", "fucking", "fucked", "motherfucker", "shit", "bullshit", "shitty",
  "bitch", "bitches", "bastard", "asshole", "dickhead", "cunt", "whore", "slut",
  "cocksucker", "nigger", "nigga", "faggot", "fag", "retard", "retarded", "rape", "rapist",
  "nazi", "hitler", "porn", "pornhub", "xvideos", "hentai", "blowjob", "handjob",
  // Turkish profanity
  "amk", "aq", "amq", "orospu", "oruspu", "oç", "oc", "piç", "piçlik", "piclik",
  "siktir", "sikim", "sikeyim", "sikerim", "sikik", "yarrak", "yarak", "göt",
  "götveren", "gotveren", "kahpe", "pezevenk", "ibne", "gavat", "yavşak", "yavsak",
  "şerefsiz", "serefsiz", "ananı", "anani",
];

function normalizeForFilter(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\u0307/g, "") // Strip combining dot from Turkish uppercase İ.toLowerCase()
    .replace(/[@4]/g, "a")
    .replace(/[3]/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[$5]/g, "s")
    .replace(/[7]/g, "t")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u");
}

const PROFANITY_PATTERN_SRC = `(^|[^\\p{L}\\p{N}])(${PROFANITY_WORDS.join("|")})(?=$|[^\\p{L}\\p{N}])`;
const PROFANITY_TEST_REGEX = new RegExp(PROFANITY_PATTERN_SRC, "iu");
const PROFANITY_REPLACE_REGEX = new RegExp(PROFANITY_PATTERN_SRC, "giu");

function checkGuideModeration(fields) {
  const combined = fields.filter(Boolean).join("\n");
  const normalized = normalizeForFilter(combined);
  // Collapse spaced-out evasion like "f u c k" or "f.u.c.k" inside short tokens
  const collapsed = normalized.replace(/(?<=\b[a-z])[\s._*-]+(?=[a-z]\b)/g, "");

  for (const pat of PROHIBITED_PATTERNS) {
    if (pat.test(combined) || pat.test(normalized)) {
      return "Your guide contains prohibited links, scam/hack terms, or illegal content and cannot be published.";
    }
  }
  if (
    PROFANITY_TEST_REGEX.test(combined) ||
    PROFANITY_TEST_REGEX.test(normalized) ||
    PROFANITY_TEST_REGEX.test(collapsed)
  ) {
    return "Please remove swear words or offensive language before publishing your guide.";
  }
  return null;
}

function censorDisplay(text) {
  if (!text) return "";
  return String(text).replace(
    PROFANITY_REPLACE_REGEX,
    (_m, lead, word) => `${lead}${"*".repeat(word.length)}`
  );
}

function timeAgo(isoStr) {
  if (!isoStr) return "";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function renderAuthBar() {
  const bar = document.getElementById("guides-auth-bar");
  const mineBtn = document.getElementById("filter-mine-btn");

  if (!sb) {
    bar.innerHTML = `<span class="stat-chip chip-pick">Connect Supabase to enable Google Login</span>`;
    mineBtn.classList.add("hidden");
    return;
  }

  if (!GUIDES_STATE.user) {
    mineBtn.classList.add("hidden");
    bar.innerHTML = `
      <button type="button" id="google-signin-btn" class="btn btn-google">
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.7 2.87c2.16-2 3.72-4.94 3.72-8.69z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.7-2.87c-.98.66-2.23 1.06-3.58 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
        </svg>
        <span>Sign in with Google</span>
      </button>
    `;
    document.getElementById("google-signin-btn").addEventListener("click", signInWithGoogle);
    return;
  }

  mineBtn.classList.remove("hidden");
  const name = GUIDES_STATE.profile?.display_name || GUIDES_STATE.user.user_metadata?.full_name || "Player";
  const avatar = GUIDES_STATE.profile?.avatar_url || GUIDES_STATE.user.user_metadata?.avatar_url || "";
  const adminBadge = GUIDES_STATE.isBackendAdmin ? `<span class="lv11-chip">ADMIN</span>` : "";

  bar.innerHTML = `
    <div class="auth-user-pill">
      ${avatar ? `<img src="${BV.esc(avatar)}" alt="" class="auth-avatar" referrerpolicy="no-referrer" />` : ""}
      <span class="auth-user-name">${BV.esc(name)} ${adminBadge}</span>
    </div>
    ${GUIDES_STATE.isBackendAdmin ? `<button type="button" id="open-admin-bans-btn" class="btn btn-danger btn-sm">🛡 Admin Bans</button>` : ""}
    ${GUIDES_STATE.isBanned ? "" : `<button type="button" id="open-write-btn" class="btn btn-gold btn-sm">+ Write Guide</button>`}
    <button type="button" id="signout-btn" class="btn btn-ghost btn-sm">Sign Out</button>
  `;

  document.getElementById("open-write-btn")?.addEventListener("click", openWriteModal);
  document.getElementById("open-admin-bans-btn")?.addEventListener("click", openAdminBansModal);
  document.getElementById("signout-btn").addEventListener("click", async () => {
    if (typeof BV.signOut === "function") {
      await BV.signOut();
      return;
    }
    await sb.auth.signOut();
    GUIDES_STATE.user = null;
    GUIDES_STATE.profile = null;
    GUIDES_STATE.isBackendAdmin = false;
    GUIDES_STATE.isBanned = false;
    GUIDES_STATE.banReason = "";
    GUIDES_STATE.myVotes.clear();
    if (GUIDES_STATE.sort === "mine") {
      GUIDES_STATE.sort = "top";
      syncGuidesSortPills();
      fetchGuides();
    }
    renderAuthBar();
    renderGuides();
  });
}

async function signInWithGoogle() {
  if (!sb) return;
  const redirectTo = `${window.location.origin}/guides/`;
  const { error } = await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo },
  });
  if (error) {
    alert(`Google sign-in failed: ${error.message}`);
  }
}

async function ensureUserProfile(user) {
  if (!sb || !user) return null;
  const displayName = user.user_metadata?.full_name || user.user_metadata?.name || "Brawler";
  const avatarUrl = user.user_metadata?.avatar_url || user.user_metadata?.picture || "";
  const savedTag = BV.getSavedTag();

  const { data: existing } = await sb
    .from("profiles")
    .select("id, display_name, avatar_url, brawl_tag, is_admin")
    .eq("id", user.id)
    .maybeSingle();

  if (existing) {
    return existing;
  }

  const { data: created } = await sb
    .from("profiles")
    .insert({
      id: user.id,
      display_name: displayName,
      avatar_url: avatarUrl,
      brawl_tag: savedTag,
    })
    .select("id, display_name, avatar_url, brawl_tag, is_admin")
    .single();

  return created || { id: user.id, display_name: displayName, avatar_url: avatarUrl, is_admin: false };
}

async function fetchMyVotes() {
  GUIDES_STATE.myVotes.clear();
  if (!sb || !GUIDES_STATE.user) return;
  const { data } = await sb
    .from("guide_votes")
    .select("guide_id")
    .eq("user_id", GUIDES_STATE.user.id);
  (data || []).forEach((v) => GUIDES_STATE.myVotes.add(v.guide_id));
}

let guidesFetchSeq = 0;

async function fetchGuides() {
  const grid = document.getElementById("guides-grid");
  if (!sb) {
    grid.innerHTML = `
      <div class="empty-card">
        <strong>Guides is ready to connect!</strong><br />
        Create your free Supabase project, run <code>supabase-schema.sql</code>, enable Google Login, and paste your Supabase URL &amp; anon key into <code>guides.js</code>.
      </div>
    `;
    return;
  }

  const reqId = ++guidesFetchSeq;
  grid.innerHTML = `<div class="empty-card">Loading community guides...</div>`;

  let query = sb
    .from("guides")
    .select("*")
    .limit(80);

  if (GUIDES_STATE.sort === "mine" && GUIDES_STATE.user) {
    query = query.eq("author_id", GUIDES_STATE.user.id).order("created_at", { ascending: false });
  } else if (GUIDES_STATE.sort === "new") {
    query = query.order("created_at", { ascending: false });
  } else {
    query = query.order("upvotes_count", { ascending: false }).order("created_at", { ascending: false });
  }

  const { data, error } = await query;
  if (reqId !== guidesFetchSeq) return;
  if (error) {
    GUIDES_STATE.guidesLoaded = false;
    grid.innerHTML = `<div class="empty-card error-card">Could not load guides: ${BV.esc(error.message)}</div>`;
    return;
  }

  GUIDES_STATE.guides = data || [];
  GUIDES_STATE.guidesLoaded = true;
  renderGuides();
}

function getFilteredGuides() {
  const q = GUIDES_STATE.search.trim().toLowerCase();
  return GUIDES_STATE.guides.filter((g) => {
    if (GUIDES_STATE.sort === "mine" && (!GUIDES_STATE.user || g.author_id !== GUIDES_STATE.user.id)) {
      return false;
    }
    if (GUIDES_STATE.modeFilter && g.mode !== GUIDES_STATE.modeFilter) return false;
    if (GUIDES_STATE.brawlerFilter && g.brawler !== GUIDES_STATE.brawlerFilter) return false;
    if (q) {
      const hay = `${g.title} ${g.brawler} ${g.map} ${g.body} ${g.author_name}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

const voteInFlight = new Set();

async function toggleUpvote(guideId) {
  if (!sb) return;
  if (!GUIDES_STATE.user) {
    signInWithGoogle();
    return;
  }
  if (voteInFlight.has(guideId)) return;

  const guide = GUIDES_STATE.guides.find((g) => g.id === guideId);
  if (!guide) return;

  voteInFlight.add(guideId);
  const already = GUIDES_STATE.myVotes.has(guideId);
  const prevCount = guide.upvotes_count || 0;

  try {
    if (already) {
      GUIDES_STATE.myVotes.delete(guideId);
      guide.upvotes_count = Math.max(0, prevCount - 1);
      renderGuides();
      const { error } = await sb.from("guide_votes").delete().eq("guide_id", guideId).eq("user_id", GUIDES_STATE.user.id);
      if (error) {
        GUIDES_STATE.myVotes.add(guideId);
        guide.upvotes_count = prevCount;
        renderGuides();
      }
    } else {
      GUIDES_STATE.myVotes.add(guideId);
      guide.upvotes_count = prevCount + 1;
      renderGuides();
      const { error } = await sb.from("guide_votes").insert({ guide_id: guideId, user_id: GUIDES_STATE.user.id });
      if (error) {
        GUIDES_STATE.myVotes.delete(guideId);
        guide.upvotes_count = prevCount;
        renderGuides();
      }
    }
  } finally {
    voteInFlight.delete(guideId);
  }
}

async function deleteGuide(guideId) {
  if (!sb || !GUIDES_STATE.user) return;
  if (!confirm("Delete this guide permanently?")) return;
  const { error } = await sb.from("guides").delete().eq("id", guideId);
  if (error) {
    alert(`Could not delete guide: ${error.message}`);
    return;
  }
  GUIDES_STATE.guides = GUIDES_STATE.guides.filter((g) => g.id !== guideId);
  document.getElementById("read-guide-modal").classList.add("hidden");
  renderGuides();
}

const MODE_VISUALS = {
  gemGrab: { icon: "💎", accent: "#a855f7", label: "Gem Grab" },
  brawlBall: { icon: "⚽", accent: "#38bdf8", label: "Brawl Ball" },
  heist: { icon: "💰", accent: "#f59e0b", label: "Heist" },
  bounty: { icon: "⭐", accent: "#3b82f6", label: "Bounty" },
  hotZone: { icon: "🔥", accent: "#ef4444", label: "Hot Zone" },
  knockout: { icon: "💀", accent: "#f97316", label: "Knockout" },
  all: { icon: "✦", accent: "#ffc928", label: "All Modes" },
};

function getModeVisual(mode) {
  return MODE_VISUALS[mode] || { icon: "✦", accent: "#ffc928", label: BV.formatMode(mode || "all") };
}

function updateGuidesStatsStrip(filteredCount) {
  const strip = document.getElementById("guides-stats-strip");
  if (!strip) return;
  const total = GUIDES_STATE.guides.length;
  strip.textContent =
    filteredCount !== total
      ? `Showing ${filteredCount} of ${total} guides`
      : `${total} community guide${total === 1 ? "" : "s"}`;
}

function renderBrawlerHub() {
  const hub = document.getElementById("guides-brawler-hub");
  if (!hub) return;

  const counts = new Map();
  const ids = new Map();
  GUIDES_STATE.guides.forEach((g) => {
    const nm = g.brawler || "GENERAL";
    counts.set(nm, (counts.get(nm) || 0) + 1);
    if (g.brawler_id && !ids.has(nm)) ids.set(nm, g.brawler_id);
  });

  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const allActive = !GUIDES_STATE.brawlerFilter;
  let html = `
    <button type="button" class="gbh-tile gbh-all ${allActive ? "active" : ""}" data-hub-brawler="">
      <span class="gbh-all-icon">★</span>
      <span class="gbh-name">All</span>
      <span class="gbh-cnt">${GUIDES_STATE.guides.length}</span>
    </button>
  `;

  sorted.forEach(([name, count]) => {
    const bid = ids.get(name) || 0;
    const img = bid ? BV.resolvePortraitUrl("", bid) : "";
    const active = GUIDES_STATE.brawlerFilter === name;
    html += `
      <button type="button" class="gbh-tile ${active ? "active" : ""}" data-hub-brawler="${BV.esc(name)}" title="${BV.esc(name)} (${count})">
        ${
          img
            ? `<img src="${img}" alt="${BV.esc(name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${bid}.png'" />`
            : `<span class="gbh-all-icon">🥊</span>`
        }
        <span class="gbh-name">${BV.esc(name)}</span>
        <span class="gbh-cnt">${count}</span>
      </button>
    `;
  });

  hub.innerHTML = html;
  hub.querySelectorAll("[data-hub-brawler]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.hubBrawler || "";
      GUIDES_STATE.brawlerFilter = GUIDES_STATE.brawlerFilter === next ? "" : next;
      renderGuides();
    });
  });
}

function openReadModal(guide) {
  const modal = document.getElementById("read-guide-modal");
  const content = document.getElementById("read-modal-content");
  const canDelete =
    GUIDES_STATE.user &&
    (GUIDES_STATE.user.id === guide.author_id || GUIDES_STATE.isBackendAdmin);
  const canBanAuthor =
    GUIDES_STATE.isBackendAdmin &&
    GUIDES_STATE.user &&
    guide.author_id &&
    guide.author_id !== GUIDES_STATE.user.id;
  const voted = GUIDES_STATE.myVotes.has(guide.id);
  const portrait = guide.brawler_id ? BV.resolvePortraitUrl("", guide.brawler_id) : "";
  const mapImg = guide.map && guide.map !== "Any Map" ? BV.resolveMapUrl(guide.map) : "";
  const mv = getModeVisual(guide.mode);

  const buildCards = [];
  if (guide.star_power) {
    buildCards.push(`<div class="gmodal-build-card gmb-sp"><span>★ STAR POWER</span><strong>${BV.esc(censorDisplay(guide.star_power))}</strong></div>`);
  }
  if (guide.gadget) {
    buildCards.push(`<div class="gmodal-build-card gmb-gd"><span>⚙ GADGET</span><strong>${BV.esc(censorDisplay(guide.gadget))}</strong></div>`);
  }
  if (guide.gears) {
    buildCards.push(`<div class="gmodal-build-card gmb-gr"><span>⛨ GEARS</span><strong>${BV.esc(censorDisplay(guide.gears))}</strong></div>`);
  }

  content.innerHTML = `
    <div class="gmodal-v2-hero" style="--mode-accent:${mv.accent};">
      ${portrait ? `<img src="${portrait}" alt="${BV.esc(guide.brawler)}" class="gmodal-v2-portrait" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${guide.brawler_id}.png'" />` : ""}
      <div class="gmodal-v2-info">
        <div class="gc2-badges">
          <span class="gc2-badge gc2-brawler">${BV.esc(guide.brawler)}</span>
          <span class="gc2-badge gc2-mode">${mv.icon} ${BV.esc(mv.label)}</span>
          <span class="gc2-badge gc2-map">🗺 ${BV.esc(guide.map || "Any Map")}</span>
        </div>
        <h2 class="guide-modal-title">${BV.esc(censorDisplay(guide.title))}</h2>
        <div class="guide-author-line">
          <button type="button" class="bv-author-trigger" data-view-uid="${BV.esc(guide.author_id)}" data-view-name="${BV.esc(censorDisplay(guide.author_name))}" data-view-avatar="${BV.esc(guide.author_avatar || "")}">
            ${guide.author_avatar ? `<img src="${BV.esc(guide.author_avatar)}" alt="" class="mini-avatar" referrerpolicy="no-referrer" />` : ""}
            <span>Written by <strong>${BV.esc(censorDisplay(guide.author_name))}</strong> • ${timeAgo(guide.created_at)}</span>
          </button>
        </div>
      </div>
      ${mapImg ? `<img src="${mapImg}" alt="${BV.esc(guide.map)}" class="guide-modal-map" onerror="this.style.display='none'" />` : ""}
    </div>

    ${buildCards.length ? `<div class="gmodal-build-grid">${buildCards.join("")}</div>` : ""}

    ${
      guide.synergies || guide.counters
        ? `<div class="guide-matchup-chips">
            ${guide.synergies ? `<div class="gm-chip gm-syn"><strong>🤝 Best With:</strong> ${BV.esc(censorDisplay(guide.synergies))}</div>` : ""}
            ${guide.counters ? `<div class="gm-chip gm-cnt"><strong>⚔ Matchups:</strong> ${BV.esc(censorDisplay(guide.counters))}</div>` : ""}
          </div>`
        : ""
    }

    <div class="guide-full-body gmodal-v2-body">${BV.esc(censorDisplay(guide.body))}</div>

    <div class="guide-modal-footer">
      <button type="button" id="modal-upvote-btn" class="btn ${voted ? "btn-gold" : "btn-ghost"} btn-sm">
        ▲ ${voted ? "Upvoted" : "Upvote"} (${guide.upvotes_count || 0})
      </button>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${canBanAuthor ? `<button type="button" id="modal-ban-btn" class="btn btn-danger btn-sm">🛡 Ban User</button>` : ""}
        ${canDelete ? `<button type="button" id="modal-delete-btn" class="btn btn-ghost btn-sm" style="color:var(--red);">Delete Guide</button>` : ""}
      </div>
    </div>
  `;

  document.getElementById("modal-upvote-btn").addEventListener("click", async () => {
    await toggleUpvote(guide.id);
    if (!modal.classList.contains("hidden")) {
      openReadModal(guide);
    }
  });

  const delBtn = document.getElementById("modal-delete-btn");
  if (delBtn) {
    delBtn.addEventListener("click", () => deleteGuide(guide.id));
  }
  const banBtn = document.getElementById("modal-ban-btn");
  if (banBtn) {
    banBtn.addEventListener("click", () => adminBanAuthor(guide.author_id, guide.author_name));
  }
  content.querySelector("[data-view-uid]")?.addEventListener("click", (e) => {
    const b = e.currentTarget;
    BV.openUserProfileModal(b.dataset.viewUid, {
      display_name: b.dataset.viewName,
      avatar_url: b.dataset.viewAvatar,
    });
  });

  modal.classList.remove("hidden");
}

function renderGuides() {
  const grid = document.getElementById("guides-grid");
  if (!sb) return;

  renderBrawlerHub();
  const list = getFilteredGuides();
  updateGuidesStatsStrip(list.length);

  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-card guides-empty-v2">
        <div style="font-size:26px;margin-bottom:6px;">📖</div>
        <strong>No guides match this filter yet.</strong>
        <p class="muted-tag" style="margin:6px 0 0;">
          ${GUIDES_STATE.user ? "Click <strong>+ Write Guide</strong> above to publish the first one!" : "Sign in with Google to write the first guide!"}
        </p>
      </div>
    `;
    return;
  }

  grid.innerHTML = "";
  list.forEach((g) => {
    const voted = GUIDES_STATE.myVotes.has(g.id);
    const portrait = g.brawler_id ? BV.resolvePortraitUrl("", g.brawler_id) : "";
    const mv = getModeVisual(g.mode);
    const cleanBody = censorDisplay(g.body);
    const preview = cleanBody.length > 140 ? `${cleanBody.slice(0, 140).trim()}…` : cleanBody;
    const hasBuild = Boolean(g.star_power || g.gadget || g.gears);

    const row = document.createElement("article");
    row.className = "guide-row-v3";
    row.style.setProperty("--mode-accent", mv.accent);
    row.innerHTML = `
      <button type="button" class="gr3-vote ${voted ? "voted" : ""}" data-id="${BV.esc(g.id)}" title="Upvote">
        <span>▲</span>
        <strong>${g.upvotes_count || 0}</strong>
      </button>

      <div class="gr3-portrait-box">
        ${
          portrait
            ? `<img src="${portrait}" alt="${BV.esc(g.brawler)}" class="gr3-portrait" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${g.brawler_id}.png'" />`
            : `<div class="gr3-portrait gr3-portrait-fb">${mv.icon}</div>`
        }
      </div>

      <div class="gr3-main">
        <h3 class="gr3-title">${BV.esc(censorDisplay(g.title))}</h3>
        <div class="gr3-meta-line">
          <span class="gr3-brawler-txt">${BV.esc(g.brawler)}</span>
          <span>•</span>
          <span>${mv.icon} ${BV.esc(mv.label)}</span>
          ${g.map && g.map !== "Any Map" ? `<span>•</span><span>${BV.esc(g.map)}</span>` : ""}
          <span>•</span>
          <span class="gr3-author-inline">${BV.esc(censorDisplay(g.author_name))}</span>
          <span>•</span>
          <span>${timeAgo(g.created_at)}</span>
        </div>
        <p class="gr3-preview">${BV.esc(preview)}</p>
      </div>

      <div class="gr3-right">
        ${hasBuild ? `<span class="gr3-build-tag">★ Build</span>` : ""}
        <span class="gr3-arrow" aria-hidden="true">→</span>
      </div>
    `;

    row.querySelector(".gr3-vote").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleUpvote(g.id);
    });
    row.addEventListener("click", (e) => {
      if (!e.target.closest("button")) openReadModal(g);
    });
    grid.appendChild(row);
  });
}

function populateFormMaps() {
  const mode = document.getElementById("gf-mode").value;
  const mapSel = document.getElementById("gf-map");
  mapSel.innerHTML = `<option value="Any Map">Any Map</option>`;
  const maps =
    mode === "all"
      ? Array.from(new Set(Object.values(GUIDES_STATE.mapsByMode).flat()))
      : GUIDES_STATE.mapsByMode[mode] || [];
  maps.forEach((mp) => {
    const opt = document.createElement("option");
    opt.value = mp;
    opt.textContent = mp;
    mapSel.appendChild(opt);
  });
}

function openWriteModal() {
  if (!GUIDES_STATE.user) {
    signInWithGoogle();
    return;
  }
  if (GUIDES_STATE.isBanned) {
    alert(`Your account is banned from publishing guides.\nReason: ${GUIDES_STATE.banReason || "Policy violation"}`);
    return;
  }
  document.getElementById("gf-error").classList.add("hidden");
  document.getElementById("write-guide-modal").classList.remove("hidden");
}

async function handlePublishGuide(e) {
  e.preventDefault();
  if (!sb || !GUIDES_STATE.user) return;

  const errEl = document.getElementById("gf-error");
  const submitBtn = document.getElementById("gf-submit-btn");
  errEl.classList.add("hidden");

  if (GUIDES_STATE.isBanned) {
    errEl.textContent = `Account banned: ${GUIDES_STATE.banReason || "Policy violation"}. You cannot publish guides.`;
    errEl.classList.remove("hidden");
    return;
  }

  const brawlerName = (document.getElementById("gf-brawler").value || "").trim();
  if (!brawlerName) {
    errEl.textContent = "Please select a brawler before publishing.";
    errEl.classList.remove("hidden");
    return;
  }
  const bObj = GUIDES_STATE.brawlers.find((b) => b.name === brawlerName);
  const title = document.getElementById("gf-title").value.trim();
  const body = document.getElementById("gf-body").value.trim();
  const starPower = document.getElementById("gf-sp").value.trim();
  const gadget = document.getElementById("gf-gadget").value.trim();
  const gears = document.getElementById("gf-gears").value.trim();
  const synergies = document.getElementById("gf-synergies").value.trim();
  const counters = document.getElementById("gf-counters").value.trim();

  if (title.length < 4 || body.length < 20) {
    errEl.textContent = "Title must be at least 4 characters and strategy tips at least 20 characters.";
    errEl.classList.remove("hidden");
    return;
  }

  const modError = checkGuideModeration([title, starPower, gadget, gears, synergies, counters, body]);
  if (modError) {
    errEl.textContent = modError;
    errEl.classList.remove("hidden");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Publishing...";

  try {
    const authorName =
      GUIDES_STATE.profile?.display_name || GUIDES_STATE.user.user_metadata?.full_name || "Player";
    const authorAvatar =
      GUIDES_STATE.profile?.avatar_url || GUIDES_STATE.user.user_metadata?.avatar_url || "";

    const { data, error } = await sb
      .from("guides")
      .insert({
        author_id: GUIDES_STATE.user.id,
        author_name: authorName,
        author_avatar: authorAvatar,
        title,
        brawler: brawlerName,
        brawler_id: bObj ? bObj.id : 0,
        mode: document.getElementById("gf-mode").value,
        map: document.getElementById("gf-map").value || "Any Map",
        star_power: starPower,
        gadget,
        gears,
        synergies,
        counters,
        body,
      })
      .select("*")
      .single();

    if (error) throw error;

    GUIDES_STATE.guides.unshift(data);
    document.getElementById("write-guide-form").reset();
    populateFormMaps();
    document.getElementById("gf-char-count").textContent = "0 / 4000";
    document.getElementById("write-guide-modal").classList.add("hidden");
    renderGuides();
  } catch (err) {
    const errMsg = String(err?.message || "");
    errEl.textContent = errMsg.includes("row-level security")
      ? "Daily limit reached (max 5 guides per 24h) or session expired."
      : errMsg || "Could not publish guide.";
    errEl.classList.remove("hidden");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Publish Guide";
  }
}

async function loadBrawlerMetadata() {
  try {
    const meta = await BV.apiFetch("/api/v1/metadata");
    GUIDES_STATE.brawlers = meta.brawlers || [];
    GUIDES_STATE.mapsByMode = meta.maps_by_mode || {};

    const formSel = document.getElementById("gf-brawler");
    if (formSel) {
      formSel.innerHTML = "";
      GUIDES_STATE.brawlers.forEach((b) => {
        const o2 = document.createElement("option");
        o2.value = b.name;
        o2.textContent = b.name;
        formSel.appendChild(o2);
      });
    }
    populateFormMaps();
  } catch {
    const formSel = document.getElementById("gf-brawler");
    if (formSel) formSel.innerHTML = `<option value="GENERAL">GENERAL</option>`;
  }
}

function syncGuidesSortPills() {
  document.querySelectorAll(".guides-filter-bar .filter-pill").forEach((p) => {
    p.classList.toggle("active", p.dataset.sort === GUIDES_STATE.sort);
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  // Modals close bindings
  const writeModal = document.getElementById("write-guide-modal");
  const readModal = document.getElementById("read-guide-modal");
  const adminBansModal = document.getElementById("admin-bans-modal");
  document.getElementById("write-modal-close").addEventListener("click", () => writeModal.classList.add("hidden"));
  document.getElementById("gf-cancel-btn").addEventListener("click", () => writeModal.classList.add("hidden"));
  document.getElementById("read-modal-close").addEventListener("click", () => readModal.classList.add("hidden"));
  document.getElementById("admin-bans-close")?.addEventListener("click", () => adminBansModal?.classList.add("hidden"));
  writeModal.addEventListener("click", (e) => { if (e.target === writeModal) writeModal.classList.add("hidden"); });
  readModal.addEventListener("click", (e) => { if (e.target === readModal) readModal.classList.add("hidden"); });
  adminBansModal?.addEventListener("click", (e) => { if (e.target === adminBansModal) adminBansModal.classList.add("hidden"); });

  // Form bindings
  document.getElementById("gf-mode").addEventListener("change", populateFormMaps);
  document.getElementById("gf-body").addEventListener("input", (e) => {
    document.getElementById("gf-char-count").textContent = `${e.target.value.length} / 4000`;
  });
  document.getElementById("write-guide-form").addEventListener("submit", handlePublishGuide);

  // Filter bindings
  document.querySelectorAll(".guides-filter-bar .filter-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      GUIDES_STATE.sort = pill.dataset.sort;
      syncGuidesSortPills();
      fetchGuides();
    });
  });

  document.querySelectorAll("#guides-mode-chips .mode-chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      GUIDES_STATE.modeFilter = btn.dataset.mode || "";
      document.querySelectorAll("#guides-mode-chips .mode-chip-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderGuides();
    });
  });
  document.getElementById("guide-search").addEventListener("input", (e) => {
    GUIDES_STATE.search = e.target.value;
    renderGuides();
  });

  loadBrawlerMetadata();
  renderAuthBar();
  // Always load public guides immediately so logged-out visitors see them right away
  fetchGuides();

  const syncGuidesAuth = async () => {
    GUIDES_STATE.user = BV.getAuthUser();
    if (GUIDES_STATE.user) {
      GUIDES_STATE.profile = await ensureUserProfile(GUIDES_STATE.user);
      await Promise.all([fetchMyVotes(), verifyAdminAndBanStatus()]);
    } else {
      GUIDES_STATE.profile = null;
      GUIDES_STATE.isBackendAdmin = false;
      GUIDES_STATE.isBanned = false;
      GUIDES_STATE.banReason = "";
      GUIDES_STATE.myVotes.clear();
      const banBanner = document.getElementById("guides-ban-banner");
      if (banBanner) banBanner.classList.add("hidden");
      if (GUIDES_STATE.sort === "mine") {
        GUIDES_STATE.sort = "top";
        syncGuidesSortPills();
        fetchGuides();
      }
    }
    renderAuthBar();
    if (GUIDES_STATE.guidesLoaded) renderGuides();
  };

  await BV.authReady;
  await syncGuidesAuth();
  BV.onAuthChange(() => {
    syncGuidesAuth();
  });
});
