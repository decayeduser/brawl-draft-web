// ============================================================================
// BrawlVault Shared API, Global Google Auth & Cloud Tag Sync
// ============================================================================
window.BV = (() => {
  const API_BASE_URL = "https://dull-1.tailed6f04.ts.net";
  const API_KEY = "JmRP^Q!(uJ@,3Vmv]#~%EJSw--FzpC";
  const CLEAN_BASE_URL = API_BASE_URL.trim().replace(/\/+$/, "");

  const SUPABASE_URL = "https://fbyawujjntnqeiebekbd.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_A3dcfemnDJuiRcndoKerTA_s185fVRY";

  const TAG_STORAGE_KEY = "bv_player_tag";
  const PROFILE_CACHE_KEY = "bv_player_profile_cache";
  const AUTH_UI_CACHE_KEY = "bv_auth_ui_cache";
  const PROFILE_CACHE_MS = 5 * 60 * 1000;

  const sb =
    typeof window !== "undefined" && window.supabase
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
      : null;

  let currentUser = null;
  let currentProfile = null;
  let currentAccessToken = "";
  const authListeners = new Set();

  // Instant 0ms account hydration across tab switches from localStorage cache
  function loadAuthUiCache() {
    try {
      const raw = localStorage.getItem(AUTH_UI_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.user && parsed.user.id) {
        currentUser = parsed.user;
        currentProfile = parsed.profile || null;
      }
    } catch {
      // ignore
    }
  }

  function saveAuthUiCache() {
    try {
      if (currentUser && currentUser.id) {
        localStorage.setItem(
          AUTH_UI_CACHE_KEY,
          JSON.stringify({
            ts: Date.now(),
            user: {
              id: currentUser.id,
              email: currentUser.email || "",
              user_metadata: currentUser.user_metadata || {},
            },
            profile: currentProfile || null,
          })
        );
      } else {
        localStorage.removeItem(AUTH_UI_CACHE_KEY);
      }
    } catch {
      // ignore
    }
  }

  loadAuthUiCache();

  function normalizeTag(raw) {
    if (!raw) return "";
    const cleaned = String(raw)
      .trim()
      .toUpperCase()
      .replace(/O/g, "0")
      .replace(/^#+/, "")
      .replace(/[^A-Z0-9]/g, "");
    return cleaned ? `#${cleaned}` : "";
  }

  function tagForUrl(raw) {
    return normalizeTag(raw).replace(/^#/, "");
  }

  function getSavedTag() {
    try {
      return normalizeTag(localStorage.getItem(TAG_STORAGE_KEY) || "");
    } catch {
      return "";
    }
  }

  async function syncTagToCloud(normTag) {
    if (!sb || !currentUser) return;
    try {
      const { error } = await sb
        .from("profiles")
        .update({ brawl_tag: normTag })
        .eq("id", currentUser.id);
      if (error) console.warn("Profile tag cloud sync warning:", error.message);
      if (currentProfile) currentProfile.brawl_tag = normTag;
      saveAuthUiCache();
      renderGlobalNavAuth();
      syncDirectoryProfile(normTag);
    } catch {
      // ignore cloud sync error
    }
  }

  function setSavedTag(raw, skipCloud = false) {
    const norm = normalizeTag(raw);
    try {
      if (norm) {
        localStorage.setItem(TAG_STORAGE_KEY, norm);
      } else {
        localStorage.removeItem(TAG_STORAGE_KEY);
        localStorage.removeItem(PROFILE_CACHE_KEY);
      }
    } catch {
      // ignore storage errors
    }
    if (!skipCloud && currentUser) {
      syncTagToCloud(norm);
    } else {
      renderGlobalNavAuth();
    }
    return norm;
  }

  function getCachedProfile(tag) {
    const norm = normalizeTag(tag);
    if (!norm) return null;
    try {
      const raw = localStorage.getItem(PROFILE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed.tag === norm && Date.now() - parsed.ts < PROFILE_CACHE_MS) {
        return parsed.data;
      }
    } catch {
      // ignore
    }
    return null;
  }

  function setCachedProfile(profile) {
    if (!profile || !profile.tag) return;
    try {
      localStorage.setItem(
        PROFILE_CACHE_KEY,
        JSON.stringify({
          tag: normalizeTag(profile.tag),
          ts: Date.now(),
          data: profile,
        })
      );
    } catch {
      // ignore
    }
  }

  async function ensureCloudProfile(user) {
    if (!sb || !user) return null;
    const displayName = user.user_metadata?.full_name || user.user_metadata?.name || "Player";
    const avatarUrl = user.user_metadata?.avatar_url || user.user_metadata?.picture || "";
    const localTag = getSavedTag();

    try {
      const { data: existing } = await sb
        .from("profiles")
        .select("id, display_name, avatar_url, brawl_tag, is_admin")
        .eq("id", user.id)
        .maybeSingle();

      if (existing) {
        const cloudTag = normalizeTag(existing.brawl_tag || "");
        if (cloudTag) {
          setSavedTag(cloudTag, true);
        } else if (localTag) {
          await sb.from("profiles").update({ brawl_tag: localTag }).eq("id", user.id);
          existing.brawl_tag = localTag;
        }
        return existing;
      }

      const { data: created } = await sb
        .from("profiles")
        .insert({
          id: user.id,
          display_name: displayName,
          avatar_url: avatarUrl,
          brawl_tag: localTag,
        })
        .select("id, display_name, avatar_url, brawl_tag, is_admin")
        .single();

      return (
        created || {
          id: user.id,
          display_name: displayName,
          avatar_url: avatarUrl,
          brawl_tag: localTag,
          is_admin: false,
        }
      );
    } catch {
      return {
        id: user.id,
        display_name: displayName,
        avatar_url: avatarUrl,
        brawl_tag: localTag,
        is_admin: false,
      };
    }
  }

  function notifyAuthListeners() {
    renderGlobalNavAuth();
    authListeners.forEach((fn) => {
      try {
        fn(currentUser, currentProfile);
      } catch {
        // ignore listener error
      }
    });
  }

  async function signInWithGoogle() {
    if (!sb) {
      alert("Google sign-in is loading — please refresh and try again.");
      return;
    }
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });
    if (error) {
      alert(`Google sign-in failed: ${error.message}`);
    }
  }

  async function signOut() {
    if (!sb) return;
    await sb.auth.signOut();
    currentUser = null;
    currentProfile = null;
    currentAccessToken = "";
    saveAuthUiCache();
    notifyAuthListeners();
  }

  function onAuthChange(cb) {
    if (typeof cb === "function") authListeners.add(cb);
    return () => authListeners.delete(cb);
  }

  const GOOGLE_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.7 2.87c2.16-2 3.72-4.94 3.72-8.69z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.7-2.87c-.98.66-2.23 1.06-3.58 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/></svg>`;

  function renderGlobalNavAuth() {
    const nav = document.querySelector(".site-nav");
    if (!nav || !sb) return;

    let slot = document.getElementById("bv-nav-auth");
    if (!slot) {
      slot = document.createElement("div");
      slot.id = "bv-nav-auth";
      slot.className = "nav-auth-slot";
      nav.appendChild(slot);
    }

    if (!currentUser) {
      slot.innerHTML = `
        <button type="button" class="nav-friends-btn" id="bv-nav-friends-btn" title="Find Players &amp; Friends">👥</button>
        <button type="button" class="nav-google-btn" id="bv-nav-signin">
          ${GOOGLE_SVG}
          <span>Sign in</span>
          <small>FREE</small>
        </button>
      `;
      document.getElementById("bv-nav-friends-btn").addEventListener("click", () => openFriendsModal("search"));
      document.getElementById("bv-nav-signin").addEventListener("click", signInWithGoogle);
      return;
    }

    const fullName = currentProfile?.display_name || currentUser.user_metadata?.full_name || "Player";
    const firstName = fullName.split(" ")[0];
    const avatar = currentProfile?.avatar_url || currentUser.user_metadata?.avatar_url || "";
    const tag = getSavedTag();

    slot.innerHTML = `
      <button type="button" class="nav-friends-btn" id="bv-nav-friends-btn" title="Find Players &amp; Friends">👥</button>
      <button type="button" class="nav-user-pill" id="bv-nav-profile-btn" title="Account Settings &amp; Brawl Stars ID">
        ${avatar ? `<img src="${esc(avatar)}" alt="" class="nav-user-avatar" referrerpolicy="no-referrer" />` : ""}
        <span class="nav-user-name">${esc(firstName)}</span>
        ${tag ? `<span class="nav-user-tag">${esc(tag)}</span>` : `<span class="nav-user-tag nav-tag-empty">Set #TAG</span>`}
        <span class="nav-user-gear" aria-hidden="true">⚙</span>
      </button>
    `;
    document.getElementById("bv-nav-friends-btn").addEventListener("click", () => openFriendsModal("friends"));
    document.getElementById("bv-nav-profile-btn").addEventListener("click", openProfileSettingsModal);
  }

  const CANONICAL_NAV = [
    { href: "/home/", label: "Home" },
    { href: "/drafting/", label: "Drafting" },
    { href: "/tierlist/", label: "Tier List" },
    { href: "/counters/", label: "Counter Picker" },
    { href: "/training/", label: "Personal Training" },
    { href: "/guides/", label: "Guides" },
    { href: "/lookup/", label: "Player/Clan Lookup" },
    { href: "/app-login/", label: "📱 Live App" },
  ];

  function resolveProfileIconUrl(iconId) {
    const id = Number(iconId) || 28000000;
    return `https://cdn.brawlify.com/profile-icons/regular/${id}.png`;
  }

  function safeHexColor(hex) {
    const s = String(hex || "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s : "#f8fafc";
  }

  function getRecentPlayerSuggestions() {
    const out = [];
    const seen = new Set();
    try {
      const saved = getSavedTag();
      if (saved) {
        const cached = getCachedProfile(saved);
        seen.add(saved);
        out.push({ tag: saved, name: cached?.name || "My Saved Tag", icon_id: cached?.icon_id || 28000000, isSaved: true });
      }
      const raw = JSON.parse(localStorage.getItem("bv_recent_lookups") || "[]") || [];
      for (const item of raw) {
        if (!item || item.type !== "player" || !item.tag) continue;
        const norm = normalizeTag(item.tag);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        out.push({ tag: norm, name: item.name || norm, icon_id: item.icon_id || 0, isSaved: false });
        if (out.length >= 5) break;
      }
    } catch {
      // ignore storage errors
    }
    return out;
  }

  function attachPlayerTagAutocomplete(inputEl, opts = {}) {
    if (!inputEl || inputEl.dataset.bvAcAttached === "1") return;
    inputEl.dataset.bvAcAttached = "1";

    const isEnabled = typeof opts.isEnabled === "function" ? opts.isEnabled : () => true;
    const onConfirm =
      typeof opts.onConfirm === "function"
        ? opts.onConfirm
        : typeof opts.onSelect === "function"
          ? opts.onSelect
          : () => {};

    const host = inputEl.parentElement;
    if (host && getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }

    const menu = document.createElement("div");
    menu.className = "bv-ac-dropdown hidden";
    menu.setAttribute("role", "listbox");
    (host || document.body).appendChild(menu);

    let timer = null;
    let reqSeq = 0;
    let lastMatch = null;
    let activeIdx = -1;

    function positionMenu() {
      if (!host) return;
      menu.style.top = `${inputEl.offsetTop + inputEl.offsetHeight + 6}px`;
      const availRight = host.clientWidth - inputEl.offsetLeft;
      const desiredW = Math.max(inputEl.offsetWidth, 270);
      if (availRight >= desiredW) {
        menu.style.left = `${inputEl.offsetLeft}px`;
        menu.style.right = "auto";
        menu.style.width = `${desiredW}px`;
      } else {
        menu.style.left = "auto";
        menu.style.right = "0px";
        menu.style.width = `${Math.min(desiredW, Math.max(host.clientWidth, 260))}px`;
      }
    }

    function hideMenu() {
      menu.classList.add("hidden");
      activeIdx = -1;
    }

    function getItems() {
      return Array.from(menu.querySelectorAll(".bv-ac-item"));
    }

    function setActiveItem(idx) {
      const items = getItems();
      if (!items.length) {
        activeIdx = -1;
        return;
      }
      activeIdx = ((idx % items.length) + items.length) % items.length;
      items.forEach((el, i) => {
        el.classList.toggle("bv-ac-active", i === activeIdx);
        el.setAttribute("aria-selected", i === activeIdx ? "true" : "false");
      });
    }

    function showHtml(html) {
      positionMenu();
      menu.innerHTML = html;
      menu.classList.remove("hidden");
      const items = getItems();
      activeIdx = items.length ? 0 : -1;
      if (activeIdx >= 0) setActiveItem(0);
    }

    function bindMenuClicks() {
      getItems().forEach((btn, idx) => {
        btn.addEventListener("mouseenter", () => setActiveItem(idx));
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          const tag = btn.dataset.acTag;
          if (!tag) return;
          inputEl.value = tag;
          hideMenu();
          const payload = lastMatch && normalizeTag(lastMatch.tag) === normalizeTag(tag) ? lastMatch : null;
          onConfirm(tag, payload);
        });
      });
    }

    function showRecentSuggestions() {
      if (!isEnabled()) return;
      const recents = getRecentPlayerSuggestions();
      if (!recents.length) {
        hideMenu();
        return;
      }
      const rows = recents
        .map(
          (r) => `
            <button type="button" class="bv-ac-item" data-ac-tag="${esc(r.tag)}">
              ${
                r.icon_id
                  ? `<img src="${resolveProfileIconUrl(r.icon_id)}" alt="" class="bv-ac-icon" onerror="this.onerror=null;this.style.display='none'" />`
                  : `<span class="bv-ac-icon bv-ac-icon-badge">${r.isSaved ? "★" : "⏱"}</span>`
              }
              <div class="bv-ac-info">
                <div class="bv-ac-name-row">
                  <strong class="bv-ac-name">${esc(r.name)}</strong>
                  <span class="bv-ac-tag">${esc(r.tag)}</span>
                </div>
                <div class="bv-ac-meta">${r.isSaved ? "Saved BrawlVault ID" : "Recent search"}</div>
              </div>
              <span class="bv-ac-enter">↵</span>
            </button>
          `
        )
        .join("");
      showHtml(`<div class="bv-ac-hdr">RECENT PLAYERS • ↑↓ TO NAVIGATE</div>${rows}`);
      bindMenuClicks();
    }

    async function fetchPreview(norm) {
      const mySeq = ++reqSeq;
      showHtml(`<div class="bv-ac-status">Searching ${esc(norm)}...</div>`);
      try {
        let data;
        try {
          data = await apiFetch(`/api/v1/player/${encodeURIComponent(tagForUrl(norm))}/preview`);
        } catch (previewErr) {
          if (previewErr.status === 404 || previewErr.status === 405) {
            const full = await apiFetch(`/api/v1/player/${encodeURIComponent(tagForUrl(norm))}`);
            data = {
              tag: full.tag || norm,
              name: full.name || "Unknown",
              icon_id: full.icon_id || 28000000,
              name_color: full.name_color || "#f8fafc",
              trophies: full.trophies || 0,
              club_name: full.club?.name || "",
              power11_count: full.power11_count || 0,
            };
          } else {
            throw previewErr;
          }
        }
        if (mySeq !== reqSeq) return;
        lastMatch = data;
        const iconUrl = resolveProfileIconUrl(data.icon_id);
        const nameCol = safeHexColor(data.name_color);
        const metaParts = [`🏆 ${(data.trophies || 0).toLocaleString()}`];
        if (typeof data.power11_count === "number") metaParts.push(`LV11: ${data.power11_count}`);
        if (data.club_name) metaParts.push(`🛡 ${esc(data.club_name)}`);
        showHtml(`
          <button type="button" class="bv-ac-item" data-ac-tag="${esc(data.tag)}">
            <img src="${iconUrl}" alt="" class="bv-ac-icon" onerror="this.onerror=null;this.style.display='none'" />
            <div class="bv-ac-info">
              <div class="bv-ac-name-row">
                <strong class="bv-ac-name" style="color:${nameCol};">${esc(data.name)}</strong>
                <span class="bv-ac-tag">${esc(data.tag)}</span>
              </div>
              <div class="bv-ac-meta">${metaParts.join(" • ")}</div>
            </div>
            <span class="bv-ac-enter">↵ Open</span>
          </button>
        `);
        bindMenuClicks();
      } catch (err) {
        if (mySeq !== reqSeq) return;
        lastMatch = null;
        showHtml(`<div class="bv-ac-status bv-ac-err">${esc(err.status === 404 ? `No player found for ${norm}` : err.message || "Lookup failed")}</div>`);
      }
    }

    inputEl.addEventListener("input", () => {
      clearTimeout(timer);
      lastMatch = null;
      if (!isEnabled()) {
        hideMenu();
        return;
      }
      const norm = normalizeTag(inputEl.value);
      if (!norm || norm.length < 4) {
        reqSeq += 1;
        if (!inputEl.value.trim()) showRecentSuggestions();
        else hideMenu();
        return;
      }
      timer = setTimeout(() => fetchPreview(norm), 380);
    });

    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        hideMenu();
        return;
      }
      const isOpen = !menu.classList.contains("hidden");
      const items = isOpen ? getItems() : [];
      if (e.key === "ArrowDown" && isEnabled()) {
        if (!isOpen && !inputEl.value.trim()) {
          showRecentSuggestions();
          e.preventDefault();
          return;
        }
        if (items.length) {
          e.preventDefault();
          setActiveItem(activeIdx + 1);
        }
        return;
      }
      if (e.key === "ArrowUp" && isEnabled() && items.length) {
        e.preventDefault();
        setActiveItem(activeIdx <= 0 ? items.length - 1 : activeIdx - 1);
        return;
      }
      if (e.key === "Enter" && isEnabled()) {
        if (isOpen && activeIdx >= 0 && items[activeIdx]) {
          const pickedTag = items[activeIdx].dataset.acTag;
          if (pickedTag) {
            e.preventDefault();
            clearTimeout(timer);
            inputEl.value = pickedTag;
            hideMenu();
            const payload = lastMatch && normalizeTag(lastMatch.tag) === normalizeTag(pickedTag) ? lastMatch : null;
            onConfirm(pickedTag, payload);
            return;
          }
        }
        const norm = normalizeTag(inputEl.value);
        if (norm && norm.length >= 4) {
          e.preventDefault();
          clearTimeout(timer);
          const confirmedTag = lastMatch && normalizeTag(lastMatch.tag) === norm ? lastMatch.tag : norm;
          hideMenu();
          onConfirm(confirmedTag, lastMatch);
        }
      }
    });

    inputEl.addEventListener("focus", () => {
      if (!isEnabled()) return;
      if (lastMatch && normalizeTag(inputEl.value) === normalizeTag(lastMatch.tag)) {
        positionMenu();
        menu.classList.remove("hidden");
        return;
      }
      if (!inputEl.value.trim()) {
        showRecentSuggestions();
      }
    });

    document.addEventListener("click", (e) => {
      if (e.target !== inputEl && !menu.contains(e.target)) {
        hideMenu();
      }
    });
  }

  function renderGlobalNavSearch() {
    const nav = document.querySelector(".site-nav");
    if (!nav || document.getElementById("bv-nav-search-form")) return;

    const form = document.createElement("form");
    form.id = "bv-nav-search-form";
    form.className = "nav-search-form";
    form.setAttribute("role", "search");
    form.innerHTML = `
      <span class="nav-search-ico" aria-hidden="true">🔍</span>
      <input
        type="text"
        id="bv-nav-search-input"
        class="nav-search-input"
        placeholder="Search #TAG..."
        autocomplete="off"
        autocapitalize="characters"
        spellcheck="false"
        aria-label="Search Brawl Stars player tag"
      />
    `;

    const authSlot = document.getElementById("bv-nav-auth");
    if (authSlot) {
      nav.insertBefore(form, authSlot);
    } else {
      nav.appendChild(form);
    }

    const input = form.querySelector("#bv-nav-search-input");
    const openPlayerTag = (tag) => {
      const norm = normalizeTag(tag);
      if (!norm || norm.length < 4) return;
      if (typeof window.__bvLookupPlayer === "function") {
        window.__bvLookupPlayer(norm);
        input.blur();
      } else {
        window.location.href = `/lookup/?player=${encodeURIComponent(norm)}`;
      }
    };

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      openPlayerTag(input.value);
    });

    attachPlayerTagAutocomplete(input, {
      onConfirm: (tag) => openPlayerTag(tag),
    });
  }

  function syncGlobalNavLinks() {
    const wrap = document.querySelector(".site-nav .nav-links");
    if (!wrap) return;
    const path = (window.location.pathname || "/").toLowerCase();
    wrap.innerHTML = CANONICAL_NAV.map((item) => {
      const isActive = path.startsWith(item.href) || (item.href === "/home/" && path === "/");
      return `<a href="${item.href}" class="nav-link${isActive ? " active" : ""}"${isActive ? ' aria-current="page"' : ""}>${item.label}</a>`;
    }).join("");
  }

  function centerActiveNavLinkOnMobile() {
    if (window.innerWidth > 920) return;
    const active = document.querySelector(".nav-links .nav-link.active");
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
    }
  }

  function openProfileSettingsModal() {
    if (!currentUser) {
      signInWithGoogle();
      return;
    }

    let modal = document.getElementById("bv-account-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "bv-account-modal";
      modal.className = "modal-backdrop hidden";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
    }

    const fullName = currentProfile?.display_name || currentUser.user_metadata?.full_name || "Player";
    const email = currentUser.email || "";
    const avatar = currentProfile?.avatar_url || currentUser.user_metadata?.avatar_url || "";
    const savedTag = getSavedTag();

    modal.innerHTML = `
      <div class="modal-card acct-modal-card dyn-fade">
        <button type="button" id="bv-acct-close" class="modal-close" aria-label="Close">✕</button>
        <div class="acct-modal-head">
          ${avatar ? `<img src="${esc(avatar)}" alt="" class="acct-modal-avatar" referrerpolicy="no-referrer" />` : ""}
          <div>
            <h3 class="brawl-title" style="font-size:18px;">${esc(fullName)}</h3>
            <div class="muted-tag">${esc(email)}</div>
          </div>
        </div>

        <div class="acct-section">
          <label for="bv-acct-tag-input" class="acct-lbl">BRAWL STARS ACCOUNT ID (#TAG)</label>
          <p class="acct-hint">Synced to your Google account across all tabs and devices.</p>
          <form id="bv-acct-tag-form" class="tag-input-row">
            <input
              type="text"
              id="bv-acct-tag-input"
              class="search-input tag-field"
              value="${esc(savedTag)}"
              placeholder="Enter Tag (e.g. #2PP)"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
            />
            <button type="submit" id="bv-acct-save-btn" class="btn btn-gold btn-sm">Save ID</button>
          </form>
          <div id="bv-acct-status" class="acct-status hidden"></div>
          <div id="bv-verify-box" class="bv-verify-box" style="margin-top:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <span class="acct-hint" style="margin:0;">Prove ownership of your #TAG to earn the <strong>✓ VERIFIED PLAYER</strong> badge.</span>
              <button type="button" id="bv-start-verify-btn" class="btn btn-ghost btn-sm" style="border-color:rgba(46,229,157,0.45);color:var(--green);">✓ Verify #TAG</button>
            </div>
            <div id="bv-verify-challenge" class="hidden" style="margin-top:10px;"></div>
          </div>
        </div>

        <div class="acct-quick-links">
          <button type="button" id="bv-acct-view-profile" class="btn btn-gold btn-sm">👤 My Profile &amp; Badges</button>
          <button type="button" id="bv-acct-open-friends" class="btn btn-ghost btn-sm">👥 Friends &amp; Search</button>
          <a href="/lookup/" class="btn btn-ghost btn-sm">📊 My Stats</a>
          ${isPhoneDevice() && !isPwaStandalone() ? `<button type="button" id="bv-acct-install-app" class="btn btn-ghost btn-sm" style="border-color:rgba(245,183,39,0.35);color:var(--gold);">📲 Get App</button>` : ""}
        </div>

        <div id="bv-acct-usage" class="acct-hint" style="margin-top:10px;">Loading today's AI usage...</div>

        <div class="acct-footer">
          ${savedTag ? `<button type="button" id="bv-acct-clear-tag" class="btn btn-ghost btn-sm">Unlink #TAG</button>` : `<span></span>`}
          <button type="button" id="bv-acct-signout" class="btn btn-danger btn-sm">Sign Out</button>
        </div>
      </div>
    `;

    modal.classList.remove("hidden");
    document.getElementById("bv-acct-close").addEventListener("click", () => modal.classList.add("hidden"));
    document.getElementById("bv-acct-view-profile")?.addEventListener("click", () => {
      modal.classList.add("hidden");
      openUserProfileModal(currentUser.id, { display_name: fullName, avatar_url: avatar, brawl_tag: getSavedTag() });
    });
    document.getElementById("bv-acct-open-friends")?.addEventListener("click", () => {
      modal.classList.add("hidden");
      openFriendsModal("friends");
    });
    document.getElementById("bv-acct-install-app")?.addEventListener("click", () => {
      modal.classList.add("hidden");
      triggerPwaInstall();
    });

    // Profile Icon #TAG Verification flow
    const verifyStartBtn = document.getElementById("bv-start-verify-btn");
    const verifyChallengeEl = document.getElementById("bv-verify-challenge");
    if (verifyStartBtn && verifyChallengeEl) {
      verifyStartBtn.addEventListener("click", async () => {
        const tagInput = document.getElementById("bv-acct-tag-input");
        const norm = normalizeTag(tagInput?.value || getSavedTag());
        if (!norm || norm.length < 4) {
          verifyChallengeEl.className = "acct-status acct-err";
          verifyChallengeEl.textContent = "Enter and save your Brawl Stars #TAG above first.";
          return;
        }
        verifyStartBtn.disabled = true;
        verifyStartBtn.textContent = "Starting...";
        verifyChallengeEl.className = "bv-verify-card";
        verifyChallengeEl.innerHTML = `<div class="muted-tag">Generating your starter Profile Icon challenge...</div>`;
        try {
          const ch = await apiFetch("/api/v1/verify-tag/start", {
            method: "POST",
            body: JSON.stringify({ tag: norm }),
          });
          verifyChallengeEl.innerHTML = `
            <div class="bv-vc-row">
              <img src="${esc(ch.required_icon_url)}" alt="${esc(ch.required_icon_name)}" class="bv-vc-icon" />
              <div style="flex:1;min-width:0;">
                <div style="font-size:12.5px;font-weight:800;color:#fff;">Set Profile Icon to: <span class="gold-text">${esc(ch.required_icon_name)}</span></div>
                <div class="muted-tag" style="margin-top:3px;">1. Open Brawl Stars → tap your Profile Icon<br/>2. Pick this free starter icon<br/>3. Come back &amp; tap <strong>Check &amp; Verify</strong> (you can switch it back right after!)</div>
              </div>
            </div>
            <div style="display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap;">
              <button type="button" id="bv-confirm-verify-btn" class="btn btn-gold btn-sm">✓ Check &amp; Verify</button>
              <span id="bv-verify-msg" class="muted-tag"></span>
            </div>
          `;
          const confirmBtn = document.getElementById("bv-confirm-verify-btn");
          const msgEl = document.getElementById("bv-verify-msg");
          confirmBtn?.addEventListener("click", async () => {
            confirmBtn.disabled = true;
            confirmBtn.textContent = "Checking...";
            msgEl.textContent = "";
            try {
              const res = await apiFetch("/api/v1/verify-tag/confirm", { method: "POST" });
              if (res.verified) {
                setSavedTag(ch.tag, true);
                if (tagInput) tagInput.value = ch.tag;
                await syncTagToCloud(ch.tag);
                verifyChallengeEl.className = "acct-status acct-ok";
                verifyChallengeEl.textContent = `✓ ${res.message}`;
                verifyStartBtn.textContent = "✓ Verified";
                notifyAuthListeners();
              } else {
                msgEl.textContent = res.message || "Icon not updated yet — wait ~30s and try again.";
                confirmBtn.disabled = false;
                confirmBtn.textContent = "Check Again";
              }
            } catch (e2) {
              msgEl.textContent = e2.message || "Verification check failed.";
              confirmBtn.disabled = false;
              confirmBtn.textContent = "Check Again";
            }
          });
        } catch (err) {
          verifyChallengeEl.className = "acct-status acct-err";
          verifyChallengeEl.textContent = err.message || "Could not start verification.";
        } finally {
          verifyStartBtn.disabled = false;
          if (verifyStartBtn.textContent === "Starting...") verifyStartBtn.textContent = "✓ Verify #TAG";
        }
      });
    }

    document.getElementById("bv-acct-tag-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = document.getElementById("bv-acct-tag-input");
      const saveBtn = document.getElementById("bv-acct-save-btn");
      const statusEl = document.getElementById("bv-acct-status");
      const norm = normalizeTag(input.value);
      if (!norm || norm.length < 4) {
        statusEl.className = "acct-status acct-err";
        statusEl.textContent = "Please enter a valid Brawl Stars tag (e.g. #2PP).";
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      statusEl.className = "acct-status";
      statusEl.textContent = `Verifying & syncing ${norm}...`;

      try {
        const profile = await fetchPlayer(norm, true);
        setSavedTag(norm, true);
        setCachedProfile(profile);
        await syncTagToCloud(norm);
        statusEl.className = "acct-status acct-ok";
        statusEl.textContent = `✓ Linked ${profile.name} (${norm}) • 🏆 ${profile.trophies.toLocaleString()} — synced!`;
        notifyAuthListeners();
      } catch (err) {
        statusEl.className = "acct-status acct-err";
        statusEl.textContent = err.message || "Could not verify that Brawl Stars tag.";
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save ID";
      }
    });

    const clearBtn = document.getElementById("bv-acct-clear-tag");
    if (clearBtn) {
      clearBtn.addEventListener("click", async () => {
        setSavedTag("", true);
        await syncTagToCloud("");
        modal.classList.add("hidden");
        notifyAuthListeners();
      });
    }

    document.getElementById("bv-acct-signout").addEventListener("click", async () => {
      modal.classList.add("hidden");
      await signOut();
    });

    fetchAiUsage()
      .then((u) => {
        const el = document.getElementById("bv-acct-usage");
        if (!el || !u) return;
        el.innerHTML = `Daily AI Quota: <strong>${u.coach.remaining}/${u.coach.limit}</strong> AI Coach • <strong>${u.draft.remaining}/${u.draft.limit}</strong> Drafting AI left today`;
      })
      .catch(() => {
        const el = document.getElementById("bv-acct-usage");
        if (el) el.textContent = "";
      });
  }

  function renderAiAuthGate(title, desc) {
    return `
      <div class="ai-auth-gate dyn-fade">
        <div class="ai-gate-badge">✦ 100% FREE GOOGLE ACCOUNT</div>
        <h3 class="brawl-title ai-gate-title">${esc(title)}</h3>
        <p class="ai-gate-desc">${esc(desc)}</p>
        <button type="button" class="btn btn-google ai-gate-btn" data-bv-google-signin>
          ${GOOGLE_SVG}
          <span>Continue with Google — It's Free</span>
        </button>
        <div class="ai-gate-perks">
          <span>✓ 100% Free Forever</span>
          <span>✓ Syncs your #TAG across all tabs &amp; devices</span>
        </div>
      </div>
    `;
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-bv-google-signin]")) {
      signInWithGoogle();
    }
  });

  // ==================== USER DIRECTORY, PROFILE VIEWER & FRIENDS ====================
  async function syncDirectoryProfile(tagOverride = "") {
    if (!currentUser || !currentAccessToken) return;
    try {
      await apiFetch("/api/v1/users/sync", {
        method: "POST",
        body: JSON.stringify({ brawl_tag: tagOverride || getSavedTag() || "" }),
      });
    } catch {
      // ignore background sync error
    }
  }

  function renderUserBadgesHtml(badges) {
    if (!badges || !badges.length) return "";
    return `<div class="bv-badges-row">${badges
      .map(
        (b) =>
          `<span class="bv-badge bv-badge-${esc(b.tone || "gold")}">${esc(b.icon || "★")} ${esc(b.label)}</span>`
      )
      .join("")}</div>`;
  }

  function renderFriendActionBtn(userId, status, extraClass = "") {
    if (!userId) return "";
    if (status === "self") {
      return `<span class="stat-chip">You</span>`;
    }
    if (!currentUser) {
      return `<button type="button" class="btn btn-gold btn-sm ${extraClass}" data-bv-google-signin>+ Add Friend</button>`;
    }
    if (status === "friends") {
      return `<button type="button" class="btn btn-ghost btn-sm ${extraClass}" data-friend-act="remove" data-uid="${esc(userId)}">✓ Friends (Unfriend)</button>`;
    }
    if (status === "outgoing_pending") {
      return `<button type="button" class="btn btn-ghost btn-sm ${extraClass}" data-friend-act="remove" data-uid="${esc(userId)}">⏳ Request Sent (Cancel)</button>`;
    }
    if (status === "incoming_pending") {
      return `
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-gold btn-sm" data-friend-act="accept" data-uid="${esc(userId)}">✓ Accept</button>
          <button type="button" class="btn btn-ghost btn-sm" data-friend-act="decline" data-uid="${esc(userId)}">Decline</button>
        </div>
      `;
    }
    return `<button type="button" class="btn btn-gold btn-sm ${extraClass}" data-friend-act="request" data-uid="${esc(userId)}">+ Add Friend</button>`;
  }

  async function handleFriendAction(action, targetUid) {
    if (!currentUser) {
      signInWithGoogle();
      return null;
    }
    if (action === "request") {
      return apiFetch("/api/v1/friends/request", {
        method: "POST",
        body: JSON.stringify({ target_user_id: targetUid }),
      });
    }
    if (action === "accept" || action === "decline") {
      return apiFetch("/api/v1/friends/respond", {
        method: "POST",
        body: JSON.stringify({ requester_id: targetUid, action }),
      });
    }
    if (action === "remove") {
      return apiFetch("/api/v1/friends/remove", {
        method: "POST",
        body: JSON.stringify({ target_user_id: targetUid }),
      });
    }
    return null;
  }

  let activeFriendsRefresh = null;

  async function openUserProfileModal(userId, fallbackMeta = null) {
    if (!userId) return;
    let modal = document.getElementById("bv-profile-viewer-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "bv-profile-viewer-modal";
      modal.className = "modal-backdrop bv-pv-backdrop hidden";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
    }

    modal.innerHTML = `
      <div class="modal-card acct-modal-card dyn-fade">
        <button type="button" class="modal-close" data-close-pv aria-label="Close">✕</button>
        <div class="muted-tag" style="padding:20px 0;text-align:center;">Loading BrawlVault profile...</div>
      </div>
    `;
    modal.querySelector("[data-close-pv]")?.addEventListener("click", () => modal.classList.add("hidden"));
    modal.classList.remove("hidden");

    let prof = null;
    try {
      prof = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}`);
    } catch {
      if (fallbackMeta) {
        prof = {
          user_id: userId,
          display_name: fallbackMeta.display_name || "Player",
          avatar_url: fallbackMeta.avatar_url || "",
          brawl_tag: fallbackMeta.brawl_tag || "",
          member_number: 0,
          joined_at: 0,
          badges: [{ id: "early", label: "EARLY USER", icon: "★", tone: "gold" }],
          friend_count: 0,
          friendship_status: currentUser?.id === userId ? "self" : "none",
          _offlineFallback: true,
        };
      }
    }

    if (!prof) {
      modal.innerHTML = `
        <div class="modal-card acct-modal-card dyn-fade">
          <button type="button" class="modal-close" data-close-pv aria-label="Close">✕</button>
          <div class="empty-card">This user hasn't synced their BrawlVault profile yet.</div>
        </div>
      `;
      modal.querySelector("[data-close-pv]")?.addEventListener("click", () => modal.classList.add("hidden"));
      return;
    }

    const joinedStr = prof.joined_at
      ? new Date(prof.joined_at * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
      : "Early Member";

    modal.innerHTML = `
      <div class="modal-card acct-modal-card bv-pv-card dyn-fade">
        <button type="button" class="modal-close" data-close-pv aria-label="Close">✕</button>
        <div class="bv-pv-hero">
          ${
            prof.avatar_url
              ? `<img src="${esc(prof.avatar_url)}" alt="" class="bv-pv-avatar" referrerpolicy="no-referrer" />`
              : `<div class="bv-pv-avatar bv-pv-avatar-fb">${esc((prof.display_name || "P")[0].toUpperCase())}</div>`
          }
          <div class="bv-pv-meta">
            <h3 class="brawl-title" style="font-size:20px;margin:0;">${esc(prof.display_name)}</h3>
            <div class="muted-tag" style="margin-top:2px;">
              ${prof.member_number ? `Member #${prof.member_number} • ` : ""}Joined ${esc(joinedStr)} • 👥 ${prof.friend_count || 0} Friend${prof.friend_count === 1 ? "" : "s"}
            </div>
            ${renderUserBadgesHtml(prof.badges)}
          </div>
        </div>

        ${
          prof.brawl_tag
            ? `<div class="bv-pv-tag-box">
                <div>
                  <span class="acct-lbl" style="display:block;margin-bottom:2px;">LINKED BRAWL STARS TAG</span>
                  <strong class="gold-text" style="font-size:15px;">${esc(prof.brawl_tag)}</strong>
                </div>
                <a href="/lookup/?player=${encodeURIComponent(prof.brawl_tag)}" class="btn btn-ghost btn-sm">View Stats →</a>
              </div>`
            : `<div class="bv-pv-tag-box"><span class="muted-tag">No Brawl Stars #TAG linked yet.</span></div>`
        }

        <div class="bv-pv-actions">
          ${prof._offlineFallback ? `<span class="muted-tag">User must sign in once to accept friend requests.</span>` : renderFriendActionBtn(prof.user_id, prof.friendship_status)}
        </div>
      </div>
    `;

    modal.querySelector("[data-close-pv]")?.addEventListener("click", () => modal.classList.add("hidden"));
    modal.querySelectorAll("[data-friend-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          await handleFriendAction(btn.dataset.friendAct, btn.dataset.uid);
          if (typeof activeFriendsRefresh === "function") activeFriendsRefresh();
          openUserProfileModal(userId, fallbackMeta);
        } catch (err) {
          alert(err.message || "Could not update friend status.");
          btn.disabled = false;
        }
      });
    });
  }

  async function openFriendsModal(initialTab = "search") {
    let modal = document.getElementById("bv-friends-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "bv-friends-modal";
      modal.className = "modal-backdrop hidden";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      document.body.appendChild(modal);
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
    }

    let activeTab = currentUser ? initialTab : "search";
    let searchQuery = "";
    let friendsReqId = 0;

    async function renderBody() {
      const myReq = ++friendsReqId;
      const body = modal.querySelector("#bv-friends-body");
      if (!body) return;

      if (activeTab === "search") {
        body.innerHTML = `<div class="muted-tag" style="padding:14px 0;">Searching BrawlVault players...</div>`;
        try {
          const data = await apiFetch(`/api/v1/users/search?q=${encodeURIComponent(searchQuery)}&limit=25`);
          if (myReq !== friendsReqId) return;
          const users = data.users || [];
          if (!users.length) {
            body.innerHTML = `<div class="empty-card">No BrawlVault users found matching "${esc(searchQuery)}".</div>`;
            return;
          }
          body.innerHTML = users.map((u) => renderDirectoryUserRow(u)).join("");
          bindUserRows(body);
        } catch (err) {
          if (myReq !== friendsReqId) return;
          body.innerHTML = `<div class="empty-card error-card">${esc(err.message || "Search failed.")}</div>`;
        }
        return;
      }

      if (!currentUser) {
        body.innerHTML = renderAiAuthGate("Sign in to Manage Friends", "Sign in with Google to add friends, accept requests, and show off your BrawlVault badges.");
        return;
      }

      body.innerHTML = `<div class="muted-tag" style="padding:14px 0;">Loading your friends...</div>`;
      try {
        const data = await apiFetch("/api/v1/friends");
        if (myReq !== friendsReqId) return;
        const reqBadge = modal.querySelector("#bv-req-count");
        if (reqBadge) {
          reqBadge.textContent = data.incoming_count ? ` (${data.incoming_count})` : "";
        }
        const list = activeTab === "requests" ? [...(data.incoming || []), ...(data.outgoing || [])] : data.friends || [];
        if (!list.length) {
          body.innerHTML = `<div class="empty-card">${activeTab === "requests" ? "No pending friend requests." : "No friends added yet — use Find Users to search & add friends!"}</div>`;
          return;
        }
        body.innerHTML = list.map((u) => renderDirectoryUserRow(u)).join("");
        bindUserRows(body);
      } catch (err) {
        if (myReq !== friendsReqId) return;
        body.innerHTML = `<div class="empty-card error-card">${esc(err.message || "Could not load friends.")}</div>`;
      }
    }
    activeFriendsRefresh = () => {
      if (!modal.classList.contains("hidden")) renderBody();
    };

    function renderDirectoryUserRow(u) {
      return `
        <div class="bv-user-row" data-open-uid="${esc(u.user_id)}">
          ${
            u.avatar_url
              ? `<img src="${esc(u.avatar_url)}" alt="" class="bv-urow-avatar" referrerpolicy="no-referrer" />`
              : `<div class="bv-urow-avatar bv-pv-avatar-fb">${esc((u.display_name || "P")[0].toUpperCase())}</div>`
          }
          <div class="bv-urow-info">
            <div class="bv-urow-name">
              <strong>${esc(u.display_name)}</strong>
              ${u.brawl_tag ? `<span class="muted-tag">${esc(u.brawl_tag)}</span>` : ""}
            </div>
            ${renderUserBadgesHtml(u.badges)}
          </div>
          <div class="bv-urow-act">
            ${renderFriendActionBtn(u.user_id, u.friendship_status)}
          </div>
        </div>
      `;
    }

    function bindUserRows(container) {
      container.querySelectorAll("[data-open-uid]").forEach((row) => {
        row.addEventListener("click", (e) => {
          if (e.target.closest(".bv-urow-act")) return;
          openUserProfileModal(row.dataset.openUid);
        });
      });
      container.querySelectorAll("[data-bv-google-signin]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          signInWithGoogle();
        });
      });
      container.querySelectorAll("[data-friend-act]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          btn.disabled = true;
          try {
            await handleFriendAction(btn.dataset.friendAct, btn.dataset.uid);
            await renderBody();
          } catch (err) {
            alert(err.message || "Action failed.");
            btn.disabled = false;
          }
        });
      });
    }

    modal.innerHTML = `
      <div class="modal-card acct-modal-card dyn-fade" style="max-width:560px;">
        <button type="button" class="modal-close" id="bv-friends-close" aria-label="Close">✕</button>
        <div class="verdict-eyebrow" style="margin-bottom:4px;">👥 BRAWLVAULT SOCIAL</div>
        <h2 class="brawl-title" style="font-size:20px;margin-bottom:10px;">Find Players &amp; Friends</h2>

        <div class="bv-social-tabs">
          <button type="button" class="filter-pill ${activeTab === "search" ? "active" : ""}" data-ftab="search">🔍 Find Users</button>
          <button type="button" class="filter-pill ${activeTab === "friends" ? "active" : ""}" data-ftab="friends">👥 Friends</button>
          <button type="button" class="filter-pill ${activeTab === "requests" ? "active" : ""}" data-ftab="requests">📩 Requests<span id="bv-req-count"></span></button>
        </div>

        <div id="bv-friends-search-wrap" class="${activeTab === "search" ? "" : "hidden"}" style="margin:10px 0;">
          <input type="search" id="bv-friends-search-input" class="search-input" placeholder="Search by Google name or Brawl Stars #TAG..." style="width:100%;" />
        </div>

        <div id="bv-friends-body" class="bv-users-list"></div>
      </div>
    `;

    modal.querySelector("#bv-friends-close")?.addEventListener("click", () => modal.classList.add("hidden"));
    modal.querySelectorAll("[data-ftab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.dataset.ftab;
        modal.querySelectorAll("[data-ftab]").forEach((b) => b.classList.toggle("active", b === btn));
        modal.querySelector("#bv-friends-search-wrap")?.classList.toggle("hidden", activeTab !== "search");
        renderBody();
      });
    });

    let debounceTimer = null;
    modal.querySelector("#bv-friends-search-input")?.addEventListener("input", (e) => {
      searchQuery = e.target.value.trim();
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(renderBody, 220);
    });

    modal.classList.remove("hidden");
    renderBody();
  }

  const authReady = (async () => {
    if (!sb) {
      currentUser = null;
      currentProfile = null;
      currentAccessToken = "";
      saveAuthUiCache();
      renderGlobalNavAuth();
      return { user: null, profile: null };
    }
    try {
      const { data } = await sb.auth.getSession();
      const sessionUser = data?.session?.user || null;
      currentAccessToken = data?.session?.access_token || "";
      const hadCachedUser = Boolean(currentUser?.id);
      currentUser = sessionUser;

      if (currentUser) {
        // Hydrate immediately from cache if matching, then refresh cloud profile & directory in background
        if (!currentProfile || currentProfile.id !== currentUser.id) {
          currentProfile = {
            id: currentUser.id,
            display_name: currentUser.user_metadata?.full_name || currentUser.user_metadata?.name || "Player",
            avatar_url: currentUser.user_metadata?.avatar_url || currentUser.user_metadata?.picture || "",
            brawl_tag: getSavedTag(),
            is_admin: false,
          };
        }
        saveAuthUiCache();
        notifyAuthListeners();

        // Background sync (never blocks tab load, notifies listeners if cloud #TAG/admin updated)
        const syncUid = currentUser.id;
        ensureCloudProfile(currentUser).then((fresh) => {
          if (!currentUser || currentUser.id !== syncUid || !fresh) return;
          const prevTag = normalizeTag(currentProfile?.brawl_tag || "");
          const nextTag = normalizeTag(fresh.brawl_tag || getSavedTag());
          const prevAdmin = Boolean(currentProfile?.is_admin);
          currentProfile = fresh;
          saveAuthUiCache();
          if (nextTag !== prevTag || Boolean(fresh.is_admin) !== prevAdmin) {
            notifyAuthListeners();
          } else {
            renderGlobalNavAuth();
          }
          syncDirectoryProfile(nextTag);
        });
      } else {
        currentProfile = null;
        saveAuthUiCache();
        if (hadCachedUser) notifyAuthListeners();
        else renderGlobalNavAuth();
      }

      sb.auth.onAuthStateChange(async (event, session) => {
        if (event === "INITIAL_SESSION") return; // already handled above
        const nextUser = session?.user || null;
        currentAccessToken = session?.access_token || "";
        const changed = (nextUser?.id || null) !== (currentUser?.id || null);
        currentUser = nextUser;
        if (currentUser) {
          currentProfile = await ensureCloudProfile(currentUser);
          saveAuthUiCache();
          syncDirectoryProfile(currentProfile?.brawl_tag || getSavedTag());
        } else {
          currentProfile = null;
          saveAuthUiCache();
        }
        if (changed) notifyAuthListeners();
        else renderGlobalNavAuth();
      });
    } catch {
      currentUser = null;
      currentProfile = null;
      currentAccessToken = "";
      saveAuthUiCache();
      notifyAuthListeners();
    }
    return { user: currentUser, profile: currentProfile };
  })();

  // ==================== PWA SERVICE WORKER & INSTALL PROMPT ====================
  let deferredInstallPrompt = null;

  function isPwaStandalone() {
    try {
      return (
        window.matchMedia("(display-mode: standalone)").matches ||
        window.navigator.standalone === true
      );
    } catch {
      return false;
    }
  }

  function isPhoneDevice() {
    const ua = navigator.userAgent || "";
    const isPhoneUa = /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(ua);
    const isCompactTouch =
      /Android/i.test(ua) &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 768px) and (pointer: coarse)").matches;
    return isPhoneUa || isCompactTouch;
  }

  function isIosSafari() {
    const ua = navigator.userAgent || "";
    const isIos = /iPhone|iPod/.test(ua);
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    return isIos && isSafari;
  }

  function openInstallGuideModal() {
    let modal = document.getElementById("bv-pwa-install-modal");
    if (modal) modal.remove();
    modal = document.createElement("div");
    modal.id = "bv-pwa-install-modal";
    modal.className = "modal-backdrop";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Install BrawlVault App");
    const ios = isIosSafari();
    const isAndroid = /Android/i.test(navigator.userAgent || "");
    const bodyHtml = ios
      ? `
        <h3 class="brawl-title" style="font-size:20px;margin:0 0 10px;">Install on iPhone &amp; iPad</h3>
        <ol style="margin:0 0 14px;padding-left:20px;color:var(--muted);line-height:1.65;font-size:14px;">
          <li>Tap Safari's <strong style="color:var(--text);">Share</strong> button (square with arrow up) at the bottom of your screen.</li>
          <li>Scroll down and tap <strong style="color:var(--text);">Add to Home Screen</strong>.</li>
          <li>Tap <strong style="color:var(--gold);">Add</strong> — BrawlVault launches full-screen like a native app.</li>
        </ol>
      `
      : isAndroid
        ? `
          <h3 class="brawl-title" style="font-size:20px;margin:0 0 10px;">Install on Android</h3>
          <ol style="margin:0 0 14px;padding-left:20px;color:var(--muted);line-height:1.65;font-size:14px;">
            <li>Tap your browser's <strong style="color:var(--text);">⋮ Menu</strong> in the top-right corner (Chrome, Edge, or Brave).</li>
            <li>Tap <strong style="color:var(--text);">Install app</strong> or <strong style="color:var(--text);">Add to Home screen</strong>.</li>
            <li>Tap <strong style="color:var(--gold);">Install</strong> — includes quick-launch shortcuts for Drafting, Lookup, and Training.</li>
          </ol>
        `
        : `
          <h3 class="brawl-title" style="font-size:20px;margin:0 0 10px;">Install BrawlVault App</h3>
          <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:14px;font-size:13px;color:var(--muted);line-height:1.55;">
            <div><strong style="color:var(--text);">💻 Desktop (Chrome / Edge):</strong> Click the <strong style="color:var(--gold);">Install</strong> icon (⊕) on the right side of the address bar.</div>
            <div><strong style="color:var(--text);">🤖 Android:</strong> Open in Chrome → tap <strong style="color:var(--text);">⋮ Menu → Install app</strong>.</div>
            <div><strong style="color:var(--text);">🍎 iPhone / iPad:</strong> Open in Safari → tap <strong style="color:var(--text);">Share → Add to Home Screen</strong>.</div>
          </div>
        `;
    modal.innerHTML = `
      <div class="modal-card acct-modal-card dyn-fade" style="max-width:440px;text-align:left;">
        <button type="button" id="bv-pwa-install-close" class="modal-close" aria-label="Close">✕</button>
        <div class="verdict-eyebrow" style="margin-bottom:4px;">📲 BRAWLVAULT MOBILE &amp; DESKTOP APP</div>
        ${bodyHtml}
        <button type="button" id="bv-pwa-install-ok" class="btn btn-gold btn-sm" style="width:100%;">Got it</button>
      </div>
    `;
    document.body.appendChild(modal);
    const close = () => modal.classList.add("hidden");
    modal.addEventListener("click", (e) => {
      if (e.target === modal) close();
    });
    modal.querySelector("#bv-pwa-install-close")?.addEventListener("click", close);
    modal.querySelector("#bv-pwa-install-ok")?.addEventListener("click", close);
  }

  async function triggerPwaInstall() {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          deferredInstallPrompt = null;
          syncPwaInstallTriggers();
        }
      } catch {
        openInstallGuideModal();
      }
      return;
    }
    openInstallGuideModal();
  }

  function syncPwaInstallTriggers() {
    const showInstall = isPhoneDevice() && !isPwaStandalone();
    document.querySelectorAll(".bv-install-trigger").forEach((btn) => {
      btn.classList.toggle("hidden", !showInstall);
      if (!btn.dataset.bvInstallBound) {
        btn.dataset.bvInstallBound = "1";
        btn.addEventListener("click", triggerPwaInstall);
      }
    });

    const footer = document.querySelector(".site-footer");
    if (!footer) return;
    let wrap = document.getElementById("bv-pwa-install-wrap");
    if (!showInstall) {
      if (wrap) wrap.remove();
      return;
    }
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "bv-pwa-install-wrap";
      wrap.style.cssText = "margin-bottom:10px;display:flex;justify-content:center;";
      wrap.innerHTML = `<button type="button" id="bv-pwa-install-btn" class="btn btn-ghost btn-sm" style="border-color:rgba(245,183,39,0.35);color:var(--gold);">📲 Install BrawlVault App</button>`;
      footer.prepend(wrap);
      wrap.querySelector("#bv-pwa-install-btn")?.addEventListener("click", triggerPwaInstall);
    }
  }

  function initPwaSupport() {
    if ("serviceWorker" in navigator) {
      const proto = window.location.protocol;
      if (proto === "https:" || window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
        window.addEventListener("load", () => {
          navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
        });
      }
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      syncPwaInstallTriggers();
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      syncPwaInstallTriggers();
    });

    syncPwaInstallTriggers();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      syncGlobalNavLinks();
      renderGlobalNavAuth();
      renderGlobalNavSearch();
      centerActiveNavLinkOnMobile();
      initPwaSupport();
      renderLanguageSwitcher();
    });
  } else {
    syncGlobalNavLinks();
    renderGlobalNavAuth();
    renderGlobalNavSearch();
    centerActiveNavLinkOnMobile();
    initPwaSupport();
    renderLanguageSwitcher();
  }

  async function apiFetch(endpointPath, options = {}) {
    // Ensure cached currentUser has a hydrated Supabase JWT before calling authenticated endpoints
    if (sb && currentUser && !currentAccessToken) {
      await authReady;
    }
    const fullUrl = `${CLEAN_BASE_URL}${endpointPath}`;
    const baseHeaders = {
      "Content-Type": "application/json",
      "X-API-Key": API_KEY,
    };
    if (currentUser && currentUser.id) {
      baseHeaders["X-User-Id"] = currentUser.id;
    }
    if (currentAccessToken) {
      baseHeaders["X-Supabase-Token"] = currentAccessToken;
    }
    const headers = Object.assign(baseHeaders, options.headers || {});

    const resp = await fetch(fullUrl, {
      ...options,
      headers,
      mode: "cors",
    });

    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (Array.isArray(errJson.detail)) {
          msg = errJson.detail.map((d) => d?.msg || JSON.stringify(d)).join("; ");
        } else if (typeof errJson.detail === "string" && errJson.detail) {
          msg = errJson.detail;
        } else if (errJson.error) {
          msg = resp.status === 429
            ? "Slow down a bit — too many requests per minute. Please wait a few seconds and try again."
            : errJson.error;
        }
      } catch {
        // keep default message
      }
      const err = new Error(msg);
      err.status = resp.status;
      throw err;
    }
    return resp.json();
  }

  async function fetchAiUsage() {
    return apiFetch("/api/v1/ai/usage");
  }

  async function fetchPlayer(rawTag, forceRefresh = false) {
    const norm = normalizeTag(rawTag);
    if (!norm || norm.length < 4) {
      throw new Error("Enter a valid Brawl Stars tag (e.g. #2PP)");
    }
    if (!forceRefresh) {
      const cached = getCachedProfile(norm);
      if (cached) return cached;
    }
    const data = await apiFetch(`/api/v1/player/${encodeURIComponent(tagForUrl(norm))}`);
    if (getSavedTag() === norm) {
      setCachedProfile(data);
    }
    return data;
  }

  function resolvePortraitUrl(portraitPath, brawlerId) {
    if (brawlerId) {
      return `/assets/brawlers/${brawlerId}.png`;
    }
    if (portraitPath && (portraitPath.startsWith("http://") || portraitPath.startsWith("https://") || portraitPath.startsWith("/assets/"))) {
      return portraitPath;
    }
    if (CLEAN_BASE_URL && portraitPath && portraitPath.startsWith("/")) {
      return `${CLEAN_BASE_URL}${portraitPath}`;
    }
    return "";
  }

  function slugifyMap(mapName) {
    return String(mapName || "")
      .trim()
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function resolveMapUrl(mapName) {
    const slug = slugifyMap(mapName);
    return slug ? `/assets/maps/${slug}.png` : "";
  }

  function formatMode(mode) {
    if (!mode) return "";
    return String(mode)
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (c) => c.toUpperCase())
      .trim();
  }

  // ==================== SHIMMER SKELETON LOADERS ====================
  function renderSkeleton(variant = "profile") {
    if (variant === "tierlist") {
      return `
        <div class="bv-skel-stack" aria-busy="true" aria-label="Loading tier list">
          ${[1, 2, 3]
            .map(
              () => `
                <div class="bv-skel-tier-row">
                  <div class="bv-skel bv-skel-tier-badge"></div>
                  <div class="bv-skel-tile-grid">
                    ${Array.from({ length: 8 }, () => `<div class="bv-skel bv-skel-tile"></div>`).join("")}
                  </div>
                </div>
              `
            )
            .join("")}
        </div>
      `;
    }
    if (variant === "counters") {
      return `
        <div class="bv-skel-stack" aria-busy="true" aria-label="Loading counters">
          <div class="bv-skel-row">
            <div class="bv-skel bv-skel-avatar"></div>
            <div style="flex:1;display:flex;flex-direction:column;gap:8px;">
              <div class="bv-skel bv-skel-line" style="width:48%;height:18px;"></div>
              <div class="bv-skel bv-skel-line" style="width:32%;height:12px;"></div>
            </div>
          </div>
          <div class="bv-skel-cols-3">
            ${[1, 2, 3]
              .map(
                () => `
                  <div class="bv-skel-col">
                    <div class="bv-skel bv-skel-line" style="width:65%;height:13px;"></div>
                    <div class="bv-skel bv-skel-card-sm"></div>
                    <div class="bv-skel bv-skel-card-sm"></div>
                    <div class="bv-skel bv-skel-card-sm"></div>
                  </div>
                `
              )
              .join("")}
          </div>
        </div>
      `;
    }
    if (variant === "upgrade") {
      return `
        <div class="bv-skel-grid-2" aria-busy="true" aria-label="Loading upgrade guide">
          ${Array.from(
            { length: 4 },
            () => `
              <div class="bv-skel-card">
                <div class="bv-skel-row">
                  <div class="bv-skel bv-skel-avatar-sm"></div>
                  <div style="flex:1;display:flex;flex-direction:column;gap:7px;">
                    <div class="bv-skel bv-skel-line" style="width:52%;height:15px;"></div>
                    <div class="bv-skel bv-skel-line" style="width:36%;height:11px;"></div>
                  </div>
                </div>
                <div class="bv-skel bv-skel-line" style="width:88%;height:12px;"></div>
                <div class="bv-skel bv-skel-line" style="width:70%;height:12px;"></div>
              </div>
            `
          ).join("")}
        </div>
      `;
    }
    // Default: "profile" (Lookup / Coach)
    return `
      <div class="panel bv-skel-stack" aria-busy="true" aria-label="Loading player profile">
        <div class="bv-skel-row">
          <div class="bv-skel bv-skel-avatar"></div>
          <div style="flex:1;display:flex;flex-direction:column;gap:8px;">
            <div class="bv-skel bv-skel-line" style="width:42%;height:22px;"></div>
            <div class="bv-skel bv-skel-line" style="width:28%;height:13px;"></div>
          </div>
        </div>
        <div class="bv-skel-kpi-grid">
          ${Array.from({ length: 8 }, () => `<div class="bv-skel bv-skel-kpi"></div>`).join("")}
        </div>
      </div>
    `;
  }

  // ==================== COMPETITIVE RANKED LANE ROLES ====================
  const MID_BRAWLERS = new Set([
    "8-BIT", "ANGELO", "BEA", "BELLE", "BO", "BROCK", "BYRON", "COLT",
    "FINX", "GENE", "GUS", "JAE-YONG", "JANET", "LOLA", "MANDY", "NANI",
    "PAM", "PEARL", "PENNY", "PIPER", "R-T",
  ]);
  const FLEX_BRAWLERS = new Set([
    "AMBER", "BONNIE", "CARL", "CHARLIE", "COLETTE", "CROW", "EVE", "GALE",
    "GRAY", "GRIFF", "JESSIE", "KIT", "LOU", "MAISIE", "MAX", "MEEPLE",
    "MEG", "MR. P", "OTIS", "POCO", "RUFFS", "SPIKE", "SQUEAK", "STU",
    "SURGE", "TARA",
  ]);
  const LANE_BRAWLERS = new Set([
    "ALLI", "ASH", "BARLEY", "BERRY", "BIBI", "BULL", "BUSTER", "BUZZ",
    "CHESTER", "CHUCK", "CLANCY", "CORDELIUS", "DARRYL", "DOUG", "DRACO",
    "DYNAMIKE", "EDGAR", "EL PRIMO", "EMZ", "FANG", "FRANK", "GROM",
    "HANK", "JACKY", "JUJU", "KAZE", "KENJI", "LARRY & LAWRIE", "LEON",
    "LILY", "MELODIE", "MICO", "MOE", "MORTIS", "NITA", "OLLIE", "RICO",
    "ROSA", "SAM", "SANDY", "SHADE", "SHELLY", "SPROUT", "TICK", "TRUNK",
    "WILLOW",
  ]);

  const LANE_META = {
    mid: {
      role: "mid",
      label: "MID",
      icon: "🎯",
      fullLabel: "Mid / Carrier",
      cls: "lane-mid",
      desc: "Holds center lane, pokes & anchors control",
    },
    lane: {
      role: "lane",
      label: "LANE",
      icon: "⚔",
      fullLabel: "Side Lane",
      cls: "lane-side",
      desc: "Wins wing 1v1s, pinches mid & pushes pressure",
    },
    flex: {
      role: "flex",
      label: "FLEX",
      icon: "🔄",
      fullLabel: "Flex (Mid / Lane)",
      cls: "lane-flex",
      desc: "Plays either Mid or Side Lane depending on draft",
    },
  };

  function getBrawlerLaneRole(name, className = "") {
    const nm = String(name || "").trim().toUpperCase();
    if (MID_BRAWLERS.has(nm)) return LANE_META.mid;
    if (LANE_BRAWLERS.has(nm)) return LANE_META.lane;
    if (FLEX_BRAWLERS.has(nm)) return LANE_META.flex;
    const cls = String(className || "").trim().toLowerCase();
    if (cls.includes("marksman")) return LANE_META.mid;
    if (cls.includes("tank") || cls.includes("assassin") || cls.includes("artillery")) return LANE_META.lane;
    return LANE_META.flex;
  }

  // ==================== RANKED DIVISION BADGES (BRONZE -> PRO) ====================
  const RANKED_DIV_META = {
    Bronze: { icon: "🥉", cls: "rk-bronze", color: "#d99b52" },
    Silver: { icon: "🥈", cls: "rk-silver", color: "#cbd5e1" },
    Gold: { icon: "🥇", cls: "rk-gold", color: "#f5b727" },
    Diamond: { icon: "💎", cls: "rk-diamond", color: "#38bdf8" },
    Mythic: { icon: "🔮", cls: "rk-mythic", color: "#e879f9" },
    Legendary: { icon: "🔥", cls: "rk-legendary", color: "#fb7185" },
    Masters: { icon: "👑", cls: "rk-masters", color: "#facc15" },
    Pro: { icon: "⚡", cls: "rk-pro", color: "#34d399" },
  };

  function getRankedDivisionStyle(division) {
    return RANKED_DIV_META[division] || { icon: "⚔", cls: "rk-silver", color: "#94a3b8" };
  }

  function renderRankedBadgeHtml(rankedInfo, showPeak = true) {
    if (!rankedInfo || !rankedInfo.tier_name) return "";
    const st = getRankedDivisionStyle(rankedInfo.division);
    const verified = Boolean(rankedInfo.is_live_verified);
    const peakPart =
      showPeak && verified && rankedInfo.peak_name && rankedInfo.peak_index > rankedInfo.tier_index
        ? ` <span class="rk-peak-sub">• Peak ${esc(rankedInfo.peak_name)}</span>`
        : "";
    const titleTxt = verified
      ? `Live Ranked Tier from battlelog (${rankedInfo.elo_range || ""} Elo • Ranked Score ${rankedInfo.ranked_score ?? "--"}/100)`
      : `Estimated from Lv 11 roster & rating — play 1 Ranked match and search your tag to lock in your real live Rank!`;
    return `<span class="ranked-crest-pill ${st.cls} ${verified ? "" : "rk-est"}" title="${esc(titleTxt)}">${st.icon} <strong>${esc(rankedInfo.tier_name)}</strong>${verified && rankedInfo.ranked_score != null ? ` <small>${rankedInfo.ranked_score}/100</small>` : ""}${peakPart}</span>`;
  }

  // ==================== INTERACTIVE MAP STRATEGY CARD MODAL ====================
  const mapStrategyCache = new Map();

  async function openMapStrategyModal(mapName, modeName = "") {
    const cleanMap = String(mapName || "").trim();
    if (!cleanMap) return;

    let modal = document.getElementById("bv-map-strategy-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "bv-map-strategy-modal";
      modal.className = "modal-backdrop";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-label", "Map Strategy Cheat-Sheet");
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.add("hidden");
      });
      document.body.appendChild(modal);
    }

    const mapImg = resolveMapUrl(cleanMap);
    const modeLabel = modeName ? formatMode(modeName) : "Ranked Map";
    modal.innerHTML = `
      <div class="modal-card map-strat-card dyn-fade">
        <button type="button" id="bv-map-strat-close" class="modal-close" aria-label="Close">✕</button>
        <div class="map-strat-head">
          ${mapImg ? `<img src="${mapImg}" alt="${esc(cleanMap)}" class="map-strat-thumb" onerror="this.style.display='none'" />` : ""}
          <div>
            <div class="verdict-eyebrow" style="margin:0;">🗺 MAP STRATEGY CHEAT-SHEET • ${esc(modeLabel.toUpperCase())}</div>
            <h3 class="brawl-title" style="font-size:22px;margin:2px 0 4px;">${esc(cleanMap)}</h3>
            <div id="bv-map-strat-sub" class="muted-tag">Loading live pro picks, lane roles &amp; bans...</div>
          </div>
        </div>
        <div id="bv-map-strat-body">${renderSkeleton("counters")}</div>
      </div>
    `;
    modal.classList.remove("hidden");
    modal.querySelector("#bv-map-strat-close")?.addEventListener("click", () => modal.classList.add("hidden"));

    try {
      let data = mapStrategyCache.get(cleanMap);
      if (!data) {
        data = await apiFetch(`/api/v1/tierlist?map=${encodeURIComponent(cleanMap)}`);
        mapStrategyCache.set(cleanMap, data);
      }
      const tiers = data?.tiers || {};
      const all = [
        ...(tiers.S || []),
        ...(tiers.A || []),
        ...(tiers.B || []),
        ...(tiers.C || []),
        ...(tiers.D || []),
      ];
      all.sort((a, b) => (b.meta_score - a.meta_score) || (b.win_rate - a.win_rate));

      const subEl = modal.querySelector("#bv-map-strat-sub");
      if (subEl) {
        subEl.textContent = `Based on ${(data?.sample_matches || 0).toLocaleString()} live pro Ranked matches`;
      }

      const mustBans = [...all]
        .sort((a, b) => (b.meta_score * 0.65 + b.pick_rate * 2.2) - (a.meta_score * 0.65 + a.pick_rate * 2.2))
        .slice(0, 5);
      const topMids = all.filter((b) => {
        const r = getBrawlerLaneRole(b.name).role;
        return r === "mid" || r === "flex";
      }).slice(0, 5);
      const topLanes = all.filter((b) => {
        const r = getBrawlerLaneRole(b.name).role;
        return r === "lane" || r === "flex";
      }).slice(0, 6);

      // Build balanced #1 Trio Comp: 1 pure Mid (or Flex) + 2 distinct Side Lanes/Flex
      const trio = [];
      const seenTrio = new Set();
      const firstMid = all.find((b) => getBrawlerLaneRole(b.name).role === "mid") || topMids[0];
      if (firstMid) {
        trio.push({ b: firstMid, slot: "MID" });
        seenTrio.add(firstMid.name);
      }
      for (const cand of all) {
        if (trio.length >= 3) break;
        if (seenTrio.has(cand.name)) continue;
        const r = getBrawlerLaneRole(cand.name).role;
        if (r === "lane" || r === "flex") {
          trio.push({ b: cand, slot: trio.length === 1 ? "LEFT LANE" : "RIGHT LANE" });
          seenTrio.add(cand.name);
        }
      }

      const renderMiniRow = (list, statFn) =>
        list.length
          ? list
              .map((b) => {
                const lr = getBrawlerLaneRole(b.name);
                return `
                  <div class="ms-b-chip">
                    <img src="${resolvePortraitUrl(b.portrait, b.id)}" alt="${esc(b.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${b.id}.png'" />
                    <div>
                      <strong>${esc(b.name)} <span class="lane-dot ${lr.cls}">${lr.label}</span></strong>
                      <span>${statFn(b)}</span>
                    </div>
                  </div>
                `;
              })
              .join("")
          : `<span class="muted-tag">Gathering more samples...</span>`;

      const draftUrl = `/drafting/?${modeName ? `mode=${encodeURIComponent(modeName)}&` : ""}map=${encodeURIComponent(cleanMap)}`;
      const tierUrl = `/tierlist/?${modeName ? `mode=${encodeURIComponent(modeName)}&` : ""}map=${encodeURIComponent(cleanMap)}`;

      const bodyEl = modal.querySelector("#bv-map-strat-body");
      if (bodyEl) {
        bodyEl.innerHTML = `
          <div class="ms-layout">
            ${
              mapImg
                ? `<div class="ms-map-visual">
                    <img src="${mapImg}" alt="${esc(cleanMap)} layout" onerror="this.parentElement.style.display='none'" />
                    <div class="ms-lane-guides">
                      <span class="lane-badge lane-side">⚔ LEFT LANE</span>
                      <span class="lane-badge lane-mid">🎯 MID / CARRIER</span>
                      <span class="lane-badge lane-side">⚔ RIGHT LANE</span>
                    </div>
                  </div>`
                : ""
            }
            <div class="ms-sections">
              ${
                trio.length === 3
                  ? `
                    <div class="ms-sec ms-trio-box">
                      <div class="ms-sec-title">🏆 RECOMMENDED BALANCED TRIO COMP</div>
                      <div class="ms-trio-row">
                        ${trio
                          .map(
                            (t) => `
                              <div class="ms-trio-card">
                                <span class="ms-trio-slot">${t.slot}</span>
                                <img src="${resolvePortraitUrl(t.b.portrait, t.b.id)}" alt="${esc(t.b.name)}" onerror="this.onerror=null;this.src='https://cdn.brawlify.com/brawlers/borderless/${t.b.id}.png'" />
                                <strong>${esc(t.b.name)}</strong>
                                <small>${t.b.win_rate}% WR</small>
                              </div>
                            `
                          )
                          .join("")}
                      </div>
                    </div>
                  `
                  : ""
              }

              <div class="ms-sec">
                <div class="ms-sec-title" style="color:#fb7185;">🚫 TOP MUST-BANS</div>
                <div class="ms-chip-grid">${renderMiniRow(mustBans, (b) => `${b.win_rate}% WR • ${b.pick_rate}% PR`)}</div>
              </div>

              <div class="ms-two-col">
                <div class="ms-sec">
                  <div class="ms-sec-title" style="color:#38bdf8;">🎯 TOP MID / CARRIERS</div>
                  <div class="ms-chip-grid">${renderMiniRow(topMids, (b) => `${b.win_rate}% WR • ${b.tier} Tier`)}</div>
                </div>
                <div class="ms-sec">
                  <div class="ms-sec-title" style="color:#fb923c;">⚔ TOP SIDE LANES</div>
                  <div class="ms-chip-grid">${renderMiniRow(topLanes, (b) => `${b.win_rate}% WR • ${b.tier} Tier`)}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="ms-footer-actions">
            <a href="${draftUrl}" class="btn btn-gold btn-sm" style="text-decoration:none;">⚔ Draft This Map →</a>
            <a href="${tierUrl}" class="btn btn-ghost btn-sm" style="text-decoration:none;">📊 Full Map Tier List →</a>
          </div>
        `;
      }
    } catch (err) {
      const bodyEl = modal.querySelector("#bv-map-strat-body");
      if (bodyEl) {
        bodyEl.innerHTML = `<div class="empty-card error-card">${esc(err?.message || "Could not load map strategy data.")}</div>`;
      }
    }
  }

  // ==================== MULTI-LANGUAGE SWITCHER (EN / TR) ====================
  const LANG_STORAGE_KEY = "bv_lang_v1";
  const TR_EXACT = {
    "Home": "Ana Sayfa",
    "Drafting": "Draft",
    "Tier List": "Sıralama",
    "Counter Picker": "Karşı Seçim",
    "Personal Training": "Antrenman",
    "Guides": "Rehberler",
    "Player/Clan Lookup": "Oyuncu/Klan Arama",
    "Sign In": "Giriş Yap",
    "Friends": "Arkadaşlar",
    "Search": "Ara",
    "Load": "Yükle",
    "Connect": "Bağla",
    "All Lanes": "Tüm Koridorlar",
    "🎯 Mid / Carrier": "🎯 Orta / Taşıyıcı",
    "⚔ Side Lane": "⚔ Yan Koridor",
    "🔄 Flex": "🔄 Esnek",
    "🔄 Flex (Mid / Lane)": "🔄 Esnek (Orta / Yan)",
    "RANKED DRAFT AI": "DERECELİ DRAFT AI",
    "AI META TIER LIST": "AI META SIRALAMASI",
    "⚔ COUNTER PICKER": "⚔ KARŞI SEÇİM",
    "PERSONAL TRAINING": "KİŞİSEL ANTRENMAN",
    "PLAYER/CLAN LOOKUP": "OYUNCU/KLAN ARAMA",
    "TOP 10 AI PICKS": "EN İYİ 10 AI SEÇİMİ",
    "⚡ Try Instant Draft Demo →": "⚡ Hemen Draft Demosunu Dene →",
    "⚔ Launch Drafting AI": "⚔ Draft AI'yı Başlat",
    "✦ Personal Training": "✦ Kişisel Antrenman",
    "📲 Get App": "📲 Uygulamayı İndir",
    "✦ AI Review": "✦ AI İnceleme",
    "🔗 Share": "🔗 Paylaş",
    "⬇ Board PNG": "⬇ Pano PNG",
    "↩ Undo": "↩ Geri Al",
    "↺ Reset": "↺ Sıfırla",
    "📋 Card": "📋 Harita Kartı",
    "👥 + Squad": "👥 + Takım",
    "⚡ Sample Pro": "⚡ Örnek Pro",
    "⚡ Try Demo": "⚡ Demo Dene",
    "⚡ Demo": "⚡ Demo",
    "👤 Player": "👤 Oyuncu",
    "🛡 Clan": "🛡 Klan",
    "⚔ 1v1 Battle": "⚔ 1v1 Kapışma",
    "👤 Player Coach": "👤 Oyuncu Koçu",
    "🛡 Clan Coach": "🛡 Klan Koçu",
    "✦ Vault AI Coach & Upgrades": "✦ Vault AI Koç & Yükseltmeler",
    "🎯 Draft Trainer": "🎯 Draft Antrenörü",
    "🧠 Vault AI Sparring Review": "🧠 Vault AI Maç Analizi",
    "🏆 Leaderboard": "🏆 Liderlik Tablosu",
    "MODE": "MOD",
    "MAP": "HARİTA",
    "FIRST PICK": "İLK SEÇİM",
    "MY POWER 11 FILTER": "SEVİYE 11 FİLTRESİ",
    "ENEMY BRAWLER": "RAKİP SAVAŞÇI",
    "MAP (OPTIONAL)": "HARİTA (İSTEĞE BAĞLI)",
    "QUICK PICK": "HIZLI SEÇİM",
    "SEARCH": "ARA",
    "Streak": "Seri",
    "Best Streak": "En İyi Seri",
    "Accuracy": "Doğruluk",
    "BLUE TEAM (ALLY)": "MAVİ TAKIM (SEN)",
    "RED TEAM (ENEMY)": "KIRMIZI TAKIM (RAKİP)",
    "TAP ANY ENEMY BRAWLER TO FIND COUNTERS": "KARŞI SEÇİMLERİNİ GÖRMEK İÇİN BİR SAVAŞÇIYA DOKUN",
    "Load Any Player or Clan Tag": "Herhangi Bir Oyuncu veya Klan Etiketi Yükle",
    "Connect Your Brawl Stars #TAG": "Brawl Stars #TAG'ini Bağla",
  };
  const TR_PLACEHOLDERS = {
    "Search #TAG...": "#TAG Ara...",
    "Enter Player Tag (e.g. #2PP)": "Oyuncu Etiketi Gir (örn. #2PP)",
    "Player 2 Tag (e.g. #800)": "2. Oyuncu Etiketi (örn. #800)",
    "Player Tag (#2PP)": "Oyuncu #TAG (#2PP)",
    "Search brawler... (press /)": "Savaşçı ara... (/ tuşu)",
    "Find brawler...": "Savaşçı bul...",
    "Filter brawler...": "Savaşçı filtrele...",
  };

  function readLangCookie() {
    try {
      const m = document.cookie.match(/(?:^|;\s*)bv_lang=(tr|en)(?:;|$)/);
      return m ? m[1] : "";
    } catch {
      return "";
    }
  }

  function getLang() {
    try {
      const stored = localStorage.getItem(LANG_STORAGE_KEY);
      if (stored === "tr" || stored === "en") return stored;
    } catch {
      // ignore
    }
    const ck = readLangCookie();
    if (ck === "tr" || ck === "en") return ck;
    return "en";
  }

  function applyLanguageToDom(lang = getLang()) {
    document.documentElement.lang = lang;
    const selectors =
      ".nav-link, .page-title, .home-cmd-title, .rec-title, .section-bar-title, .coaching-heading, .filter-label, .control-group label, .home-cta, .lookup-type-btn, .lookup-dyn-tab, .filter-pill, .btn, .team-header > span:first-child, .training-score-strip .stat-tile > span, .home-cmd-card h2";
    document.querySelectorAll(selectors).forEach((el) => {
      if (el.id === "bv-lang-en" || el.id === "bv-lang-tr") return;
      if (el.children.length > 0 && !el.classList.contains("home-cmd-title")) return;
      if (el.classList.contains("home-cmd-title")) {
        if (!el.dataset.bvEnHtml) el.dataset.bvEnHtml = el.innerHTML;
        el.innerHTML = lang === "tr" ? 'DAHA FAZLA <span class="gold-text">DERECELİ</span> MAÇ KAZAN' : el.dataset.bvEnHtml;
        return;
      }
      const cur = (el.textContent || "").trim();
      if (!el.dataset.bvEnText) {
        if (TR_EXACT[cur]) el.dataset.bvEnText = cur;
      }
      const enText = el.dataset.bvEnText;
      if (!enText) return;
      el.textContent = lang === "tr" ? (TR_EXACT[enText] || enText) : enText;
    });

    document.querySelectorAll("input[placeholder]").forEach((inp) => {
      if (!inp.dataset.bvEnPh && TR_PLACEHOLDERS[inp.placeholder]) {
        inp.dataset.bvEnPh = inp.placeholder;
      }
      if (inp.dataset.bvEnPh) {
        inp.placeholder = lang === "tr" ? TR_PLACEHOLDERS[inp.dataset.bvEnPh] : inp.dataset.bvEnPh;
      }
    });

    document.querySelectorAll("[data-bv-lang-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.bvLangBtn === lang);
    });
  }

  let _langObserver = null;
  let _langApplyTimer = null;

  function ensureLangObserver() {
    if (_langObserver || typeof MutationObserver === "undefined" || !document.body) return;
    _langObserver = new MutationObserver(() => {
      if (getLang() !== "tr") return;
      clearTimeout(_langApplyTimer);
      _langApplyTimer = setTimeout(() => applyLanguageToDom("tr"), 60);
    });
    _langObserver.observe(document.body, { childList: true, subtree: true });
  }

  function setLang(lang) {
    const clean = lang === "tr" ? "tr" : "en";
    try {
      localStorage.setItem(LANG_STORAGE_KEY, clean);
    } catch {
      // ignore
    }
    try {
      document.cookie = `bv_lang=${clean}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      // ignore
    }
    applyLanguageToDom(clean);
    if (clean === "tr") ensureLangObserver();
  }

  function renderLanguageSwitcher() {
    const footer = document.querySelector(".site-footer");
    if (!footer || document.getElementById("bv-lang-bar")) return;
    const cur = getLang();
    const wrap = document.createElement("div");
    wrap.id = "bv-lang-bar";
    wrap.className = "bv-lang-bar";
    wrap.innerHTML = `
      <span class="bv-lang-lbl">🌐</span>
      <button type="button" id="bv-lang-en" class="bv-lang-btn ${cur === "en" ? "active" : ""}" data-bv-lang-btn="en">EN</button>
      <button type="button" id="bv-lang-tr" class="bv-lang-btn ${cur === "tr" ? "active" : ""}" data-bv-lang-btn="tr">TR</button>
    `;
    footer.appendChild(wrap);
    wrap.querySelectorAll("[data-bv-lang-btn]").forEach((btn) => {
      btn.addEventListener("click", () => setLang(btn.dataset.bvLangBtn));
    });

    window.addEventListener("storage", (e) => {
      if (e.key === LANG_STORAGE_KEY) {
        const next = getLang();
        applyLanguageToDom(next);
        if (next === "tr") ensureLangObserver();
      }
    });
    window.addEventListener("pageshow", () => {
      const saved = getLang();
      if (saved === "tr") {
        applyLanguageToDom("tr");
        ensureLangObserver();
      }
    });

    if (cur === "tr") {
      applyLanguageToDom("tr");
      ensureLangObserver();
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  return {
    CLEAN_BASE_URL,
    DEMO_PRO_TAG: "#9PJC0YYJ0",
    DEMO_RIVAL_TAG: "#JQ8VYYJ98",
    sb,
    authReady,
    getAuthUser: () => currentUser,
    getAuthProfile: () => currentProfile,
    signInWithGoogle,
    signOut,
    onAuthChange,
    openUserProfileModal,
    openFriendsModal,
    renderAiAuthGate,
    apiFetch,
    fetchAiUsage,
    fetchPlayer,
    normalizeTag,
    tagForUrl,
    getSavedTag,
    setSavedTag,
    getCachedProfile,
    setCachedProfile,
    resolvePortraitUrl,
    resolveProfileIconUrl,
    resolveMapUrl,
    attachPlayerTagAutocomplete,
    triggerPwaInstall,
    renderSkeleton,
    LANE_META,
    getBrawlerLaneRole,
    getRankedDivisionStyle,
    renderRankedBadgeHtml,
    openMapStrategyModal,
    getLang,
    setLang,
    formatMode,
    esc,
  };
})();
