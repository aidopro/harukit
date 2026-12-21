/* subscription-radar — local-first subscription dashboard */
(function () {
  "use strict";
  var KEY = "harukit:subs:v1";
  var CATS = [
    { id: "ott", label: "OTT", color: "var(--r-mint)" },
    { id: "ai", label: "AI·툴", color: "var(--r-cyan)" },
    { id: "shop", label: "쇼핑·음악", color: "var(--r-yellow)" },
    { id: "etc", label: "기타", color: "var(--r-violet)" }
  ];
  var CAT = {};
  CATS.forEach(function (c) { CAT[c.id] = c; });
  var STATUS = { keep: "유지", review: "해지 검토", done: "해지 완료" };
  var NEXT = { keep: "review", review: "done", done: "keep" };
  var MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  var SAMPLE = [
    { id: "sample-1", name: "넷플릭스 스탠다드", amount: 13500, day: 5, cat: "ott", status: "keep", memo: "가족 4명 공유" },
    { id: "sample-2", name: "유튜브 프리미엄", amount: 14900, day: 12, cat: "ott", status: "keep", memo: "" },
    { id: "sample-3", name: "챗GPT Plus", amount: 29000, day: 17, cat: "ai", status: "keep", memo: "월 $20" },
    { id: "sample-4", name: "쿠팡 와우 멤버십", amount: 7890, day: 24, cat: "shop", status: "review", memo: "이번 달 로켓배송 2회" },
    { id: "sample-5", name: "애플 뮤직", amount: 8900, day: 28, cat: "shop", status: "keep", memo: "" },
    { id: "sample-6", name: "밀리의 서재", amount: 9900, day: 2, cat: "etc", status: "review", memo: "3개월째 안 읽음" }
  ];

  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString("ko-KR"); }
  function won(n) { return "₩" + fmt(n); }
  function sum(n) { var t = 0; for (var i = 0; i < n.length; i++) t += Number(n[i]) || 0; return t; }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }

  var now = new Date();
  var Y = now.getFullYear();
  var M = now.getMonth();
  var TODAY = now.getDate();
  var daysInMonth = new Date(Y, M + 1, 0).getDate();

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw === null) {
        var seed = clone(SAMPLE);
        try { localStorage.setItem(KEY, JSON.stringify(seed)); } catch (e) {}
        return seed;
      }
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.map(function (it) {
        return {
          id: String(it.id || ("s" + Math.random().toString(36).slice(2, 8))),
          name: String(it.name || "이름 없음"),
          amount: Math.max(0, Number(it.amount) || 0),
          day: Math.min(31, Math.max(1, Math.round(Number(it.day) || 1))),
          cat: CAT[it.cat] ? it.cat : "etc",
          status: STATUS[it.status] ? it.status : "keep",
          memo: String(it.memo || "")
        };
      });
    } catch (e) { return clone(SAMPLE); }
  }

  var items = load();
  var state = { filter: "all" };
  var editingId = null;
  var savedTimer = null;

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (e) {}
    flashSaved();
  }
  function flashSaved() {
    var el = $("#savedState");
    if (!el) return;
    el.textContent = "저장됨 ✓";
    el.classList.add("flash");
    clearTimeout(savedTimer);
    savedTimer = setTimeout(function () { el.textContent = "자동 저장됨"; el.classList.remove("flash"); }, 1600);
  }

  function activeItems() { return items.filter(function (i) { return i.status !== "done"; }); }

  function updateKpis() {
    var active = activeItems();
    var monthly = sum(active.map(function (i) { return i.amount; }));
    var reviewSum = sum(items.filter(function (i) { return i.status === "review"; }).map(function (i) { return i.amount; }));
    var keepN = items.filter(function (i) { return i.status === "keep"; }).length;
    var reviewN = items.filter(function (i) { return i.status === "review"; }).length;
    $("#kpiMonthly").textContent = won(monthly);
    $("#kpiAnnual").textContent = won(monthly * 12);
    $("#kpiSaveMonthly").textContent = won(reviewSum);
    $("#kpiSaveAnnual").textContent = won(reviewSum * 12);
    $("#kpiKeep").textContent = String(keepN);
    $("#kpiReview").textContent = String(reviewN);
    $("#kpiCount").textContent = "구독 " + active.length + "개";
    return { monthly: monthly, reviewSum: reviewSum, reviewN: reviewN, active: active };
  }

  function renderDonut(t) {
    var C = 2 * Math.PI * 62;
    var svg = "";
    svg += '<circle cx="90" cy="90" r="62" fill="none" stroke="var(--r-line)" stroke-width="22"/>';
    var acc = 0, top = null;
    CATS.forEach(function (c) {
      var v = sum(t.active.filter(function (i) { return i.cat === c.id; }).map(function (i) { return i.amount; }));
      if (t.monthly > 0 && v > 0) {
        var len = v / t.monthly * C;
        var draw = Math.max(len - 3, 1);
        svg += '<circle cx="90" cy="90" r="62" fill="none" stroke="' + c.color + '" stroke-width="22" stroke-dasharray="' +
          draw.toFixed(2) + " " + (C - draw).toFixed(2) + '" stroke-dashoffset="' + (-acc).toFixed(2) + '" transform="rotate(-90 90 90)"/>';
        acc += len;
      }
      if (!top || v > top.v) top = { c: c, v: v };
    });
    $("#donutSvg").innerHTML = svg;
    $("#donutTotal").textContent = won(t.monthly);
    $("#donutTop").textContent = (t.monthly > 0 && top && top.v > 0)
      ? top.c.label + " " + Math.round(top.v / t.monthly * 100) + "%" : "구독 없음";

    var legend = "";
    CATS.forEach(function (c) {
      var v = sum(t.active.filter(function (i) { return i.cat === c.id; }).map(function (i) { return i.amount; }));
      var pct = t.monthly > 0 ? Math.round(v / t.monthly * 100) : 0;
      legend += '<li><i style="background:' + c.color + '"></i><span>' + c.label + "</span><b>" + won(v) + "</b><small>" + pct + "%</small></li>";
    });
    $("#donutLegend").innerHTML = legend;

    var topSubs = t.active.slice().sort(function (a, b) { return b.amount - a.amount; }).slice(0, 3);
    var maxAmt = topSubs.length ? topSubs[0].amount : 0;
    $("#topSubs").innerHTML = topSubs.length ? topSubs.map(function (it) {
      var c = CAT[it.cat] || CAT.etc;
      var w = maxAmt > 0 ? Math.round(it.amount / maxAmt * 100) : 0;
      return '<li><span>' + esc(it.name) + '</span><b>' + won(it.amount) + '</b><div class="tbar"><i style="width:' + w + '%;--bc:' + c.color + '"></i></div></li>';
    }).join("") : '<li><span>구독을 추가하면 여기에 보여요.</span></li>';
  }

  function renderGauge(t) {
    var pct = t.monthly > 0 ? Math.round(t.reviewSum / t.monthly * 100) : 0;
    $("#gaugePct").textContent = pct + "%";
    var arc = $("#gaugeArc");
    var L = 245;
    try { L = arc.getTotalLength() || 245; } catch (e) {}
    arc.style.strokeDasharray = (L * pct / 100).toFixed(1) + " " + L.toFixed(1);
    var hint = $("#gaugeHint");
    if (t.reviewN > 0) {
      hint.innerHTML = "해지 검토 " + t.reviewN + "건을 정리하면 연 <b>" + won(t.reviewSum * 12) + "</b>을 아낄 수 있어요.";
    } else if (t.active.length > 0) {
      hint.innerHTML = "해지 검토로 표시한 구독이 없어요. 안 쓰는 구독을 ‘해지 검토’로 바꿔 보세요.";
    } else {
      hint.innerHTML = "구독을 추가하면 절약 가능액을 계산해 드려요.";
    }
    var goal = 30000;
    var progress = Math.min(100, Math.round(t.reviewSum / goal * 100));
    var bar = $("#gaugeTarget").querySelector("i");
    bar.style.setProperty("--tw", progress + "%");
    $("#gaugeTargetTxt").textContent = progress + "%";
    var by = function (st) { return items.filter(function (i) { return i.status === st; }); };
    var ks = by("keep"), rs = by("review"), ds = by("done");
    $("#gaugeStats").innerHTML =
      '<li><i style="--sc:var(--r-mint)"></i>유지 ' + ks.length + '건<b>' + won(sum(ks.map(function (i) { return i.amount; }))) + '</b></li>' +
      '<li><i style="--sc:var(--r-amber)"></i>해지 검토 ' + rs.length + '건<b>' + won(sum(rs.map(function (i) { return i.amount; }))) + '</b></li>' +
      '<li><i style="--sc:var(--r-ink3)"></i>해지 완료 ' + ds.length + '건<b>' + won(sum(ds.map(function (i) { return i.amount; }))) + '</b></li>';
  }

  function renderCalendar(t) {
    var first = new Date(Y, M, 1).getDay();
    var byDay = {};
    t.active.forEach(function (i) {
      var d = Math.min(i.day, daysInMonth);
      (byDay[d] = byDay[d] || []).push(i);
    });
    var dows = ["일", "월", "화", "수", "목", "금", "토"];
    var html = "";
    dows.forEach(function (d) { html += '<span class="r-cal__dow">' + d + "</span>"; });
    for (var b = 0; b < first; b++) html += '<span class="r-cal__cell blank"></span>';
    for (var d = 1; d <= daysInMonth; d++) {
      var list = byDay[d] || [];
      var cls = "r-cal__cell";
      if (list.length) cls += " has";
      if (list.some(function (i) { return i.status === "review"; })) cls += " warn";
      if (d === TODAY) cls += " today";
      var title = list.length
        ? d + "일: " + list.map(function (i) { return i.name + " " + won(i.amount); }).join(", ")
        : d + "일";
      html += '<span class="' + cls + '" title="' + esc(title) + '">' + d + "</span>";
    }
    $("#calStrip").innerHTML = html;

    var t0 = new Date(Y, M, TODAY).getTime();
    var up = t.active.map(function (i) {
      var d = Math.min(i.day, daysInMonth);
      var dt = new Date(Y, M, d);
      if (d < TODAY) dt = new Date(Y, M + 1, Math.min(i.day, new Date(Y, M + 2, 0).getDate()));
      var diff = Math.round((new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime() - t0) / 86400000);
      return { item: i, diff: diff, dt: dt };
    }).sort(function (a, b) { return a.diff - b.diff; }).slice(0, 3);

    var upHtml = "";
    if (!up.length) {
      upHtml = '<li>예정된 결제가 없어요.</li>';
    } else {
      up.forEach(function (u) {
        var dstr = pad2(u.dt.getMonth() + 1) + "/" + pad2(u.dt.getDate());
        var dlabel = u.diff <= 0 ? "오늘" : "D-" + u.diff;
        upHtml += '<li><i class="daypill">' + dstr + "</i><span>" + esc(u.item.name) + "</span><b>" + won(u.item.amount) + "</b><em>" + dlabel + "</em></li>";
      });
    }
    $("#upcomingList").innerHTML = upHtml;
  }

  function rowHtml(it) {
    var c = CAT[it.cat] || CAT.etc;
    var initial = esc(it.name.trim().charAt(0) || "?");
    var memo = it.memo ? '<span class="r-svc-memo">' + esc(it.memo) + "</span>" : "";
    return '<div class="r-tr" role="row" data-id="' + esc(it.id) + '">' +
      '<div class="r-td--svc"><span class="r-svc-ic" style="--ic:' + c.color + '">' + initial + "</span>" +
        '<div style="min-width:0"><span class="r-svc-name">' + esc(it.name) + "</span>" + memo + "</div></div>" +
      '<div class="r-td--meta"><span class="r-tag" style="--tc:' + c.color + '">' + c.label + "</span>" +
        '<span class="r-daytxt">매월 ' + it.day + "일</span></div>" +
      '<div class="r-td--amt">' + won(it.amount) + "</div>" +
      '<div class="r-td--st"><button type="button" class="r-st r-st--' + it.status + '" data-act="cycle" title="클릭해서 상태 바꾸기" aria-label="' + esc(it.name) + " 상태 변경 (현재 " + STATUS[it.status] + ')"><i></i>' + STATUS[it.status] + "</button></div>" +
      '<div class="r-td--act">' +
        '<button type="button" class="r-act" data-act="edit" aria-label="수정" title="수정">✎</button>' +
        '<button type="button" class="r-act danger" data-act="del" aria-label="삭제" title="삭제">✕</button>' +
      "</div></div>";
  }

  function renderList() {
    var list = items.filter(function (i) { return state.filter === "all" || i.status === state.filter; });
    $("#subList").innerHTML = list.map(rowHtml).join("");
    $("#listCount").textContent = String(list.length);
    var empty = $("#emptyState");
    var head = $(".r-tr--head");
    if (items.length === 0) {
      empty.hidden = false;
      empty.innerHTML = "아직 구독이 없어요. <b>+ 구독 추가</b>로 첫 번째 구독을 넣어 보세요.";
      if (head) head.style.display = "none";
    } else if (list.length === 0) {
      empty.hidden = false;
      empty.innerHTML = "이 상태의 구독이 없어요. 다른 필터를 눌러 보세요.";
      if (head) head.style.display = "none";
    } else {
      empty.hidden = true;
      if (head) head.style.display = "";
    }
  }

  function renderAll() {
    var t = updateKpis();
    renderDonut(t);
    renderGauge(t);
    renderCalendar(t);
    renderList();
  }

  /* ── dialog ─────────────────────────────────────────── */
  var dlg = $("#subDialog");
  function openDialog(item) {
    editingId = item ? item.id : null;
    $("#subDialogTitle").textContent = item ? "구독 수정" : "구독 추가";
    $("#fName").value = item ? item.name : "";
    $("#fAmount").value = item ? item.amount : "";
    $("#fDay").value = item ? item.day : Math.min(28, Math.max(1, TODAY));
    $("#fCat").value = item ? item.cat : "ott";
    var st = item ? item.status : "keep";
    Array.prototype.forEach.call(dlg.querySelectorAll('input[name="status"]'), function (r) { r.checked = (r.value === st); });
    $("#fMemo").value = item ? (item.memo || "") : "";
    $("#fName").style.borderColor = "";
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    setTimeout(function () { try { $("#fName").focus(); } catch (e) {} }, 30);
  }
  function closeDialog() { if (typeof dlg.close === "function") dlg.close(); else dlg.removeAttribute("open"); }

  $("#addSubBtn").addEventListener("click", function () { openDialog(null); });
  $("#subDialogClose").addEventListener("click", closeDialog);
  $("#subCancelBtn").addEventListener("click", closeDialog);
  dlg.addEventListener("click", function (e) { if (e.target === dlg) closeDialog(); });

  $("#subForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("#fName").value.trim();
    var amount = Math.max(0, Math.round(Number($("#fAmount").value) || 0));
    var day = Math.min(31, Math.max(1, Math.round(Number($("#fDay").value) || 1)));
    var cat = $("#fCat").value;
    if (!CAT[cat]) cat = "etc";
    var checked = dlg.querySelector('input[name="status"]:checked');
    var st = checked ? checked.value : "keep";
    var memo = $("#fMemo").value.trim();
    if (!name) {
      $("#fName").style.borderColor = "var(--r-red)";
      $("#fName").focus();
      return;
    }
    if (editingId) {
      var it = items.filter(function (x) { return x.id === editingId; })[0];
      if (it) { it.name = name; it.amount = amount; it.day = day; it.cat = cat; it.status = st; it.memo = memo; }
    } else {
      items.push({ id: "s" + Date.now().toString(36), name: name, amount: amount, day: day, cat: cat, status: st, memo: memo });
    }
    persist();
    closeDialog();
    renderAll();
  });

  /* list actions */
  $("#subList").addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("button") : null;
    if (!btn) return;
    var row = btn.closest(".r-tr");
    var id = row ? row.getAttribute("data-id") : null;
    var item = items.filter(function (i) { return i.id === id; })[0];
    if (!item) return;
    var act = btn.getAttribute("data-act");
    if (act === "cycle") {
      item.status = NEXT[item.status] || "keep";
      persist();
      renderAll();
    } else if (act === "edit") {
      openDialog(item);
    } else if (act === "del") {
      if (btn.classList.contains("armed")) {
        items = items.filter(function (i) { return i.id !== id; });
        persist();
        renderAll();
      } else {
        btn.classList.add("armed");
        btn.textContent = "삭제?";
        btn.title = "한 번 더 누르면 삭제";
        btn.setAttribute("aria-label", "한 번 더 누르면 삭제");
        setTimeout(function () {
          if (btn.isConnected) {
            btn.classList.remove("armed");
            btn.textContent = "✕";
            btn.title = "삭제";
            btn.setAttribute("aria-label", "삭제");
          }
        }, 2600);
      }
    }
  });

  /* filters */
  Array.prototype.forEach.call(document.querySelectorAll(".r-chip"), function (chip) {
    chip.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".r-chip"), function (c) { c.classList.remove("is-on"); });
      chip.classList.add("is-on");
      state.filter = chip.getAttribute("data-filter");
      renderList();
    });
  });

  /* clear sample */
  $("#clearSampleBtn").addEventListener("click", function () {
    if (!items.length) return;
    if (window.confirm("구독 목록을 모두 비울까요? 이 브라우저에 저장된 내용이 사라집니다.")) {
      items = [];
      persist();
      renderAll();
    }
  });

  /* init labels */
  $("#periodLabel").textContent = Y + "." + pad2(M + 1);
  $("#calLabel").textContent = MONTHS[M] + " " + Y;
  renderAll();
  window.HARUKIT_TOOL_REFRESH = function () {
    try { items = load(); } catch (e) {}
    try { renderAll(); } catch (e) {}
  };

})();
