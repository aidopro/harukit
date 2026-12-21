/* contract-shield — local rule-based clause reader + redline + request draft */
(function () {
  "use strict";
  var KEY = "harukit:contract-shield:v1";

  var CATS = { gym: "헬스·수강권", rent: "부동산·월세", work: "근로·알바", travel: "여행·위약금", shop: "쇼핑·환불" };
  var SEV = {
    toxic: { label: "독소", rank: 3, cls: "toxic" },
    caution: { label: "주의", rank: 2, cls: "caution" },
    safe: { label: "양호", rank: 1, cls: "safe" }
  };

  var SAMPLES = {
    gym: function () { return [
      "제1조(회원의 해지) 회원이 중도 해지를 요청하는 경우 잔여 기간 요금의 30%를 위약금으로 공제하며, 결제 후 7일이 경과하면 환불은 불가하다.",
      "제2조(자동 갱신) 회원권은 만료 3일 전까지 해지 의사를 밝히지 않으면 자동 갱신되며, 자동 결제된다.",
      "제3조(책임의 면제) 시설 이용 중 발생한 사고에 대해 회사는 일체의 책임을 지지 않는다.",
      "제4조(약관 변경) 회사는 필요하다고 판단되는 경우 언제든 약관을 변경할 수 있으며, 별도 통지 없이 동의한 것으로 간주한다.",
      "제5조(관할) 이 계약과 관련된 분쟁은 회사 본사 소재지 법원을 전속 관할로 한다."
    ].join("\n"); },
    rent: function () { return [
      "임대인은 사정에 따라 임대 조건을 언제든 변경할 수 있으며, 임차인은 이에 동의한 것으로 본다.",
      "임차인이 중도 퇴실할 경우 보증금 전액을 위약금으로 몰수하고 환불은 불가하다.",
      "계약과 관련된 분쟁은 임대인 주소지 법원을 전속 관할로 한다.",
      "관리비는 사전 안내 없이 인상될 수 있다.",
      "임차 주택에 발생한 하자로 인한 손해에 대해 임대인은 일체의 책임을 지지 않는다."
    ].join("\n"); },
    work: function () { return [
      "아르바이트 계약 기간 중 사직할 경우 잔여 기간 임금의 30%를 위약금으로 공제한다.",
      "근무 중 발생한 사고에 대해 사업주는 모든 책임을 지지 않는다.",
      "수당과 시급 기준은 별도 통지 없이 조정될 수 있다.",
      "퇴사 후 14일 이내에 청구하지 않으면 미지급 임금은 지급하지 않는다.",
      "단, 근로계약서에 명시된 정상 근무의 경우 임금은 퇴사일로부터 14일 이내 지급된다."
    ].join("\n"); },
    travel: function () { return [
      "여행 출발 7일 이내 취소 시 상품 요금의 50%를 위약금으로 공제하며, 당일 취소는 환불이 불가하다.",
      "천재지변이 아닌 사유로 발생한 손해에 대해 회사는 일체의 책임을 지지 않는다.",
      "행사 일정은 사전 통지 없이 변경될 수 있다.",
      "예약금은 전액 몰수될 수 있으며, 취소 시 환급하지 않는다.",
      "여행 상품의 요금은 시즌에 따라 자동으로 연장·결제될 수 있다."
    ].join("\n"); },
    shop: function () { return [
      "세일 상품은 개봉 여부와 관계없이 환불이 불가하다.",
      "주문 후 24시간 이내 취소 시 결제 금액의 20%를 위약금으로 공제한다.",
      "배송 중 파손에 대해 회사는 일체의 책임을 지지 않는다.",
      "적립 포인트는 사전 통지 없이 조정·소멸될 수 있다.",
      "단, 단순 변심의 경우 7일 이내 환불이 가능하다."
    ].join("\n"); }
  };

  var RULES = [
    {
      id: "penalty", level: "toxic",
      pat: /위약금|위약\s*금|계약금.{0,8}(?:몰수|전액)|보증금.{0,8}(?:몰수|전액)|잔여.{0,12}(?:요금|금액).{0,12}(?:공제|청구)|(?:20|30|50)\s*%.{0,10}(?:공제|청구)/,
      title: "과도한 위약금·계약금 몰수 조항",
      why: "해지·환불을 하면 내야 하는 금액이 과하게 정해져 있는 조항이에요. 사업자가 실제 손해보다 큰 위약금을 미리 정해 두었다면 불공정약관이나 소비자분쟁해결기준 위반 소지가 있어요.",
      basis: "소비자분쟁해결기준 · 약관의 규제에 관한 법률(제6조·제7조)",
      basisShort: "소비자분쟁해결기준·약관규제법",
      tip: "실제 손해를 증명하지 못한 위약금은 조정을 요청해 보세요. 결제 내역과 약관 화면을 캡처해 두세요."
    },
    {
      id: "norefund", level: "toxic",
      pat: /환불.{0,6}(?:불가|불가능|하지\s*않|거부)|환급.{0,6}(?:불가|하지\s*않)|취소\s*불가|해지.{0,4}(?:불가|할\s*수\s*없)|(?:환불|취소|청약철회|환급).{0,14}(?:불가|할\s*수\s*없|거부)/,
      title: "환불·청약철회 일괄 차단 조항",
      why: "‘무조건 환불 불가’ 같은 문구는 소비자의 청약철회권이나 해지권을 원천적으로 막는 조항이에요. 청약철회가 제한되는 경우는 법에서 정한 예외(개봉·사용 등)에 한정돼요.",
      basis: "전자상거래 등에서의 소비자보호에 관한 법률 · 소비자분쟁해결기준",
      basisShort: "전자상거래법·소비자분쟁해결기준",
      tip: "‘언제부터, 어떤 사유로’ 환불이 거절되는지 서면으로 확인해 두고, 환불 요청 기록을 남기세요."
    },
    {
      id: "liability", level: "toxic",
      pat: /(?:일체의|모든|어떠한)\s*(?:책임|손해).{0,10}(?:지지\s*않|면제|면책|없)|책임.{0,6}(?:지지\s*않|면제)|면책\s*(?:조항|됩니다)|손해배상.{0,10}(?:하지\s*않|청구할\s*수\s*없)/,
      title: "사업자 책임 면제 조항",
      why: "사업자의 고의·과실로 생긴 손해까지 ‘책임지지 않는다’고 정해 두면 소비자는 사실상 구제받기 어려워요. 사업자 책임을 부당하게 면제하는 조항은 효력이 부정될 수 있어요.",
      basis: "민법(제398조·제401조) · 약관의 규제에 관한 법률(제7조)",
      basisShort: "민법·약관규제법",
      tip: "사고·분쟁 발생 시 사진·통화·메시지 기록을 남기고, ‘사업자 귀책 사유’를 구체적으로 적어 두세요."
    },
    {
      id: "autorenew", level: "caution",
      pat: /자동\s*(?:갱신|결제|연장|충전)|묵시적\s*갱신|자동으로\s*(?:연장|결제)/,
      title: "자동갱신·자동결제 조항",
      why: "기한 전에 알려 주지 않고 자동으로 연장·결제되는 구조예요. 갱신 전 고지나 해지 방법 안내가 빠져 있으면 뜻하지 않은 결제가 이어질 수 있어요.",
      basis: "전자상거래법 정기결제 고지 의무 · 소비자분쟁해결기준",
      basisShort: "전자상거래법·소비자분쟁해결기준",
      tip: "해지 방법과 고지 시점을 따로 요청하고, 결제일을 구독료 레이더 캘린더에 적어 두세요."
    },
    {
      id: "court", level: "caution",
      pat: /전속\s*관할|(?:본사|회사|임대인|사업자)\s*(?:소재지|주소지).{0,10}(?:법원|관할)|(?:법원|관할).{0,10}(?:회사|사업자|본사|임대인)\s*(?:소재지|주소지)/,
      title: "전속관할(회사 편의) 조항",
      why: "분쟁이 생겼을 때 소비자가 멀리까지 가서 소송해야 하는 조항이에요. 사업자에게 유리한 재판 관할만 정해 두면 소비자의 권리 행사를 어렵게 만들어요.",
      basis: "약관의 규제에 관한 법률",
      basisShort: "약관규제법",
      tip: "금액이 큰 분쟁이라면 한국소비자원 분쟁조정을 먼저 이용해 보세요. 소송보다 부담이 적어요."
    },
    {
      id: "unilateral", level: "caution",
      pat: /(?:언제든|임의로|사전\s*(?:안내|통지)\s*없이|별도\s*(?:통지|안내)\s*없이).{0,24}(?:변경|해지|조정|중단|인상|소멸|몰수)|(?:약관|요금|이용\s*조건|관리비|시급|수당).{0,14}(?:변경|인상|조정)될?\s*수\s*있/,
      title: "일방적 변경·중단 권한 조항",
      why: "사업자가 사전 안내 없이 요금이나 서비스를 바꿀 수 있는 조항이에요. 중대한 변경은 미리 알려야 하고, 동의하지 않으면 계약을 해지할 수 있는 경우가 많아요.",
      basis: "약관의 규제에 관한 법률 · 전자상거래법",
      basisShort: "약관규제법·전자상거래법",
      tip: "변경 전후 내용을 캡처해 두고, 동의한 적 없다는 이의를 서면으로 남기세요."
    },
    {
      id: "autoconsent", level: "caution",
      pat: /동의한\s*것으로\s*(?:간주|본다)|별도\s*통지\s*없이|통지를\s*생략|고지\s*없이/,
      title: "통지 생략·동의 간주 조항",
      why: "‘별도 안내가 없어도 동의한 것으로 본다’는 문구는 소비자가 확인하지 않은 내용에 동의하게 만드는 조항이에요.",
      basis: "약관의 규제에 관한 법률",
      basisShort: "약관규제법",
      tip: "앱·메일로 바뀐 내용을 받을 경로를 확인하고, 수신 거부 전에 꼭 읽어 보세요."
    },
    {
      id: "deadline", level: "caution",
      pat: /(?:당일\s*취소|(?:24|48)\s*시간\s*이내|7일\s*이내).{0,20}(?:취소|환불|해지).{0,12}(?:불가|불가능|제한|거부)|(?:취소|환불|해지).{0,12}(?:당일|24\s*시간|48\s*시간).{0,10}(?:불가|불가능)/,
      title: "촉박한 취소·환불 기한 조항",
      why: "취소·환불 가능 기간을 아주 짧게 제한하거나 당일 취소를 막는 조항이에요. 소비자분쟁해결기준의 업종별 기한·환급 기준과 비교해 보세요.",
      basis: "소비자분쟁해결기준(학원·헬스·여행 등 업종별 기준)",
      basisShort: "소비자분쟁해결기준",
      tip: "결제 전에 취소 기한과 환급 기준표를 캡처해 두고, 결제 후에는 바로 확인 문자를 남기세요."
    },
    {
      id: "privacy", level: "caution",
      pat: /(?:제3자|외부).{0,10}(?:제공|위탁)|개인정보.{0,12}(?:제공|활용|이용).{0,10}(?:동의|간주)/,
      title: "개인정보 제3자 제공·활용 조항",
      why: "내 개인정보가 어디에 쓰이는지 확인하고 동의 여부를 선택할 수 있어야 해요. 동의 없이 제공하거나 포괄 동의를 받는 조항은 개인정보보호법상 문제가 될 수 있어요.",
      basis: "개인정보 보호법(제15조·제17조)",
      basisShort: "개인정보보호법",
      tip: "선택 동의 항목을 구분해 요청하고, 동의 철회 방법도 함께 확인하세요."
    },
    {
      id: "renew_notice", level: "safe",
      pat: /(?:환불|환급|청약철회|해지).{0,30}(?:가능|할\s*수\s*(?:있|있다)|보장|지급)(?!.*불가)/,
      title: "환불·해지 권리 명시 조항",
      why: "환불이나 해지가 가능하다고 명시되어 있어 소비자에게 유리한 조항이에요. 다만 적용 기한과 조건이 함께 적혀 있는지 확인하세요.",
      basis: "전자상거래법 · 소비자분쟁해결기준",
      basisShort: "전자상거래법",
      tip: "‘가능’ 문구와 함께 적힌 기한·조건을 확인하고 화면을 캡처해 두세요."
    }
  ];

  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var textarea = $("#clauseInput");
  var reportEl = $("#report");
  var state = { cat: "gym", tone: "polite", findings: [], sentences: [], text: "" };
  var persistTimer = null, savedTimer = null;

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify({ cat: state.cat, tone: state.tone, text: textarea.value })); } catch (e) {}
    var el = $("#savedState");
    if (el) {
      el.textContent = "저장됨 ✓";
      el.classList.add("flash");
      clearTimeout(savedTimer);
      savedTimer = setTimeout(function () { el.textContent = "자동 저장됨"; el.classList.remove("flash"); }, 1500);
    }
  }
  function schedulePersist() { clearTimeout(persistTimer); persistTimer = setTimeout(persist, 320); }

  /* ── sentence split ────────────────────────────────── */
  function splitSentences(text) {
    var lines = String(text || "").replace(/\r/g, "").split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
    var out = [];
    lines.forEach(function (line, li) {
      var parts = line.split(/(?<=[.?!。])\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (!parts.length) parts = [line];
      parts.forEach(function (p) { out.push({ text: p, line: li }); });
    });
    return out;
  }

  /* ── analyze ───────────────────────────────────────── */
  function analyze() {
    var text = textarea.value;
    var sentences = splitSentences(text);
    var findings = [];
    var bySentence = {}; // idx -> highest severity rank

    RULES.forEach(function (rule) {
      var rank = SEV[rule.level].rank;
      for (var i = 0; i < sentences.length; i++) {
        if (bySentence[i] && bySentence[i] > rank) continue;
        if (rule.pat.test(sentences[i].text)) {
          findings.push({ rule: rule, quote: sentences[i].text, sidx: i });
          bySentence[i] = rank;
          break;
        }
      }
    });

    findings.sort(function (a, b) {
      var d = SEV[b.rule.level].rank - SEV[a.rule.level].rank;
      return d !== 0 ? d : a.sidx - b.sidx;
    });

    state.text = text;
    state.findings = findings;
    state.sentences = sentences;
    state.bySentence = bySentence;
    renderReport();
  }

  function scoreInfo(findings) {
    var toxic = 0, caution = 0, safe = 0;
    findings.forEach(function (f) { if (f.rule.level === "toxic") toxic++; else if (f.rule.level === "caution") caution++; else safe++; });
    var score, label, cls;
    if (toxic === 0 && caution === 0) {
      score = 100; label = safe > 0 ? "양호한 조항 위주" : "뚜렷한 위험 신호 없음"; cls = "sv-good";
    } else {
      var raw = 100 - toxic * 20 - caution * 8;
      score = Math.max(8, Math.min(100, raw));
      if (score >= 72) { label = "대체로 양호"; cls = "sv-good"; }
      else if (score >= 46) { label = "주의 필요"; cls = "sv-mid"; }
      else if (score >= 26) { label = "위험"; cls = "sv-bad"; }
      else { label = "매우 위험"; cls = "sv-bad"; }
    }
    return { score: score, label: label, cls: cls, toxic: toxic, caution: caution, safe: safe };
  }

  function trimQuote(q) {
    q = String(q).replace(/\s+/g, " ").trim();
    return q.length > 46 ? q.slice(0, 45) + "…" : q;
  }

  function buildDraft() {
    var issues = state.findings.filter(function (f) { return f.rule.level !== "safe"; });
    var cat = CATS[state.cat] || "계약";
    if (!issues.length) {
      if (state.tone === "firm") {
        return "안녕하세요. " + cat + " 관련 계약 내용을 확인해 달라고 요청드립니다.\n\n서면으로 검토 가능한 조건(해지·환불 기준, 위약금, 자동갱신 여부)을 안내해 주세요. 회신 부탁드립니다. 감사합니다.";
      }
      return "안녕하세요. " + cat + " 관련 계약 내용을 검토 중인데, 조건을 조금 더 정확히 확인하고 싶어 문의드립니다.\n\n해지·환불 기준과 위약금, 자동갱신 여부를 서면으로 안내해 주시면 감사하겠습니다.";
    }
    var list = issues.map(function (f, i) {
      return (i + 1) + ") " + f.rule.title + ' — "' + trimQuote(f.quote) + '"';
    }).join("\n");
    var bases = [];
    issues.forEach(function (f) {
      var b = f.rule.basisShort;
      if (b && bases.indexOf(b) === -1) bases.push(b);
    });
    var basisTxt = bases.slice(0, 3).join(", ");
    if (state.tone === "firm") {
      return "안녕하세요. " + cat + " 계약 내용 중 아래 조항들은 소비자에게 과도하거나 일방적인 내용으로 보여 이의를 제기합니다.\n\n" +
        list + "\n\n위 조항들은 " + basisTxt + " 및 관련 소비자분쟁해결기준에 비추어 불공정 소지가 있습니다. 7일 이내에 서면으로 근거와 조정 방안을 회신해 주시고, 조정이 어렵다면 계약 해지 및 환불 절차를 진행하겠습니다.\n\n감사합니다.";
    }
    return "안녕하세요. " + cat + " 계약 내용을 검토하다가 확인이 필요한 조항이 있어 문의드립니다.\n\n" +
      list + "\n\n위 조항들이 " + basisTxt + " 기준에서 어떻게 적용되는지, 조정이나 대안이 가능한지 안내 부탁드립니다. 회신 기다리겠습니다. 감사합니다.";
  }

  function renderReport() {
    var empty = $("#reportEmpty");
    var body = $("#reportBody");
    $("#caseCat").textContent = CATS[state.cat] || "기타";

    if (!state.text.trim()) {
      empty.hidden = false;
      body.hidden = true;
      $("#scoreNum").textContent = "—";
      $("#scoreLabel").textContent = "판독 전";
      $("#scoreBar").style.width = "0%";
      reportEl.classList.remove("sv-good", "sv-mid", "sv-bad");
      return;
    }

    empty.hidden = true;
    body.hidden = false;

    var s = scoreInfo(state.findings);
    $("#scoreNum").textContent = String(s.score);
    $("#scoreLabel").textContent = s.label;
    $("#scoreBar").style.width = s.score + "%";
    reportEl.classList.remove("sv-good", "sv-mid", "sv-bad");
    reportEl.classList.add(s.cls);

    // summary
    var sum = "";
    if (state.findings.length === 0) {
      sum += '<span class="s-sum s-sum--none">뚜렷한 위험 조항 없음</span>';
    } else {
      if (s.toxic) sum += '<span class="s-sum s-sum--toxic">독소 ' + s.toxic + '</span>';
      if (s.caution) sum += '<span class="s-sum s-sum--caution">주의 ' + s.caution + '</span>';
      if (s.safe) sum += '<span class="s-sum s-sum--safe">양호 ' + s.safe + '</span>';
    }
    sum += '<span class="note">총 ' + state.findings.length + '건 · 입력 ' + state.text.trim().length + '자</span>';
    $("#reportSummary").innerHTML = sum;

    // findings
    if (state.findings.length === 0) {
      $("#findingList").innerHTML = '<li class="s-finding s-finding--safe">' +
        '<div class="s-finding__head"><span class="s-sev">안내</span><span class="s-finding__no">NO MATCH</span></div>' +
        '<h3>뚜렷한 위험 조항을 찾지 못했어요</h3>' +
        '<p class="s-why">자동 판독에서 걸린 문구는 없지만, 계약서에 늘 확인해야 할 항목은 있어요: 해지·환불 기준과 위약금, 자동갱신·자동결제, 사업자 책임 면제, 관할 법원. 아래 체크리스트를 직접 확인해 보세요.</p>' +
        '<dl class="s-dl"><div><dt>확인 목록</dt><dd>해지·환불 기한 / 위약금 비율 / 자동갱신 고지 / 책임 면제 / 개인정보 제공 / 분쟁 관할</dd></div>' +
        '<div><dt>도움받기</dt><dd>소비자상담센터 1372 · 한국소비자원 분쟁조정 · 피클 비서에게 추가 판독 요청</dd></div></dl></li>';
    } else {
      $("#findingList").innerHTML = state.findings.map(function (f, i) {
        var lv = f.rule.level;
        var no = (i + 1 < 10 ? "0" : "") + (i + 1);
        return '<li class="s-finding s-finding--' + lv + '">' +
          '<div class="s-finding__head"><span class="s-sev">' + SEV[lv].label + '</span><span class="s-finding__no">FINDING ' + no + '</span></div>' +
          '<h3>' + esc(f.rule.title) + '</h3>' +
          '<blockquote class="s-quote">“' + esc(trimQuote(f.quote)) + '”</blockquote>' +
          '<p class="s-why">' + esc(f.rule.why) + '</p>' +
          '<dl class="s-dl">' +
            '<div><dt>근거·기준</dt><dd>' + esc(f.rule.basis) + '</dd></div>' +
            '<div><dt>대응 팁</dt><dd>' + esc(f.rule.tip) + '</dd></div>' +
          '</dl></li>';
      }).join("");
    }

    // redline
    var linesOut = [];
    var lineIdx = 0;
    state.sentences.forEach(function (sen, i) {
      while (lineIdx < sen.line) { linesOut.push(""); lineIdx++; }
      var t = esc(sen.text);
      var rank = state.bySentence[i];
      if (rank) {
        var lv = rank === 3 ? "toxic" : (rank === 2 ? "caution" : "safe");
        var fnd = state.findings.filter(function (f) { return f.sidx === i; })[0];
        var tip = fnd ? fnd.rule.title : SEV[lv].label;
        t = '<mark class="rl rl--' + lv + '" title="' + esc(SEV[lv].label + " · " + tip) + '">' + t + "</mark>";
      }
      if (!linesOut.length || sen.line !== lineIdx) linesOut.push(t); else linesOut[linesOut.length - 1] += " " + t;
      lineIdx = sen.line;
    });
    $("#redlineDoc").innerHTML = linesOut.join("\n");

    // draft
    $("#draftBox").value = buildDraft();
    $("#draftNote").textContent = state.tone === "firm"
      ? "단호한 요청 톤 — 조정을 분명히 요구할 때 좋아요."
      : "정중한 문의 톤 — 처음 연락할 때 좋아요.";
  }

  /* ── events ────────────────────────────────────────── */
  textarea.addEventListener("input", function () {
    $("#charCount").textContent = String(this.value.length);
    schedulePersist();
  });

  $("#analyzeBtn").addEventListener("click", function () {
    if (!textarea.value.trim()) {
      textarea.style.borderColor = "var(--s-red)";
      textarea.focus();
      setTimeout(function () { textarea.style.borderColor = ""; }, 1500);
      return;
    }
    analyze();
    persist();
    if (window.innerWidth < 1040) {
      reportEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  Array.prototype.forEach.call(document.querySelectorAll(".s-cat"), function (chip) {
    chip.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".s-cat"), function (c) {
        c.classList.remove("is-on"); c.setAttribute("aria-selected", "false");
      });
      chip.classList.add("is-on");
      chip.setAttribute("aria-selected", "true");
      state.cat = chip.getAttribute("data-cat");
      $("#sampleBtn").textContent = "예시 불러오기 · " + CATS[state.cat];
      if (state.text.trim()) { analyze(); }
      persist();
    });
  });

  $("#sampleBtn").addEventListener("click", function () {
    var fn = SAMPLES[state.cat] || SAMPLES.gym;
    textarea.value = fn();
    $("#charCount").textContent = String(textarea.value.length);
    analyze();
    persist();
  });

  Array.prototype.forEach.call(document.querySelectorAll(".s-seg button"), function (btn) {
    btn.addEventListener("click", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".s-seg button"), function (b) { b.classList.remove("is-on"); });
      btn.classList.add("is-on");
      state.tone = btn.getAttribute("data-tone");
      if (state.text.trim()) { $("#draftBox").value = buildDraft(); }
      $("#draftNote").textContent = state.tone === "firm"
        ? "단호한 요청 톤 — 조정을 분명히 요구할 때 좋아요."
        : "정중한 문의 톤 — 처음 연락할 때 좋아요.";
      persist();
    });
  });

  $("#copyDraft").addEventListener("click", function () {
    var btn = this;
    var val = $("#draftBox").value;
    var done = function (ok) {
      btn.textContent = ok ? "복사됨 ✓" : "복사 실패";
      setTimeout(function () { btn.textContent = "초안 복사"; }, 1600);
    };
    if (window.harukitCopy) { window.harukitCopy(val).then(done); return; }
    try {
      var ta = document.createElement("textarea");
      ta.value = val; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta); done(ok);
    } catch (e) { done(false); }
  });

  /* ── init: restore or seed sample ──────────────────── */
  var stored = null;
  try { stored = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
  if (stored && typeof stored === "object") {
    state.cat = CATS[stored.cat] ? stored.cat : "gym";
    state.tone = stored.tone === "firm" ? "firm" : "polite";
    textarea.value = String(stored.text == null ? "" : stored.text);
  } else {
    state.cat = "gym";
    textarea.value = SAMPLES.gym();
    try { localStorage.setItem(KEY, JSON.stringify({ cat: state.cat, tone: state.tone, text: textarea.value })); } catch (e) {}
  }
  Array.prototype.forEach.call(document.querySelectorAll(".s-cat"), function (c) {
    var on = c.getAttribute("data-cat") === state.cat;
    c.classList.toggle("is-on", on);
    c.setAttribute("aria-selected", on ? "true" : "false");
  });
  Array.prototype.forEach.call(document.querySelectorAll(".s-seg button"), function (b) {
    b.classList.toggle("is-on", b.getAttribute("data-tone") === state.tone);
  });
  $("#sampleBtn").textContent = "예시 불러오기 · " + CATS[state.cat];
  $("#charCount").textContent = String(textarea.value.length);
  if (textarea.value.trim()) analyze();
  else renderReport();
  window.HARUKIT_TOOL_REFRESH = function () {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "null");
      if (!s || typeof s !== "object") return;
      state.cat = CATS[s.cat] ? s.cat : "gym";
      state.tone = s.tone === "firm" ? "firm" : "polite";
      textarea.value = String(s.text == null ? "" : s.text);
      Array.prototype.forEach.call(document.querySelectorAll(".s-cat"), function (c) {
        var on = c.getAttribute("data-cat") === state.cat;
        c.classList.toggle("is-on", on);
        c.setAttribute("aria-selected", on ? "true" : "false");
      });
      Array.prototype.forEach.call(document.querySelectorAll(".s-seg button"), function (b) {
        b.classList.toggle("is-on", b.getAttribute("data-tone") === state.tone);
      });
      var sb = $("#sampleBtn"); if (sb) sb.textContent = "예시 불러오기 · " + CATS[state.cat];
      var cc = $("#charCount"); if (cc) cc.textContent = String(textarea.value.length);
      if (textarea.value.trim()) analyze(); else renderReport();
    } catch (e) {}
  };

})();
