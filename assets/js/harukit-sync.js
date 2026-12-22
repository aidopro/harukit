/*!
 * harukit-sync.js v1.1.0 — 하루킷(harukit.kr) 비서 연동 경량 SDK
 * ────────────────────────────────────────────────────────────────────────
 *  · 외부 CDN 0개 — Supabase REST(PostgREST) + Realtime WebSocket(fetch 기반)
 *  · 연동 전/오프라인: 기존 localStorage 100% 그대로 동작 (아무것도 바꾸지 않음)
 *  · `?sync=CODE` 또는 위젯에서 8자 코드 입력 → 즉시 양방향 실시간 동기화
 *  · 피클 비서가 API 로 tool_states 를 쓰면 Realtime 으로 받아 화면을
 *    새로고침 없이 다시 그립니다 (storage 이벤트 합성 + 훅).
 *
 *  사용법 (도구 HTML 맨 끝에 한 줄):
 *    <script src="/assets/js/harukit-sync.js"></script>
 *  또는 설정을 함께:
 *    <script src="/assets/js/harukit-sync.js"
 *            data-supabase-url="https://<ref>.supabase.co"
 *            data-supabase-key="<anon key>"></script>
 *  또는 전역 설정:
 *    window.HARUKIT_SYNC_CONFIG = { url: '...', anonKey: '...' };
 *
 *  ※ 여기 들어가는 키는 anon(공개) 키뿐입니다. service_role 키는 절대
 *    브라우저/파일에 넣지 마세요 (볼트 named secret 전용).
 * ────────────────────────────────────────────────────────────────────────
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    var sdk = factory(root);
    root.HarukitSync = sdk;
    if (!root.HARUKIT_SYNC_NO_AUTO) {
      try { sdk.auto = sdk.autoInit(); } catch (e) {
        try { if (root.console && root.console.warn) root.console.warn('[harukit-sync] init failed', e); } catch (_) {}
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '1.1.0';
  /* 혼동 문자(0·1·I·L·O)를 뺀 32글자 알파벳 — 코드를 불러줘도 안 헷갈립니다 */
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var CODE_RE = /^[A-Z0-9]{8}$/;
  var SYNC_CODE_KEY = 'harukit:sync:code';

  /* 도구 slug → 기존 localStorage 키 매핑 (harukit.kr/tools/<slug>/ 기준) */
  var STORAGE_KEYS = {
    'ai-roast-report': 'harukit:ai-roast-report:v1',
    'auto-parcel-board': 'harukit:parcel-board:v1',
    'chess': 'harukit:chess:record:v1',
    'contract-shield': 'harukit:contract-shield:v1',
    'gifticon-radar': 'harukit:gifticon-radar:v1',
    'health-allinone': 'harukit:health-allinone',
    'janggi': 'harukit:janggi:record:v1',
    'life-receipt': 'harukit:life-receipt:v1',
    'lunch-roulette': 'harukit:lunch-roulette:v1',
    'meetup-hub': 'harukit:meetup-hub:v1',
    'morning-outfit-board': 'harukit:morning-outfit-board:v1',
    'omok': 'harukit:omok:record:v1',
    'othello': 'harukit:othello:record:v1',
    'pickle-language-school': 'harukit:pickle-language-school',
    'pro-drum-studio': 'harukit:pro-drum-studio',
    'racing': 'harukit:racing:v1',
    'secret-follow': 'harukit:secret-follow:v1',
    'ssalmeok-today': 'harukit:ssalmeok-today:v1',
    'subscription-radar': 'harukit:subs:v1',
    'tour-board': 'harukit:tour-board:v1',
    'travel-radar': 'harukit:travel-radar:v1',
    'travel-split': 'harukit:travel-split:v1',
    'where-to-go': 'harukit:where-to-go:v1'
  };

  /* ────────────────────────────── 유틸 ────────────────────────────── */

  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function trimUrl(u) { return String(u || '').replace(/\/+$/, ''); }
  function nowMs() { return Date.now(); }
  function toIso(ms) { try { return new Date(ms).toISOString(); } catch (e) { return ''; } }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function normalizeCode(raw) {
    var c = String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return CODE_RE.test(c) ? c : null;
  }
  function isValidCode(raw) { return normalizeCode(raw) !== null; }

  function generateCode() {
    var out = '';
    var i;
    var c = root && root.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      try {
        var buf = new Uint8Array(8);
        c.getRandomValues(buf);
        for (i = 0; i < 8; i++) out += ALPHABET.charAt(buf[i] % ALPHABET.length);
        return out;
      } catch (e) { out = ''; }
    }
    for (i = 0; i < 8; i++) out += ALPHABET.charAt(Math.floor(Math.random() * ALPHABET.length));
    return out;
  }

  function deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    var arrA = Object.prototype.toString.call(a) === '[object Array]';
    var arrB = Object.prototype.toString.call(b) === '[object Array]';
    if (arrA !== arrB) return false;
    var i, ka, kb;
    if (arrA) {
      if (a.length !== b.length) return false;
      for (i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
      return true;
    }
    ka = Object.keys(a);
    kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (i = 0; i < ka.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, ka[i])) return false;
      if (!deepEqual(a[ka[i]], b[ka[i]])) return false;
    }
    return true;
  }

  function safeJsonParse(text) {
    try { return JSON.parse(text); } catch (e) { return undefined; }
  }

  function readQueryParam(search, name) {
    var s = String(search || '');
    if (s.charAt(0) === '?') s = s.slice(1);
    if (!s) return null;
    var parts = s.split('&');
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      var eq = parts[i].indexOf('=');
      var k = eq === -1 ? parts[i] : parts[i].slice(0, eq);
      var v = eq === -1 ? '' : parts[i].slice(eq + 1);
      try {
        k = decodeURIComponent(k.replace(/\+/g, ' '));
        v = decodeURIComponent(v.replace(/\+/g, ' '));
      } catch (e) {}
      if (k === name) return v;
    }
    return null;
  }

  function detectSlug(locationObj, override) {
    if (override) return String(override).toLowerCase();
    var path = (locationObj && locationObj.pathname) || '/';
    var m = /\/tools\/([a-z0-9-]+)/i.exec(path);
    if (m) return m[1].toLowerCase();
    if (/^\/ideas(\/|$)/.test(path)) return 'ideas';
    return 'home';
  }

  function detectStorageKey(slug, storage, override) {
    if (override) return String(override);
    if (STORAGE_KEYS[slug]) return STORAGE_KEYS[slug];
    if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return null;
    var candidates = [];
    var i, k;
    try {
      for (i = 0; i < storage.length; i++) {
        k = storage.key(i);
        if (!k || k.indexOf('harukit:') !== 0) continue;
        if (k === 'harukit:theme' || k.indexOf('harukit:sync') === 0) continue;
        if (k.indexOf('harukit:' + slug) === 0) return k;
        candidates.push(k);
      }
    } catch (e) { return null; }
    return candidates.length === 1 ? candidates[0] : null;
  }

  function looksLikeJwt(v) {
    return typeof v === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
  }

  function memoryStorage() {
    var mem = {};
    return {
      length: 0,
      key: function () { return null; },
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; }
    };
  }

  function sdkError(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  /* ────────────────────────────── 위젯 마크업 ────────────────────────────── */

  var WIDGET_HTML =
    '<button type="button" class="hks__pill" aria-expanded="false" aria-controls="hksPanel">' +
      '<span class="hks__pillIco" aria-hidden="true">☁️</span>' +
      '<span class="hks__pillText">비서 연동</span>' +
      '<span class="hks__dot" data-state="local" aria-hidden="true"></span>' +
    '</button>' +
    '<div class="hks__panel" id="hksPanel" role="dialog" aria-label="하루킷 비서 연동" hidden>' +
      '<div class="hks__head">' +
        '<strong>비서 연동</strong>' +
        '<button type="button" class="hks__close" aria-label="비서 연동 위젯 닫기">×</button>' +
      '</div>' +
      '<div class="hks__statusRow">' +
        '<span class="hks__dot" data-state="local" aria-hidden="true"></span>' +
        '<span class="hks__statusText">로컬 전용</span>' +
        '<span class="hks__time"></span>' +
      '</div>' +
      '<div class="hks__codeBox" hidden>' +
        '<span class="hks__code" aria-label="연동 코드"></span>' +
        '<div class="hks__btns">' +
          '<button type="button" class="hks__btn" data-act="copy-code">코드 복사</button>' +
          '<button type="button" class="hks__btn hks__btn--ghost" data-act="copy-link">링크 복사</button>' +
        '</div>' +
      '</div>' +
      '<div class="hks__join">' +
        '<p class="hks__hint">8자 연동 코드를 넣으면 폰·PC·피클 비서가 같은 데이터를 실시간으로 주고받아요.</p>' +
        '<form class="hks__form" novalidate>' +
          '<input class="hks__input" type="text" maxlength="8" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="예: HARUKT22" aria-label="8자 연동 코드">' +
          '<button type="submit" class="hks__btn">연동하기</button>' +
        '</form>' +
        '<button type="button" class="hks__linkBtn" data-act="create">코드가 없나요? 새 연동 코드 만들기</button>' +
      '</div>' +
      '<div class="hks__ops" hidden>' +
        '<button type="button" class="hks__btn hks__btn--ghost" data-act="refresh">지금 동기화</button>' +
        '<button type="button" class="hks__btn hks__btn--ghost" data-act="leave">연동 해제</button>' +
      '</div>' +
      '<p class="hks__msg" role="status" aria-live="polite"></p>' +
    '</div>';

  var WIDGET_CSS =
    '#harukit-sync-widget.hks{position:fixed;right:16px;bottom:16px;z-index:2147483000;font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",system-ui,sans-serif;font-size:13px;line-height:1.45;letter-spacing:-.01em;color:#1b1917;text-align:left}' +
    '#harukit-sync-widget.hks[data-position="top"]{top:16px;bottom:auto}' +
    '#harukit-sync-widget .hks__pill{display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;border:1px solid rgba(0,0,0,.12);background:#fff;color:inherit;box-shadow:0 6px 20px rgba(0,0,0,.16);cursor:pointer;font:inherit;font-weight:700}' +
    '#harukit-sync-widget .hks__pill:hover{transform:translateY(-1px)}' +
    '#harukit-sync-widget .hks__pillText{white-space:nowrap}' +
    '#harukit-sync-widget .hks__dot{width:8px;height:8px;border-radius:50%;background:#9aa0a6;display:inline-block;flex:none}' +
    '#harukit-sync-widget .hks__dot[data-state="synced"]{background:#12b76a}' +
    '#harukit-sync-widget .hks__dot[data-state="connecting"]{background:#f5a524}' +
    '#harukit-sync-widget .hks__dot[data-state="offline"],#harukit-sync-widget .hks__dot[data-state="error"]{background:#f04438}' +
    '#harukit-sync-widget .hks__panel{position:absolute;right:0;bottom:calc(100% + 10px);width:min(330px,calc(100vw - 32px));background:#fff;border:1px solid rgba(0,0,0,.12);border-radius:16px;padding:14px;box-shadow:0 16px 44px rgba(0,0,0,.22)}' +
    '#harukit-sync-widget.hks[data-position="top"] .hks__panel{bottom:auto;top:calc(100% + 10px)}' +
    '#harukit-sync-widget .hks__panel[hidden]{display:none}' +
    '#harukit-sync-widget .hks__head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-size:14px}' +
    '#harukit-sync-widget .hks__close{border:0;background:transparent;color:inherit;font-size:20px;line-height:1;padding:2px 6px;cursor:pointer;opacity:.6;border-radius:8px}' +
    '#harukit-sync-widget .hks__close:hover{opacity:1}' +
    '#harukit-sync-widget .hks__statusRow{display:flex;align-items:center;gap:7px;margin-bottom:10px;font-size:12px;opacity:.82}' +
    '#harukit-sync-widget .hks__time{margin-left:auto;white-space:nowrap;opacity:.8}' +
    '#harukit-sync-widget .hks__codeBox{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}' +
    '#harukit-sync-widget .hks__codeBox[hidden],#harukit-sync-widget .hks__ops[hidden],#harukit-sync-widget .hks__join[hidden]{display:none}' +
    '#harukit-sync-widget .hks__code{display:block;font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:22px;font-weight:800;letter-spacing:.22em;text-align:center;padding:9px 6px 9px 14px;border-radius:10px;background:rgba(0,0,0,.06)}' +
    '#harukit-sync-widget .hks__btns{display:flex;gap:6px}' +
    '#harukit-sync-widget .hks__btn{flex:1;border:1px solid rgba(0,0,0,.14);background:#1b1917;color:#fff;border-radius:10px;padding:8px 10px;font:inherit;font-weight:700;cursor:pointer}' +
    '#harukit-sync-widget .hks__btn.hks__btn--ghost{background:transparent;color:inherit;font-weight:600}' +
    '#harukit-sync-widget .hks__btn:hover{opacity:.88}' +
    '#harukit-sync-widget .hks__hint{margin:0 0 8px;font-size:12px;opacity:.78}' +
    '#harukit-sync-widget .hks__form{display:flex;gap:6px;margin-bottom:8px}' +
    '#harukit-sync-widget .hks__input{flex:1;min-width:0;border:1px solid rgba(0,0,0,.18);border-radius:10px;padding:8px 10px;font:inherit;font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:transparent;color:inherit}' +
    '#harukit-sync-widget .hks__linkBtn{border:0;background:transparent;color:inherit;font:inherit;font-size:12px;text-decoration:underline;text-underline-offset:2px;cursor:pointer;padding:2px 0;opacity:.72}' +
    '#harukit-sync-widget .hks__linkBtn:hover{opacity:1}' +
    '#harukit-sync-widget .hks__ops{display:flex;gap:6px;margin-bottom:8px}' +
    '#harukit-sync-widget .hks__msg{margin:0;min-height:0;font-size:12px;word-break:keep-all}' +
    '#harukit-sync-widget .hks__msg[data-kind="ok"]{color:#0b7a4b}' +
    '#harukit-sync-widget .hks__msg[data-kind="err"]{color:#c72c2c}' +
    '[data-theme="dark"] #harukit-sync-widget.hks{color:#f3efe9}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__pill,[data-theme="dark"] #harukit-sync-widget .hks__panel{background:#211e1b;border-color:rgba(255,255,255,.14)}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__btn{background:#f3efe9;color:#1b1917;border-color:rgba(255,255,255,.18)}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__btn.hks__btn--ghost{background:transparent;color:inherit}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__code{background:rgba(255,255,255,.09)}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__input{border-color:rgba(255,255,255,.24)}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__msg[data-kind="ok"]{color:#4ade80}' +
    '[data-theme="dark"] #harukit-sync-widget .hks__msg[data-kind="err"]{color:#f87171}';

  /* ────────────────────────────── 인스턴스 ────────────────────────────── */

  function create(options) {
    var opts = options || {};
    var cfg = {
      url: trimUrl(opts.url || ''),
      anonKey: String(opts.anonKey || ''),
      realtime: opts.realtime !== false,
      widget: opts.widget !== false,
      position: opts.position === 'top' ? 'top' : 'bottom',
      pollMs: typeof opts.pollMs === 'number' ? opts.pollMs : 12000,
      debounceMs: typeof opts.debounceMs === 'number' ? opts.debounceMs : 450,
      label: String(opts.label || '내 하루킷').slice(0, 40),
      storageKey: opts.storageKey || null,
      slug: opts.slug || null
    };
    var configured = !!(cfg.url && cfg.anonKey);

    var doc = opts.document !== undefined ? opts.document : (typeof document !== 'undefined' ? document : null);
    var win = opts.window !== undefined ? opts.window : (typeof window !== 'undefined' ? window : null);
    var loc = opts.location || (win && win.location) || (root && root.location) ||
      { pathname: '/', search: '', origin: 'https://harukit.kr', href: 'https://harukit.kr/' };
    var fetchImpl = opts.fetch || (root && typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
    var WSImpl = opts.WebSocket !== undefined ? opts.WebSocket : (root && typeof root.WebSocket === 'function' ? root.WebSocket : null);
    var StorageCtor = opts.Storage !== undefined ? opts.Storage : (root && typeof root.Storage === 'function' ? root.Storage : null);
    var storage = opts.storage || null;
    if (!storage) {
      try {
        if (root && root.localStorage) { root.localStorage.getItem('__hks_probe__'); storage = root.localStorage; }
      } catch (e) { storage = null; }
    }
    if (!storage) storage = memoryStorage();

    var setT = null, clearT = null;
    try {
      if (typeof opts.setTimeout === 'function') {
        setT = opts.setTimeout;
        clearT = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : function () {};
      } else if (root && typeof root.setTimeout === 'function') {
        setT = root.setTimeout.bind(root);
        clearT = root.clearTimeout ? root.clearTimeout.bind(root) : function () {};
      } else if (typeof setTimeout === 'function') {
        setT = setTimeout;
        clearT = clearTimeout;
      }
    } catch (e) { setT = null; clearT = null; }

    var slug = cfg.slug ? String(cfg.slug).toLowerCase() : detectSlug(loc, null);
    var state = {
      slug: slug,
      storageKey: detectStorageKey(slug, storage, cfg.storageKey),
      code: null,
      status: 'local',         // local | connecting | synced | offline | error
      lastSyncAt: 0,
      lastSeenUpdatedAt: null,
      lastError: null,
      pendingPush: null,
      destroyed: false
    };

    var listeners = {};
    var refreshFns = [];
    var applyingRemote = false;
    var pushing = false;
    var pushTimer = null;
    var pollTimer = null;
    var hbTimer = null;
    var reconnectTimer = null;
    var reconnectDelay = 1500;
    var ws = null;
    var joinRef = null;
    var refSeq = 0;
    var hookInstalled = false;
    var widgetEls = null;
    var ready = null;

    /* ── 이벤트 ── */
    function on(ev, fn) {
      if (typeof fn !== 'function') return function () {};
      (listeners[ev] = listeners[ev] || []).push(fn);
      return function () { off(ev, fn); };
    }
    function off(ev, fn) {
      var arr = listeners[ev];
      if (!arr) return;
      var i = arr.indexOf(fn);
      if (i !== -1) arr.splice(i, 1);
    }
    function emit(ev, detail) {
      var arr = listeners[ev];
      if (!arr) return;
      arr = arr.slice();
      for (var i = 0; i < arr.length; i++) {
        try { arr[i](detail); } catch (e) {}
      }
    }

    /* ── 상태/메타 ── */
    function setStatus(s) {
      if (state.status === s) return;
      state.status = s;
      emit('status', s);
      updateWidget();
    }
    function touchSynced(row) {
      state.lastSyncAt = nowMs();
      if (row && row.updated_at) state.lastSeenUpdatedAt = row.updated_at;
      updateWidget();
    }
    function metaKey(name) { return 'harukit:sync:' + name + ':' + state.slug; }
    function getMeta(k) { try { return storage.getItem(k); } catch (e) { return null; } }
    function setMeta(k, v) { try { storage.setItem(k, String(v)); } catch (e) {} }

    /* ── REST (PostgREST) ── */
    function apiUrl(path) { return cfg.url.replace(/\/+$/, '') + path; }
    function rest(method, path, body, prefer) {
      if (!fetchImpl) return Promise.reject(sdkError('no_fetch', 'fetch를 쓸 수 없어요.'));
      var headers = {
        'apikey': cfg.anonKey,
        'Authorization': 'Bearer ' + cfg.anonKey,
        'Accept': 'application/json'
      };
      var init = { method: method, headers: headers };
      if (body !== undefined && body !== null) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      if (prefer) headers['Prefer'] = prefer;
      return Promise.resolve().then(function () {
        return fetchImpl(apiUrl(path), init);
      }).then(function (res) {
        if (!res || !res.ok) {
          var status = res ? res.status : 0;
          return Promise.resolve(res && typeof res.text === 'function' ? res.text() : '').catch(function () { return ''; }).then(function (t) {
            var err = sdkError('http_' + status, 'Supabase ' + status + (t ? ': ' + String(t).slice(0, 200) : ''));
            err.status = status;
            throw err;
          });
        }
        if (res.status === 204) return null;
        if (typeof res.text !== 'function') return null;
        return res.text().then(function (t) {
          if (!t) return null;
          var v = safeJsonParse(t);
          return v === undefined ? t : v;
        });
      });
    }

    function workspaceExists(code) {
      return rest('GET', '/rest/v1/sync_workspaces?sync_code=eq.' + enc(code) + '&select=sync_code&limit=1')
        .then(function (rows) { return !!(rows && rows.length); });
    }

    function createWorkspaceRow(code, label) {
      var row = {
        sync_code: code,
        owner_label: String(label || cfg.label || '내 하루킷').slice(0, 40)
      };
      return rest('POST', '/rest/v1/sync_workspaces', [row], 'return=minimal');
    }

    function fetchRemoteRow() {
      if (!state.code) return Promise.resolve(null);
      var path = '/rest/v1/tool_states?sync_code=eq.' + enc(state.code) +
        '&tool_slug=eq.' + enc(state.slug) +
        '&select=payload,updated_by,updated_at&limit=1';
      return rest('GET', path).then(function (rows) { return (rows && rows[0]) || null; });
    }

    function pushState(payload, updatedBy) {
      var by = updatedBy === 'pickle' ? 'pickle' : 'user';
      var row = { sync_code: state.code, tool_slug: state.slug, payload: payload, updated_by: by };
      return rest('POST', '/rest/v1/tool_states?on_conflict=sync_code,tool_slug', [row],
        'resolution=merge-duplicates,return=representation')
        .then(function (rows) {
          var saved = (rows && rows[0]) || row;
          state.lastError = null;
          setStatus('synced');
          touchSynced(saved);
          setMeta(metaKey('seen'), saved.updated_at || '');
          emit('pushed', { payload: payload, updated_by: by, updated_at: saved.updated_at || null });
          return saved;
        });
    }

    /* ── 로컬 상태 읽기/쓰기 ── */
    function readLocal() {
      if (!state.storageKey) return null;
      try {
        var raw = storage.getItem(state.storageKey);
        if (raw == null) return null;
        var v = safeJsonParse(raw);
        return v === undefined ? null : v;
      } catch (e) { return null; }
    }

    function adoptStorageKeyIfNeeded(key) {
      if (state.storageKey) return;
      if (!key || key.indexOf('harukit:') !== 0) return;
      if (key === 'harukit:theme' || key.indexOf('harukit:sync') === 0) return;
      state.storageKey = String(key);
    }

    function handleLocalWrite(key) {
      if (state.destroyed) return;
      adoptStorageKeyIfNeeded(key);
      if (!state.storageKey || key !== state.storageKey) return;
      if (applyingRemote) return;
      var raw = null;
      try { raw = storage.getItem(state.storageKey); } catch (e) {}
      if (raw == null) return;
      var payload = safeJsonParse(raw);
      if (payload === undefined) return;
      setMeta(metaKey('local-at'), String(nowMs()));
      if (!state.code) return;          // 코드 없으면 기존 localStorage 전용 그대로
      if (!configured) return;
      state.pendingPush = payload;
      if (pushTimer && clearT) clearT(pushTimer);
      if (!setT) { flushPush(); return; }
      pushTimer = setT(function () { pushTimer = null; flushPush(); }, cfg.debounceMs);
    }

    function flushPush() {
      if (!configured || !state.code || state.destroyed) return Promise.resolve(false);
      if (state.pendingPush == null) return Promise.resolve(false);
      if (pushing) return Promise.resolve(false);
      var payload = state.pendingPush;
      pushing = true;
      return pushState(payload, 'user').then(function () {
        pushing = false;
        if (state.pendingPush === payload) state.pendingPush = null;
        if (state.pendingPush != null) {
          // 푸시 중 또 바뀌었으면 한 번 더
          if (setT) { pushTimer = setT(function () { pushTimer = null; flushPush(); }, 50); }
        }
        return true;
      }, function (err) {
        pushing = false;
        state.lastError = String((err && err.message) || err);
        setStatus('offline');
        return false;
      });
    }

    /* ── 원격 → 화면 적용 ── */
    function makeStorageEvent(newRaw, oldRaw) {
      if (!win || typeof win.dispatchEvent !== 'function') return null;
      try {
        if (typeof win.StorageEvent === 'function') {
          return new win.StorageEvent('storage', {
            key: state.storageKey,
            newValue: newRaw,
            oldValue: oldRaw,
            storageArea: storage,
            url: loc.href || ''
          });
        }
      } catch (e) {}
      try {
        if (win.document && typeof win.document.createEvent === 'function') {
          var ev = win.document.createEvent('Event');
          ev.initEvent('storage', false, false);
          ev.key = state.storageKey;
          ev.newValue = newRaw;
          ev.oldValue = oldRaw;
          return ev;
        }
      } catch (e) {}
      return null;
    }

    function makeCustomEvent(name, detail) {
      if (!win || typeof win.dispatchEvent !== 'function') return null;
      try {
        if (typeof win.CustomEvent === 'function') return new win.CustomEvent(name, { detail: detail });
      } catch (e) {}
      try {
        if (win.document && typeof win.document.createEvent === 'function') {
          var ev = win.document.createEvent('CustomEvent');
          ev.initCustomEvent(name, false, false, detail);
          return ev;
        }
      } catch (e) {}
      return null;
    }

    function notifyTool(payload, oldRaw, row) {
      var newRaw = JSON.stringify(payload);
      var info = { payload: payload, updated_by: row && row.updated_by, updated_at: row && row.updated_at };
      /* 1) 도구가 직접 등록한 리프레시 훅 */
      if (win && typeof win.HARUKIT_TOOL_REFRESH === 'function') {
        try { win.HARUKIT_TOOL_REFRESH(payload, info); } catch (e) {}
      }
      for (var i = 0; i < refreshFns.length; i++) {
        try { refreshFns[i](payload, info); } catch (e) {}
      }
      /* 2) storage 리스너가 있는 도구는 합성 storage 이벤트로 스스로 다시 그린다 */
      try {
        var se = makeStorageEvent(newRaw, oldRaw);
        if (se) win.dispatchEvent(se);
      } catch (e) {}
      /* 3) 커스텀 이벤트 */
      try {
        var ce = makeCustomEvent('harukit:sync:applied', info);
        if (ce) win.dispatchEvent(ce);
      } catch (e) {}
    }

    function applyRow(row, source) {
      if (!row || row.payload === undefined || row.payload === null) return false;
      var local = readLocal();
      if (local !== null && deepEqual(local, row.payload)) {
        touchSynced(row);
        if (state.status !== 'synced') setStatus('synced');
        return false;
      }
      var oldRaw = null;
      try { if (state.storageKey) oldRaw = storage.getItem(state.storageKey); } catch (e) {}
      if (state.storageKey) {
        applyingRemote = true;
        try { storage.setItem(state.storageKey, JSON.stringify(row.payload)); } catch (e) {}
        applyingRemote = false;
      }
      state.pendingPush = null;
      state.lastError = null;
      setStatus('synced');
      touchSynced(row);
      emit('applied', {
        payload: row.payload,
        updated_by: row.updated_by || null,
        updated_at: row.updated_at || null,
        source: source || 'remote',
        slug: state.slug
      });
      notifyTool(row.payload, oldRaw, row);
      return true;
    }

    /* ── 당겨오기/맞추기 ── */
    function reconcile() {
      return fetchRemoteRow().then(function (row) {
        var local = readLocal();
        if (!row) {
          if (local !== null) {
            return pushState(local, 'user').then(function () { return 'pushed'; });
          }
          setStatus('synced');
          return 'empty';
        }
        if (local !== null && deepEqual(local, row.payload)) {
          touchSynced(row);
          setStatus('synced');
          return 'same';
        }
        var localAt = Number(getMeta(metaKey('local-at')) || 0);
        var remoteAt = Date.parse(row.updated_at) || 0;
        if (local !== null && localAt > remoteAt) {
          return pushState(local, 'user').then(function () { return 'pushed'; });
        }
        applyRow(row, 'pull');
        return 'applied';
      }, function (err) {
        state.lastError = String((err && err.message) || err);
        setStatus('offline');
        return 'error';
      });
    }

    function pullCompare() {
      return fetchRemoteRow().then(function (row) {
        if (!row) return;
        var local = readLocal();
        if (local === null || !deepEqual(local, row.payload)) {
          applyRow(row, 'pull');
        } else {
          touchSynced(row);
        }
      }, function (err) {
        state.lastError = String((err && err.message) || err);
        setStatus('offline');
      });
    }

    function pollOnce() {
      if (!configured || !state.code || state.destroyed) return Promise.resolve();
      if (state.pendingPush != null) {
        return flushPush().then(function (ok) {
          if (ok || state.pendingPush != null) return;
          return pullCompare();
        });
      }
      return pullCompare();
    }

    /* ── Realtime WebSocket (Supabase Realtime Phoenix 프로토콜) ── */
    function realtimeConnected() {
      try { return !!(ws && ws.readyState === 1); } catch (e) { return false; }
    }

    function buildWsUrl() {
      if (!cfg.url || !cfg.anonKey) return null;
      var base = cfg.url.replace(/\/+$/, '');
      if (base.indexOf('https://') === 0) base = 'wss://' + base.slice(8);
      else if (base.indexOf('http://') === 0) base = 'ws://' + base.slice(7);
      else return null;
      return base + '/realtime/v1/websocket?apikey=' + enc(cfg.anonKey) + '&vsn=1.0.0';
    }

    function sendWs(obj) {
      try {
        if (ws && ws.readyState === 1 && typeof ws.send === 'function') ws.send(JSON.stringify(obj));
      } catch (e) {}
    }

    function startHeartbeat() {
      stopHeartbeat();
      if (!setT) return;
      (function beat() {
        hbTimer = setT(function () {
          hbTimer = null;
          if (!ws) return;
          sendWs({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: 'hb' + (++refSeq) });
          beat();
        }, 25000);
      })();
    }
    function stopHeartbeat() {
      if (hbTimer && clearT) clearT(hbTimer);
      hbTimer = null;
    }

    function joinChannel() {
      if (!ws) return;
      refSeq += 1;
      joinRef = String(refSeq);
      var payload = {
        config: {
          postgres_changes: [
            { event: '*', schema: 'public', table: 'tool_states', filter: 'sync_code=eq.' + state.code }
          ]
        }
      };
      if (looksLikeJwt(cfg.anonKey)) payload.access_token = cfg.anonKey;
      sendWs({
        topic: 'realtime:harukit-sync-' + String(state.code).toLowerCase(),
        event: 'phx_join',
        payload: payload,
        ref: joinRef,
        join_ref: joinRef
      });
    }

    function handleWsMessage(raw) {
      var msg = typeof raw === 'string' ? safeJsonParse(raw) : raw;
      if (!msg || typeof msg !== 'object') return;
      if (msg.event === 'phx_reply' && msg.ref === joinRef) {
        var ok = !!(msg.payload && msg.payload.status === 'ok');
        if (ok) {
          state.lastError = null;
          setStatus('synced');
          touchSynced(null);
          emit('realtime:joined', {});
        } else {
          state.lastError = 'realtime join failed';
          emit('error', msg.payload || msg);
          setStatus('error');
        }
        return;
      }
      if (msg.event === 'postgres_changes') {
        var data = (msg.payload && msg.payload.data) || msg.payload || {};
        var record = data.record || data.new || null;
        var type = data.type || data.eventType || 'UPDATE';
        if (!record || record.tool_slug !== state.slug) return;
        if (type === 'DELETE') return;
        applyRow({
          payload: record.payload,
          updated_by: record.updated_by || null,
          updated_at: record.updated_at || null
        }, 'realtime');
        return;
      }
      if (msg.event === 'phx_error' || msg.event === 'phx_close') {
        if (msg.topic && msg.topic.indexOf('realtime:harukit-sync-') === 0) {
          joinRef = null;
          if (state.code) setStatus('offline');
        }
      }
    }

    function scheduleReconnect() {
      if (reconnectTimer || state.destroyed || !setT) return;
      reconnectTimer = setT(function () {
        reconnectTimer = null;
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
        if (!state.code || state.destroyed) return;
        startRealtime();
      }, reconnectDelay);
    }

    function startRealtime() {
      if (!cfg.realtime || !WSImpl || !state.code || state.destroyed) return;
      if (ws) return;
      var url = buildWsUrl();
      if (!url) return;
      var current;
      try { current = new WSImpl(url); } catch (e) { ws = null; scheduleReconnect(); return; }
      ws = current;
      current.onopen = function () {
        if (current !== ws) return;
        joinChannel();
        startHeartbeat();
      };
      current.onmessage = function (ev) {
        if (current !== ws) return;
        handleWsMessage(ev && ev.data !== undefined ? ev.data : ev);
      };
      current.onclose = function () {
        if (current !== ws) return;
        stopHeartbeat();
        ws = null;
        joinRef = null;
        if (state.code && !state.destroyed) {
          setStatus('offline');
          scheduleReconnect();
        }
      };
      current.onerror = function () {};
    }

    function stopSync() {
      if (pushTimer && clearT) clearT(pushTimer);
      pushTimer = null;
      if (reconnectTimer && clearT) clearT(reconnectTimer);
      reconnectTimer = null;
      if (pollTimer && clearT) clearT(pollTimer);
      pollTimer = null;
      stopHeartbeat();
      if (ws) {
        try {
          ws.onopen = null; ws.onmessage = null; ws.onclose = null; ws.onerror = null;
          if (typeof ws.close === 'function') ws.close();
        } catch (e) {}
        ws = null;
      }
      joinRef = null;
      reconnectDelay = 1500;
    }

    function schedulePoll() {
      if (!setT || cfg.pollMs <= 0) return;
      if (pollTimer || !state.code || state.destroyed) return;
      var wait = realtimeConnected() ? cfg.pollMs : Math.min(cfg.pollMs, 4000);
      pollTimer = setT(function () {
        pollTimer = null;
        if (!state.code || state.destroyed) return;
        pollOnce().then(function () {
          if (state.code && !state.destroyed) schedulePoll();
        }, function () {
          if (state.code && !state.destroyed) schedulePoll();
        });
      }, wait);
    }

    /* ── 코드 활성화 ── */
    function persistCode(code) {
      try { storage.setItem(SYNC_CODE_KEY, code); } catch (e) {}
    }
    function clearPersistedCode() {
      try { storage.removeItem(SYNC_CODE_KEY); } catch (e) {}
    }

    function activateCode(code) {
      stopSync();
      state.code = code;
      state.pendingPush = null;
      persistCode(code);
      setStatus('connecting');
      emit('code', code);
      updateWidget();
      var p = reconcile().then(function (result) {
        if (state.code === code && !state.destroyed) {
          startRealtime();
          schedulePoll();
          updateWidget();
        }
        return result;
      });
      return p;
    }

    function setCode(raw, options2) {
      if (!configured) return Promise.reject(sdkError('unconfigured', '동기화 서버가 아직 설정되지 않았어요.'));
      var code = normalizeCode(raw);
      if (!code) return Promise.reject(sdkError('invalid_code', '연동 코드는 영문·숫자 8자예요.'));
      return workspaceExists(code).then(function (exists) {
        if (!exists && !(options2 && options2.create)) {
          throw sdkError('not_found', '연동 코드를 찾을 수 없어요. 코드를 다시 확인해 주세요.');
        }
        if (!exists) return createWorkspaceRow(code, (options2 && options2.label) || cfg.label);
        return null;
      }).then(function () {
        return activateCode(code);
      });
    }

    function createWorkspace(label) {
      if (!configured) return Promise.reject(sdkError('unconfigured', '동기화 서버가 아직 설정되지 않았어요.'));
      var attempts = 0;
      function tryOnce() {
        attempts += 1;
        var code = generateCode();
        return createWorkspaceRow(code, label || cfg.label).then(function () {
          return activateCode(code).then(function () { return code; });
        }, function (err) {
          if (attempts < 5) return tryOnce();
          throw err;
        });
      }
      return tryOnce();
    }

    function leave() {
      stopSync();
      state.code = null;
      state.pendingPush = null;
      clearPersistedCode();
      setStatus('local');
      emit('code', null);
      updateWidget();
    }

    function refresh() {
      if (!state.code || !configured) return Promise.resolve(false);
      return pollOnce().then(function () { return true; }, function () { return false; });
    }

    function destroy() {
      state.destroyed = true;
      stopSync();
      emit('destroy', null);
    }

    /* ── 로컬 쓰기 훅 (도구 코드 수정 없이 자동 감지) ── */
    function installStorageHook() {
      if (hookInstalled) return;
      if (!StorageCtor || !StorageCtor.prototype) return;
      var proto = StorageCtor.prototype;
      if (proto.__harukitSyncPatched) { hookInstalled = true; return; }
      var orig = proto.setItem;
      if (typeof orig !== 'function') return;
      proto.setItem = function (k, v) {
        var r = orig.apply(this, arguments);
        try {
          if (this === storage && !applyingRemote) handleLocalWrite(String(k), v);
        } catch (e) {}
        return r;
      };
      proto.__harukitSyncPatched = true;
      hookInstalled = true;
    }

    /* ── 위젯 (자동 렌더링) ── */
    function formatClock(ts) {
      var d = new Date(ts);
      if (isNaN(d.getTime())) return '';
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }

    function setMsg(text, kind) {
      if (!widgetEls || !widgetEls.msg) return;
      widgetEls.msg.textContent = text || '';
      if (kind) widgetEls.msg.setAttribute('data-kind', kind);
      else widgetEls.msg.removeAttribute('data-kind');
    }

    function fallbackCopy(text) {
      try {
        if (!doc || typeof doc.createElement !== 'function' || !doc.body) return false;
        var ta = doc.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        if (typeof ta.select === 'function') ta.select();
        var ok = false;
        try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
        doc.body.removeChild(ta);
        return !!ok;
      } catch (e) { return false; }
    }

    function copyText(text) {
      try {
        if (win && win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
          return win.navigator.clipboard.writeText(String(text)).then(function () { return true; }, function () { return fallbackCopy(String(text)); });
        }
      } catch (e) {}
      return Promise.resolve(fallbackCopy(String(text)));
    }

    function buildShareLink() {
      var origin = loc.origin || '';
      var path = loc.pathname || '/';
      var q = String(loc.search || '').replace(/^\?/, '').split('&').filter(function (p) {
        return p && !/^(sync|code)=/i.test(p);
      });
      q.push('sync=' + state.code);
      return origin + path + '?' + q.join('&');
    }

    function togglePanel(forceOpen) {
      if (!widgetEls) return;
      var panel = widgetEls.panel;
      var willOpen = forceOpen === undefined ? !!panel.hidden : !!forceOpen;
      panel.hidden = !willOpen;
      widgetEls.pill.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      widgetEls.host.setAttribute('data-open', willOpen ? '1' : '0');
    }

    function updateWidget() {
      if (!widgetEls) return;
      var s = state.status;
      var text;
      if (!configured) text = '로컬 전용 · 동기화 서버 미설정';
      else if (!state.code) text = '로컬 전용 · 연동 전';
      else if (s === 'connecting') text = '연결 중…';
      else if (s === 'synced') text = '실시간 동기화 중';
      else if (s === 'offline') text = '오프라인 · 재연결 대기';
      else if (s === 'error') text = '동기화 오류';
      else text = '로컬 전용';
      widgetEls.statusText.textContent = text;
      var dotState = (!configured || !state.code) ? 'local' : (s === 'local' ? 'connecting' : s);
      for (var i = 0; i < widgetEls.statusDots.length; i++) {
        widgetEls.statusDots[i].setAttribute('data-state', dotState);
      }
      widgetEls.time.textContent = state.lastSyncAt ? ('· ' + formatClock(state.lastSyncAt) + ' 동기화') : '';
      var hasCode = !!state.code;
      widgetEls.codeBox.hidden = !hasCode;
      widgetEls.ops.hidden = !hasCode;
      widgetEls.join.hidden = hasCode;
      widgetEls.pillText.textContent = hasCode ? ('비서 연동 · ' + state.code) : '비서 연동';
      widgetEls.code.textContent = hasCode ? state.code : '';
      widgetEls.host.setAttribute('data-status', s);
    }

    function bindWidget() {
      var w = widgetEls;
      if (w.pill && w.pill.addEventListener) {
        w.pill.addEventListener('click', function () { togglePanel(); });
      }
      if (w.closeBtn && w.closeBtn.addEventListener) {
        w.closeBtn.addEventListener('click', function () { togglePanel(false); });
      }
      if (w.form && w.form.addEventListener) {
        w.form.addEventListener('submit', function (ev) {
          if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
          var raw = w.input ? w.input.value : '';
          setMsg('');
          setCode(raw).then(function () {
            setMsg('연동됐어요! 이제 실시간으로 동기화돼요.', 'ok');
            if (w.input) w.input.value = '';
          }, function (err) {
            setMsg((err && err.message) || '연동에 실패했어요.', 'err');
          });
        });
      }
      if (w.input && w.input.addEventListener) {
        w.input.addEventListener('input', function () {
          w.input.value = String(w.input.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
        });
      }
      if (w.host && w.host.addEventListener) {
        w.host.addEventListener('click', function (ev) {
          var t = ev && ev.target;
          var guard = 0;
          while (t && t !== w.host && guard < 12) {
            var act = t.getAttribute ? t.getAttribute('data-act') : null;
            if (act) break;
            t = t.parentNode;
            guard += 1;
          }
          if (!t || t === w.host || !t.getAttribute) return;
          var action = t.getAttribute('data-act');
          if (action === 'copy-code') {
            if (!state.code) return;
            copyText(state.code).then(function (ok) {
              setMsg(ok ? ('연동 코드를 복사했어요: ' + state.code) : '복사에 실패했어요. 코드를 길게 눌러 복사해 주세요.', ok ? 'ok' : 'err');
            });
          } else if (action === 'copy-link') {
            if (!state.code) return;
            copyText(buildShareLink()).then(function (ok) {
              setMsg(ok ? '연동 링크를 복사했어요. 다른 기기에서 열면 바로 연결돼요.' : '링크 복사에 실패했어요.', ok ? 'ok' : 'err');
            });
          } else if (action === 'create') {
            if (!configured) { setMsg('동기화 서버가 아직 설정되지 않았어요.', 'err'); return; }
            setMsg('새 연동 코드를 만드는 중…');
            createWorkspace().then(function (code) {
              setMsg('새 연동 코드를 만들었어요: ' + code, 'ok');
            }, function (err) {
              setMsg((err && err.message) || '코드를 만들지 못했어요.', 'err');
            });
          } else if (action === 'refresh') {
            setMsg('동기화하는 중…');
            refresh().then(function () { setMsg('방금 동기화했어요.', 'ok'); });
          } else if (action === 'leave') {
            leave();
            setMsg('연동을 해제했어요. 데이터는 이 브라우저에 그대로 남아요.', 'ok');
          }
        });
        w.host.addEventListener('keydown', function (ev) {
          if (ev && (ev.key === 'Escape' || ev.keyCode === 27)) togglePanel(false);
        });
      }
    }

    function renderWidget() {
      if (!doc || cfg.widget === false) return;
      if (!doc.body || typeof doc.createElement !== 'function') return;
      if (widgetEls) return;
      var host = doc.getElementById ? doc.getElementById('harukit-sync-widget') : null;
      if (!host) {
        host = doc.createElement('div');
        host.id = 'harukit-sync-widget';
        host.innerHTML = WIDGET_HTML;
        var style = doc.getElementById ? doc.getElementById('harukit-sync-style') : null;
        if (!style) {
          style = doc.createElement('style');
          style.id = 'harukit-sync-style';
          style.textContent = WIDGET_CSS;
          (doc.head || doc.documentElement || doc.body).appendChild(style);
        }
        doc.body.appendChild(host);
      }
      host.className = 'hks';
      host.setAttribute('data-position', cfg.position);
      widgetEls = {
        host: host,
        pill: host.querySelector('.hks__pill'),
        pillText: host.querySelector('.hks__pillText'),
        panel: host.querySelector('.hks__panel'),
        statusText: host.querySelector('.hks__statusText'),
        statusDots: host.querySelectorAll('.hks__dot'),
        time: host.querySelector('.hks__time'),
        codeBox: host.querySelector('.hks__codeBox'),
        code: host.querySelector('.hks__code'),
        join: host.querySelector('.hks__join'),
        ops: host.querySelector('.hks__ops'),
        input: host.querySelector('.hks__input'),
        msg: host.querySelector('.hks__msg'),
        closeBtn: host.querySelector('.hks__close'),
        form: host.querySelector('.hks__form')
      };
      bindWidget();
      updateWidget();
    }

    /* ── 프롬프트 + 연동 코드 원클릭 합본 (2026-12-22) ──
     *  · `✦ 피클 비서로 채우기` 모달의 복사 버튼을 누르면
     *    프롬프트 끝에 `[하루킷 실시간 연동] 코드: … · 도구: … · 주소: …?sync=…` 한 줄을
     *    자동으로 붙여 클립보드에 넣습니다.
     *  · 아직 연동 코드가 없으면 새 8자 코드를 자동 발급·등록하고 위젯에도 즉시 반영합니다.
     *  · 피클 프롬프트 모달/프롬프트 텍스트일 때만 동작하며 일반 입력창 복사에는 끼어들지 않습니다. */
    var promptInstalled = false;
    var promptPending = false;
    var promptFailed = false;
    var promptObserver = null;
    var codePromise = null;
    var PROMPT_DIALOG_SEL = 'dialog#pickleDialog[open], dialog.pk[open], dialog.pk-dialog[open], dialog#pk-dialog[open]';
    var PROMPT_CSS =
      '.hks-prompt-code{margin:8px 0 0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;font-weight:700;line-height:1.5;padding:8px 10px;border-radius:10px;border:1.5px dashed currentColor;opacity:.94;text-align:left}' +
      '.hks-prompt-code b{font-weight:800;letter-spacing:.06em}' +
      '.hks-prompt-code[data-state="ready"]{border-style:solid}' +
      '.hks-prompt-code[data-state="err"]{border-style:dotted}' +
      '.hks-prompt-code small{display:block;width:100%;font-family:Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;font-size:10.5px;font-weight:600;opacity:.72;letter-spacing:-.01em;line-height:1.45}';

    function integrationLine(code) {
      var sl = state.slug || 'home';
      var origin = (loc && loc.origin) || 'https://harukit.kr';
      var path = (loc && loc.pathname) || ('/tools/' + sl + '/');
      path = String(path).replace(/index\.html$/i, '');
      if (path.charAt(path.length - 1) !== '/') path += '/';
      var url = origin + path + '?sync=' + code;
      return '[하루킷 실시간 연동] 코드: ' + code + ' · 도구: ' + sl + ' · 주소: ' + url;
    }

    function augmentPrompt(text, code) {
      var s = String(text == null ? '' : text);
      if (s.indexOf('[하루킷 실시간 연동]') !== -1) return s;
      return s.replace(/\s+$/, '') + '\n\n' + integrationLine(code);
    }

    function ensureCode() {
      if (!configured) return Promise.reject(sdkError('unconfigured', '동기화 서버가 아직 설정되지 않았어요.'));
      if (state.code) return Promise.resolve(state.code);
      if (codePromise) return codePromise;
      codePromise = createWorkspace().then(function (code) {
        codePromise = null;
        try { updateWidget(); } catch (e) {}
        return code;
      }, function (err) {
        codePromise = null;
        throw err;
      });
      return codePromise;
    }

    function promptEnsureCode() {
      if (state.code) { refreshPromptBadges(); return Promise.resolve(state.code); }
      if (!configured) { refreshPromptBadges(); return Promise.reject(sdkError('unconfigured', '동기화 서버가 아직 설정되지 않았어요.')); }
      promptPending = true;
      promptFailed = false;
      refreshPromptBadges();
      return ensureCode().then(function (code) {
        promptPending = false;
        promptFailed = false;
        refreshPromptBadges();
        return code;
      }, function (err) {
        promptPending = false;
        promptFailed = true;
        refreshPromptBadges();
        throw err;
      });
    }

    function looksLikePrompt(t) {
      var s = String(t == null ? '' : t);
      if (!s) return false;
      if (s.indexOf('[하루킷 실시간 연동]') !== -1) return false;
      return s.indexOf('피클아,') === 0 || /(^|\n)\s*피클아[,，]?\s/.test(s);
    }
    function openPromptDialogEl() {
      if (!doc || typeof doc.querySelectorAll !== 'function') return null;
      var list = doc.querySelectorAll(PROMPT_DIALOG_SEL);
      for (var i = 0; i < list.length; i++) {
        var d = list[i];
        if (d && typeof d.querySelector === 'function' && d.querySelector('textarea')) return d;
      }
      return null;
    }
    function dialogPromptText(dlg) {
      if (!dlg || typeof dlg.querySelector !== 'function') return '';
      var ta = dlg.querySelector('textarea');
      return ta ? String(ta.value || '') : '';
    }
    function shouldAugmentPrompt(text) {
      var t = String(text == null ? '' : text);
      if (!t) return false;
      if (t.indexOf('[하루킷 실시간 연동]') !== -1) return false;
      if (looksLikePrompt(t)) return true;
      var dlg = openPromptDialogEl();
      if (dlg) {
        var v = dialogPromptText(dlg);
        if (v && (t === v || t.indexOf(v) === 0 || v.indexOf(t) === 0)) return true;
      }
      return false;
    }

    function renderPromptBadge(badge) {
      if (!badge) return;
      if (state.code) {
        badge.setAttribute('data-state', 'ready');
        badge.innerHTML = '✓ 연동 코드 자동 포함: <b>' + state.code + '</b><small>복사하면 프롬프트 끝에 [하루킷 실시간 연동] 코드·도구 주소가 함께 붙어요.</small>';
      } else if (!configured) {
        badge.setAttribute('data-state', 'off');
        badge.textContent = '실시간 연동 서버 미설정 — 프롬프트만 복사돼요.';
      } else if (promptFailed) {
        badge.setAttribute('data-state', 'err');
        badge.innerHTML = '연동 코드 자동 발급 실패 — 프롬프트만 복사돼요. <small>잠시 후 복사 버튼을 다시 누르면 다시 시도해요.</small>';
      } else {
        badge.setAttribute('data-state', 'pending');
        badge.innerHTML = '연동 코드 자동 발급 중… <small>복사하면 프롬프트 끝에 [하루킷 실시간 연동] 줄이 함께 붙어요.</small>';
      }
    }
    function decoratePromptDialog(dlg) {
      if (!dlg || typeof dlg.querySelector !== 'function') return null;
      var ta = dlg.querySelector('#pkText, #pk-prompt-text, textarea');
      if (!ta || !ta.parentNode) return null;
      var badge = dlg.querySelector('.hks-prompt-code');
      if (!badge) {
        badge = doc.createElement('div');
        badge.className = 'hks-prompt-code';
        badge.setAttribute('data-hks-prompt', '1');
        badge.setAttribute('role', 'status');
        ta.parentNode.insertBefore(badge, ta.nextSibling);
      }
      renderPromptBadge(badge);
      return badge;
    }
    function refreshPromptBadges() {
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      var list = doc.querySelectorAll(PROMPT_DIALOG_SEL);
      for (var i = 0; i < list.length; i++) decoratePromptDialog(list[i]);
    }
    function checkPromptDialogs() {
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      var list = doc.querySelectorAll(PROMPT_DIALOG_SEL);
      for (var i = 0; i < list.length; i++) {
        var dlg = list[i];
        if (!dlg.querySelector('textarea')) continue;
        decoratePromptDialog(dlg);
        if (!state.code && configured && !promptPending) { promptEnsureCode().catch(function () {}); }
      }
    }

    function installPromptCopy() {
      if (promptInstalled) return;
      if (!doc || typeof doc.addEventListener !== 'function' || typeof doc.querySelectorAll !== 'function' || !doc.body) return;
      promptInstalled = true;

      try {
        if (!doc.getElementById('harukit-sync-prompt-style')) {
          var st = doc.createElement('style');
          st.id = 'harukit-sync-prompt-style';
          st.textContent = PROMPT_CSS;
          (doc.head || doc.documentElement || doc.body).appendChild(st);
        }
      } catch (e) {}

      /* 1) navigator.clipboard.writeText 래핑 — 프롬프트 복사일 때만 코드 줄 자동 부착 */
      try {
        var nav = win && win.navigator;
        if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function' && !nav.clipboard.__harukitPromptWrapped) {
          var origWrite = nav.clipboard.writeText.bind(nav.clipboard);
          var wrappedWrite = function (text) {
            try {
              if (shouldAugmentPrompt(text)) {
                return promptEnsureCode().then(function (code) {
                  return origWrite(augmentPrompt(text, code));
                }, function () {
                  return origWrite(text);
                });
              }
            } catch (e) {}
            return origWrite(text);
          };
          try {
            nav.clipboard.writeText = wrappedWrite;
            nav.clipboard.__harukitPromptWrapped = true;
          } catch (e1) {
            try {
              Object.defineProperty(nav.clipboard, 'writeText', { value: wrappedWrite, configurable: true, writable: true });
              nav.clipboard.__harukitPromptWrapped = true;
            } catch (e2) {}
          }
        }
      } catch (e) {}

      /* 2) execCommand('copy') 폴백 — copy 이벤트에서 프롬프트 선택 텍스트를 합본으로 교체 */
      try {
        doc.addEventListener('copy', function (ev) {
          try {
            var txt = '';
            var tgt = ev && ev.target;
            if (tgt && typeof tgt.value === 'string' && typeof tgt.selectionStart === 'number') {
              txt = tgt.value.substring(tgt.selectionStart, tgt.selectionEnd);
            }
            if (!txt && doc.activeElement && typeof doc.activeElement.value === 'string' && typeof doc.activeElement.selectionStart === 'number') {
              txt = doc.activeElement.value.substring(doc.activeElement.selectionStart, doc.activeElement.selectionEnd);
            }
            if (!txt && win && typeof win.getSelection === 'function') txt = String(win.getSelection());
            if (!txt) {
              var dlg = openPromptDialogEl();
              if (dlg) txt = dialogPromptText(dlg);
            }
            if (!txt || !shouldAugmentPrompt(txt)) return;
            var code = state.code;
            if (!code) { promptEnsureCode().catch(function () {}); return; }
            var out = augmentPrompt(txt, code);
            if (ev.clipboardData) {
              ev.clipboardData.setData('text/plain', out);
              ev.preventDefault();
            }
          } catch (e) {}
        }, true);
      } catch (e) {}

      /* 3) 모달 복사 버튼 클릭 감지 — 복사 전에 코드를 미리 발급해 둔다 */
      try {
        doc.addEventListener('click', function (ev) {
          try {
            var t = ev && ev.target;
            var btn = t && t.closest ? t.closest('button, a, [role="button"]') : null;
            if (!btn) return;
            var inDialog = !!(btn.closest && btn.closest('dialog#pickleDialog, dialog.pk, dialog.pk-dialog, dialog#pk-dialog'));
            var id = btn.id || '';
            var label = String(btn.textContent || '');
            if (inDialog || /^(pkCopyBtn|pkCopy|pk-copy-btn|copyPrompt)$/.test(id) || /프롬프트.*복사/.test(label)) {
              checkPromptDialogs();
              if (!state.code && configured) promptEnsureCode().catch(function () {});
            }
          } catch (e) {}
        }, true);
      } catch (e) {}

      /* 4) 모달 열림 감지(MutationObserver) — 배지 표시 + 코드 미리 발급 */
      try {
        var MO = (win && win.MutationObserver) || (typeof MutationObserver === 'function' ? MutationObserver : null);
        if (MO) {
          var debT = null;
          promptObserver = new MO(function () {
            if (debT) clearTimeout(debT);
            debT = setTimeout(function () { debT = null; checkPromptDialogs(); }, 30);
          });
          promptObserver.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
        }
      } catch (e) {}

      checkPromptDialogs();
    }

    /* ── init ── */
    function init() {
      if (state.destroyed) return ready || Promise.resolve();
      if (!state.storageKey) state.storageKey = detectStorageKey(slug, storage, cfg.storageKey);
      installStorageHook();
      renderWidget();
      try { installPromptCopy(); } catch (e) {}

      var urlCode = normalizeCode(readQueryParam(loc.search, 'sync') || readQueryParam(loc.search, 'code'));
      var savedCode = null;
      try { savedCode = normalizeCode(storage.getItem(SYNC_CODE_KEY)); } catch (e) {}
      var initial = urlCode || normalizeCode(opts.code) || savedCode;

      if (!configured || !initial) {
        setStatus('local');
        updateWidget();
        ready = Promise.resolve(null);
        return ready;
      }
      state.code = initial;
      persistCode(initial);
      setStatus('connecting');
      updateWidget();

      ready = workspaceExists(initial).then(function (exists) {
        if (!exists) {
          state.code = null;
          state.lastError = 'not_found';
          clearPersistedCode();
          setStatus('error');
          emit('error', { code: 'not_found' });
          updateWidget();
          return null;
        }
        return reconcile().then(function (result) {
          if (state.code === initial && !state.destroyed) {
            startRealtime();
            schedulePoll();
          }
          return result;
        });
      }, function (err) {
        state.lastError = String((err && err.message) || err);
        setStatus('offline');
        return null;
      });
      return ready;
    }

    /* ── 브라우저 online/offline 반응 ── */
    if (win && typeof win.addEventListener === 'function') {
      try {
        win.addEventListener('online', function () {
          if (state.code && !state.destroyed) { refresh(); if (!ws) startRealtime(); }
        });
        win.addEventListener('offline', function () {
          if (state.code && !state.destroyed) setStatus('offline');
        });
      } catch (e) {}
    }

    var api = {
      version: VERSION,
      init: init,
      setCode: setCode,
      createWorkspace: createWorkspace,
      ensureCode: ensureCode,
      integrationLine: integrationLine,
      augmentPrompt: augmentPrompt,
      leave: leave,
      refresh: refresh,
      push: function (payload, updatedBy) {
        if (!state.code) return Promise.reject(sdkError('no_code', '연동 코드가 없어요.'));
        return pushState(payload, updatedBy === 'pickle' ? 'pickle' : 'user');
      },
      apply: function (payload, meta) {
        meta = meta || {};
        return applyRow({
          payload: payload,
          updated_by: meta.updated_by || 'pickle',
          updated_at: meta.updated_at || toIso(nowMs())
        }, 'manual');
      },
      on: on,
      off: off,
      registerRefresh: function (fn) {
        if (typeof fn !== 'function') return function () {};
        refreshFns.push(fn);
        return function () {
          var i = refreshFns.indexOf(fn);
          if (i !== -1) refreshFns.splice(i, 1);
        };
      },
      rest: rest,
      destroy: destroy
    };
    Object.defineProperty(api, 'ready', { get: function () { return ready; }, enumerable: true });
    Object.defineProperty(api, 'code', { get: function () { return state.code; }, enumerable: true });
    Object.defineProperty(api, 'status', { get: function () { return state.status; }, enumerable: true });
    Object.defineProperty(api, 'slug', { get: function () { return state.slug; }, enumerable: true });
    Object.defineProperty(api, 'storageKey', { get: function () { return state.storageKey; }, enumerable: true });
    Object.defineProperty(api, 'lastSyncAt', { get: function () { return state.lastSyncAt; }, enumerable: true });
    Object.defineProperty(api, 'lastError', { get: function () { return state.lastError; }, enumerable: true });
    Object.defineProperty(api, 'configured', { get: function () { return configured; }, enumerable: true });
    Object.defineProperty(api, 'config', {
      get: function () {
        return {
          url: cfg.url, anonKey: cfg.anonKey, realtime: cfg.realtime, widget: cfg.widget,
          position: cfg.position, pollMs: cfg.pollMs, debounceMs: cfg.debounceMs,
          slug: slug, storageKey: state.storageKey
        };
      },
      enumerable: true
    });
    /* 테스트용 내부 핸들 (문서화되지 않음) */
    api.__internals = {
      state: state,
      handleLocalWrite: handleLocalWrite,
      applyRow: applyRow,
      fetchRemoteRow: fetchRemoteRow,
      reconcile: reconcile,
      pollOnce: pollOnce,
      flushPush: flushPush,
      updateWidget: updateWidget
    };
    return api;
  }

  /* ────────────────────────────── 자동 초기화 ────────────────────────────── */

  function readScriptAttrs() {
    var out = {};
    var el = null;
    try { el = root && root.document ? root.document.currentScript : null; } catch (e) {}
    if (!el || typeof el.getAttribute !== 'function') return out;
    function attr(n) { try { return el.getAttribute(n); } catch (e) { return null; } }
    var v;
    if ((v = attr('data-supabase-url'))) out.url = v;
    if (!out.url && (v = attr('data-url'))) out.url = v;
    if ((v = attr('data-supabase-key'))) out.anonKey = v;
    if (!out.anonKey && (v = attr('data-anon-key'))) out.anonKey = v;
    if ((v = attr('data-tool'))) out.slug = v;
    if ((v = attr('data-storage-key'))) out.storageKey = v;
    if ((v = attr('data-position'))) out.position = v;
    if (attr('data-widget') === 'false') out.widget = false;
    if (attr('data-realtime') === 'false') out.realtime = false;
    if ((v = attr('data-poll-ms'))) out.pollMs = Number(v);
    if ((v = attr('data-debounce-ms'))) out.debounceMs = Number(v);
    if ((v = attr('data-code'))) out.code = v;
    return out;
  }

  function autoInit() {
    var base = (root && root.HARUKIT_SYNC_CONFIG) || {};
    var merged = {};
    var k;
    for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) merged[k] = base[k];
    var attrs = readScriptAttrs();
    for (k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) merged[k] = attrs[k];
    var inst = create(merged);
    inst.init();
    return inst;
  }

  return {
    version: VERSION,
    STORAGE_KEYS: STORAGE_KEYS,
    ALPHABET: ALPHABET,
    create: create,
    autoInit: autoInit,
    auto: null,
    normalizeCode: normalizeCode,
    isValidCode: isValidCode,
    generateCode: generateCode,
    deepEqual: deepEqual
  };
});
