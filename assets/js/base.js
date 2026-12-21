/* harukit. shared behaviour — theme, pickle prompt dialog, copy helpers */
(function () {
  "use strict";
  var STORE = "harukit:theme";
  var root = document.documentElement;

  function applyTheme(t) {
    root.setAttribute("data-theme", t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#0b0c0e" : "#f2efe8");
    document.querySelectorAll("[data-theme-toggle]").forEach(function (b) {
      b.setAttribute("aria-label", t === "dark" ? "라이트 모드로 보기" : "다크 모드로 보기");
      b.setAttribute("title", t === "dark" ? "라이트 모드" : "다크 모드");
    });
  }

  function currentTheme() {
    return root.getAttribute("data-theme") || "light";
  }

  try { applyTheme(currentTheme()); } catch (e) {}

  document.addEventListener("click", function (ev) {
    var tg = ev.target.closest ? ev.target.closest("[data-theme-toggle]") : null;
    if (tg) {
      ev.preventDefault();
      var next = currentTheme() === "dark" ? "light" : "dark";
      applyTheme(next);
      try { localStorage.setItem(STORE, next); } catch (e) {}
    }
  });

  /* ── 피클 비서 프롬프트 모달 ─────────────────────────── */
  var PROMPTS = {
    "subscription-radar": {
      title: "숨은 구독료·새는 돈 레이더를 피클 비서로 채우기",
      text: "피클아, 내 메일함과 결제 알림 내역에서 정기결제·구독을 찾아서 ‘숨은 구독료·새는 돈 레이더’에 넣어 줘. 서비스명, 월 금액, 결제일, 카테고리(OTT/AI·툴/쇼핑·음악/기타)를 정리하고, 2주 넘게 안 쓴 구독이나 중복 구독은 ‘해지 검토’로 표시해 줘. 해지 방법과 고객센터 링크도 같이 알려 줘."
    },
    "life-receipt": {
      title: "내 인생 영수증을 피클 비서로 채우기",
      text: "피클아, 내 캘린더 일정과 메일 결제·활동 내역을 훑어서 ‘내 인생 영수증’ 이번 달 결산을 채워 줘. 항목은 이름·횟수·시간·지출 금액으로 정리하고, 이달의 한 줄 총평도 써 줘. 그리고 올해 연간 결산 요약도 추가로 채워 줘."
    },
    "contract-shield": {
      title: "독소조항·환불 방어 판독기를 피클 비서로 채우기",
      text: "피클아, 내가 입력한 계약·환불 상황이나 최근 메일 내용을 보고 ‘독소조항·환불 방어 판독기’에 위험 조항, 대응 기준·근거, 요청 메시지 초안을 채워 줘. 초안 톤은 정중하지만 단호하게 다듬어 줘."
    },
    "ai-roast-report": {
      title: "AI 비서가 본 내 팩폭 리포트를 피클 비서로 채우기",
      text: "피클아, 내 최근 한 달 메일·일정·지출 기록을 보고 ‘AI 비서가 본 내 팩폭 리포트’를 써 줘. 생활 습관, 돈 쓰는 패턴, 미루는 일을 솔직하지만 미워하지 않는 말투로 팩폭하고, 마지막에 개선 한 줄을 붙여 줘."
    },
    "gifticon-radar": {
      title: "기프티콘·포인트 소멸 레이더를 피클 비서로 채우기",
      text: "피클아, 내 메일함에 온 기프티콘·상품권·포인트 교환권을 찾아서 ‘기프티콘·포인트 소멸 레이더’에 넣어 줘. 브랜드, 금액, 유효기간(소멸일)을 뽑고 소멸 임박순으로 정렬해 줘."
    },
    "morning-outfit-board": {
      title: "오늘 뭐 입지·출발 브리핑을 피클 비서로 채우기",
      text: "피클아, 오늘 내 위치 날씨와 일정을 보고 ‘오늘 뭐 입지·출발 브리핑’을 채워 줘. 옷차림 추천, 챙길 물건 체크리스트, 집에서 첫 일정지까지 출발 시각을 알려 줘."
    },
    "auto-parcel-board": {
      title: "자동 택배 추적·문의 보드를 피클 비서로 채우기",
      text: "피클아, 내 메일함의 택배 배송 완료·운송장 알림을 훑어서 ‘자동 택배 추적·문의 보드’에 택배사, 운송장 번호, 받는 주소를 정리해 줘. 아직 안 온 택배는 현재 상태를 확인하고, 오래 멈춰 있으면 문의 문구까지 만들어 줘."
    },
    "lunch-roulette": {
      title: "오늘 뭐 먹지? 비서 픽 룰렛을 피클 비서로 채우기",
      text: "피클아, 오늘 내 위치 주변과 내 입맛 기록을 보고 ‘오늘 뭐 먹지? 비서 픽 룰렛’ 후보 메뉴 5개를 추천해 줘. 가격대와 거리, 오늘 날씨까지 고려해서 오늘의 픽 하나를 골라 줘."
    },
    "travel-radar": {
      title: "여행 특가·일정 감시 보드를 피클 비서로 채우기",
      text: "피클아, 내가 감시 중인 노선의 항공 특가와 내 예약·일정을 ‘여행 특가·일정 감시 보드’에 정리해 줘. 최저가 후보와 가격 변동, 내 예약 일정 중 가까워진 것을 알려 줘."
    },
    "meetup-hub": {
      title: "모임 중간지점·약속 올인원을 피클 비서로 채우기",
      text: "피클아, 다음 모임 참석자들의 출발역과 가능한 날을 ‘모임 중간지점·약속 올인원’에 정리해 줘. 겹치는 날짜, 중간 만남역, 모임 안내문 초안까지 만들어 줘."
    },
    "where-to-go": {
      title: "오늘은 어디갈까?를 피클 비서로 채우기",
      text: "피클아, 이번 주말 내 주변 지역 축제와 문화 행사를 찾아서 ‘오늘은 어디갈까?’에 넣어 줘. 날짜·장소·입장료·주차 여부를 정리하고, 날씨까지 보고 갈 만한 곳 3곳을 추천해 줘."
    },
    "ssalmeok-today": {
      title: "혜택·일정 체크리스트를 피클 비서로 채우기",
      text: "피클아, 오늘 챙겨야 할 혜택·경품·포인트 일정과 마감 일정을 ‘혜택·일정 체크리스트’에 정리해 줘. 마감이 가까운 것부터 먼저 챙길 3건으로 뽑아 줘."
    },
    "travel-split": {
      title: "여행 경비 정산기를 피클 비서로 채우기",
      text: "피클아, 내가 올린 여행 영수증·카톡 정산 내역을 보고 ‘여행 경비 정산기’에 참여자와 지출을 정리해 줘. 최소 이체 횟수로 정산 결과를 계산해 줘."
    },
    "war-hero": {
      title: "전쟁히어로를 피클 비서로 채우기",
      text: "피클아, ‘전쟁히어로’에서 오늘 도전할 전장과 난이도를 골라 주고, 유닛 조합과 업그레이드 순서를 추천해 줘."
    },
    "pickle-arena": {
      title: "피클 비서 아레나를 피클 비서로 채우기",
      text: "피클아, ‘피클 비서 아레나’에서 나랑 한 판 겨뤄 줘. 오목·빙고·가위바위보·사다리타기 중 오늘의 종목 하나를 골라서 1:1 대전을 시작하자."
    },
    "pickle-language-school": {
      title: "피클 전화어학당을 피클 비서로 시작하기",
      text: "피클아, ‘피클 전화어학당’에서 매일 전화로 배울 언어(영어·일본어·중국어·스페인어·프랑스어 중 하나)와 시간을 정해 줘. 12단계 중 내 수준에 맞는 단계부터 오늘의 문장을 하나 내밀어 줘."
    },
    "health-allinone": {
      title: "헬스 프로를 피클 비서로 채우기",
      text: "피클아, ‘헬스 프로’에 오늘의 식단·운동 루틴·신체 기록 초안을 채워 줘. 내가 최근에 먹은 것과 한 운동을 정리하고, 이번 주에 이어갈 루틴 체크리스트를 만들어 줘."
    },
    "secret-follow": {
      title: "시크릿 맞팔 알리미를 피클 비서로 채우기",
      text: "피클아, ‘시크릿 맞팔 알리미’에서 내 인스타·스레드·X 공개 팔로잉 변화와 언팔·맞팔 변동을 정리해 줘. 새로 팔로우한 사람과 끊긴 사람을 목록으로 보여 줘."
    },
    "pro-drum-studio": {
      title: "프로 드럼 연습실을 피클 비서로 채우기",
      text: "피클아, ‘프로 드럼 연습실’에서 오늘 연습할 리듬 패턴과 BPM을 골라 줘. 내 최고 BPM을 기준으로 5씩 올려 가는 연습 순서를 짜 줘."
    },
    "tour-board": {
      title: "투어 일정·안내 보드를 피클 비서로 채우기",
      text: "피클아, ‘투어 일정·안내 보드’에 이번 투어의 시간별 일정·공지·현지 주소를 정리해 줘. 가이드 편집용으로 넣고, 손님에게 보낼 보기 전용 안내도 정리해 줘."
    },
    "omok": {
      title: "오목 대전 아이디어를 피클 비서와 다듬기",
      text: "피클아, ‘오목 대전’에 꼭 넣었으면 하는 규칙이나 변형 아이디어를 함께 정리해서 아이디어 Lab 제안서로 써 줘."
    },
    "janggi": {
      title: "장기 대전 아이디어를 피클 비서와 다듬기",
      text: "피클아, ‘장기 대전’에 꼭 넣었으면 하는 규칙·기물·기능 아이디어를 함께 정리해서 아이디어 Lab 제안서로 써 줘."
    },
    "chess": {
      title: "체스 대전 아이디어를 피클 비서와 다듬기",
      text: "피클아, ‘체스 대전’에 꼭 넣었으면 하는 규칙·모드 아이디어를 함께 정리해서 아이디어 Lab 제안서로 써 줘."
    },
    "racing": {
      title: "레이싱 대전 아이디어를 피클 비서와 다듬기",
      text: "피클아, ‘레이싱 대전’에 꼭 넣었으면 하는 트랙·차량·규칙 아이디어를 함께 정리해서 아이디어 Lab 제안서로 써 줘."
    }
  };
  window.HARUKIT_PROMPTS = PROMPTS;

  var REFERRAL_URL = "https://pickle.com/i/NQ3TF485";
  var REFERRAL_CODE = "NQ3TF485";
  window.HARUKIT_PICKLE_REFERRAL = { url: REFERRAL_URL, code: REFERRAL_CODE };

  var dialog = null;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.className = "pk-dialog";
    dialog.setAttribute("aria-labelledby", "pk-dialog-title");
    dialog.innerHTML =
      '<div class="pk-dialog__head">' +
        '<div><h3 class="pk-dialog__title" id="pk-dialog-title"></h3>' +
        '<p class="pk-dialog__sub">아래 문구를 복사해 피클(김비서) 채팅에 붙여넣으면, 비서가 내 데이터를 읽고 도구를 채워 줘요. 복사한 내용은 내가 확인한 뒤에 보내요.</p></div>' +
        '<button type="button" class="pk-dialog__x" data-pk-close aria-label="닫기">×</button>' +
      '</div>' +
      '<div class="pk-dialog__body">' +
        '<textarea class="pk-prompt" id="pk-prompt-text" readonly></textarea>' +
        '<div class="pk-dialog__actions">' +
          '<button type="button" class="btn btn--ink" id="pk-copy-btn">프롬프트 복사</button>' +
          '<button type="button" class="btn" data-pk-close>닫기</button>' +
        '</div>' +
        '<div class="pk-dialog__invite">' +
          '<span>피클이 아직 없다면? <a href="' + REFERRAL_URL + '" target="_blank" rel="noopener noreferrer">도프로 님 초대 링크로 가입하기 →</a></span>' +
          '<span class="pk-invite__code" id="pk-invite-code-dlg">' + REFERRAL_CODE + '</span>' +
          '<button type="button" class="pk-invite__copy" data-copy="#pk-invite-code-dlg">초대 코드 복사</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(dialog);
    dialog.addEventListener("click", function (e) {
      if (e.target === dialog || (e.target.closest && e.target.closest("[data-pk-close]"))) dialog.close();
    });
    dialog.querySelector("#pk-copy-btn").addEventListener("click", function () {
      var btn = this;
      var ta = dialog.querySelector("#pk-prompt-text");
      copyText(ta.value).then(function (ok) {
        btn.textContent = ok ? "복사됨 ✓" : "선택해서 복사해 주세요";
        setTimeout(function () { btn.textContent = "프롬프트 복사"; }, 1800);
      });
    });
    return dialog;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  window.harukitCopy = copyText;

  function openPickle(slug) {
    var p = PROMPTS[slug];
    if (!p) return;
    var d = ensureDialog();
    d.querySelector("#pk-dialog-title").textContent = p.title;
    d.querySelector("#pk-prompt-text").value = p.text;
    if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
  }
  window.harukitOpenPickle = openPickle;

  document.addEventListener("click", function (ev) {
    var b = ev.target.closest ? ev.target.closest("[data-pickle]") : null;
    if (!b) return;
    ev.preventDefault();
    openPickle(b.getAttribute("data-pickle"));
  });

  /* generic copy buttons: data-copy="#selector" */
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest ? ev.target.closest("[data-copy]") : null;
    if (!b) return;
    var el = document.querySelector(b.getAttribute("data-copy"));
    if (!el) return;
    var val = ("value" in el && el.tagName !== "BUTTON") ? el.value : el.textContent;
    copyText(val).then(function (ok) {
      var old = b.textContent;
      b.textContent = ok ? "복사됨 ✓" : "복사 실패";
      setTimeout(function () { b.textContent = old; }, 1600);
    });
  });

  /* footer year */
  document.querySelectorAll("[data-year]").forEach(function (el) { el.textContent = new Date().getFullYear(); });

  /* 도구별 내 조회 수(내 브라우저에만) — 홈의 ‘내 클릭 반영’ 정렬에 가볍게 사용. 총 이용자 수가 아님. */
  try {
    var mm = location.pathname.match(/^\/tools\/([a-z0-9-]+)\//);
    if (mm) {
      var vk = "harukit:views", vv = {};
      try { vv = JSON.parse(localStorage.getItem(vk) || "{}") || {}; } catch (e) { vv = {}; }
      vv[mm[1]] = Math.min(99, (Number(vv[mm[1]]) || 0) + 1);
      localStorage.setItem(vk, JSON.stringify(vv));
    }
  } catch (e) {}
})();
