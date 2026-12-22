/* harukit. — Idea Lab (/ideas/) client behaviour
   - 실시간 보드: Supabase idea_posts (REST + Realtime) · 추천(👍) idea_votes + RPC harukit_cast_vote
   - 1분 아이디어 제안 폼 → idea_posts insert → 보드에 즉시 반영 (+ 제안서 텍스트 복사·메일)
   - 오프라인/미연결: 기존처럼 localStorage(harukit:ideas)에만 임시 저장
   - 정렬(최신순/인기순) · 상태 배지(open/adopted/live) · 필터(전체/OPEN SLOT/실시간 제안/채택 완료/내 제안) */
(function () {
  "use strict";

  var KEY = "harukit:ideas";            // 오프라인/임시 저장 제안
  var MINE_KEY = "harukit:ideas:mine";  // 내가 실시간 보드에 올린 글 id 목록
  var VOTER_KEY = "harukit:voter_key";  // 기기별 익명 투표 키
  var LIVE = window.HarukitLive || null;
  var CFG = window.HARUKIT_SYNC_CONFIG || {};
  var liveReady = !!(LIVE && CFG.url && CFG.anonKey && typeof LIVE.rest === "function");

  var board = document.getElementById("ideaBoard");
  if (!board) return;

  var form = document.getElementById("ideaForm");
  var titleEl = document.getElementById("ideaTitle");
  var catEl = document.getElementById("ideaCat");
  var descEl = document.getElementById("ideaDesc");
  var handleEl = document.getElementById("ideaHandle");
  var countEl = document.getElementById("ideaCount");
  var hintEl = document.getElementById("ideaHint");
  var submitBtn = document.getElementById("ideaSubmit");
  var outBox = document.getElementById("ideaOut");
  var outTitle = document.getElementById("ideaOutTitle");
  var proposalEl = document.getElementById("ideaProposal");
  var copyBtn = document.getElementById("copyProposal");
  var copyHint = document.getElementById("copyHint");
  var mailBtn = document.getElementById("mailProposal");
  var emptyEl = document.getElementById("ideaEmpty");
  var liveEl = document.getElementById("ideaLive");
  var liveTextEl = document.getElementById("ideaLiveText");
  var chips = Array.prototype.slice.call(document.querySelectorAll(".il-chip"));
  var sortBtns = Array.prototype.slice.call(document.querySelectorAll(".il-sort__btn[data-sort]"));

  var filter = "all";
  var sort = "new";
  var posts = [];        // DB idea_posts rows
  var voted = {};        // String(id) -> true
  var myIds = [];
  var rt = null, chPosts = null;
  var lastPostsAt = 0, renderTimer = null, pollTimer = null;
  var STATUS_META = {
    open: { tag: "OPEN", label: "모집 중", cls: "open" },
    adopted: { tag: "ADOPTED", label: "채택", cls: "adopted" },
    live: { tag: "LIVE", label: "출시", cls: "live" }
  };

  function enc(v) { return encodeURIComponent(String(v == null ? "" : v)); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
  }
  function loadMyIds() {
    try {
      var a = JSON.parse(localStorage.getItem(MINE_KEY) || "[]");
      return Array.isArray(a) ? a.map(Number).filter(function (n) { return isFinite(n) && n > 0; }) : [];
    } catch (e) { return []; }
  }
  function saveMyIds() {
    try { localStorage.setItem(MINE_KEY, JSON.stringify(myIds)); } catch (e) {}
  }
  function randStr(n) {
    var out = "", chars = "abcdefghijkmnpqrstuvwxyz23456789", buf = new Uint8Array(n), i;
    try {
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(buf);
      else for (i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256);
    } catch (e) { for (i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256); }
    for (i = 0; i < n; i++) out += chars.charAt(buf[i] % chars.length);
    return out;
  }
  function getVoterKey() {
    var v = "";
    try { v = localStorage.getItem(VOTER_KEY) || ""; } catch (e) {}
    if (!v || v.length < 3) {
      v = "vk-" + randStr(16);
      try { localStorage.setItem(VOTER_KEY, v); } catch (e) {}
    }
    return v;
  }
  function normalizeHandle(v) {
    v = String(v || "").trim().replace(/\s+/g, "");
    if (!v) return "";
    if (v.charAt(0) !== "@") v = "@" + v;
    return v.slice(0, 30);
  }
  function buildProposal(item) {
    var who = item.handle || "익명";
    return [
      "[하루킷 아이디어 Lab 제안서]",
      "",
      "제목: " + item.title,
      "카테고리: " + item.cat,
      "한 줄 설명: " + item.desc,
      "제안자 피클 ID: " + who,
      "",
      "—",
      "이 아이디어가 채택되면 도구 카드와 상세 페이지에 ‘아이디어 제공: " + (item.handle || "@피클이름") + "’이 영구 표기됩니다.",
      "수익화 포인트 제도는 현재 준비 중이며, 확정된 현금 지급·수익 보장·투자 상품이 아닙니다.",
      "문의·전달: hello@harukit.kr · https://harukit.kr/ideas/"
    ].join("\n");
  }
  function mineCard(item) {
    var a = document.createElement("article");
    a.className = "idea-card idea-card--mine";
    a.setAttribute("data-kind", "mine");
    a.setAttribute("data-dynamic", "1");
    a.setAttribute("data-id", item.id);
    a.innerHTML =
      '<header class="idea-card__top"><span class="idea-card__tag">내 제안</span><span class="idea-card__cat">' + esc(item.cat) + '</span></header>' +
      '<h3 class="idea-card__title">' + esc(item.title) + '</h3>' +
      '<p class="idea-card__desc">' + esc(item.desc) + '</p>' +
      '<footer class="idea-card__foot"><span class="idea-card__credit idea-card__credit--idea"><b>아이디어</b> ' + esc(item.handle || "익명") + '</span>' +
      '<span class="idea-card__status">임시 저장 · 오프라인</span>' +
      '<button class="idea-card__del" type="button" data-del="' + esc(item.id) + '" aria-label="내 제안 삭제">삭제</button></footer>';
    return a;
  }
  function postCard(item) {
    var st = String(item.status || "open");
    if (!STATUS_META[st]) st = "open";
    var meta = STATUS_META[st];
    var mine = myIds.indexOf(Number(item.id)) !== -1;
    var isVoted = !!voted[String(item.id)];
    var handle = item.pickle_handle ? String(item.pickle_handle) : "익명";
    var votes = Number(item.votes) || 0;
    var a = document.createElement("article");
    a.className = "idea-card idea-card--post" + (mine ? " is-mine" : "");
    a.setAttribute("data-kind", st);
    a.setAttribute("data-dynamic", "1");
    a.setAttribute("data-id", String(item.id));
    a.setAttribute("data-status", st);
    if (mine) a.setAttribute("data-mine", "1");
    a.innerHTML =
      '<header class="idea-card__top">' +
        '<span class="idea-card__tag idea-card__tag--' + meta.cls + '">' + (st === "open" ? "실시간 제안" : meta.tag) + '</span>' +
        '<span class="idea-card__cat">' + esc(item.category || "기타") + '</span>' +
      '</header>' +
      '<h3 class="idea-card__title">' + esc(item.title) + '</h3>' +
      '<p class="idea-card__desc">' + esc(item.description || "") + '</p>' +
      '<footer class="idea-card__foot">' +
        '<span class="idea-card__credit' + (mine ? ' idea-card__credit--idea' : '') + '"><b>' + (mine ? "내 제안" : "아이디어") + '</b> ' + esc(handle) + '</span>' +
        '<span class="idea-card__status idea-card__status--' + meta.cls + '">' + meta.tag + ' · ' + meta.label + '</span>' +
        '<button class="idea-vote' + (isVoted ? " is-on" : "") + '" type="button" data-vote="' + esc(item.id) + '" aria-pressed="' + (isVoted ? "true" : "false") + '" aria-label="추천 ' + votes + '표">' +
          '<span class="idea-vote__ico" aria-hidden="true">👍</span><b class="idea-vote__n">' + votes + '</b>' +
        '</button>' +
      '</footer>';
    return a;
  }
  function sortedPosts() {
    var list = posts.slice();
    if (sort === "votes") {
      list.sort(function (a, b) {
        var d = (Number(b.votes) || 0) - (Number(a.votes) || 0);
        if (d) return d;
        return new Date(b.created_at || 0) - new Date(a.created_at || 0);
      });
    } else {
      list.sort(function (a, b) {
        var d = new Date(b.created_at || 0) - new Date(a.created_at || 0);
        if (d) return d;
        return Number(b.id || 0) - Number(a.id || 0);
      });
    }
    return list;
  }
  function matchesFilter(card, f) {
    var k = card.getAttribute("data-kind");
    if (f === "all") return true;
    if (f === "adopted") return k === "adopted" || k === "live";
    if (f === "mine") return k === "mine" || card.getAttribute("data-mine") === "1";
    return k === f;
  }
  function applyFilter() {
    var shown = 0;
    Array.prototype.slice.call(board.querySelectorAll(".idea-card")).forEach(function (c) {
      var show = matchesFilter(c, filter);
      c.classList.toggle("is-hidden", !show);
      if (show) shown++;
    });
    if (emptyEl) emptyEl.hidden = shown !== 0;
  }
  function updateCounts() {
    var counts = { all: 0, slot: 0, open: 0, adopted: 0, mine: 0 };
    Array.prototype.slice.call(board.querySelectorAll(".idea-card")).forEach(function (c) {
      var k = c.getAttribute("data-kind");
      counts.all++;
      if (k === "open") counts.open++;
      if (k === "slot") counts.slot++;
      if (k === "adopted" || k === "live") counts.adopted++;
      if (k === "mine" || c.getAttribute("data-mine") === "1") counts.mine++;
    });
    Array.prototype.slice.call(document.querySelectorAll("[data-count]")).forEach(function (n) {
      n.textContent = counts[n.getAttribute("data-count")] || 0;
    });
  }
  function renderDynamic() {
    Array.prototype.slice.call(board.querySelectorAll('.idea-card[data-dynamic="1"]')).forEach(function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    var frag = document.createDocumentFragment();
    load().forEach(function (item) { frag.appendChild(mineCard(item)); });
    sortedPosts().forEach(function (p) { frag.appendChild(postCard(p)); });
    board.insertBefore(frag, board.firstChild);
    applyFilter();
    updateCounts();
  }
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () { renderTimer = null; renderDynamic(); }, 60);
  }
  function setFilter(next) {
    filter = next;
    chips.forEach(function (x) {
      var on = x.getAttribute("data-filter") === next;
      x.classList.toggle("is-active", on);
      x.setAttribute("aria-selected", on ? "true" : "false");
    });
    applyFilter();
  }
  function setLiveStatus(state) {
    if (liveEl) liveEl.setAttribute("data-state", state);
    if (!liveTextEl) return;
    if (state === "live") liveTextEl.textContent = "실시간 연결됨 · 새 제안·투표가 바로 반영돼요";
    else if (state === "error") liveTextEl.textContent = "연결이 불안정해요 — 다시 불러오는 중";
    else if (state === "offline") liveTextEl.textContent = "오프라인 미리보기 — 새 제안은 이 브라우저에만 임시 저장돼요";
    else liveTextEl.textContent = "실시간 보드 연결 중…";
  }

  /* ── server sync ── */
  function fetchPosts() {
    if (!liveReady) { setLiveStatus("offline"); renderDynamic(); return Promise.resolve(); }
    return LIVE.rest("GET", "/rest/v1/idea_posts?select=id,title,description,category,pickle_handle,votes,status,created_at,updated_at&order=created_at.desc&limit=100")
      .then(function (rows) {
        posts = Array.isArray(rows) ? rows : [];
        lastPostsAt = Date.now();
        setLiveStatus("live");
        renderDynamic();
      }, function () {
        setLiveStatus("error");
      });
  }
  function fetchVoted() {
    if (!liveReady) return;
    var vk = getVoterKey();
    LIVE.rest("GET", "/rest/v1/idea_votes?select=idea_id&voter_key=eq." + enc(vk)).then(function (rows) {
      voted = {};
      (Array.isArray(rows) ? rows : []).forEach(function (r) { voted[String(r.idea_id)] = true; });
      renderDynamic();
    }, function () {});
  }
  function onPostEvent(type, rec, old) {
    if (type === "INSERT" && rec) {
      var id = Number(rec.id), found = false;
      for (var i = 0; i < posts.length; i++) if (Number(posts[i].id) === id) { posts[i] = rec; found = true; break; }
      if (!found) posts.unshift(rec);
      lastPostsAt = Date.now();
      setLiveStatus("live");
      scheduleRender();
    } else if (type === "UPDATE" && rec) {
      var id2 = Number(rec.id), hit = false;
      for (var j = 0; j < posts.length; j++) {
        if (Number(posts[j].id) === id2) {
          posts[j] = Object.assign({}, posts[j], rec);
          hit = true;
          break;
        }
      }
      if (!hit) posts.unshift(rec);
      lastPostsAt = Date.now();
      scheduleRender();
    } else if (type === "DELETE") {
      var id3 = Number((old && old.id) || (rec && rec.id));
      posts = posts.filter(function (p) { return Number(p.id) !== id3; });
      scheduleRender();
    }
  }
  function subscribeLive() {
    if (!LIVE || typeof LIVE.realtime !== "function") return;
    try {
      rt = LIVE.realtime({ onStatus: function () {} });
      chPosts = rt.channel({
        topic: "ideas-posts",
        table: "idea_posts",
        onData: function (type, rec, old) { onPostEvent(type, rec, old); },
        onJoin: function (ok) { if (ok) { fetchPosts(); fetchVoted(); } }
      });
    } catch (e) { rt = null; chPosts = null; }
  }
  function startPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (!liveReady) return;
      var joined = !!(chPosts && rt && rt.isJoined(chPosts));
      if (!joined && Date.now() - lastPostsAt > 6000) fetchPosts();
    }, 3000);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden || !liveReady) return;
      var joined = !!(chPosts && rt && rt.isJoined(chPosts));
      if (!joined) fetchPosts();
    });
  }

  /* ── actions ── */
  function showProposal(item, isLive) {
    var text = buildProposal(item);
    proposalEl.value = text;
    outBox.hidden = false;
    if (outTitle) outTitle.textContent = isLive
      ? "실시간 보드에 올라갔어요 — 제안서를 복사·메일로 보낼 수도 있어요."
      : "제안서가 만들어졌어요 — 피클 채팅이나 메일로 보내 주세요.";
    if (mailBtn) {
      mailBtn.setAttribute("href", "mailto:hello@harukit.kr?subject=" + encodeURIComponent("[하루킷 아이디어 제안] " + item.title) + "&body=" + encodeURIComponent(text));
    }
    try { outBox.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
  }
  function toggleVote(btn) {
    if (!liveReady) {
      if (hintEl) hintEl.textContent = "지금은 오프라인이라 투표할 수 없어요. 연결되면 다시 시도해 주세요.";
      return;
    }
    if (btn.disabled) return;
    var id = btn.getAttribute("data-vote");
    var vk = getVoterKey();
    var wasOn = !!voted[String(id)];
    btn.disabled = true;
    btn.classList.add("is-busy");
    LIVE.rpc("harukit_cast_vote", { p_idea_id: Number(id), p_voter_key: vk }).then(function (count) {
      btn.disabled = false;
      btn.classList.remove("is-busy");
      if (wasOn) delete voted[String(id)]; else voted[String(id)] = true;
      var n = Number(count);
      for (var i = 0; i < posts.length; i++) {
        if (Number(posts[i].id) === Number(id) && isFinite(n)) posts[i].votes = n;
      }
      renderDynamic();
      if (hintEl) hintEl.textContent = wasOn ? "추천을 취소했어요." : "추천했어요 👍 (+1표)";
    }, function () {
      btn.disabled = false;
      btn.classList.remove("is-busy");
      if (hintEl) hintEl.textContent = "투표에 실패했어요. 잠시 후 다시 시도해 주세요.";
    });
  }

  /* ── events ── */
  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      setFilter(chip.getAttribute("data-filter") || "all");
    });
  });
  sortBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      sort = btn.getAttribute("data-sort") === "votes" ? "votes" : "new";
      sortBtns.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      renderDynamic();
    });
  });

  if (descEl && countEl) {
    descEl.addEventListener("input", function () { countEl.textContent = String(descEl.value.length); });
  }
  if (handleEl) {
    handleEl.addEventListener("blur", function () {
      var h = normalizeHandle(handleEl.value);
      if (h) handleEl.value = h;
    });
  }

  if (form) {
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var title = titleEl.value.trim();
      var cat = catEl.value;
      var desc = descEl.value.trim();
      var handle = normalizeHandle(handleEl.value);
      if (!title) { hintEl.textContent = "아이디어 제목을 적어 주세요."; titleEl.focus(); return; }
      if (!cat) { hintEl.textContent = "카테고리를 골라 주세요."; catEl.focus(); return; }
      if (!desc) { hintEl.textContent = "한 줄 설명을 적어 주세요."; descEl.focus(); return; }
      var item = {
        id: "idea-" + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
        title: title, cat: cat, desc: desc, handle: handle, ts: Date.now()
      };
      handleEl.value = handle;

      function finishLocalOnly(msg) {
        if (submitBtn) submitBtn.disabled = false;
        var list = load();
        list.unshift(item);
        save(list);
        if (filter !== "all" && filter !== "mine") setFilter("all"); else applyFilter();
        renderDynamic();
        showProposal(item, false);
        hintEl.textContent = msg || "서버 연결이 안 돼서 이 브라우저에만 임시로 저장했어요. 연결되면 다시 올려 주세요.";
      }

      if (!liveReady) {
        finishLocalOnly("오프라인 미리보기 보드에 올렸어요. 제안서를 복사하거나 메일로 보내 주세요.");
        return;
      }
      if (submitBtn) submitBtn.disabled = true;
      hintEl.textContent = "실시간 보드에 올리는 중…";
      var row = {
        title: title,
        description: desc,
        category: cat,
        pickle_handle: handle || null,
        status: "open",
        votes: 0
      };
      LIVE.rest("POST", "/rest/v1/idea_posts", [row], "return=representation").then(function (rows) {
        if (submitBtn) submitBtn.disabled = false;
        var saved = rows && rows[0];
        if (!saved || saved.id == null) { finishLocalOnly(); return; }
        var id = Number(saved.id);
        if (myIds.indexOf(id) === -1) { myIds.push(id); saveMyIds(); }
        var exists = false;
        for (var i = 0; i < posts.length; i++) {
          if (Number(posts[i].id) === id) { posts[i] = saved; exists = true; break; }
        }
        if (!exists) posts.unshift(saved);
        if (filter !== "all" && filter !== "open") setFilter("all");
        renderDynamic();
        showProposal(item, true);
        hintEl.textContent = "실시간 보드에 올렸어요! 👍 추천을 받거나 아래 제안서를 복사·메일로 보낼 수 있어요.";
      }, function () {
        fetchPosts();
        finishLocalOnly();
      });
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      var done = function (ok) {
        copyHint.textContent = ok
          ? "제안서를 복사했어요. 피클 채팅이나 메일로 붙여넣어 보내 주세요."
          : "복사에 실패했어요. 직접 선택해 복사해 주세요.";
      };
      if (window.harukitCopy) { window.harukitCopy(proposalEl.value).then(done); return; }
      try { proposalEl.select(); done(document.execCommand("copy")); } catch (e) { done(false); }
    });
  }

  board.addEventListener("click", function (ev) {
    var vote = ev.target.closest ? ev.target.closest("[data-vote]") : null;
    if (vote) { toggleVote(vote); return; }
    var del = ev.target.closest ? ev.target.closest("[data-del]") : null;
    if (del) {
      var id = del.getAttribute("data-del");
      save(load().filter(function (x) { return x.id !== id; }));
      renderDynamic();
      if (hintEl) hintEl.textContent = "임시 저장한 제안을 삭제했어요.";
      return;
    }
    var pre = ev.target.closest ? ev.target.closest("[data-prefill]") : null;
    if (pre) {
      if (catEl) catEl.value = pre.getAttribute("data-prefill") || "";
      if (titleEl) {
        var t = pre.getAttribute("data-prefill-title") || "";
        if (t) titleEl.placeholder = "예) " + t;
        titleEl.focus();
      }
      if (hintEl) hintEl.textContent = "이 주제로 제안을 시작해요. 제목을 내 말로 적어 주세요.";
      try { document.getElementById("propose").scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
    }
  });

  /* landing pages link here as /ideas/?from=<slug> — pre-select the game category */
  try {
    var from = new URLSearchParams(location.search).get("from");
    if (from) {
      var gameSlugs = ["pickle-arena", "war-hero", "omok", "janggi", "chess", "racing"];
      if (gameSlugs.indexOf(from) !== -1 && catEl) catEl.value = "게임·대전";
      if (hintEl) hintEl.textContent = "‘" + from + "’ 아이디어를 함께 다듬어 제안해 주세요. 아래 폼에 적으면 돼요.";
    }
  } catch (e) {}

  /* ── init ── */
  myIds = loadMyIds();
  getVoterKey();
  renderDynamic();
  if (!liveReady) {
    setLiveStatus("offline");
  } else {
    setLiveStatus("connecting");
    subscribeLive();
    fetchPosts().then(fetchVoted);
    fetchVoted();
    startPoll();
  }
})();
