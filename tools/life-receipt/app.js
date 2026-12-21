/* life-receipt — 9:16 life receipt studio (local-first) */
(function () {
  "use strict";
  var KEY = "harukit:life-receipt:v1";

  function $(s, r) { return (r || document).querySelector(s); }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString("ko-KR"); }
  function won(n) { return "₩" + fmt(n); }

  var now = new Date();
  var CUR_MONTH = now.getFullYear() + "-" + pad2(now.getMonth() + 1);

  function defaultData(month) {
    var mm = Number((month || CUR_MONTH).split("-")[1]) || 12;
    return {
      month: month || CUR_MONTH,
      nick: "도프로",
      summary: mm + "월의 나는, 배달보다 카페에서 더 많은 시간을 보냈다.",
      items: [
        { name: "카페·베이커리", count: 14, hours: 5, amount: 96000 },
        { name: "배달·외식", count: 9, hours: 8, amount: 214000 },
        { name: "운동·산책", count: 6, hours: 9, amount: 0 },
        { name: "일본어 공부", count: 11, hours: 6, amount: 0 },
        { name: "여행 준비", count: 3, hours: 4, amount: 132000 }
      ]
    };
  }

  function normalize(d) {
    if (!d || typeof d !== "object") return defaultData(CUR_MONTH);
    var out = {
      month: /^\d{4}-\d{2}$/.test(String(d.month || "")) ? d.month : CUR_MONTH,
      nick: String(d.nick == null ? "" : d.nick).slice(0, 12),
      summary: String(d.summary == null ? "" : d.summary).slice(0, 70),
      items: []
    };
    if (Array.isArray(d.items)) {
      d.items.slice(0, 20).forEach(function (it) {
        out.items.push({
          name: String(it.name == null ? "" : it.name).slice(0, 24),
          count: Math.max(0, Math.round(Number(it.count) || 0)),
          hours: Math.max(0, Math.round(Number(it.hours) || 0)),
          amount: Math.max(0, Math.round(Number(it.amount) || 0))
        });
      });
    }
    return out;
  }

  var data;
  try {
    var raw = localStorage.getItem(KEY);
    data = raw === null ? defaultData(CUR_MONTH) : normalize(JSON.parse(raw));
    if (raw === null) localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) { data = defaultData(CUR_MONTH); }

  var itemList = $("#itemList");
  var monthInput = $("#monthInput");
  var nickInput = $("#nickInput");
  var summaryInput = $("#summaryInput");
  var persistTimer = null, savedTimer = null;

  function persistNow() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
    var el = $("#savedState");
    if (el) {
      el.textContent = "저장됨 ✓";
      el.classList.add("flash");
      clearTimeout(savedTimer);
      savedTimer = setTimeout(function () { el.textContent = "자동 저장됨"; el.classList.remove("flash"); }, 1500);
    }
  }
  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persistNow, 280);
  }

  function periodInfo() {
    var m = /^(\d{4})-(\d{2})$/.exec(data.month || "");
    var y = m ? Number(m[1]) : now.getFullYear();
    var mmN = m ? Math.min(12, Math.max(1, Number(m[2]))) : now.getMonth() + 1;
    var mm = pad2(mmN);
    var last = new Date(y, mmN, 0).getDate();
    return {
      y: y, mn: mmN, mm: mm, last: last,
      label: y + ". " + mm,
      edition: y + ". " + mm + " · " + mm + "월 결산",
      title: mm + "월 결산 영수증",
      range: y + "." + mm + ".01 – " + last,
      codePrefix: "HK-" + String(y).slice(2) + mm
    };
  }

  function totals() {
    var t = { amount: 0, count: 0, hours: 0, n: data.items.length };
    data.items.forEach(function (it) {
      t.amount += Number(it.amount) || 0;
      t.count += Number(it.count) || 0;
      t.hours += Number(it.hours) || 0;
    });
    return t;
  }

  /* ── deterministic barcode ─────────────────────────── */
  function barRects(seedStr) {
    var h = 2166136261;
    for (var i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
    function rnd() {
      h += 0x6D2B79F5;
      var t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    var arr = [{ x: 0, w: 9 }, { x: 991, w: 9 }];
    var x = 15;
    while (x < 978) {
      var w = 3 + Math.floor(rnd() * 7);
      if (x + w > 985) break;
      arr.push({ x: x, w: w });
      x += w + 4 + Math.floor(rnd() * 8);
    }
    return arr;
  }
  function barcodeSvg(seedStr) {
    var rects = "";
    barRects(seedStr).forEach(function (b) {
      rects += '<rect x="' + b.x + '" y="0" width="' + b.w + '" height="100"/>';
    });
    return '<svg viewBox="0 0 1000 100" preserveAspectRatio="none" fill="#2a1d0f" aria-hidden="true">' + rects + "</svg>";
  }

  /* ── render ────────────────────────────────────────── */
  function renderReceipt() {
    var info = periodInfo();
    var t = totals();
    var code = info.codePrefix + "-" + String(t.amount).padStart(6, "0");

    $("#headMonth").textContent = info.label;
    $("#stampNo").textContent = "NO. " + info.mm;
    $("#rEdition").textContent = info.edition;
    $("#rTitle").textContent = info.title;
    $("#rNick").textContent = data.nick.trim() || "이름 없음";
    $("#rPeriod").textContent = info.range;
    $("#rTotal").textContent = won(t.amount);
    $("#rMeta").textContent = t.n + "품목 · " + fmt(t.count) + "회 · " + fmt(t.hours) + "시간";
    $("#rSummary").textContent = data.summary.trim() || "이달의 한 줄 총평을 적어 주세요.";
    $("#rCode").textContent = code;
    $("#rBarcode").innerHTML = barcodeSvg(code);

    $("#editorTotal").textContent = won(t.amount);
    $("#editorMeta").textContent = t.n + "품목 · " + fmt(t.count) + "회 · " + fmt(t.hours) + "시간";
    $("#summaryCount").textContent = String(data.summary.length);

    var html = "";
    data.items.forEach(function (it) {
      var name = it.name.trim() || "이름 없는 품목";
      html += '<li class="kr-item">' +
        '<span class="kr-iname">' + esc(name) + "</span>" +
        '<span class="kr-ilead"></span>' +
        '<b class="kr-iamt">' + fmt(it.amount) + "</b>" +
        '<span class="kr-isub">' + fmt(it.count) + "회 · " + fmt(it.hours) + "시간</span>" +
        "</li>";
    });
    if (!data.items.length) {
      html = '<li class="kr-item"><span class="kr-iname">아직 품목이 없어요</span><span class="kr-ilead"></span><b class="kr-iamt">0</b><span class="kr-isub">+ 품목 추가로 시작해 보세요</span></li>';
    }
    $("#rItems").innerHTML = html;
  }

  function renderList() {
    var html = "";
    data.items.forEach(function (it, i) {
      html += '<li class="k-itemrow" data-idx="' + i + '">' +
        '<input type="text" data-field="name" data-idx="' + i + '" maxlength="24" value="' + esc(it.name) + '" placeholder="품목 이름" aria-label="품목 이름">' +
        '<input type="number" data-field="count" data-idx="' + i + '" min="0" step="1" inputmode="numeric" value="' + (it.count || "") + '" placeholder="횟수" aria-label="횟수">' +
        '<input type="number" data-field="hours" data-idx="' + i + '" min="0" step="1" inputmode="numeric" value="' + (it.hours || "") + '" placeholder="시간" aria-label="시간">' +
        '<input type="number" data-field="amount" data-idx="' + i + '" min="0" step="1000" inputmode="numeric" value="' + (it.amount || "") + '" placeholder="지출(원)" aria-label="지출 금액">' +
        '<button type="button" class="k-itemdel" data-idx="' + i + '" aria-label="품목 삭제" title="품목 삭제">✕</button>' +
        "</li>";
    });
    itemList.innerHTML = html;
  }

  function renderAll() {
    monthInput.value = data.month;
    nickInput.value = data.nick;
    summaryInput.value = data.summary;
    renderList();
    renderReceipt();
  }

  /* ── events ────────────────────────────────────────── */
  itemList.addEventListener("input", function (e) {
    var inp = e.target;
    if (!inp || !inp.matches || !inp.matches("input[data-field]")) return;
    var idx = Number(inp.getAttribute("data-idx"));
    var field = inp.getAttribute("data-field");
    var it = data.items[idx];
    if (!it) return;
    if (field === "name") {
      it.name = inp.value.slice(0, 24);
    } else {
      var v = Math.max(0, Math.round(Number(inp.value) || 0));
      it[field] = field === "amount" ? Math.min(v, 999999999) : Math.min(v, 99999);
    }
    renderReceipt();
    schedulePersist();
  });

  itemList.addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest(".k-itemdel") : null;
    if (!btn) return;
    var idx = Number(btn.getAttribute("data-idx"));
    if (!isNaN(idx)) {
      data.items.splice(idx, 1);
      renderList();
      renderReceipt();
      schedulePersist();
    }
  });

  $("#addItemBtn").addEventListener("click", function () {
    data.items.push({ name: "", count: 1, hours: 0, amount: 0 });
    renderList();
    renderReceipt();
    schedulePersist();
    var inputs = itemList.querySelectorAll('input[data-field="name"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  monthInput.addEventListener("input", function () {
    if (/^\d{4}-\d{2}$/.test(this.value)) { data.month = this.value; renderReceipt(); schedulePersist(); }
  });
  monthInput.addEventListener("change", function () {
    if (/^\d{4}-\d{2}$/.test(this.value)) { data.month = this.value; renderReceipt(); schedulePersist(); }
  });
  nickInput.addEventListener("input", function () {
    data.nick = this.value.slice(0, 12);
    renderReceipt();
    schedulePersist();
  });
  summaryInput.addEventListener("input", function () {
    data.summary = this.value.slice(0, 70);
    renderReceipt();
    schedulePersist();
  });

  $("#resetBtn").addEventListener("click", function () {
    if (!window.confirm("예시 영수증으로 되돌릴까요? 지금 입력한 내용은 사라집니다.")) return;
    data = defaultData(data.month || CUR_MONTH);
    renderAll();
    persistNow();
  });

  /* ── PNG export (1080 × 1920) ──────────────────────── */
  function dashed(g, x1, x2, y) {
    g.save();
    g.strokeStyle = "#bfae90"; g.lineWidth = 4; g.setLineDash([12, 10]);
    g.beginPath(); g.moveTo(x1, y); g.lineTo(x2, y); g.stroke();
    g.restore();
  }
  function wrapLines(g, text, maxW) {
    var words = String(text).split(/\s+/);
    var lines = [], cur = "";
    words.forEach(function (w) {
      var test = cur ? cur + " " + w : w;
      if (g.measureText(test).width <= maxW) { cur = test; return; }
      if (cur) lines.push(cur);
      if (g.measureText(w).width > maxW) {
        var chunk = "";
        for (var i = 0; i < w.length; i++) {
          var t2 = chunk + w[i];
          if (g.measureText(t2).width > maxW) { lines.push(chunk); chunk = w[i]; } else { chunk = t2; }
        }
        cur = chunk;
      } else { cur = w; }
    });
    if (cur) lines.push(cur);
    return lines;
  }

  function buildCanvas() {
    var W = 1080, H = 1920;
    var cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    var g = cv.getContext("2d");
    var info = periodInfo();
    var t = totals();
    var code = info.codePrefix + "-" + String(t.amount).padStart(6, "0");

    g.fillStyle = "#fffcf2"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#c8452d"; g.fillRect(0, 0, W, 16);
    g.fillStyle = "#efe3cd"; g.fillRect(0, H - 46, W, 46);
    // scalloped bottom edge
    g.fillStyle = "#fffcf2";
    for (var sx = 0; sx < W; sx += 36) { g.beginPath(); g.arc(sx + 18, H - 46, 18, 0, Math.PI * 2); g.fill(); }

    var pad = 96, y = 132;
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.fillStyle = "#2a1d0f"; g.font = '800 30px "Inter var", "Noto Sans KR var", sans-serif';
    g.fillText("HARUKIT ✦ LIFE RECEIPT", pad, y);
    g.fillStyle = "#7d6a52"; g.font = '500 24px "Noto Sans KR var", sans-serif'; g.textAlign = "right";
    g.fillText(info.edition, W - pad, y);
    g.textAlign = "left";

    y += 118;
    g.fillStyle = "#2a1d0f"; g.font = '700 80px "Noto Serif CJK KR", "Noto Sans KR var", serif';
    g.fillText(info.title, pad, y);
    // stamp
    g.save();
    g.translate(W - pad - 86, y - 24); g.rotate(-0.16);
    g.strokeStyle = "#c8452d";
    g.lineWidth = 7; g.beginPath(); g.arc(0, 0, 86, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 2.5; g.beginPath(); g.arc(0, 0, 73, 0, Math.PI * 2); g.stroke();
    g.fillStyle = "#c8452d"; g.textAlign = "center"; g.font = '800 40px "Noto Sans KR var", sans-serif';
    g.fillText("결산", 0, 15);
    g.restore();
    g.textAlign = "left";

    y += 60;
    dashed(g, pad, W - pad, y); y += 56;

    function metaRow(k, v) {
      g.font = '600 26px "Inter var", sans-serif'; g.fillStyle = "#7d6a52"; g.fillText(k, pad, y);
      g.font = '700 30px "Noto Sans KR var", sans-serif'; g.fillStyle = "#2a1d0f"; g.textAlign = "right";
      g.fillText(v, W - pad, y); g.textAlign = "left";
    }
    metaRow("NAME", data.nick.trim() || "이름 없음"); y += 48;
    metaRow("PERIOD", info.range); y += 50;
    dashed(g, pad, W - pad, y); y += 70;

    var items = data.items.slice(0, 7);
    items.forEach(function (it) {
      var nm = String(it.name || "").trim() || "이름 없는 품목";
      if (nm.length > 15) nm = nm.slice(0, 14) + "…";
      g.fillStyle = "#2a1d0f"; g.font = '700 38px "Noto Sans KR var", sans-serif';
      g.fillText(nm, pad, y);
      var nmW = g.measureText(nm).width;
      var amtTxt = fmt(it.amount);
      g.font = '700 40px "Inter var", sans-serif'; g.textAlign = "right";
      g.fillText(amtTxt, W - pad, y);
      var amtW = g.measureText(amtTxt).width; g.textAlign = "left";
      var lx1 = pad + nmW + 20, lx2 = W - pad - amtW - 20;
      if (lx2 > lx1 + 20) {
        g.save(); g.strokeStyle = "#bfae90"; g.lineWidth = 4; g.setLineDash([3, 12]);
        g.beginPath(); g.moveTo(lx1, y - 11); g.lineTo(lx2, y - 11); g.stroke(); g.restore();
      }
      g.fillStyle = "#7d6a52"; g.font = '500 26px "Noto Sans KR var", sans-serif';
      g.fillText((it.count || 0) + "회 · " + (it.hours || 0) + "시간", pad, y + 38);
      y += 88;
    });
    if (!items.length) {
      g.fillStyle = "#7d6a52"; g.font = '500 30px "Noto Sans KR var", sans-serif';
      g.fillText("기록된 품목이 없어요.", pad, y); y += 60;
    }

    y += 4;
    g.strokeStyle = "#2a1d0f"; g.lineWidth = 5;
    g.beginPath(); g.moveTo(pad, y); g.lineTo(W - pad, y); g.stroke();
    y += 64;
    g.fillStyle = "#2a1d0f"; g.font = '800 30px "Inter var", sans-serif';
    g.fillText("TOTAL", pad, y + 36);
    g.font = '800 92px "Inter var", sans-serif'; g.textAlign = "right";
    g.fillText(won(t.amount), W - pad, y + 44); g.textAlign = "left";
    y += 104;
    g.fillStyle = "#7d6a52"; g.font = '500 26px "Noto Sans KR var", sans-serif'; g.textAlign = "right";
    g.fillText(t.n + "품목 · " + fmt(t.count) + "회 · " + fmt(t.hours) + "시간", W - pad, y);
    g.textAlign = "left";
    y += 32;
    dashed(g, pad, W - pad, y); y += 62;

    var q = "\u201C" + (data.summary.trim() || "이달의 한 줄 총평을 적어 주세요.") + "\u201D";
    g.fillStyle = "#2a1d0f"; g.font = '600 36px "Noto Serif CJK KR", "Noto Sans KR var", serif'; g.textAlign = "center";
    var lines = wrapLines(g, q, W - pad * 2 - 40);
    var qy = y + 18;
    lines.slice(0, 3).forEach(function (ln) { g.fillText(ln, W / 2, qy); qy += 54; });
    g.textAlign = "left";

    // footer barcode block anchored bottom
    var bx = pad, bw = W - pad * 2, by = 1574, bh = 96;
    g.fillStyle = "#2a1d0f";
    barRects(code).forEach(function (b) {
      g.fillRect(bx + b.x / 1000 * bw, by, Math.max(2, b.w / 1000 * bw), bh);
    });
    g.fillStyle = "#7d6a52"; g.textAlign = "center";
    g.font = '600 24px "Inter var", monospace';
    g.fillText(code, W / 2, by + 140);
    g.font = '600 19px "Inter var", monospace';
    g.fillText("THANK YOU FOR LIVING", W / 2, by + 180);
    g.textAlign = "left";
    return cv;
  }

  $("#downloadBtn").addEventListener("click", function () {
    var btn = this;
    var old = btn.innerHTML;
    function go() {
      btn.disabled = true;
      btn.innerHTML = "저장 중…";
      try {
        var cv = buildCanvas();
        cv.toBlob(function (blob) {
          if (blob) {
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "harukit-life-receipt-" + (data.month || "month") + ".png";
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
          }
          btn.disabled = false;
          btn.innerHTML = old;
        }, "image/png");
      } catch (e) {
        btn.disabled = false;
        btn.innerHTML = old;
      }
    }
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(go); } else { go(); }
  });

  renderAll();
  window.HARUKIT_TOOL_REFRESH = function () {
    try { var raw = localStorage.getItem(KEY); if (raw !== null) data = normalize(JSON.parse(raw)); } catch (e) {}
    try { renderAll(); } catch (e) {}
  };

})();
