/* harukit. — Idea Lab (/ideas/) client behaviour
   - idea proposal form -> localStorage preview board + copyable proposal text + mailto
   - board filters, my ideas, delete, OPEN SLOT prefill
   Nothing is sent to a server automatically. */
(function () {
  "use strict";
  var KEY = "harukit:ideas";
  var board = document.getElementById("ideaBoard");
  if (!board) return;
  var form = document.getElementById("ideaForm");
  var titleEl = document.getElementById("ideaTitle");
  var catEl = document.getElementById("ideaCat");
  var descEl = document.getElementById("ideaDesc");
  var handleEl = document.getElementById("ideaHandle");
  var countEl = document.getElementById("ideaCount");
  var hintEl = document.getElementById("ideaHint");
  var outBox = document.getElementById("ideaOut");
  var proposalEl = document.getElementById("ideaProposal");
  var copyBtn = document.getElementById("copyProposal");
  var copyHint = document.getElementById("copyHint");
  var mailBtn = document.getElementById("mailProposal");
  var emptyEl = document.getElementById("ideaEmpty");
  var chips = Array.prototype.slice.call(document.querySelectorAll(".il-chip"));
  var filter = "all";

  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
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
    a.setAttribute("data-id", item.id);
    a.innerHTML =
      '<header class="idea-card__top"><span class="idea-card__tag">내 제안</span><span class="idea-card__cat">' + esc(item.cat) + '</span></header>' +
      '<h3 class="idea-card__title">' + esc(item.title) + '</h3>' +
      '<p class="idea-card__desc">' + esc(item.desc) + '</p>' +
      '<footer class="idea-card__foot"><span class="idea-card__credit idea-card__credit--idea"><b>아이디어</b> ' + esc(item.handle || "익명") + '</span>' +
      '<span class="idea-card__status">접수 완료 · 검토 대기</span>' +
      '<button class="idea-card__del" type="button" data-del="' + esc(item.id) + '" aria-label="내 제안 삭제">삭제</button></footer>';
    return a;
  }
  function applyFilter() {
    var shown = 0;
    Array.prototype.slice.call(board.querySelectorAll(".idea-card")).forEach(function (c) {
      var k = c.getAttribute("data-kind");
      var show = filter === "all" || k === filter;
      c.classList.toggle("is-hidden", !show);
      if (show) shown++;
    });
    if (emptyEl) emptyEl.hidden = shown !== 0;
  }
  function updateCounts() {
    var counts = { all: 0, slot: 0, adopted: 0, mine: 0 };
    Array.prototype.slice.call(board.querySelectorAll(".idea-card")).forEach(function (c) {
      var k = c.getAttribute("data-kind");
      counts.all++;
      if (counts[k] !== undefined) counts[k]++;
    });
    Array.prototype.slice.call(document.querySelectorAll("[data-count]")).forEach(function (n) {
      n.textContent = counts[n.getAttribute("data-count")] || 0;
    });
  }
  function renderMine() {
    Array.prototype.slice.call(board.querySelectorAll('.idea-card[data-kind="mine"]')).forEach(function (n) { n.remove(); });
    load().forEach(function (item) { board.insertBefore(mineCard(item), board.firstChild); });
    applyFilter();
    updateCounts();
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

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      setFilter(chip.getAttribute("data-filter") || "all");
    });
  });

  function showProposal(item) {
    var text = buildProposal(item);
    proposalEl.value = text;
    outBox.hidden = false;
    if (mailBtn) {
      mailBtn.setAttribute("href", "mailto:hello@harukit.kr?subject=" + encodeURIComponent("[하루킷 아이디어 제안] " + item.title) + "&body=" + encodeURIComponent(text));
    }
    try { outBox.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
  }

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
      var list = load();
      list.unshift(item);
      save(list);
      handleEl.value = handle;
      if (filter !== "all" && filter !== "mine") setFilter("all"); else applyFilter();
      renderMine();
      showProposal(item);
      hintEl.textContent = "미리보기 보드에 올렸어요. 제안서를 복사하거나 메일로 보내 주세요.";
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
    var del = ev.target.closest ? ev.target.closest("[data-del]") : null;
    if (del) {
      var id = del.getAttribute("data-del");
      save(load().filter(function (x) { return x.id !== id; }));
      renderMine();
      if (hintEl) hintEl.textContent = "내 제안을 삭제했어요.";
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

  renderMine();
})();
