/*!
 * harukit-game-online.js v1.1.0 — 하루킷 게임 4종(오목·장기·체스·레이싱) 공용
 *   · 실시간 글로벌 랭킹 TOP 10 (game_rankings + RPC harukit_bump_ranking)
 *   · 실시간 대전방 (game_rooms + Supabase Realtime postgres_changes)
 *   · 레이싱: 같은 방·같은 트랙 최고 완주 기록 비교(비동기 기록 대전)
 *   · v1.1.0: 대국 중 실시간 비서 대화(arena_messages) 타임라인 + 한마디 입력(닉네임·진영·AI 대사)
 *              + 중계 모드(📋 현재 판 상태 + AI 프롬프트 복사 · 대리 착수 · AI 대사 대신 전송)
 *   · 서버 미연결/오프라인이어도 기존 로컬 AI·솔로 대전은 100% 그대로 동작
 *
 *  각 게임 페이지는 window.HARUKIT_ONLINE_ADAPTER 를 정의한다:
 *    { gameType, seatLabels, serialize(), apply(state, room), enterRoom(room),
 *      onRoom(room), leaveRoom(), seatOfTurn(), freshState(), trackName(id)? }
 *  키는 anon(publishable) 공개 키만 사용합니다 (harukit-config.js).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.HarukitGameOnline = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '1.1.0';
  var doc = root && root.document ? root.document : null;
  var LIVE = root && root.HarukitLive ? root.HarukitLive : null;

  var HANDLE_KEY = 'harukit:player_handle';
  var CLIENT_KEY = 'harukit:online:client';
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  /* 턴 타이머(오목·장기·체스 2인 대전) — 90초(1:30) 초과 시 시간패 */
  var TURN_LIMIT_MS = 90000;
  var TURN_WARN_MS = 15000;
  var STALE_WARN_MS = 5 * 60000;
  var STALE_CLOSE_MS = 15 * 60000;
  var BOARD_GAMES = { omok: 1, janggi: 1, chess: 1, othello: 1 };

  var $ = function (id) { return doc ? doc.getElementById(id) : null; };
  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtClock(ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '—';
    var sec = Math.floor(ms / 1000);
    var m = Math.floor(sec / 60), s = sec % 60;
    return pad2(m) + ':' + pad2(s);
  }
  function fmtRace(ms) {
    if (ms == null || !isFinite(ms) || ms < 0) return '-:--.---';
    ms = Math.round(ms);
    var m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), t = ms % 1000;
    return m + ':' + pad2(s) + '.' + String(t).padStart(3, '0');
  }
  function readParam(name) {
    try { return new URLSearchParams(root.location.search).get(name); } catch (e) {
      var m = new RegExp('[?&]' + name + '=([^&]*)').exec((root.location && root.location.search) || '');
      return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null;
    }
  }

  var S = {
    gameType: '',
    configured: false,
    adapter: null,
    inRoom: false,
    room: null,
    mySeat: null,
    spectator: false,
    lastSeq: -1,
    applying: false,
    pushing: false,
    rankLoaded: false,
    rankError: false,
    rankings: [],
    rt: null,
    chRoom: null,
    chRank: null,
    pollTimer: null,
    lastRoomAt: 0,
    lastRankAt: 0,
    rankDebounce: null,
    handleTimer: null,
    handleNoteDefault: '',
    observedResult: null,
    clockOffset: 0,
    claiming: false,
    lastClaimAt: 0,
    timeoutNoticeKey: '',
    tickId: null,
    relayMode: false,
    chat: { messages: [], loaded: false, ch: null, lastAt: 0, sending: false }
  };

  /* ────────────────────────── identity ────────────────────────── */

  function normalizeHandle(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 24);
  }
  function getHandle() {
    try { return normalizeHandle(root.localStorage.getItem(HANDLE_KEY) || ''); } catch (e) { return ''; }
  }
  function setHandle(v) {
    v = normalizeHandle(v);
    try {
      if (v) root.localStorage.setItem(HANDLE_KEY, v);
      else root.localStorage.removeItem(HANDLE_KEY);
    } catch (e) {}
    return v;
  }
  function getClientId() {
    var id = '';
    try { id = root.localStorage.getItem(CLIENT_KEY) || ''; } catch (e) {}
    if (id && id.length >= 8) return id;
    var bytes = new Uint8Array(8);
    try {
      if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(bytes);
      else for (var i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
    } catch (e) { for (var j = 0; j < 8; j++) bytes[j] = Math.floor(Math.random() * 256); }
    id = 'c' + Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    try { root.localStorage.setItem(CLIENT_KEY, id); } catch (e) {}
    return id;
  }

  function genRoomCode() {
    var out = '', buf = new Uint8Array(6), i;
    try {
      if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(buf);
      else for (i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 256);
    } catch (e) { for (i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 256); }
    for (i = 0; i < 6; i++) out += ALPHABET.charAt(buf[i] % ALPHABET.length);
    return out;
  }
  function normalizeRoomCode(v) {
    var c = String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return /^[A-Z0-9]{4,8}$/.test(c) ? c : null;
  }

  function seatLabel(seat) {
    var a = S.adapter;
    if (a && a.seatLabels && a.seatLabels[String(seat)] != null) return a.seatLabels[String(seat)];
    return 'P' + seat;
  }
  function handleOfSeat(seat) {
    if (!S.room || !Array.isArray(S.room.players)) return null;
    for (var i = 0; i < S.room.players.length; i++) {
      var p = S.room.players[i];
      if (String(p.seat) === String(seat)) return p.handle || ('플레이어 ' + seat);
    }
    return '플레이어 ' + seat;
  }
  function findPlayerByClient(players, cid) {
    for (var i = 0; i < players.length; i++) {
      if (players[i] && players[i].client_id && players[i].client_id === cid) return players[i];
    }
    return null;
  }
  function nextSeat(players) {
    var max = 0;
    for (var i = 0; i < players.length; i++) max = Math.max(max, Number(players[i].seat) || 0);
    return max + 1;
  }

  /* ────────────────────────── CSS ────────────────────────── */

  var CSS = '' +
    '.hko-panel{margin:0}' +
    '.hko-panel h2{font-size:13px;letter-spacing:.02em;display:flex;align-items:center;justify-content:space-between;margin:0 0 10px;font-weight:800}' +
    '.hko-panel h2 small{font-weight:600;color:var(--ink3,var(--muted));font-size:11px;letter-spacing:.04em}' +
    '.hko-meRow{display:flex;gap:6px}' +
    '.hko-input{flex:1;min-width:0;border:1.5px solid var(--line);background:var(--panel2,rgba(0,0,0,.24));color:var(--ink);border-radius:10px;padding:8px 10px;font:inherit;font-size:13px;font-weight:600;outline:none}' +
    '.hko-input:focus{border-color:var(--accent,var(--cyan))}' +
    '.hko-input::placeholder{color:var(--ink3,var(--muted));opacity:.85}' +
    '.hko-input--code{font-family:var(--mono);letter-spacing:.08em;text-transform:uppercase}' +
    '.hko-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;border:1.5px solid var(--line);background:var(--panel2,rgba(255,255,255,.06));color:var(--ink);border-radius:999px;padding:7px 12px;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap;transition:transform .12s,border-color .12s}' +
    '.hko-btn:hover{border-color:var(--ink2,var(--muted))}' +
    '.hko-btn:active{transform:translateY(1px)}' +
    '.hko-btn[disabled]{opacity:.5;cursor:not-allowed}' +
    '.hko-btn--accent{background:var(--accent,var(--pink));border-color:var(--accent,var(--pink));color:var(--accent-ink,#fff)}' +
    '.hko--racing .hko-btn--accent{color:#170416}' +
    '.hko-btn--ghost{background:transparent}' +
    '.hko-note{font-size:11.5px;line-height:1.5;color:var(--ink3,var(--muted));margin:6px 0 0}' +
    '.hko-sub{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;font-weight:800;letter-spacing:.02em;margin:14px 0 8px;padding-top:12px;border-top:1px dashed var(--line)}' +
    '.hko-sub small{font-weight:600;font-size:11px;color:var(--ink3,var(--muted))}' +
    '.hko-rank{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}' +
    '.hko-rrow{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:12px;background:var(--panel2,rgba(255,255,255,.04));border:1px solid var(--line);font-size:12.5px}' +
    '.hko-rrow.is-me{border-color:var(--accent,var(--cyan));box-shadow:inset 0 0 0 1px var(--accent,var(--cyan))}' +
    '.hko-rk{width:22px;text-align:center;font-weight:800;font-family:var(--mono);flex:none}' +
    '.hko-name{flex:1;min-width:0;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;gap:5px}' +
    '.hko-name>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.hko-ai,.hko-tag{font-style:normal;font-family:var(--mono);font-size:9.5px;font-weight:800;letter-spacing:.06em;padding:2px 5px;border-radius:5px;background:var(--accent,var(--cyan));color:var(--accent-ink,#111);flex:none;white-space:nowrap}' +
    '.hko-ai--mine{box-shadow:inset 0 0 0 1.5px rgba(0,0,0,.28)}' +
    '.hko-stat{display:flex;align-items:center;gap:5px;font-family:var(--mono);font-size:11px;color:var(--ink3,var(--muted));white-space:nowrap}' +
    '.hko-stat b{color:var(--ink);font-weight:800}' +
    '.hko-stat i{font-style:normal;color:var(--accent,var(--cyan));font-weight:800}' +
    '.hko-empty{list-style:none;font-size:12px;line-height:1.5;color:var(--ink3,var(--muted));padding:10px 8px;border:1px dashed var(--line);border-radius:10px;text-align:center}' +
    '.hko-room{margin-top:4px}' +
    '.hko-roomHead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px}' +
    '.hko-code{font-family:var(--mono);font-size:20px;font-weight:800;letter-spacing:.16em;padding:4px 10px;border-radius:10px;background:var(--chip,rgba(255,255,255,.08));border:1px dashed var(--line)}' +
    '.hko-status{font-size:11.5px;font-weight:800;color:var(--accent,var(--cyan));text-align:right}' +
    '.hko-row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}' +
    '.hko-joinForm{display:flex;gap:6px;margin-top:8px}' +
    '.hko-players{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}' +
    '.hko-plrow{display:flex;align-items:center;gap:7px;font-size:12px;padding:6px 8px;border-radius:10px;background:var(--panel2,rgba(255,255,255,.04));border:1px solid var(--line)}' +
    '.hko-plrow.is-me{border-color:var(--accent,var(--cyan))}' +
    '.hko-plrow .seat{font-weight:800;font-family:var(--mono);font-size:10.5px;padding:2px 6px;border-radius:6px;background:var(--chip,rgba(255,255,255,.08));flex:none}' +
    '.hko-plrow .nm{flex:1;min-width:0;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:flex;align-items:center;gap:5px}' +
    '.hko-plrow .nm.hko-waiting{font-weight:600;color:var(--ink3,var(--muted))}' +
    '.hko-plrow .tm{font-family:var(--mono);font-size:11px;color:var(--ink3,var(--muted));white-space:nowrap}' +
    '.hko-msg{font-size:11.5px;line-height:1.5;color:var(--ink2,var(--muted));margin:8px 0 0;min-height:16px}' +
    '.hko-res{margin-top:12px;padding-top:10px;border-top:1px dashed var(--line);text-align:left}' +
    '.hko-res b{font-size:12px;display:block}' +
    '.hko-resRow{display:flex;gap:6px;margin-top:6px}' +
    '.hko-res small{display:block;margin-top:5px;font-size:10.5px;line-height:1.45;color:var(--ink3,var(--muted));font-weight:600}' +
    '.hko-resNote{font-size:11.5px;font-weight:800;color:var(--accent,var(--cyan));margin-top:8px;font-family:var(--mono)}' +
    '.hko--racing{margin-top:12px}' +
    '.hko-banner{margin:8px 0 0;padding:8px 10px;border-radius:10px;border:1px solid var(--line);font-size:12px;font-weight:800;line-height:1.45}' +
    '.hko-banner[hidden]{display:none}' +
    '.hko-banner--paused{background:rgba(255,190,60,.14);border-color:rgba(255,190,60,.55);color:#ffd166}' +
    '.hko-banner--stale{background:rgba(255,120,120,.12);border-color:rgba(255,120,120,.5);color:#ffb3b3}' +
    '.hko-banner--timeout{background:rgba(120,220,160,.14);border-color:rgba(120,220,160,.6);color:#9ff0c0}' +
    '.hko-timer{display:inline-flex;align-items:center;gap:4px;margin-top:8px;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--chip,rgba(255,255,255,.08));font-family:var(--mono);font-size:13px;font-weight:800;letter-spacing:.04em}' +
    '.hko-timer[hidden]{display:none}' +
    '.hko-timer.is-low{border-color:#ff5d5d;background:rgba(255,60,60,.22);color:#ff7b7b;animation:hkoPulse 1s infinite}' +
    '.hko-timer.is-paused{opacity:.72}' +
    '@keyframes hkoPulse{0%,100%{opacity:1}50%{opacity:.55}}' +
    'body.hko-paused-mode #board,body.hko-paused-mode #surface{pointer-events:none!important;filter:saturate(.6) brightness(.85)}' +
    '.hko-staleBtn{margin-top:8px}' +
    '.hko-select{appearance:auto;padding:7px 8px;font-size:12px;width:auto;max-width:164px;flex:none}' +
    '.hko-chat{margin-top:12px;padding-top:10px;border-top:1px dashed var(--line)}' +
    '.hko-chatHead{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;font-weight:800;margin-bottom:6px}' +
    '.hko-chatHead small{font-family:var(--mono);font-size:10.5px;color:var(--ink3,var(--muted))}' +
    '.hko-chatList{list-style:none;margin:0;padding:4px;display:flex;flex-direction:column;gap:4px;max-height:190px;overflow-y:auto;border:1px solid var(--line);border-radius:12px;background:var(--panel2,rgba(0,0,0,.18))}' +
    '.hko-chatList .hko-empty{margin:0;width:100%}' +
    '.hko-cmsg{display:block;font-size:12px;line-height:1.45;word-break:break-word;padding:5px 6px;border-radius:8px;background:rgba(255,255,255,.03)}' +
    '.hko-cmsg__top{display:flex;align-items:center;gap:5px;flex-wrap:wrap}' +
    '.hko-cmsg__who{font-weight:800;font-size:11.5px}' +
    '.hko-cmsg__t{margin-left:auto;font-family:var(--mono);font-size:9.5px;color:var(--ink3,var(--muted))}' +
    '.hko-cmsg__text{display:block;margin-top:2px;color:var(--ink);white-space:pre-wrap;font-size:12px}' +
    '.hko-fac{display:inline-flex;align-items:center;gap:3px;font-size:9.5px;font-weight:800;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:var(--ink2,var(--muted));white-space:nowrap}' +
    '.hko-fac.fac--pickle{color:#1f8a4c;border-color:rgba(31,138,76,.5)}' +
    '[data-theme="dark"] .hko-fac.fac--pickle{color:#6fd88f}' +
    '.hko-fac.fac--muse{color:#7b3fd0;border-color:rgba(123,63,208,.45)}[data-theme="dark"] .hko-fac.fac--muse{color:#c08cff}' +
    '.hko-fac.fac--dot{color:#0e7c76;border-color:rgba(14,124,118,.45)}[data-theme="dark"] .hko-fac.fac--dot{color:#4fd1c5}' +
    '.hko-fac.fac--manus{color:#b5651d;border-color:rgba(181,101,29,.45)}[data-theme="dark"] .hko-fac.fac--manus{color:#f0a35e}' +
    '.hko-fac.fac--claude{color:#b3521f;border-color:rgba(179,82,31,.45)}[data-theme="dark"] .hko-fac.fac--claude{color:#e88a5a}' +
    '.hko-fac.fac--gemini{color:#2f66c9;border-color:rgba(47,102,201,.45)}[data-theme="dark"] .hko-fac.fac--gemini{color:#6da8ff}' +
    '.hko-chatWho{display:flex;gap:5px;margin-top:6px}' +
    '.hko-chatWho .hko-input{flex:1;min-width:0}' +
    '.hko-chatRow{display:flex;gap:6px;margin-top:6px}' +
    '.hko-chatAi{display:flex;align-items:flex-start;gap:5px;margin-top:5px;font-size:11px;line-height:1.45;color:var(--ink2,var(--muted));cursor:pointer}' +
    '.hko-relay{margin-top:12px;padding-top:10px;border-top:1px dashed var(--line)}' +
    '.hko-relayRow{display:flex;gap:5px;margin-top:6px;flex-wrap:wrap}' +
    '.hko-relayRow textarea.hko-input{flex:1 1 140px;min-width:0;resize:vertical;font-size:12px;line-height:1.45}' +
    '.hko-relayRow .hko-btn{padding:6px 10px;font-size:11.5px}' +
    '@media (max-width:960px){aside.side>*{min-width:0}aside.side .hko-panel{grid-column:1 / -1}}' +
    '@media (max-width:640px){aside.side{grid-template-columns:minmax(0,1fr)!important}.hko-code{font-size:17px}.hko-panel{padding-bottom:56px}.hko-chatList{padding-bottom:40px}#harukit-sync-widget.hks{right:10px;bottom:10px}#harukit-sync-widget .hks__pill{padding:7px 11px;font-size:12px}}';

  function injectCSS() {
    if (!doc || $('harukit-online-style')) return;
    var st = doc.createElement('style');
    st.id = 'harukit-online-style';
    st.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(st);
  }

  /* ────────────────────────── panel ────────────────────────── */

  /* ────────────────────────── faction helpers ────────────────────────── */

  var DEFAULT_FACTIONS = [
    { id: 'pickle', ko: '피클', en: 'Pickle', label: '피클 (Pickle)', short: '피클', icon: '🥒' },
    { id: 'muse', ko: '뮤즈', en: 'Muse', label: '뮤즈 (Muse)', short: '뮤즈', icon: '🎭' },
    { id: 'dot', ko: '닷', en: 'Dot · GPT', label: '닷 (Dot · GPT)', short: '닷 · GPT', icon: '🟢' },
    { id: 'manus', ko: '마누스', en: 'Manus', label: '마누스 (Manus)', short: '마누스', icon: '🖐️' },
    { id: 'claude', ko: '클로드', en: 'Claude', label: '클로드 (Claude)', short: '클로드', icon: '🟠' },
    { id: 'gemini', ko: '제미나이', en: 'Gemini', label: '제미나이 (Gemini)', short: '제미나이', icon: '💎' },
    { id: 'other', ko: '기타', en: 'Other', label: '기타 (Other)', short: '기타', icon: '⚔️' }
  ];
  var FACTION_ALIASES = { gpt: 'dot', chatgpt: 'dot', 'chat-gpt': 'dot', 'chat gpt': 'dot', openai: 'dot', 'dot·gpt': 'dot', 'dot gpt': 'dot', '닷': 'dot', '피클': 'pickle', '뮤즈': 'muse', '마누스': 'manus', '클로드': 'claude', '제미나이': 'gemini', '제미니': 'gemini', '기타': 'other' };

  function factionList() {
    var R = root.HarukitArenaRelay;
    if (R && typeof R.list === 'function') { try { return R.list(); } catch (e) {} }
    return DEFAULT_FACTIONS;
  }
  function normalizeFaction(v, fb) {
    var R = root.HarukitArenaRelay;
    if (R && typeof R.normalize === 'function') { try { return R.normalize(v, fb); } catch (e) {} }
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return fb === undefined ? null : fb;
    if (FACTION_ALIASES[s]) return FACTION_ALIASES[s];
    for (var i = 0; i < DEFAULT_FACTIONS.length; i++) {
      var f = DEFAULT_FACTIONS[i];
      if (f.id === s || f.ko === s || f.en.toLowerCase() === s) return f.id;
    }
    return fb === undefined ? null : fb;
  }
  function factionOf(v, fb) {
    var R = root.HarukitArenaRelay;
    if (R && typeof R.faction === 'function') { try { return R.faction(v, fb); } catch (e) {} }
    var id = normalizeFaction(v, fb) || 'other';
    for (var i = 0; i < DEFAULT_FACTIONS.length; i++) if (DEFAULT_FACTIONS[i].id === id) return DEFAULT_FACTIONS[i];
    return DEFAULT_FACTIONS[6];
  }
  function factionOptionsHtml(selected) {
    var sel = normalizeFaction(selected, 'other') || 'other';
    return factionList().map(function (f) {
      return '<option value="' + esc(f.id) + '"' + (f.id === sel ? ' selected' : '') + '>' + esc(f.icon + ' ' + f.label) + '</option>';
    }).join('');
  }
  function facBadgeHtml(id) {
    var f = factionOf(id, 'other');
    return '<span class="hko-fac fac--' + esc(f.id) + '">' + esc(f.icon + ' ' + f.short) + '</span>';
  }
  function seatPlayer(room, seat) {
    var ps = room && Array.isArray(room.players) ? room.players : [];
    for (var i = 0; i < ps.length; i++) if (String(ps[i] && ps[i].seat) === String(seat)) return ps[i];
    return null;
  }
  function isAiPlayer(p) {
    return !!(p && (p.is_pickle_ai === true || p.is_pickle_ai === 'true'));
  }
  function mySeatPlayer() {
    return (S.room && S.mySeat) ? seatPlayer(S.room, S.mySeat) : null;
  }
  /* 이 브라우저 좌석이 AI 비서 좌석이면 사람은 플레이어가 아니라 관전자(소유자)다 */
  function mySeatIsAi() {
    return isAiPlayer(mySeatPlayer());
  }
  /* [나]/[AI] 두 배지를 겹쳐 붙이지 않는다 — AI 좌석은 '내 AI' 또는 'AI' 하나만 */
  function roleBadgesHtml(isAi, isMe) {
    if (isAi) return isMe ? ' <em class="hko-ai hko-ai--mine">내 AI</em>' : ' <em class="hko-ai">AI</em>';
    return isMe ? ' <em class="hko-tag">나</em>' : '';
  }
  function playerFactionOf(p) {
    if (!p) return 'other';
    return normalizeFaction(p.faction, isAiPlayer(p) ? 'pickle' : 'other') || 'other';
  }

  function panelHTML() {
    var isRace = S.gameType === 'racing';
    return '' +
      '<h2>실시간 랭킹 <small id="hkoRankSub">TOP 10 · LIVE</small></h2>' +
      '<div class="hko-meRow">' +
        '<input class="hko-input" id="hkoHandle" type="text" maxlength="24" placeholder="' + (isRace ? '내 닉네임 (예: @dopro)' : '내 닉네임 · @피클핸들') + '" aria-label="내 닉네임" autocomplete="off" spellcheck="false">' +
        '<button class="hko-btn hko-btn--ghost" id="hkoHandleSave" type="button">저장</button>' +
      '</div>' +
      '<p class="hko-note" id="hkoHandleNote">' + (isRace ? '완주하면 이 닉네임으로 글로벌 랭킹에 자동 등록돼요.' : '승리하면 이 닉네임으로 글로벌 랭킹에 자동 등록돼요.') + '</p>' +
      '<ol class="hko-rank" id="hkoRank" aria-live="polite"><li class="hko-empty">랭킹 불러오는 중…</li></ol>' +
      '<div class="hko-room">' +
        '<h3 class="hko-sub">' + (isRace ? '기록 대전방' : '실시간 대전방') + ' <small id="hkoRoomState">대기 중</small></h3>' +
        '<div id="hkoRoomIdle">' +
          '<div class="hko-row">' +
            '<button class="hko-btn hko-btn--accent" id="hkoCreateBtn" type="button">＋ ' + (isRace ? '기록 대전방 만들기' : '방 만들기') + '</button>' +
            '<button class="hko-btn hko-btn--ghost" id="hkoJoinToggle" type="button">코드로 입장</button>' +
          '</div>' +
          '<form class="hko-joinForm" id="hkoJoinForm" hidden>' +
            '<input class="hko-input hko-input--code" id="hkoJoinCode" type="text" maxlength="8" placeholder="방 코드 (4~8자)" aria-label="방 코드" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
            '<button class="hko-btn" id="hkoJoinBtn" type="submit">입장</button>' +
          '</form>' +
          '<p class="hko-note">' + (isRace
            ? '방 코드로 같은 트랙의 최고 완주 기록을 실시간으로 비교해요. 초대 링크를 보내 보세요.'
            : '방 코드·초대 링크를 상대에게 보내면 흑/백(초/한) 역할이 자동 배정되고, 두는 수가 새로고침 없이 상대 화면에 바로 반영돼요.') + '</p>' +
        '</div>' +
        '<div id="hkoRoomActive" hidden>' +
          '<div class="hko-roomHead"><span class="hko-code" id="hkoRoomCode"></span><span class="hko-status" id="hkoRoomStatus"></span></div>' +
          '<p class="hko-note hko-roomMeta" id="hkoRoomMeta"></p>' +
          '<div class="hko-banner hko-banner--paused" id="hkoPausedBanner" role="status" hidden>⏸️ 운영자가 대국을 잠시 멈췄어요 — 재개되면 이어서 둘 수 있어요.</div>' +
          '<div class="hko-timer" id="hkoTurnTimer" hidden>⏱ <b id="hkoTurnTimerText">01:30</b></div>' +
          '<div class="hko-banner hko-banner--stale" id="hkoStaleBanner" role="status" hidden></div>' +
          '<div class="hko-banner hko-banner--timeout" id="hkoTimeoutBanner" role="status" hidden></div>' +
          '<button class="hko-btn hko-btn--accent hko-staleBtn" id="hkoStaleClose" type="button" hidden>방 정리하고 나가기</button>' +
          '<ol class="hko-players" id="hkoRoomPlayers"></ol>' +
          '<div class="hko-row">' +
            '<button class="hko-btn hko-btn--ghost" id="hkoCopyInvite" type="button">초대 링크 복사</button>' +
            '<button class="hko-btn hko-btn--ghost" id="hkoLeave" type="button">나가기</button>' +
          '</div>' +
          '<div class="hko-chat" id="hkoChat">' +
            '<div class="hko-chatHead"><span>💬 실시간 대화</span><small id="hkoChatCount">0</small></div>' +
            '<ol class="hko-chatList" id="hkoChatList" aria-live="polite"><li class="hko-empty">대화 불러오는 중…</li></ol>' +
            '<div class="hko-chatWho">' +
              '<input class="hko-input" id="hkoChatName" type="text" maxlength="24" placeholder="닉네임 (관전·중계자)" aria-label="채팅 닉네임" autocomplete="off" spellcheck="false">' +
              '<select class="hko-input hko-select" id="hkoChatFaction" aria-label="채팅 진영">' + factionOptionsHtml('other') + '</select>' +
            '</div>' +
            '<div class="hko-chatRow">' +
              '<input class="hko-input" id="hkoChatInput" type="text" maxlength="240" placeholder="한마디 (최대 240자)" aria-label="채팅 메시지" autocomplete="off">' +
              '<button class="hko-btn hko-btn--accent" id="hkoChatSend" type="button">전송</button>' +
            '</div>' +
            '<label class="hko-chatAi"><input type="checkbox" id="hkoChatAsAi"> AI 대사로 전송 (상대 AI 대사를 대신 붙여넣을 때)</label>' +
            '<p class="hko-note" id="hkoChatMsg" role="status" aria-live="polite"></p>' +
          '</div>' +
          '<div class="hko-relay" id="hkoRelay">' +
            '<button class="hko-btn hko-btn--accent" id="hkoRelayCopy" type="button">📋 현재 판 상태 + AI 프롬프트 복사</button>' +
            '<p class="hko-note" id="hkoRelayNote">HTTP 호출이 안 되는 채팅 AI(뮤즈·닷 등)에게 붙여넣을 프롬프트를 복사해요. 받은 답(좌표+한마디)을 아래 칸에 붙여넣으면 대리 착수·대화 전송까지 한 번에 할 수 있어요.</p>' +
            '<label class="hko-chatAi"><input type="checkbox" id="hkoRelayMode"> 🖐 중계 대리 착수 모드 — 관전자도 보드 클릭으로 현재 차례 쪽 수를 대신 둬요</label>' +
            '<div class="hko-relayRow">' +
              '<textarea class="hko-input" id="hkoRelayReply" rows="2" placeholder="AI 답 붙여넣기 — 예: 좌표: (2,3) / 한마디: 좋은 수네요!" aria-label="AI 답 붙여넣기"></textarea>' +
              '<button class="hko-btn" id="hkoRelayApply" type="button">대리 착수</button>' +
              '<button class="hko-btn hko-btn--ghost" id="hkoRelayChat" type="button">한마디 전송</button>' +
            '</div>' +
            '<p class="hko-note" id="hkoRelayMsg" role="status" aria-live="polite"></p>' +
          '</div>' +
        '</div>' +
        '<p class="hko-msg" id="hkoMsg" role="status" aria-live="polite"></p>' +
      '</div>';
  }

  function mountPanel() {
    if (!doc || $('hkoPanel')) return;
    var el = doc.createElement('div');
    el.id = 'hkoPanel';
    el.setAttribute('data-hko-game', S.gameType);
    el.className = S.gameType === 'racing' ? 'board hko-panel hko--racing' : 'panel hko-panel';
    el.innerHTML = panelHTML();
    if (S.gameType === 'racing') {
      var side = doc.querySelector('.menu-side');
      var tip = side && side.querySelector('.tipbox');
      if (side && tip) side.insertBefore(el, tip);
      else if (side) side.appendChild(el);
      else { var main = doc.querySelector('main'); if (main) main.appendChild(el); }
    } else {
      var aside = doc.querySelector('aside.side');
      var first = aside && aside.querySelector('.panel');
      if (aside && first && first.parentNode === aside) aside.insertBefore(el, first.nextSibling);
      else if (aside) aside.appendChild(el);
      else { var m2 = doc.querySelector('main'); if (m2) m2.appendChild(el); }
    }
    S.handleNoteDefault = ($('hkoHandleNote') && $('hkoHandleNote').textContent) || '';
  }

  function showMsg(t) {
    var el = $('hkoMsg');
    if (el) el.textContent = t || '';
  }
  function flashHandleNote(t) {
    var el = $('hkoHandleNote');
    if (!el) return;
    el.textContent = t;
    if (S.handleTimer) clearTimeout(S.handleTimer);
    S.handleTimer = setTimeout(function () {
      S.handleTimer = null;
      var e2 = $('hkoHandleNote');
      if (e2) e2.textContent = S.handleNoteDefault;
    }, 2600);
  }
  function fillHandle() {
    var inp = $('hkoHandle');
    if (inp) inp.value = getHandle();
  }
  function saveHandleFromInput(silent) {
    var inp = $('hkoHandle');
    if (!inp) return getHandle();
    var v = normalizeHandle(inp.value);
    inp.value = v;
    setHandle(v);
    if (!silent) flashHandleNote(v ? '저장됨 ✓ — ' + v : '닉네임을 비웠어요.');
    if (S.rankLoaded) renderRankings();
    return v;
  }
  function requireHandle() {
    var h = getHandle();
    if (!h) {
      showMsg('내 닉네임을 먼저 입력해 주세요 — 랭킹·대전방 표시에 쓰여요.');
      var inp = $('hkoHandle');
      if (inp) { try { inp.focus(); } catch (e) {} }
      return '';
    }
    return h;
  }
  function requireConfigured() {
    if (S.configured) return true;
    showMsg('실시간 서버에 연결할 수 없어요. 오프라인 대전은 그대로 즐길 수 있어요.');
    return false;
  }
  function setBusy(b, text) {
    ['hkoCreateBtn', 'hkoJoinBtn'].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = !!b;
    });
    if (text !== undefined) showMsg(text);
  }

  function copyText(text) {
    try {
      if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
        return root.navigator.clipboard.writeText(String(text)).then(function () { return true; }, function () { return legacyCopy(text); });
      }
    } catch (e) {}
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = doc.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      doc.body.appendChild(ta); ta.select();
      var ok = doc.execCommand('copy');
      doc.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  /* ────────────────────────── rankings ────────────────────────── */

  function rankingsUrl() {
    return '/rest/v1/game_rankings?game_type=eq.' + enc(S.gameType) +
      '&select=id,game_type,player_handle,is_pickle_ai,score,wins,best_time_ms,updated_at' +
      '&order=score.desc,wins.desc,best_time_ms.asc.nullslast&limit=10';
  }

  function loadRankings() {
    if (!S.configured || !LIVE) { S.rankLoaded = true; renderRankings(); return Promise.resolve(); }
    return LIVE.rest('GET', rankingsUrl()).then(function (rows) {
      S.rankings = Array.isArray(rows) ? rows : [];
      S.rankLoaded = true; S.rankError = false; S.lastRankAt = Date.now();
      renderRankings();
    }, function () {
      S.rankError = true; S.rankLoaded = true;
      renderRankings();
    });
  }

  function scheduleRankRefresh() {
    if (S.rankDebounce) return;
    S.rankDebounce = setTimeout(function () {
      S.rankDebounce = null;
      loadRankings();
    }, 380);
  }

  function renderRankings() {
    var ol = $('hkoRank');
    if (!ol) return;
    var sub = $('hkoRankSub');
    if (sub) sub.textContent = S.configured ? (S.rankError ? 'TOP 10 · 재연결 중' : 'TOP 10 · LIVE') : 'TOP 10 · 오프라인';
    if (!S.configured) {
      ol.innerHTML = '<li class="hko-empty">실시간 랭킹은 서버 연결 시 표시돼요. 지금은 이 기기에서 AI·혼자 대전을 그대로 즐길 수 있어요.</li>';
      return;
    }
    if (!S.rankLoaded) {
      ol.innerHTML = '<li class="hko-empty">랭킹 불러오는 중…</li>';
      return;
    }
    if (S.rankError) {
      ol.innerHTML = '<li class="hko-empty">랭킹을 불러오지 못했어요. 잠시 후 다시 시도할게요. (오프라인 대전은 그대로 가능)</li>';
      return;
    }
    if (!S.rankings.length) {
      ol.innerHTML = '<li class="hko-empty">아직 랭킹이 비어 있어요 — 첫 승리의 주인공이 되어 보세요! 🏆</li>';
      return;
    }
    var my = getHandle().toLowerCase();
    var html = '';
    S.rankings.slice(0, 10).forEach(function (r, i) {
      var isMe = !!my && String(r.player_handle || '').toLowerCase() === my;
      var medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : String(i + 1);
      var stat = '';
      if (S.gameType === 'racing') {
        stat = '<span class="hko-stat"><b>⏱ ' + fmtRace(r.best_time_ms) + '</b><span>' + (r.wins || 0) + '승</span><i>' + (r.score || 0) + 'P</i></span>';
      } else {
        stat = '<span class="hko-stat"><b>' + (r.wins || 0) + '승</b><span>' + (r.score || 0) + 'P</span>' +
          (r.best_time_ms != null ? '<span>⏱ ' + fmtClock(r.best_time_ms) + '</span>' : '') + '</span>';
      }
      html += '<li class="hko-rrow' + (isMe ? ' is-me' : '') + '" data-handle="' + esc(r.player_handle) + '">' +
        '<span class="hko-rk">' + medal + '</span>' +
        '<span class="hko-name"><span>' + esc(r.player_handle) + '</span>' + roleBadgesHtml(!!r.is_pickle_ai, isMe) + '</span>' +
        stat + '</li>';
    });
    ol.innerHTML = html;
  }

  function bumpRanking(handle, isAi, score, wins, bestMs) {
    if (!S.configured || !LIVE || !handle) return Promise.resolve(null);
    var bt = (typeof bestMs === 'number' && isFinite(bestMs) && bestMs > 0) ? Math.round(bestMs) : null;
    return LIVE.rpc('harukit_bump_ranking', {
      p_game_type: S.gameType,
      p_player_handle: String(handle).slice(0, 60),
      p_is_pickle_ai: !!isAi,
      p_score: (score | 0),
      p_wins: (wins | 0),
      p_best_time_ms: bt
    }).then(function (row) {
      loadRankings();
      return row || null;
    }, function () {
      return null;
    });
  }

  /* 결과 오버레이 안내·닉네임 등록 UI */
  function resultBox() {
    return doc.querySelector('#result:not([hidden]) .result__card') || doc.querySelector('#resultCard .result-card');
  }
  function clearRegisterBox() {
    var b = $('hkoResBox');
    if (b && b.parentNode) b.parentNode.removeChild(b);
  }
  function clearResultExtras() {
    clearRegisterBox();
    if (!doc) return;
    var notes = doc.querySelectorAll('.hko-resNote');
    for (var i = 0; i < notes.length; i++) if (notes[i].parentNode) notes[i].parentNode.removeChild(notes[i]);
  }
  function appendResultNote(text) {
    var box = resultBox();
    if (!box) return;
    var old = box.querySelectorAll('.hko-resNote');
    for (var i = 0; i < old.length; i++) if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
    var d = doc.createElement('div');
    d.className = 'hko-resNote';
    d.textContent = text;
    box.appendChild(d);
  }
  function showRegisterBox(opts) {
    opts = opts || {};
    var box = resultBox();
    if (!box) {
      showMsg('내 닉네임을 입력하고 [저장]을 누르면 다음 판부터 자동 등록돼요.');
      var inp0 = $('hkoHandle'); if (inp0) { try { inp0.focus(); } catch (e) {} }
      return;
    }
    clearRegisterBox();
    var wrap = doc.createElement('div');
    wrap.className = 'hko-res';
    wrap.id = 'hkoResBox';
    wrap.innerHTML =
      '<b>🏆 글로벌 랭킹에 기록할 닉네임</b>' +
      '<div class="hko-resRow">' +
        '<input class="hko-input" id="hkoResHandle" type="text" maxlength="24" placeholder="예: @dopro · 닉네임" autocomplete="off" spellcheck="false">' +
        '<button class="hko-btn hko-btn--accent" id="hkoResSubmit" type="button">랭킹 등록</button>' +
      '</div>' +
      '<small id="hkoResMsg">등록하면 이 기기에 저장돼 다음 판부터 자동 등록돼요.</small>';
    box.appendChild(wrap);
    var inp = wrap.querySelector('#hkoResHandle');
    var btn = wrap.querySelector('#hkoResSubmit');
    var msg = wrap.querySelector('#hkoResMsg');
    function submit() {
      var v = normalizeHandle(inp.value);
      if (!v) { msg.textContent = '닉네임을 적어 주세요.'; try { inp.focus(); } catch (e) {} return; }
      setHandle(v);
      fillHandle();
      btn.disabled = true;
      msg.textContent = '등록하는 중…';
      var p = opts.onSubmit ? opts.onSubmit(v) : null;
      Promise.resolve(p).then(function (ok) {
        if (ok === false) { btn.disabled = false; msg.textContent = '등록에 실패했어요. 잠시 후 다시 시도해 주세요.'; return; }
        wrap.innerHTML = '<b>🏆 랭킹 등록 완료 · ' + esc(v) + '</b>';
      }, function () {
        btn.disabled = false;
        msg.textContent = '등록에 실패했어요. 잠시 후 다시 시도해 주세요.';
      });
    }
    btn.addEventListener('click', submit);
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
    try { inp.focus(); } catch (e) {}
  }

  function recordResult(info) {
    info = info || {};
    /* 시간초과 판정은 서버(harukit_claim_timeout)가 랭킹을 한 번만 반영한다 — 중복 등록 방지 */
    if (S.room && bsOf(S.room).endReason === 'timeout') return;
    if (info.outcome === 'ai-win') {
      var aiH = info.aiHandle || 'AI';
      var sc0 = info.score == null ? 100 : info.score;
      var wn0 = info.wins == null ? 1 : info.wins;
      bumpRanking(aiH, true, sc0, wn0, null).then(function (row) {
        if (row) showMsg('🤖 ' + aiH + ' 글로벌 랭킹에 등록 (AI 승리)');
      });
      return;
    }
    if (info.outcome !== 'win') return;
    var score = info.score == null ? 100 : info.score;
    var wins = info.wins == null ? 1 : info.wins;
    var h = getHandle();
    if (!h) {
      showRegisterBox({
        onSubmit: function (hh) {
          return bumpRanking(hh, false, score, wins, info.elapsedMs).then(function (row) {
            if (row) {
              appendResultNote('🏆 글로벌 랭킹 등록 · ' + hh + ' +' + score + 'P');
              showMsg('🏆 ' + hh + ' 랭킹에 등록했어요!');
              return true;
            }
            return false;
          });
        }
      });
      return;
    }
    bumpRanking(h, false, score, wins, info.elapsedMs).then(function (row) {
      if (row) {
        appendResultNote('🏆 글로벌 랭킹 등록 · ' + h + ' +' + score + 'P');
        showMsg('🏆 ' + h + ' 랭킹에 등록했어요!');
      } else {
        showMsg('랭킹 등록에 실패했어요 — 네트워크를 확인해 주세요.');
      }
    });
  }

  /* ────────────────────────── realtime ────────────────────────── */

  function ensureRealtime() {
    if (S.rt || !S.configured || !LIVE || typeof LIVE.realtime !== 'function') return;
    try {
      S.rt = LIVE.realtime({
        onStatus: function (st) {
          if (st === 'connected') { /* channel onJoin fires on each (re)join */ }
        }
      });
    } catch (e) { S.rt = null; return; }
    S.chRank = S.rt.channel({
      topic: 'game-rank-' + S.gameType,
      table: 'game_rankings',
      filter: 'game_type=eq.' + S.gameType,
      onData: function () { scheduleRankRefresh(); },
      onJoin: function (ok) { if (ok) loadRankings(); }
    });
  }

  function subscribeRoom(code) {
    ensureRealtime();
    if (S.chRoom && S.rt) { try { S.rt.removeChannel(S.chRoom); } catch (e) {} }
    S.chRoom = null;
    if (!S.rt) return;
    S.chRoom = S.rt.channel({
      topic: 'game-room-' + String(code).toLowerCase(),
      table: 'game_rooms',
      filter: 'room_code=eq.' + code,
      onData: function (type, rec, old) {
        if (type === 'DELETE') { return; }
        handleRoomRecord(rec);
      },
      onJoin: function (ok) { if (ok) fetchRoomOnce(code); }
    });
    fetchRoomOnce(code);
  }

  function fetchRoomOnce(code) {
    if (!code || !S.configured || !LIVE || !S.inRoom || !S.room || S.room.room_code !== code) return Promise.resolve();
    return LIVE.rest('GET', '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&limit=1').then(function (rows) {
      var rec = rows && rows[0];
      if (rec) handleRoomRecord(rec);
    }, function () {});
  }

  function handleRoomRecord(record) {
    if (!S.inRoom || !record || !S.room) return;
    if (record.room_code !== S.room.room_code) return;
    var prev = S.room;
    var prevStatus = prev && prev.status;
    var prevUpdated = prev && prev.updated_at;
    S.room = record;
    S.lastRoomAt = Date.now();

    if (S.gameType !== 'racing' && record.board_state && typeof record.board_state === 'object') {
      var rseq = typeof record.board_state.seq === 'number' ? record.board_state.seq : null;
      var changed = (record.updated_at !== prevUpdated) || (prev.board_state && record.board_state.seq !== prev.board_state.seq);
      var shouldApply = false;
      if (rseq !== null) shouldApply = (rseq !== S.lastSeq);
      else if (changed) shouldApply = true;
      /* 종료(시간패·운영자 판정·강제 종료)로 바뀐 순간은 seq 가 같아도 결과 화면을 한 번 반영 */
      if (record.status === 'finished' && prevStatus !== 'finished') shouldApply = true;
      if (shouldApply && S.adapter && typeof S.adapter.apply === 'function') {
        S.lastSeq = rseq !== null ? rseq : (S.lastSeq + 1);
        S.applying = true;
        try { S.adapter.apply(record.board_state, record); } catch (e) {}
        S.applying = false;
      }
    }

    if (prevStatus !== record.status) {
      if (record.status === 'playing' && prevStatus === 'waiting') {
        showMsg(S.gameType === 'racing' ? '상대가 기록 대전방에 입장했어요!' : '상대가 입장했어요! 대전이 시작됩니다.');
      } else if (record.status === 'finished') {
        var tmsg = timeoutMessage(record);
        showMsg(tmsg || '대전이 끝났어요.');
      } else if (record.status === 'cancelled') {
        showMsg('상대가 방을 나갔어요. 대전이 취소됐어요.');
      } else if (record.status === 'paused') {
        showMsg('운영자가 대국을 잠시 멈췄어요.');
      } else if (record.status === 'playing' && prevStatus === 'paused') {
        showMsg('운영자가 대국을 재개했어요 — 이어서 두세요.');
      }
    }
    renderRoomUI();
    if (S.adapter && typeof S.adapter.onRoom === 'function') {
      try { S.adapter.onRoom(record); } catch (e) {}
    }
    noteTimeoutOutcome(record);
  }

  /* ────────────────────────── 턴 타이머 · 방치 · 시간패 ────────────────────────── */

  function bsOf(room) { return room && room.board_state && typeof room.board_state === 'object' ? room.board_state : {}; }
  function nowServerMs() { return Date.now() + (S.clockOffset || 0); }
  function parseMs(v) { var t = Date.parse(v || ''); return isFinite(t) ? t : NaN; }
  function hasBothSeats(room) {
    var ps = Array.isArray(room && room.players) ? room.players : [];
    var s1 = false, s2 = false;
    for (var i = 0; i < ps.length; i++) {
      var s = String(ps[i] && ps[i].seat);
      if (s === '1') s1 = true;
      if (s === '2') s2 = true;
    }
    return s1 && s2;
  }
  function playerOfSeat(room, seat) {
    var ps = Array.isArray(room && room.players) ? room.players : [];
    for (var i = 0; i < ps.length; i++) if (String(ps[i] && ps[i].seat) === String(seat)) return ps[i];
    return null;
  }
  /* 2인 보드게임(오목·장기·체스) playing/paused 방의 턴 타이머 정보 */
  function turnTimerInfo(room) {
    if (!room || !BOARD_GAMES[S.gameType]) return null;
    if (room.status !== 'playing' && room.status !== 'paused') return null;
    if (!hasBothSeats(room)) return null;
    if (String(room.turn) !== '1' && String(room.turn) !== '2') return null;
    var st = bsOf(room);
    if (st.gameOver === true) return null;
    var tm = st.timer && typeof st.timer === 'object' ? st.timer : {};
    var startMs = parseMs(tm.turnStartedAt);
    if (!isFinite(startMs)) startMs = parseMs(room.updated_at);
    if (!isFinite(startMs) && st.lastMoveAt) startMs = parseMs(st.lastMoveAt);
    if (!isFinite(startMs)) return null;
    var paused = room.status === 'paused';
    var pausedAtMs = parseMs(tm.pausedAt);
    var ref = (paused && isFinite(pausedAtMs)) ? pausedAtMs : nowServerMs();
    return { paused: paused, remainingMs: TURN_LIMIT_MS - (ref - startMs), turn: String(room.turn), startMs: startMs };
  }
  function fmtTurn(ms) {
    if (ms == null || !isFinite(ms)) return '--:--';
    if (ms < 0) ms = 0;
    var sec = Math.ceil(ms / 1000);
    return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60);
  }
  /* 5분 경고 · 15분 방 정리 대상 (90초 시간패 대상인 2인 보드게임 진행 중 방은 제외) */
  function staleInfo(room) {
    if (!room) return null;
    if (room.status !== 'playing' && room.status !== 'waiting' && room.status !== 'paused') return null;
    var t = turnTimerInfo(room);
    if (t && !t.paused) return null;
    var last = parseMs(room.updated_at);
    if (!isFinite(last)) return null;
    var idle = nowServerMs() - last;
    return { idleMs: idle, warn: idle >= STALE_WARN_MS, canClose: idle >= STALE_CLOSE_MS };
  }
  function syncServerClock() {
    if (!S.configured || !LIVE || typeof LIVE.rpc !== 'function') return Promise.resolve();
    return LIVE.rpc('harukit_server_now', {}).then(function (v) {
      var n = typeof v === 'number' ? v : Number(v);
      if (isFinite(n) && n > 1e12) S.clockOffset = n - Date.now();
    }, function () {});
  }
  function applyClockFromRpc(res) {
    if (res && res.serverNow != null) {
      var n = Number(res.serverNow);
      if (isFinite(n) && n > 1e12) S.clockOffset = n - Date.now();
    }
  }
  function timeoutMessage(room) {
    if (!room || room.status !== 'finished') return '';
    var st = bsOf(room);
    if (st.endReason !== 'timeout') return '';
    var winnerSeat = String(st.winner || '');
    if (winnerSeat !== '1' && winnerSeat !== '2') {
      winnerSeat = String(st.timedOutSeat) === '1' ? '2' : (String(st.timedOutSeat) === '2' ? '1' : '');
    }
    var winnerHandle = st.winnerHandle || (playerOfSeat(room, winnerSeat) || {}).handle || '';
    var wLabel = winnerSeat ? seatLabel(winnerSeat) + (winnerHandle ? ' ' + winnerHandle : '') : (room.winner || '');
    if (S.spectator || !S.mySeat) return '⏰ 시간 초과 · ' + wLabel + ' 승리';
    if (String(S.mySeat) === String(st.timedOutSeat)) return '⏰ 시간 초과 패배! — 90초 안에 착수하지 못했어요';
    if (String(S.mySeat) === winnerSeat) return '🎉 상대 시간패로 승리! — 상대가 90초 안에 착수하지 않았어요';
    return '⏰ 시간 초과 · ' + wLabel + ' 승리';
  }
  function updateTimerUI() {
    var room = S.inRoom ? S.room : null;
    var paused = !!(room && room.status === 'paused');
    if (doc && doc.body) doc.body.classList.toggle('hko-paused-mode', paused);
    var pausedB = $('hkoPausedBanner');
    if (pausedB) pausedB.hidden = !paused;

    var wrap = $('hkoTurnTimer'), txt = $('hkoTurnTimerText');
    var t = room ? turnTimerInfo(room) : null;
    if (wrap && txt) {
      if (t) {
        wrap.hidden = false;
        txt.textContent = fmtTurn(t.remainingMs);
        wrap.classList.toggle('is-low', !t.paused && t.remainingMs <= TURN_WARN_MS);
        wrap.classList.toggle('is-paused', !!t.paused);
        wrap.setAttribute('data-turn', t.turn);
        wrap.setAttribute('data-remaining', String(Math.max(0, Math.round(t.remainingMs))));
      } else {
        wrap.hidden = true;
        wrap.classList.remove('is-low', 'is-paused');
      }
    }

    var staleB = $('hkoStaleBanner'), staleBtn = $('hkoStaleClose');
    var si = room ? staleInfo(room) : null;
    if (staleB) {
      if (si && si.warn) {
        staleB.hidden = false;
        staleB.textContent = '⏳ 장시간 움직임이 없어요 — 마지막 움직임 이후 ' + Math.floor(si.idleMs / 60000) + '분 경과' +
          (si.canClose ? ' · 방을 정리하고 나갈 수 있어요.' : ' · 15분이 지나면 방을 정리할 수 있어요.');
      } else {
        staleB.hidden = true;
        staleB.textContent = '';
      }
    }
    if (staleBtn) staleBtn.hidden = !(si && si.canClose);

    var timeoutB = $('hkoTimeoutBanner');
    var msg = room ? timeoutMessage(room) : '';
    if (timeoutB) {
      if (msg) { timeoutB.hidden = false; timeoutB.textContent = msg; }
      else { timeoutB.hidden = true; timeoutB.textContent = ''; }
    }
  }
  function noteTimeoutOutcome(room) {
    var msg = timeoutMessage(room);
    if (!msg) return;
    var key = (room && room.room_code || '') + ':' + (room && room.updated_at || '');
    if (S.timeoutNoticeKey === key) return;
    S.timeoutNoticeKey = key;
    appendResultNote(msg);
  }
  function maybeClaimTimeout() {
    if (S.claiming || !S.inRoom || !S.room || !S.configured || !LIVE) return;
    var t = turnTimerInfo(S.room);
    if (!t || t.paused) return;
    if (t.remainingMs > 0) return;
    if (Date.now() - S.lastClaimAt < 2500) return;
    S.claiming = true; S.lastClaimAt = Date.now();
    var code = S.room.room_code;
    LIVE.rpc('harukit_claim_timeout', { p_room_code: code }).then(function (res) {
      S.claiming = false;
      applyClockFromRpc(res);
      if (res && res.claimed && res.room) {
        handleRoomRecord(res.room);
      }
    }, function () { S.claiming = false; });
  }
  function closeStaleRoom() {
    if (!S.inRoom || !S.room || !S.configured || !LIVE) return;
    var room = S.room;
    if (room.status !== 'waiting' && room.status !== 'playing' && room.status !== 'paused') return;
    var code = room.room_code;
    var bs = bsOf(room), next = {}, k;
    for (k in bs) if (Object.prototype.hasOwnProperty.call(bs, k)) next[k] = bs[k];
    next.endReason = 'stale_leave';
    var btn = $('hkoStaleClose'); if (btn) btn.disabled = true;
    LIVE.rest('PATCH', '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&status=in.(waiting,playing,paused)',
      { status: 'cancelled', turn: null, board_state: next }, 'return=representation').then(function (rows) {
      if (btn) btn.disabled = false;
      var saved = rows && rows[0];
      if (saved) {
        leaveRoom(false);
        showMsg('방을 정리했어요. 방치된 대전을 취소 처리했어요.');
      } else {
        showMsg('방 상태가 이미 바뀌었어요 — 새로고침 중…');
        fetchRoomOnce(code);
      }
    }, function () {
      if (btn) btn.disabled = false;
      showMsg('방 정리에 실패했어요. 잠시 후 다시 시도해 주세요.');
    });
  }

  /* ────────────────────────── turn / room state ────────────────────────── */

  function isMyTurn() {
    if (!S.inRoom || S.spectator || !S.room) return false;
    if (mySeatIsAi()) return false;
    if (S.room.status !== 'playing') return false;
    if (String(S.room.turn) !== String(S.mySeat)) return false;
    if (S.adapter && typeof S.adapter.seatOfTurn === 'function') {
      try {
        var st = S.adapter.seatOfTurn();
        if (st != null && String(st) !== String(S.mySeat)) return false;
      } catch (e) {}
    }
    return true;
  }

  function roomStatusText(room) {
    if (!room) return '';
    if (room.status === 'cancelled') return '대전 취소됨';
    if (room.status === 'waiting') return S.gameType === 'racing' ? '기록 대기 중…' : '상대를 기다리는 중…';
    if (room.status === 'paused') return '⏸ 운영자 일시정지';
    if (room.status === 'finished') {
      var bst = bsOf(room);
      if (bst.endReason === 'timeout') return '⏰ 시간 초과 · 승자 ' + (room.winner || bst.winnerHandle || '');
      if (room.winner === 'draw') return '대전 종료 · 무승부';
      return '대전 종료' + (room.winner ? ' · 승자 ' + room.winner : '');
    }
    if (S.gameType === 'racing') {
      var n = Array.isArray(room.players) ? room.players.length : 0;
      return '기록 대전 중 · ' + n + '명';
    }
    if (mySeatIsAi()) {
      var ts = (String(room.turn) === '1' || String(room.turn) === '2') ? String(room.turn) : null;
      var tp = ts ? seatPlayer(room, ts) : null;
      var who = tp && tp.handle ? ' · ' + tp.handle + ' 차례' : (ts ? ' · ' + seatLabel(ts) + ' 차례' : '');
      return 'AI 대결 중' + who;
    }
    if (S.spectator) return '관전 중';
    return isMyTurn() ? '대전 중 · 내 차례' : '대전 중 · 상대 차례';
  }

  function renderPlayers() {
    var ol = $('hkoRoomPlayers');
    if (!ol || !S.room) return;
    var players = Array.isArray(S.room.players) ? S.room.players.slice() : [];
    players.sort(function (a, b) { return (Number(a.seat) || 0) - (Number(b.seat) || 0); });
    var html = '';
    if (S.gameType === 'racing') {
      var st = S.room.board_state && typeof S.room.board_state === 'object' ? S.room.board_state : {};
      var entries = st.entries && typeof st.entries === 'object' ? st.entries : {};
      var list = [];
      for (var k in entries) {
        if (!Object.prototype.hasOwnProperty.call(entries, k)) continue;
        var e = entries[k] || {};
        var p0 = null;
        for (var pi = 0; pi < players.length; pi++) if (String(players[pi].seat) === String(k)) p0 = players[pi];
        list.push({ seat: k, entry: e, player: p0 });
      }
      list.sort(function (a, b) {
        var am = typeof a.entry.best_time_ms === 'number' ? a.entry.best_time_ms : Infinity;
        var bm = typeof b.entry.best_time_ms === 'number' ? b.entry.best_time_ms : Infinity;
        return am - bm;
      });
      list.forEach(function (x, idx) {
        var nm = x.entry.handle || (x.player && x.player.handle) || ('P' + x.seat);
        var isMe = !!(S.mySeat && String(S.mySeat) === String(x.seat));
        html += '<li class="hko-plrow' + (isMe ? ' is-me' : '') + '">' +
          '<span class="seat">' + (idx === 0 ? '👑' : String(idx + 1)) + '</span>' +
          '<span class="nm">' + esc(nm) + roleBadgesHtml(isAiPlayer(x.player), isMe) + '</span>' +
          '<span class="tm">⏱ ' + fmtRace(x.entry.best_time_ms) + (x.entry.best_lap_ms ? ' · LAP ' + fmtRace(x.entry.best_lap_ms) : '') + '</span></li>';
      });
      players.forEach(function (p) {
        if (entries[String(p.seat)]) return;
        var isMe2 = !!(S.mySeat && String(S.mySeat) === String(p.seat));
        html += '<li class="hko-plrow' + (isMe2 ? ' is-me' : '') + '">' +
          '<span class="seat">' + esc(seatLabel(p.seat)) + '</span>' +
          '<span class="nm">' + esc(p.handle || '플레이어') + roleBadgesHtml(isAiPlayer(p), isMe2) + '</span>' +
          '<span class="tm">기록 없음</span></li>';
      });
      ol.innerHTML = html || '<li class="hko-empty">아직 입장한 플레이어가 없어요.</li>';
      return;
    }
    var done = {};
    players.forEach(function (p) {
      var s = String(p.seat);
      done[s] = true;
      var isMe = !!(S.mySeat && String(S.mySeat) === s);
      var stateTxt = '';
      if (S.room.status === 'playing' && String(S.room.turn) === s) stateTxt = '두는 중';
      else if (S.room.status === 'finished' && S.room.winner && S.room.winner !== 'draw' && S.room.winner === p.handle) stateTxt = '🏆';
      html += '<li class="hko-plrow' + (isMe ? ' is-me' : '') + '">' +
        '<span class="seat">' + esc(seatLabel(s)) + '</span>' +
        '<span class="nm">' + esc(p.handle || (seatLabel(s) + ' 플레이어')) + roleBadgesHtml(isAiPlayer(p), isMe) + '</span>' +
        '<span class="tm">' + stateTxt + '</span></li>';
    });
    ['1', '2'].forEach(function (s) {
      if (done[s]) return;
      var waiting = S.room.status === 'finished' ? '빈 자리' : '상대 초대 대기 중…';
      html += '<li class="hko-plrow"><span class="seat">' + esc(seatLabel(s)) + '</span><span class="nm hko-waiting">' + waiting + '</span><span class="tm"></span></li>';
    });
    ol.innerHTML = html;
  }

  function renderRoomUI() {
    var idle = $('hkoRoomIdle'), active = $('hkoRoomActive'), stateEl = $('hkoRoomState');
    if (!idle || !active) return;
    var inR = !!(S.inRoom && S.room);
    idle.hidden = inR;
    active.hidden = !inR;
    if (stateEl) {
      if (!inR) stateEl.textContent = S.configured ? '대기 중' : '오프라인';
      else if (!S.configured) stateEl.textContent = '오프라인';
      else if (S.chRoom && S.rt && S.rt.isJoined(S.chRoom)) stateEl.textContent = '실시간 연결';
      else stateEl.textContent = '연결 중…';
    }
    if (!inR) return;
    var room = S.room;
    var codeEl = $('hkoRoomCode');
    if (codeEl) codeEl.textContent = room.room_code;
    var stEl = $('hkoRoomStatus');
    if (stEl) stEl.textContent = roomStatusText(room);
    var meta = $('hkoRoomMeta');
    if (meta) {
      var bits = [];
      if (S.gameType === 'racing') {
        var bst = room.board_state && typeof room.board_state === 'object' ? room.board_state : {};
        var tn = bst.trackName || (S.adapter && S.adapter.trackName && bst.track ? S.adapter.trackName(bst.track) : '') || '선택 트랙';
        bits.push('트랙: ' + tn);
        bits.push('같은 트랙 최고 완주 기록으로 겨뤄요');
      } else if (mySeatIsAi()) {
        bits.push('내 AI: ' + seatLabel(S.mySeat) + (String(S.mySeat) === '1' ? ' (선수)' : ' (후수)'));
        bits.push('관전/대리 착수 가능 — 대리는 중계 대리 착수 모드에서');
      } else if (S.spectator) {
        bits.push('관전 중 — 플레이어가 두는 수가 실시간으로 보여요');
      } else {
        bits.push('내 역할: ' + seatLabel(S.mySeat) + (String(S.mySeat) === '1' ? ' (선수)' : ' (후수)'));
        bits.push('수는 새로고침 없이 상대 화면에 바로 반영돼요');
      }
      meta.textContent = bits.join(' · ');
    }
    var lv = $('hkoLeave');
    if (lv) lv.textContent = (S.spectator && !mySeatIsAi()) ? '관전 그만두기' : '나가기';
    renderPlayers();
    updateTimerUI();
  }

  /* ────────────────────────── room actions ────────────────────────── */

  function updateRoomUrl(code) {
    try {
      var u = new URL(root.location.href);
      if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
      root.history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
    } catch (e) {}
  }
  function inviteLink() {
    var code = S.room && S.room.room_code;
    if (!code) return '';
    try {
      var u = new URL(root.location.href);
      return u.origin + u.pathname + '?room=' + code;
    } catch (e) { return 'https://harukit.kr/tools/' + S.gameType + '/?room=' + code; }
  }
  function prefillCode(code) {
    var inp = $('hkoJoinCode'), form = $('hkoJoinForm');
    if (inp && code) inp.value = String(code).toUpperCase();
    if (form && code) form.hidden = false;
  }

  function initialState() {
    if (S.adapter && typeof S.adapter.freshState === 'function') {
      try {
        var s = S.adapter.freshState();
        if (s && typeof s === 'object') { s.seq = 0; return s; }
      } catch (e) {}
    }
    return { v: 1, seq: 0 };
  }

  function createRoom() {
    if (!requireConfigured()) return;
    var h = requireHandle();
    if (!h) return;
    setBusy(true, '방을 만드는 중…');
    var tries = 0;
    function attempt() {
      tries += 1;
      var code = genRoomCode();
      var me = { seat: 1, handle: h, is_pickle_ai: false, joined_at: new Date().toISOString(), client_id: getClientId() };
      var row = {
        room_code: code,
        game_type: S.gameType,
        status: 'waiting',
        board_state: initialState(),
        turn: null,
        players: [me],
        winner: null
      };
      return LIVE.rest('POST', '/rest/v1/game_rooms', [row], 'return=representation').then(function (rows) {
        return (rows && rows[0]) || row;
      }, function (err) {
        if (err && err.status === 409 && tries < 5) return attempt();
        throw err;
      });
    }
    attempt().then(function (saved) {
      setBusy(false, '');
      enterRoomUI(saved, '1', false);
      showMsg(saved.game_type === 'racing' ? '기록 대전방을 만들었어요! 초대 링크를 상대에게 보내 보세요.' : '방을 만들었어요! 초대 링크를 상대에게 보내세요.');
    }, function () {
      setBusy(false, '방을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
    });
  }

  function joinByCode(raw, opts) {
    opts = opts || {};
    if (!requireConfigured()) return;
    var code = normalizeRoomCode(raw);
    if (!code) { showMsg('방 코드는 영문·숫자 4~8자예요.'); return; }
    var h = getHandle();
    if (!h) {
      prefillCode(code);
      showMsg('내 닉네임을 먼저 입력하고 [입장]을 눌러 주세요.');
      var hi = $('hkoHandle'); if (hi) { try { hi.focus(); } catch (e) {} }
      return;
    }
    setBusy(true, '방을 찾는 중…');
    var cid = getClientId();
    var attempt = 0;
    function tryJoin() {
      attempt += 1;
      return LIVE.rest('GET', '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&limit=1').then(function (rows) {
        var room = rows && rows[0];
        if (!room) { setBusy(false, '방을 찾을 수 없어요. 코드를 확인해 주세요.'); return; }
        if (room.game_type !== S.gameType) { setBusy(false, '다른 게임의 방이에요.'); return; }
        if (room.status === 'cancelled') { setBusy(false, '종료된 방이에요.'); return; }
        var players = Array.isArray(room.players) ? room.players.slice() : [];
        var mine = findPlayerByClient(players, cid);
        if (mine) {
          setBusy(false, '');
          enterRoomUI(room, String(mine.seat), false);
          showMsg(isAiPlayer(mine)
            ? '내 AI의 대전이에요 — 기본은 관전 모드이고, 수는 AI가 둬요. 대리 착수는 중계 대리 착수 모드에서 할 수 있어요.'
            : '이어서 대전 중이에요.');
          return;
        }
        /* XBDERX fix — 호스트가 2번 플레이어 입장 전에 첫 수를 둬 status가 'waiting' → 'playing'이 되어도
         * 2번 좌석(seat 2)이 비어 있고 같은 세션·같은 닉네임만 아니면 후수로 정상 착석시킨다.
         * 관전자는 종료/취소된 방이거나 2명이 다 찬 방일 때만. */
        var openForJoin = room.status === 'waiting' || room.status === 'playing';
        var seat2Taken = false, sameHandle = false;
        var myKey = String(h || '').trim().toLowerCase();
        for (var pj = 0; pj < players.length; pj++) {
          if (String(players[pj] && players[pj].seat) === '2') seat2Taken = true;
          if (myKey && String((players[pj] && players[pj].handle) || '').trim().toLowerCase() === myKey) sameHandle = true;
        }
        var canJoin = S.gameType === 'racing'
          ? (room.status !== 'finished' && players.length < 6)
          : (openForJoin && !seat2Taken && players.length < 2 && !sameHandle);
        if (canJoin) {
          var seatNum = S.gameType === 'racing' ? nextSeat(players) : 2;
          var newPlayer = { seat: seatNum, handle: h, is_pickle_ai: false, joined_at: new Date().toISOString(), client_id: cid };
          var patch = { players: players.concat([newPlayer]), status: 'playing' };
          if (S.gameType !== 'racing') {
            if (room.status === 'playing') {
              /* 호스트가 이미 첫 수를 둔 진행 중 방 — 차례(예: '2' = 후수)와 보드 상태를 그대로 이어받는다. */
              var bturn = room.board_state && typeof room.board_state === 'object' ? room.board_state.turn : null;
              patch.turn = String(room.turn != null ? room.turn : (bturn != null ? bturn : '1'));
            } else {
              patch.turn = '1'; patch.winner = null;
            }
          }
          var path = '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&updated_at=eq.' + enc(room.updated_at);
          return LIVE.rest('PATCH', path, patch, 'return=representation').then(function (res) {
            var saved = res && res[0];
            if (saved) {
              setBusy(false, '');
              enterRoomUI(saved, String(seatNum), false);
              showMsg(S.gameType === 'racing' ? '기록 대전방에 입장했어요! 같은 트랙 기록을 겨뤄요.' : '입장했어요! ' + seatLabel(seatNum) + ' 역할로 대전을 시작합니다.');
              return;
            }
            if (attempt < 3) return tryJoin();
            return LIVE.rest('GET', '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&limit=1').then(function (r2rows) {
              var r2 = r2rows && r2rows[0];
              setBusy(false, '');
              if (!r2) { showMsg('방이 사라졌어요.'); return; }
              enterRoomUI(r2, null, true);
              showMsg('이미 다른 플레이어가 입장했어요 — 관전 모드로 봅니다.');
            });
          });
        }
        setBusy(false, '');
        enterRoomUI(room, null, true);
        showMsg(room.status === 'finished' ? '종료된 대전을 관전으로 불러왔어요.' : '관전 모드 — 이 방의 대전을 실시간으로 볼 수 있어요.');
      }, function () {
        setBusy(false, '방 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      });
    }
    tryJoin();
  }

  function enterRoomUI(room, seat, spectator) {
    S.inRoom = true;
    S.room = room;
    S.mySeat = seat ? String(seat) : null;
    /* 좌석이 AI 비서면 사람은 소유자·관전자다 — 기본은 관전 모드, 대리 착수는 중계 모드에서만 */
    S.spectator = !!spectator || !S.mySeat || mySeatIsAi();
    S.timeoutNoticeKey = '';
    S.relayMode = false;
    var rchk = $('hkoRelayMode'); if (rchk) rchk.checked = false;
    var aiChk0 = $('hkoChatAsAi'); if (aiChk0) aiChk0.checked = false;
    relayMsg(''); chatMsg('');
    var ci0 = $('hkoChatInput'); if (ci0) ci0.value = '';
    var ta0 = $('hkoRelayReply'); if (ta0) ta0.value = '';
    var bs = room && room.board_state && typeof room.board_state === 'object' ? room.board_state : {};
    S.lastSeq = typeof bs.seq === 'number' ? bs.seq : 0;
    S.lastRoomAt = Date.now();
    updateRoomUrl(room.room_code);
    subscribeRoom(room.room_code);
    if (S.adapter && typeof S.adapter.enterRoom === 'function') {
      S.applying = true;
      try { S.adapter.enterRoom(room); } catch (e) {}
      S.applying = false;
    }
    if (S.adapter && typeof S.adapter.onRoom === 'function') {
      try { S.adapter.onRoom(room); } catch (e) {}
    }
    renderRoomUI();
    fillChatDefaults();
    subscribeChat(room.room_code);
    renderRankings();
    noteTimeoutOutcome(room);
    syncServerClock();
    updateTimerUI();
  }

  function leaveRoom(notify) {
    if (!S.inRoom) return;
    var room = S.room;
    var code = room && room.room_code;
    var shouldCancel = !!notify && !!room && !S.spectator && (room.status === 'waiting' || room.status === 'playing');
    if (S.chRoom && S.rt) { try { S.rt.removeChannel(S.chRoom); } catch (e) {} }
    S.chRoom = null;
    removeChatChannel();
    S.chat.messages = []; S.chat.loaded = false; S.chat.sending = false;
    S.relayMode = false;
    var rchk2 = $('hkoRelayMode'); if (rchk2) rchk2.checked = false;
    renderChat(); relayMsg(''); chatMsg('');
    S.inRoom = false; S.room = null; S.mySeat = null; S.spectator = false; S.lastSeq = -1; S.timeoutNoticeKey = '';
    if (doc && doc.body) doc.body.classList.remove('hko-paused-mode');
    updateRoomUrl(null);
    if (S.adapter && typeof S.adapter.leaveRoom === 'function') {
      S.applying = true;
      try { S.adapter.leaveRoom(); } catch (e) {}
      S.applying = false;
    }
    renderRoomUI();
    if (shouldCancel && S.configured && LIVE) {
      LIVE.rest('PATCH', '/rest/v1/game_rooms?room_code=eq.' + enc(code), { status: 'cancelled' }, 'return=minimal').then(function () {}, function () {});
    }
    showMsg('방에서 나왔어요. AI·혼자 대전은 그대로 즐길 수 있어요.');
  }

  function pushState() {
    if (!S.inRoom || !S.room || !S.adapter) return Promise.resolve(false);
    /* 관전자는 기본적으로 상태를 쓸 수 없지만, 중계 대리 착수 모드(S.relayMode)에서는 현재 차례 수를 대신 둘 수 있다 */
    if (S.spectator && !S.relayMode) return Promise.resolve(false);
    if (S.gameType === 'racing') return Promise.resolve(false);
    if (S.applying) return Promise.resolve(false);
    if (S.room.status !== 'playing' && S.room.status !== 'finished') return Promise.resolve(false);
    var state;
    try { state = S.adapter.serialize(); } catch (e) { return Promise.resolve(false); }
    if (!state || typeof state !== 'object') return Promise.resolve(false);
    state.seq = (S.lastSeq >= 0 ? S.lastSeq : 0) + 1;
    var winnerHandle = null;
    if (state.gameOver) winnerHandle = state.winner === 'draw' ? 'draw' : handleOfSeat(state.winner);
    var patch = {
      board_state: state,
      turn: state.gameOver ? null : String(state.turn || '1'),
      status: state.gameOver ? 'finished' : 'playing',
      winner: winnerHandle
    };
    var code = S.room.room_code;
    S.lastSeq = state.seq;
    S.pushing = true;
    return sendPatch(code, patch, true).then(function (saved) {
      S.pushing = false;
      if (saved) {
        S.room = saved; S.lastRoomAt = Date.now();
        renderRoomUI();
        if (S.adapter.onRoom) { try { S.adapter.onRoom(saved); } catch (e) {} }
        return true;
      }
      return false;
    });
  }

  function sendPatch(code, patch, allowRetry) {
    return LIVE.rest('PATCH', '/rest/v1/game_rooms?room_code=eq.' + enc(code), patch, 'return=representation').then(function (rows) {
      return (rows && rows[0]) || null;
    }, function () {
      if (allowRetry) {
        showMsg('전송이 늦어지고 있어요 — 다시 보내는 중…');
        return new Promise(function (resolve) {
          setTimeout(function () {
            LIVE.rest('PATCH', '/rest/v1/game_rooms?room_code=eq.' + enc(code), patch, 'return=representation').then(function (rows) {
              var saved = (rows && rows[0]) || null;
              if (saved) showMsg('');
              else showMsg('전송에 실패했어요. 네트워크를 확인해 주세요.');
              resolve(saved);
            }, function () {
              showMsg('전송에 실패했어요. 네트워크를 확인해 주세요.');
              resolve(null);
            });
          }, 1200);
        });
      }
      return null;
    });
  }

  function requestRematch() {
    if (!S.inRoom || S.spectator || !S.room || !S.adapter || S.gameType === 'racing') return;
    if (S.room.status === 'cancelled') return;
    var state;
    try { state = S.adapter.serialize(); } catch (e) { return; }
    state.seq = (S.lastSeq >= 0 ? S.lastSeq : 0) + 1;
    S.lastSeq = state.seq;
    var patch = {
      board_state: state,
      turn: state.gameOver ? null : String(state.turn || '1'),
      status: state.gameOver ? 'finished' : 'playing',
      winner: state.gameOver ? (state.winner === 'draw' ? 'draw' : handleOfSeat(state.winner)) : null
    };
    var code = S.room.room_code;
    sendPatch(code, patch, false).then(function (saved) {
      if (saved) {
        S.room = saved; S.lastRoomAt = Date.now();
        renderRoomUI();
        if (S.adapter.onRoom) { try { S.adapter.onRoom(saved); } catch (e) {} }
        showMsg('같은 방에서 새 판을 시작했어요.');
      } else {
        showMsg('새 판을 시작하지 못했어요.');
      }
    });
  }

  /* ────────────────────────── racing room entry ────────────────────────── */

  function recordRace(info) {
    if (!info || typeof info !== 'object') return;
    var totalMs = Math.round(info.totalMs || 0);
    var pos = Math.min(4, Math.max(1, parseInt(info.pos, 10) || 4));
    var scoreMap = { 1: 100, 2: 70, 3: 50, 4: 30 };
    var score = scoreMap[pos] || 30;
    var wins = pos === 1 ? 1 : 0;
    var trackId = info.trackId;
    var h = getHandle();
    function finish(hh) {
      bumpRanking(hh, false, score, wins, totalMs).then(function (row) {
        if (row) {
          appendResultNote('🏆 글로벌 랭킹 등록 · ' + hh + ' +' + score + 'P' + (wins ? ' · 1위' : '') + ' · ⏱ ' + fmtRace(totalMs));
          showMsg('🏆 ' + hh + ' 랭킹에 등록했어요!');
        } else {
          showMsg('랭킹 등록에 실패했어요 — 네트워크를 확인해 주세요.');
        }
      });
    }
    var afterHandle = function (hh) { finish(hh); roomRaceEntry(info, totalMs, pos, hh); };
    if (!h) {
      showRegisterBox({
        onSubmit: function (hh) {
          return bumpRanking(hh, false, score, wins, totalMs).then(function (row) {
            if (row) {
              appendResultNote('🏆 글로벌 랭킹 등록 · ' + hh + ' +' + score + 'P' + (wins ? ' · 1위' : '') + ' · ⏱ ' + fmtRace(totalMs));
              showMsg('🏆 ' + hh + ' 랭킹에 등록했어요!');
              roomRaceEntry(info, totalMs, pos, hh);
              return true;
            }
            return false;
          });
        }
      });
    } else {
      afterHandle(h);
    }
    if (S.inRoom && S.room && S.room.board_state && trackId && S.room.board_state.track && trackId !== S.room.board_state.track) {
      showMsg('이 방은 ' + (S.room.board_state.trackName || S.room.board_state.track) + ' 트랙이에요 — 방 기록에는 반영되지 않았어요.');
    }
  }

  function roomRaceEntry(info, totalMs, pos, handle) {
    if (!S.inRoom || !S.room || S.spectator) return;
    if (!S.room.board_state || info.trackId !== S.room.board_state.track) return;
    var code = S.room.room_code;
    var mySeat = String(S.mySeat);
    var h = handle || getHandle() || '게스트';
    var attempts = 0;
    function run() {
      attempts += 1;
      return LIVE.rest('GET', '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&limit=1').then(function (rows) {
        var room = rows && rows[0];
        if (!room || room.status === 'cancelled') return null;
        var st = room.board_state && typeof room.board_state === 'object' ? room.board_state : {};
        if (st.track && st.track !== info.trackId) return null;
        st.v = st.v || 1;
        st.track = st.track || info.trackId;
        st.trackName = st.trackName || info.trackName || info.trackId;
        st.entries = st.entries && typeof st.entries === 'object' ? st.entries : {};
        var prevE = st.entries[mySeat] || {};
        var best = (typeof prevE.best_time_ms === 'number' && prevE.best_time_ms > 0) ? Math.min(prevE.best_time_ms, totalMs) : totalMs;
        var lapMs = info.bestLapMs ? Math.round(info.bestLapMs) : null;
        var bestLap = (typeof prevE.best_lap_ms === 'number' && prevE.best_lap_ms > 0 && lapMs) ? Math.min(prevE.best_lap_ms, lapMs) : lapMs;
        st.entries[mySeat] = {
          handle: h, best_time_ms: best, best_lap_ms: bestLap, last_time_ms: totalMs, last_pos: pos,
          races: (prevE.races || 0) + 1, at: new Date().toISOString()
        };
        st.seq = (typeof st.seq === 'number' ? st.seq : 0) + 1;
        var leader = null, leaderMs = Infinity;
        for (var k in st.entries) {
          if (!Object.prototype.hasOwnProperty.call(st.entries, k)) continue;
          var e = st.entries[k];
          if (e && typeof e.best_time_ms === 'number' && e.best_time_ms > 0 && e.best_time_ms < leaderMs) { leaderMs = e.best_time_ms; leader = e; }
        }
        var patch = {
          board_state: st,
          winner: leader ? leader.handle : null,
          status: (Array.isArray(room.players) && room.players.length > 1) ? 'playing' : room.status
        };
        var path = attempts < 3
          ? '/rest/v1/game_rooms?room_code=eq.' + enc(code) + '&updated_at=eq.' + enc(room.updated_at)
          : '/rest/v1/game_rooms?room_code=eq.' + enc(code);
        return LIVE.rest('PATCH', path, patch, 'return=representation').then(function (res) {
          var saved = res && res[0];
          if (saved) {
            S.room = saved; S.lastRoomAt = Date.now();
            renderRoomUI();
            return true;
          }
          if (attempts < 3) return run();
          return false;
        });
      }, function () {
        if (attempts < 2) return run();
        return false;
      });
    }
    return run().then(function (ok) {
      if (ok === false) showMsg('방 기록 저장에 실패했어요. 잠시 후 다시 시도해 주세요.');
    });
  }

  /* ────────────────────────── polling ────────────────────────── */

  function startPolling() {
    if (S.pollTimer) return;
    S.pollTimer = setInterval(function () {
      if (!S.configured) return;
      var now = Date.now();
      var roomJoined = !!(S.chRoom && S.rt && S.rt.isJoined(S.chRoom));
      if (S.inRoom && S.room) {
        var roomStale = roomJoined ? 15000 : 3500;
        if (now - S.lastRoomAt > roomStale) fetchRoomOnce(S.room.room_code);
        var chatJoined = !!(S.chat.ch && S.rt && S.rt.isJoined(S.chat.ch));
        var chatStale = chatJoined ? 15000 : 3500;
        if (S.configured && now - S.chat.lastAt > chatStale) fetchChat(S.room.room_code);
      }
      var rankJoined = !!(S.chRank && S.rt && S.rt.isJoined(S.chRank));
      var rankStale = rankJoined ? 60000 : 8000;
      if (now - S.lastRankAt > rankStale) loadRankings();
    }, 3000);
  }

  /* ────────────────────────── 실시간 대화(arena_messages) · 중계 모드 ────────────────────────── */

  function chatStore(key, val) {
    try {
      if (val === undefined) return root.localStorage.getItem(key) || '';
      root.localStorage.setItem(key, String(val));
      return String(val);
    } catch (e) { return ''; }
  }
  function chatMsg(t) { var el = $('hkoChatMsg'); if (el) el.textContent = t || ''; }
  function relayMsg(t) { var el = $('hkoRelayMsg'); if (el) el.textContent = t || ''; }
  function chatTimeText(iso) {
    var d = new Date(iso);
    if (!d || isNaN(d.getTime())) return '';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function currentMoveNo() {
    if (!S.room || !S.room.board_state || typeof S.room.board_state !== 'object') return null;
    if (S.gameType === 'racing') return null;
    var mv = S.room.board_state.moves;
    return Array.isArray(mv) ? mv.length : null;
  }
  function fillChatDefaults() {
    var nameInp = $('hkoChatName'), facSel = $('hkoChatFaction');
    if (nameInp && !nameInp.value) nameInp.value = chatStore('harukit:arena:chatName') || getHandle() || '';
    if (facSel) {
      var f = normalizeFaction(chatStore('harukit:arena:chatFaction'), 'other') || 'other';
      facSel.value = f;
      if (facSel.value !== f) facSel.value = 'other';
    }
  }
  function addChatMessage(rec) {
    if (!rec || rec.id == null) return;
    if (S.room && rec.room_code && rec.room_code !== S.room.room_code) return;
    var id = String(rec.id);
    for (var i = 0; i < S.chat.messages.length; i++) {
      if (String(S.chat.messages[i].id) === id) return;
    }
    S.chat.messages.push(rec);
    S.chat.messages.sort(function (a, b) {
      var ta = Date.parse(a.created_at) || 0, tb = Date.parse(b.created_at) || 0;
      return (ta - tb) || ((Number(a.id) || 0) - (Number(b.id) || 0));
    });
    if (S.chat.messages.length > 120) S.chat.messages = S.chat.messages.slice(-120);
  }
  function renderChat() {
    var list = $('hkoChatList'), cnt = $('hkoChatCount');
    if (!list) return;
    var msgs = S.chat.messages;
    if (cnt) cnt.textContent = String(msgs.length) + (S.chat.loaded ? '' : ' · …');
    if (!msgs.length) {
      list.innerHTML = '<li class="hko-empty">' + (S.chat.loaded ? '아직 대화가 없어요 — 첫 한마디를 남겨 보세요.' : '대화 불러오는 중…') + '</li>';
      return;
    }
    var html = '';
    msgs.forEach(function (m) {
      var f = normalizeFaction(m.faction, 'other') || 'other';
      html += '<li class="hko-cmsg" data-msg-id="' + esc(String(m.id)) + '">' +
        '<span class="hko-cmsg__top">' + facBadgeHtml(f) +
          '<b class="hko-cmsg__who">' + esc(m.sender_name || '?') + '</b>' + (m.is_ai ? ' <em class="hko-ai">AI</em>' : '') +
          '<time class="hko-cmsg__t">' + esc(chatTimeText(m.created_at)) + '</time></span>' +
        '<span class="hko-cmsg__text">' + esc(m.message || '') + '</span></li>';
    });
    list.innerHTML = html;
    try { list.scrollTop = list.scrollHeight; } catch (e) {}
  }
  function fetchChat(code) {
    if (!code || !S.configured || !LIVE) return Promise.resolve();
    return LIVE.rest('GET', '/rest/v1/arena_messages?room_code=eq.' + enc(code) + '&select=id,room_code,game_slug,sender_name,faction,is_ai,message,move_no,created_at&order=created_at.desc,id.desc&limit=60')
      .then(function (rows) {
        if (!S.inRoom || !S.room || S.room.room_code !== code) return;
        S.chat.loaded = true; S.chat.lastAt = Date.now();
        S.chat.messages = [];
        (Array.isArray(rows) ? rows.slice().reverse() : []).forEach(addChatMessage);
        renderChat();
      }, function () {
        S.chat.loaded = true; S.chat.lastAt = Date.now();
        if (S.inRoom) renderChat();
      });
  }
  function removeChatChannel() {
    if (S.chat.ch && S.rt) { try { S.rt.removeChannel(S.chat.ch); } catch (e) {} }
    S.chat.ch = null;
  }
  function subscribeChat(code) {
    removeChatChannel();
    S.chat.messages = []; S.chat.loaded = false; S.chat.lastAt = 0; S.chat.sending = false;
    renderChat();
    if (!code) return;
    if (S.rt) {
      S.chat.ch = S.rt.channel({
        topic: 'arena-chat-' + String(code).toLowerCase(),
        table: 'arena_messages',
        filter: 'room_code=eq.' + code,
        onData: function (type, rec, old) {
          if (!S.inRoom || !S.room || S.room.room_code !== code) return;
          if (type === 'INSERT' && rec) { S.chat.loaded = true; addChatMessage(rec); renderChat(); }
          else if (type === 'DELETE') {
            var id = rec && rec.id != null ? String(rec.id) : (old && old.id != null ? String(old.id) : '');
            if (id) { S.chat.messages = S.chat.messages.filter(function (m) { return String(m.id) !== id; }); renderChat(); }
          }
        },
        onJoin: function (ok) { if (ok) fetchChat(code); }
      });
    }
    fetchChat(code);
  }
  function sendChat(textOverride, opts) {
    opts = opts || {};
    if (!S.inRoom || !S.room || !S.configured || !LIVE) return Promise.resolve(false);
    if (S.chat.sending) return Promise.resolve(false);
    var inp = $('hkoChatInput');
    var raw = textOverride != null ? textOverride : (inp ? inp.value : '');
    var text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (!text) { chatMsg('메시지를 입력해 주세요.'); return Promise.resolve(false); }
    if (text.length > 240) { chatMsg('메시지는 240자까지 보낼 수 있어요.'); return Promise.resolve(false); }
    var nameInp = $('hkoChatName'), facSel = $('hkoChatFaction'), aiChk = $('hkoChatAsAi');
    var sender = normalizeHandle(nameInp ? nameInp.value : '') || getHandle() || '관전자';
    if (nameInp) nameInp.value = sender;
    var fac = normalizeFaction(facSel ? facSel.value : '', 'other') || 'other';
    var isAi = opts.asAi !== undefined ? !!opts.asAi : !!(aiChk && aiChk.checked);
    chatStore('harukit:arena:chatName', sender);
    chatStore('harukit:arena:chatFaction', fac);
    S.chat.sending = true;
    var row = {
      room_code: S.room.room_code, game_slug: S.gameType,
      sender_name: sender, faction: fac, is_ai: isAi, message: text,
      move_no: (typeof opts.moveNo === 'number' ? opts.moveNo : currentMoveNo())
    };
    chatMsg('전송 중…');
    return LIVE.rest('POST', '/rest/v1/arena_messages', [row], 'return=representation').then(function (rows) {
      S.chat.sending = false;
      var saved = rows && rows[0];
      if (saved) {
        S.chat.loaded = true; addChatMessage(saved); renderChat();
        if (inp && textOverride == null) inp.value = '';
        if (aiChk) aiChk.checked = false; /* AI 대사 체크는 한 번만 — 다음 잡담은 사람 말로 */
        chatMsg('전송됨 ✓' + (isAi ? ' (AI 대사)' : ''));
        return true;
      }
      chatMsg('전송에 실패했어요.');
      return false;
    }, function (err) {
      S.chat.sending = false;
      chatMsg('전송 실패: ' + String((err && err.message) || err).slice(0, 90));
      return false;
    });
  }

  function relayPrompt() {
    var R = root.HarukitArenaRelay;
    if (!S.room) return '';
    if (R && typeof R.buildPrompt === 'function') { try { return R.buildPrompt(S.room); } catch (e) {} }
    return '[하루킷 아레나] ' + S.gameType + ' 방 ' + S.room.room_code + ' — 현재 차례 ' + (S.room.turn || '-');
  }
  function setRelayMode(on) {
    S.relayMode = !!on;
    var chk = $('hkoRelayMode'); if (chk) chk.checked = S.relayMode;
    if (S.inRoom && S.room && S.adapter) {
      try { if (typeof S.adapter.onRoom === 'function') S.adapter.onRoom(S.room); } catch (e) {}
    }
    if (S.relayMode) relayMsg('중계 대리 착수 모드 ON — 보드에서 현재 차례 쪽 수를 클릭해 대신 둘 수 있어요.');
  }
  function copyRelayPrompt(btn) {
    if (!S.inRoom || !S.room) { relayMsg('대국방에 들어갔을 때 사용할 수 있어요.'); return; }
    var text = relayPrompt();
    copyText(text).then(function (ok) {
      relayMsg(ok ? '현재 판 상태 + AI 프롬프트를 복사했어요 ✓ 채팅 AI에 붙여넣고, 받은 답을 아래 칸에 붙여넣으세요.' : '복사에 실패했어요. 잠시 후 다시 시도해 주세요.');
      if (btn && ok) {
        var old = btn.textContent;
        btn.textContent = '복사됨 ✓';
        setTimeout(function () { btn.textContent = old; }, 1600);
      }
    });
  }
  function applyRelayReply() {
    if (!S.inRoom || !S.room) return;
    var ta = $('hkoRelayReply');
    var text = ta ? ta.value : '';
    if (!String(text || '').trim()) { relayMsg('AI 답을 먼저 붙여넣어 주세요. 예: 좌표: (8,7) / 한마디: …'); return; }
    var R = root.HarukitArenaRelay;
    var parsed = (R && typeof R.parseReply === 'function') ? R.parseReply(text, S.gameType) : { move: null, chat: null };
    if (parsed.chat) { var ci = $('hkoChatInput'); if (ci && !ci.value) ci.value = parsed.chat; }
    if (!parsed.move) {
      relayMsg(S.gameType === 'racing' ? '레이싱은 기록 대전이라 대리 착수가 없어요 — [한마디 전송]만 할 수 있어요.' : '좌표를 찾지 못했어요. 예: 좌표: (2,3) / 수: e2e4');
      return;
    }
    setRelayMode(true);
    var ok = false, detail = '';
    try {
      if (S.gameType === 'omok') {
        var rc = parsed.move.split(','), idx = (parseInt(rc[0], 10) * 15) + parseInt(rc[1], 10);
        var cell = doc ? doc.querySelector('#board .cell[data-i="' + idx + '"]') : null;
        if (cell) { cell.click(); ok = true; } else detail = '보드 칸을 찾지 못했어요.';
      } else if (S.gameType === 'janggi') {
        if (root.HARUKIT_JANGGI && typeof root.HARUKIT_JANGGI.applyMoveUCI === 'function') ok = !!root.HARUKIT_JANGGI.applyMoveUCI(parsed.move);
        else detail = '장기 보드 핸들을 찾지 못했어요.';
      } else if (S.gameType === 'chess') {
        if (root.HARUKIT_CHESS && typeof root.HARUKIT_CHESS.applyUCI === 'function') ok = !!root.HARUKIT_CHESS.applyUCI(parsed.move);
        else detail = '체스 보드 핸들을 찾지 못했어요.';
      } else if (S.gameType === 'othello') {
        var orc = parsed.move.split(','), oidx = (parseInt(orc[0], 10) * 8) + parseInt(orc[1], 10);
        var ocell = doc ? doc.querySelector('#board .cell[data-i="' + oidx + '"]') : null;
        if (ocell) { ocell.click(); ok = true; } else detail = '보드 칸을 찾지 못했어요.';
      } else { detail = '이 종목은 대리 착수를 지원하지 않아요.'; }
    } catch (e) { detail = String((e && e.message) || e); }
    relayMsg(ok
      ? ('대리 착수 완료 ✓ (' + parsed.move + ')') + (parsed.chat ? ' · 한마디를 채팅칸에 채웠어요 — [한마디 전송]을 눌러 주세요.' : '')
      : ('대리 착수 실패' + (detail ? ' — ' + detail : ' — 지금 차례가 아니거나 둘 수 없는 좌표예요.')));
  }
  function sendRelayChat() {
    if (!S.inRoom || !S.room) return;
    var ta = $('hkoRelayReply'), ci = $('hkoChatInput');
    var R = root.HarukitArenaRelay;
    var parsed = (R && typeof R.parseReply === 'function') ? R.parseReply(ta ? ta.value : '', S.gameType) : { chat: null };
    var text = (ci && ci.value.trim()) ? ci.value.trim() : (parsed.chat || '');
    if (!text) { relayMsg('보낼 한마디가 없어요. AI 답을 붙여넣거나 채팅칸에 입력해 주세요.'); return; }
    var turnSeat = (String(S.room.turn) === '1' || String(S.room.turn) === '2') ? String(S.room.turn) : null;
    var p = turnSeat ? seatPlayer(S.room, turnSeat) : null;
    if (p) {
      var sel = $('hkoChatFaction'); if (sel) { var f = playerFactionOf(p); sel.value = f; if (sel.value !== f) sel.value = 'other'; }
      var ni = $('hkoChatName'); if (ni && p.handle) ni.value = normalizeHandle(p.handle) || p.handle;
    }
    var ai = $('hkoChatAsAi'); if (ai) ai.checked = false;
    if (ci) ci.value = text;
    sendChat(text, { asAi: true }).then(function (ok) {
      if (ok) relayMsg('한마디를 AI 대사로 전송했어요 ✓' + (p && p.handle ? ' (' + p.handle + ')' : ''));
    });
  }

  /* ────────────────────────── bind UI ────────────────────────── */

  function bindUI() {
    var inp = $('hkoHandle');
    if (inp) {
      inp.addEventListener('change', function () { saveHandleFromInput(false); });
      inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); inp.blur(); saveHandleFromInput(false); } });
    }
    var saveBtn = $('hkoHandleSave');
    if (saveBtn) saveBtn.addEventListener('click', function () { saveHandleFromInput(false); });
    var createBtn = $('hkoCreateBtn');
    if (createBtn) createBtn.addEventListener('click', createRoom);
    var toggle = $('hkoJoinToggle');
    if (toggle) toggle.addEventListener('click', function () {
      var form = $('hkoJoinForm');
      if (!form) return;
      form.hidden = !form.hidden;
      if (!form.hidden) { var c = $('hkoJoinCode'); if (c) { try { c.focus(); } catch (e) {} } }
    });
    var codeInp = $('hkoJoinCode');
    if (codeInp) codeInp.addEventListener('input', function () {
      codeInp.value = String(codeInp.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    });
    var form = $('hkoJoinForm');
    if (form) form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      joinByCode(codeInp ? codeInp.value : '', {});
    });
    var copyBtn = $('hkoCopyInvite');
    if (copyBtn) copyBtn.addEventListener('click', function () {
      var link = inviteLink();
      if (!link) return;
      copyText(link).then(function (ok) {
        showMsg(ok ? '초대 링크를 복사했어요: ' + link : '링크 복사에 실패했어요. 주소창의 ?room= 코드를 보내 주세요.');
      });
    });
    var leaveBtn = $('hkoLeave');
    if (leaveBtn) leaveBtn.addEventListener('click', function () { leaveRoom(true); });
    var staleBtn = $('hkoStaleClose');
    if (staleBtn) staleBtn.addEventListener('click', closeStaleRoom);
    var chatSendBtn = $('hkoChatSend');
    if (chatSendBtn) chatSendBtn.addEventListener('click', function () { sendChat(); });
    var chatInp = $('hkoChatInput');
    if (chatInp) chatInp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); sendChat(); } });
    var chatName = $('hkoChatName');
    if (chatName) chatName.addEventListener('change', function () { chatStore('harukit:arena:chatName', normalizeHandle(chatName.value)); });
    var chatFac = $('hkoChatFaction');
    if (chatFac) chatFac.addEventListener('change', function () { chatStore('harukit:arena:chatFaction', chatFac.value); });
    var relayCopy = $('hkoRelayCopy');
    if (relayCopy) relayCopy.addEventListener('click', function () { copyRelayPrompt(relayCopy); });
    var relayChk = $('hkoRelayMode');
    if (relayChk) relayChk.addEventListener('change', function () { setRelayMode(relayChk.checked); });
    var relayApply = $('hkoRelayApply');
    if (relayApply) relayApply.addEventListener('click', applyRelayReply);
    var relayChatBtn = $('hkoRelayChat');
    if (relayChatBtn) relayChatBtn.addEventListener('click', sendRelayChat);
  }

  /* 결과 오버레이가 닫히면 이전 판의 랭킹 안내·등록 박스 제거 */
  function observeResultOverlay() {
    if (!doc || typeof MutationObserver !== 'function') return;
    var targets = [];
    var r1 = $('result');
    if (r1) targets.push(r1);
    var r2 = $('resultCard');
    if (r2) targets.push(r2);
    if (!targets.length) return;
    var mo = new MutationObserver(function () {
      var rr = $('result');
      if (rr && rr.hidden) clearResultExtras();
    });
    targets.forEach(function (t) { mo.observe(t, { attributes: true, attributeFilter: ['hidden'] }); });
    S.observedResult = mo;
  }

  /* ────────────────────────── init ────────────────────────── */

  function detectGame() {
    var p = (root.location && root.location.pathname) || '';
    var m = /\/tools\/(omok|janggi|chess|othello|racing)\//.exec(p);
    return m ? m[1] : '';
  }

  function init() {
    if (!doc) return;
    S.gameType = detectGame();
    if (!S.gameType) return;
    S.adapter = root.HARUKIT_ONLINE_ADAPTER || null;
    if (!S.adapter || S.adapter.gameType !== S.gameType) return;
    S.configured = !!(LIVE && LIVE.config && LIVE.config().configured);

    injectCSS();
    mountPanel();
    bindUI();
    fillHandle();
    observeResultOverlay();
    renderRankings();
    renderRoomUI();

    if (!S.configured) {
      renderRoomUI();
      showMsg('실시간 서버에 연결할 수 없어요. AI·혼자 대전은 그대로 즐길 수 있어요.');
      return;
    }
    ensureRealtime();
    loadRankings();
    startPolling();
    syncServerClock();
    if (!S.tickId) {
      S.tickId = setInterval(function () {
        if (!S.inRoom || !S.room) return;
        updateTimerUI();
        maybeClaimTimeout();
      }, 500);
    }

    var roomParam = readParam('room');
    if (roomParam) {
      prefillCode(roomParam);
      joinByCode(roomParam, { fromLink: true });
    }

    doc.addEventListener('visibilitychange', function () {
      if (doc.hidden) return;
      loadRankings();
      if (S.inRoom && S.room) fetchRoomOnce(S.room.room_code);
    });
  }

  var api = {
    version: VERSION,
    init: init,
    isInRoom: function () { return !!S.inRoom; },
    isSpectator: function () { return !!S.spectator; },
    mySeat: function () { return S.mySeat; },
    mySeatIsAi: mySeatIsAi,
    room: function () { return S.room; },
    isMyTurn: isMyTurn,
    isApplying: function () { return !!S.applying; },
    pushState: pushState,
    requestRematch: requestRematch,
    recordResult: recordResult,
    recordRace: recordRace,
    leaveRoom: function () { leaveRoom(true); },
    turnTimer: function () { return S.room ? turnTimerInfo(S.room) : null; },
    refreshRankings: loadRankings,
    handle: getHandle,
    setHandle: setHandle,
    inviteLink: inviteLink,
    isRelayMode: function () { return !!S.relayMode; },
    setRelayMode: setRelayMode,
    chat: S.chat,
    _state: S
  };

  if (doc) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(init, 0); });
    else setTimeout(init, 0);
  }
  return api;
});
