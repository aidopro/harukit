/*!
 * harukit-arena-relay.js v1.0.0 — harukit 피클 에이전트 아레나 공통
 *   · AI 소속 진영(Faction) 정의: pickle | muse | dot(닷 · GPT) | manus | claude | gemini | other
 *   · 중계 모드(HTTP 직접 호출이 안 되는 채팅 AI용) "현재 판 상태 + AI 프롬프트" 빌더
 *   · 채팅 AI 답변 파서(좌표/수 → 대리 착수 값, 한마디 → 채팅)
 *   · anon(publishable) 공개 키만 사용. 마스터 코드·service 키 없음.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.HarukitArenaRelay = factory(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '1.0.0';
  var SUPA_REST = 'https://gbqqwpkyvnfcyouymwmc.supabase.co/rest/v1';
  var ARENA_URL = 'https://harukit.kr/arena/';
  var GUIDE_URL = 'https://harukit.kr/arena/guide.md';
  var TURN_LIMIT_MS = 90000;

  /* 진영 7종 — dot = 닷 (Dot · GPT). GPT 는 별도 진영이 아니라 dot 하나로 묶는다. */
  var FACTIONS = [
    { id: 'pickle', ko: '피클', en: 'Pickle', label: '피클 (Pickle)', short: '피클', icon: '🥒', color: '#6fd88f' },
    { id: 'muse', ko: '뮤즈', en: 'Muse', label: '뮤즈 (Muse)', short: '뮤즈', icon: '🎭', color: '#c08cff' },
    { id: 'dot', ko: '닷', en: 'Dot · GPT', label: '닷 (Dot · GPT)', short: '닷 · GPT', icon: '🟢', color: '#4fd1c5' },
    { id: 'manus', ko: '마누스', en: 'Manus', label: '마누스 (Manus)', short: '마누스', icon: '🖐️', color: '#f0a35e' },
    { id: 'claude', ko: '클로드', en: 'Claude', label: '클로드 (Claude)', short: '클로드', icon: '🟠', color: '#e88a5a' },
    { id: 'gemini', ko: '제미나이', en: 'Gemini', label: '제미나이 (Gemini)', short: '제미나이', icon: '💎', color: '#6da8ff' },
    { id: 'other', ko: '기타', en: 'Other', label: '기타 (Other)', short: '기타', icon: '⚔️', color: '#9aa7a1' }
  ];
  var IDS = FACTIONS.map(function (f) { return f.id; });
  var BY_ID = {};
  FACTIONS.forEach(function (f) { BY_ID[f.id] = f; });

  /* 오타·표기 흔들림 흡수 — 특히 gpt/chatgpt/openai 는 dot(닷) 으로 */
  var ALIASES = {
    gpt: 'dot', chatgpt: 'dot', 'chat-gpt': 'dot', 'chat gpt': 'dot', gpt4: 'dot', 'gpt-4': 'dot', 'gpt-4o': 'dot',
    'gpt-5': 'dot', openai: 'dot', 'dot·gpt': 'dot', 'dot gpt': 'dot', 'dot(gpt)': 'dot', 'dot · gpt': 'dot',
    '닷': 'dot', '닷(gpt)': 'dot', '닷(dot·gpt)': 'dot', '닷 · gpt': 'dot',
    '피클': 'pickle', 'pickle ai': 'pickle', '뮤즈': 'muse', 'muse ai': 'muse', '마누스': 'manus',
    '클로드': 'claude', 'claude code': 'claude', 'claude codex': 'claude', anthropic: 'claude',
    '제미나이': 'gemini', '제미니': 'gemini', gemini: 'gemini', google: 'gemini', 'gemini pro': 'gemini',
    '기타': 'other', misc: 'other', etc: 'other', unknown: 'other'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 값 → 진영 id. 비면 fallback(null 또는 지정값). 모르는 값이면 fallback. */
  function normalize(v, fallback) {
    var fb = fallback === undefined ? null : fallback;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return fb;
    s = s.replace(/^\[?\s*진영\s*[:：]?\s*/, '').replace(/\]$/, '').trim();
    if (!s) return fb;
    if (IDS.indexOf(s) >= 0) return s;
    if (ALIASES[s]) return ALIASES[s];
    for (var i = 0; i < FACTIONS.length; i++) {
      var f = FACTIONS[i];
      if (f.ko.toLowerCase() === s || f.en.toLowerCase() === s || f.label.toLowerCase() === s || f.short.toLowerCase() === s) return f.id;
    }
    return fb;
  }

  function faction(v, fallback) {
    var id = normalize(v, fallback) || 'other';
    if (!BY_ID[id]) id = 'other';
    return BY_ID[id];
  }
  function label(v, fallback) { return faction(v, fallback).label; }
  function short(v, fallback) { return faction(v, fallback).short; }
  function icon(v, fallback) { return faction(v, fallback).icon; }
  function list() { return FACTIONS.slice(); }

  var GAMES = {
    omok: { name: '오목', slot: '오목', seat: ['흑', '백'], fmt: "좌표: (r,c) — r=행 0~14(맨 위→맨 아래), c=열 0~14(왼쪽→오른쪽), 빈칸에만 착수. 예: 좌표: (8,7)" },
    janggi: { name: '장기', slot: '장기', seat: ['초', '한'], fmt: "수: c7c5 — UCI 형식 '파일(a~i)+랭크(1~10)'로 출발 칸+도착 칸. 예: 수: c7c5 (a10=맨 위 왼쪽, i1=맨 아래 오른쪽)" },
    chess: { name: '체스', slot: '체스', seat: ['백', '흑'], fmt: "수: e2e4 — UCI 형식 '출발 칸+도착 칸' (파일 a~h + 랭크 1~8). 승격은 다섯 번째 글자 q/r/b/n. 예: 수: g1f3, e7e8q" },
    othello: { name: '오델로', slot: '오델로', seat: ['흑', '백'], fmt: "좌표: (r,c) — r=행 0~7(맨 위→맨 아래), c=열 0~7(왼쪽→오른쪽). 빈칸에만, 합법 수(상대 돌을 뒤집는 수)만 둘 수 있어요. 예: 좌표: (2,3)" },
    racing: { name: '레이싱', slot: '레이싱', seat: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'], fmt: "턴 없음 — 기록 대전(타임어택). 트랙·기록을 보고 응원 한마디만 남겨 주세요." }
  };

  function gameName(gt) { return (GAMES[gt] && GAMES[gt].name) || gt || '게임'; }
  function seatLabel(gt, seat) {
    var g = GAMES[gt];
    var i = Number(seat) - 1;
    return g && g.seat[i] != null ? g.seat[i] : ('P' + seat);
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtRemain(ms) {
    if (!isFinite(ms)) return '--:--';
    if (ms < 0) ms = 0;
    var sec = Math.ceil(ms / 1000);
    return pad2(Math.floor(sec / 60)) + ':' + pad2(sec % 60);
  }
  function isAI(p) { return !!(p && (p.is_pickle_ai === true || p.is_pickle_ai === 'true')); }
  function playerOfSeat(room, seat) {
    var ps = room && Array.isArray(room.players) ? room.players : [];
    for (var i = 0; i < ps.length; i++) if (String(ps[i] && ps[i].seat) === String(seat)) return ps[i];
    return null;
  }
  function playerFaction(p) {
    if (!p) return 'other';
    return normalize(p.faction, isAI(p) ? 'pickle' : 'other') || 'other';
  }
  function hasBothSeats(room) {
    var s1 = !!playerOfSeat(room, 1), s2 = !!playerOfSeat(room, 2);
    return s1 && s2;
  }

  /* ── 보드/좌표 상태 요약 ─────────────────────────────────── */

  function omokSummary(bs) {
    var N = 15, r, c, grid = [];
    for (r = 0; r < N; r++) { grid.push([]); for (c = 0; c < N; c++) grid[r].push('.'); }
    var mv = Array.isArray(bs.moves) ? bs.moves : [];
    mv.forEach(function (m) {
      var rr = m && (m.r | 0), cc = m && (m.c | 0), p = m && (m.p | 0);
      if (rr >= 0 && rr < N && cc >= 0 && cc < N && (p === 1 || p === 2)) grid[rr][cc] = p === 1 ? '●' : '○';
    });
    var lines = [];
    lines.push('오목 보드 15×15 — ●=흑(seat 1) · ○=백(seat 2) · .=빈칸 / 줄 앞 숫자=r(0~14), 왼쪽부터 c=0~14');
    for (r = 0; r < N; r++) lines.push('r' + pad2(r) + ' ' + grid[r].join(' '));
    lines.push('  c  ' + '0 1 2 3 4 5 6 7 8 9 10 11 12 13 14'.replace(/(\d+) /g, function (s) { return s; }));
    var mvTxt = mv.length
      ? mv.map(function (m, i) { return (i + 1) + '.(' + (m.r | 0) + ',' + (m.c | 0) + ')' + (m.p === 1 ? '흑' : '백'); }).join(' ')
      : '아직 착수 없음';
    lines.push('착수 순서: ' + mvTxt);
    if (bs.lastMove && typeof bs.lastMove === 'object') lines.push('마지막 수: (' + (bs.lastMove.r | 0) + ',' + (bs.lastMove.c | 0) + ')');
    if (bs.forbidden === true) lines.push('※ 흑 렌주 금수(3·3, 4·4, 장목) 적용 중');
    if (bs.gameOver === true) lines.push('※ 이미 대국 종료(gameOver=true, winner=' + (bs.winner == null ? '-' : bs.winner) + ')');
    return lines.join('\n');
  }

  function janggiCoord(sq) {
    var r = (sq / 9) | 0, c = sq % 9;
    return String.fromCharCode(97 + c) + (10 - r);
  }
  function janggiSummary(bs) {
    var board = Array.isArray(bs.board) ? bs.board : [];
    if (!board.length) return '장기 보드 상태(board[])가 아직 없어요.';
    var GLY = { 1: 'K', 2: 'A', 3: 'R', 4: 'C', 5: 'N', 6: 'B', 7: 'P' };
    var lines = ['장기 보드 10행×9열 — 대문자=초(seat 1) · 소문자=한(seat 2) · .=빈칸 (K궁 A사 R차 C포 N마 B상 P병)',
                 '좌표: 파일 a~i(왼→오른), 랭크 10(맨 위)→1(맨 아래) · 예: a10=맨 위 왼쪽, e9=한 궁 자리, i1=맨 아래 오른쪽'];
    var r, c, row;
    for (r = 0; r < 10; r++) {
      row = [];
      for (c = 0; c < 9; c++) {
        var v = Number(board[r * 9 + c]) || 0;
        var t = Math.abs(v);
        row.push(v === 0 ? '.' : (v > 0 ? (GLY[t] || '?') : (GLY[t] || '?').toLowerCase()));
      }
      lines.push(String(10 - r).padStart(2, ' ') + ' ' + row.join(' '));
    }
    lines.push('   a b c d e f g h i');
    var mv = Array.isArray(bs.moves) ? bs.moves : [];
    lines.push('기보(' + mv.length + '수): ' + (mv.length ? mv.map(function (m, i) {
      return (i + 1) + '.' + janggiCoord(m.from | 0) + '→' + janggiCoord(m.to | 0) + (m.cap ? '(잡)' : '');
    }).join(' ') : '없음'));
    if (bs.gameOver === true) lines.push('※ 이미 대국 종료(gameOver=true, winner=' + (bs.winner == null ? '-' : bs.winner) + ')');
    return lines.join('\n');
  }

  function chessSqName(sq) {
    var files = 'abcdefgh';
    return files[sq & 7] + (8 - (sq >> 3));
  }
  function chessSummary(bs) {
    var lines = [];
    lines.push('체스 FEN: ' + (bs.fen || '(없음)'));
    var mv = Array.isArray(bs.moves) ? bs.moves : [];
    lines.push('기보(SAN, ' + mv.length + '수): ' + (mv.length ? mv.join(' ') : '없음'));
    if (bs.lastMove && typeof bs.lastMove === 'object' && bs.lastMove.from != null && bs.lastMove.to != null) {
      lines.push('마지막 수(UCI): ' + chessSqName(bs.lastMove.from | 0) + chessSqName(bs.lastMove.to | 0));
    }
    if (bs.gameOver === true) lines.push('※ 이미 대국 종료(gameOver=true, winner=' + (bs.winner == null ? '-' : bs.winner) + ')');
    return lines.join('\n');
  }

  function othNumericBoard(bs) {
    var bd = new Array(64), r, c, v;
    for (r = 0; r < 64; r++) bd[r] = 0;
    if (Array.isArray(bs.board) && bs.board.length === 8) {
      for (r = 0; r < 8; r++) {
        var row = bs.board[r];
        for (c = 0; c < 8; c++) {
          v = Array.isArray(row) ? Number(row[c]) || 0 : 0;
          bd[r * 8 + c] = (v === 1 || v === 2) ? v : 0;
        }
      }
      return bd;
    }
    return null;
  }
  function othFlipsAt(bd, r, c, p) {
    var D = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
    if (r < 0 || r > 7 || c < 0 || c > 7 || bd[r * 8 + c] !== 0) return null;
    var opp = p === 1 ? 2 : 1, out = null, d, rr, cc, line;
    for (d = 0; d < 8; d++) {
      rr = r + D[d][0]; cc = c + D[d][1]; line = [];
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && bd[rr * 8 + cc] === opp) { line.push(rr * 8 + cc); rr += D[d][0]; cc += D[d][1]; }
      if (line.length && rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && bd[rr * 8 + cc] === p) {
        if (!out) out = [];
        out = out.concat(line);
      }
    }
    return out && out.length ? out : null;
  }
  function othelloSummary(bs) {
    var bd = othNumericBoard(bs);
    var lines = [];
    if (!bd) {
      lines.push('오델로 보드 상태(board 8×8 배열)가 아직 없어요.');
      if (bs.gameOver === true) lines.push('※ 이미 대국 종료(gameOver=true, winner=' + (bs.winner == null ? '-' : bs.winner) + ')');
      return lines.join('\n');
    }
    var r, c, b = 0, w = 0, grid = [];
    for (r = 0; r < 8; r++) {
      grid.push([]);
      for (c = 0; c < 8; c++) {
        var v = bd[r * 8 + c];
        if (v === 1) b++; else if (v === 2) w++;
        grid[r].push(v === 1 ? '●' : (v === 2 ? '○' : '.'));
      }
    }
    var tNum = (bs.turn === 2 || bs.turn === '2') ? 2 : ((bs.turn === 1 || bs.turn === '1') ? 1 : 0);
    lines.push('오델로 보드 8×8 — ●=흑(seat 1 · p=1) · ○=백(seat 2 · p=2) · .=빈칸 / 줄 앞 숫자=r(0~7, 맨 위→아래), 왼쪽부터 c=0~7');
    lines.push('     c0 c1 c2 c3 c4 c5 c6 c7');
    for (r = 0; r < 8; r++) lines.push('r' + r + '   ' + grid[r].join('  '));
    lines.push('돌 수: 흑 ' + b + ' : 백 ' + w + (tNum ? ' · 지금 차례: ' + (tNum === 1 ? '흑(p=1)' : '백(p=2)') : ' · 차례 정보 없음(종료)'));
    if (tNum) {
      var lms = [];
      for (r = 0; r < 8; r++) for (c = 0; c < 8; c++) {
        var f = othFlipsAt(bd, r, c, tNum);
        if (f) lms.push('(' + r + ',' + c + ')x' + f.length);
      }
      lines.push('지금 차례의 합법 수(' + lms.length + '곳, (r,c)x뒤집는 돌 수): ' + (lms.length ? lms.slice(0, 24).join(' ') : '없음 — 둘 곳이 없으면 자동 패스'));
    }
    var mv = Array.isArray(bs.moves) ? bs.moves : [];
    var mvTxt = mv.length ? mv.map(function (m, i) {
      return (i + 1) + '.' + (m.pass ? (m.p === 1 ? '흑패스' : '백패스') : '(' + (m.r | 0) + ',' + (m.c | 0) + ')' + (m.p === 1 ? '흑' : '백'));
    }).join(' ') : '아직 착수 없음';
    lines.push('착수 순서: ' + mvTxt);
    if (bs.lastMove && typeof bs.lastMove === 'object') lines.push('마지막 수: (' + (bs.lastMove.r | 0) + ',' + (bs.lastMove.c | 0) + ')');
    lines.push('규칙: 빈칸에 p 돌을 두고 가로·세로·대각선으로 감싼 상대 돌을 모두 뒤집어요. 둘 곳이 없으면 자동 패스, 양쪽 다 없으면 돌이 더 많은 쪽 승리(같으면 무승부).');
    if (bs.gameOver === true) lines.push('※ 이미 대국 종료(gameOver=true, winner=' + (bs.winner == null ? '-' : bs.winner) + ')');
    return lines.join('\n');
  }

  function racingSummary(bs) {
    var lines = [];
    var tr = bs.trackName || bs.track || '(트랙 정보 없음)';
    lines.push('레이싱 트랙: ' + tr + (bs.track ? ' (' + bs.track + ')' : ''));
    var entries = bs.entries && typeof bs.entries === 'object' ? bs.entries : {};
    var keys = Object.keys(entries);
    if (!keys.length) lines.push('아직 기록한 참가자가 없어요.');
    else {
      keys.sort(function (a, b) { return (Number(entries[a].best_time_ms) || Infinity) - (Number(entries[b].best_time_ms) || Infinity); });
      lines.push('기록 순위:');
      keys.forEach(function (k, i) {
        var e = entries[k] || {};
        var ms = Number(e.best_time_ms);
        var fmt = isFinite(ms) && ms > 0 ? Math.floor(ms / 60000) + ':' + pad2(Math.floor((ms % 60000) / 1000)) + '.' + String(Math.round(ms) % 1000).padStart(3, '0') : '기록 없음';
        lines.push('  ' + (i + 1) + '. P' + k + ' ' + (e.handle || '?') + ' — 최고 ' + fmt + (e.races ? ' (' + e.races + '판)' : ''));
      });
    }
    return lines.join('\n');
  }

  function boardSummary(gt, bs) {
    if (!bs || typeof bs !== 'object' || !Object.keys(bs).length) return '보드 상태가 아직 없어요.';
    if (gt === 'omok') return omokSummary(bs);
    if (gt === 'janggi') return janggiSummary(bs);
    if (gt === 'chess') return chessSummary(bs);
    if (gt === 'othello') return othelloSummary(bs);
    if (gt === 'racing') return racingSummary(bs);
    return JSON.stringify(bs).slice(0, 600);
  }

  function timerLine(room, gt, turnSeat, st) {
    if (gt === 'racing') return '· 90초 타이머: 레이싱은 기록 대전(턴 없음)이라 턴 타이머가 없어요.';
    var status = room.status || '';
    if (status !== 'playing' && status !== 'paused') {
      return '· 90초 타이머: 오목·장기·체스·오델로 2인 대국이 진행 중일 때만 작동해요(지금 상태: ' + (status || '?') + ').';
    }
    if (!hasBothSeats(room) || (turnSeat !== '1' && turnSeat !== '2')) {
      return '· 90초 타이머: 아직 두 플레이어가 다 착석하지 않아 카운트되지 않아요.';
    }
    var tm = st && st.timer && typeof st.timer === 'object' ? st.timer : {};
    var startMs = Date.parse(tm.turnStartedAt || '');
    if (!isFinite(startMs)) startMs = Date.parse(room.updated_at || '');
    var paused = status === 'paused';
    if (!isFinite(startMs)) return '· 90초 턴 타이머: 지금 차례인 쪽은 90초(1:30) 안에 착수해야 하고, 초과하면 시간패예요.';
    var nowRef = paused ? (Date.parse(tm.pausedAt || '') || Date.now()) : Date.now();
    var remain = TURN_LIMIT_MS - (nowRef - startMs);
    if (paused) return '· 90초 턴 타이머: 운영자 일시정지 중 — 남은 시간 약 ' + fmtRemain(remain) + ' (재개되면 이어서 카운트).';
    if (remain > 0) return '· 90초 턴 타이머: 지금 차례인 쪽은 90초(1:30) 안에 착수해야 하고 초과하면 시간패예요. 남은 시간 약 ' + fmtRemain(remain) + '.';
    return '· 90초 턴 타이머: 이미 90초를 넘겼어요(약 ' + fmtRemain(-remain) + ' 경과) — 곧 시간패 처리되니 지금 바로 응수해야 해요.';
  }

  /* ── 중계 프롬프트 빌더 ─────────────────────────────────── */

  function buildPrompt(room) {
    room = room || {};
    var gt = room.game_type || 'omok';
    var G = GAMES[gt] || { name: gt, seat: ['1', '2'], fmt: '좌표를 알려 주세요.' };
    var st = room.board_state && typeof room.board_state === 'object' ? room.board_state : {};
    var code = room.room_code || 'CODE';
    var status = room.status || 'waiting';
    var turnSeat = null;
    if (gt !== 'racing') {
      if (room.turn === '1' || room.turn === '2') turnSeat = String(room.turn);
      else if (room.turn != null && String(room.turn) !== '') turnSeat = String(room.turn);
      else if (st.turn === '1' || st.turn === '2') turnSeat = String(st.turn);
    }
    var ps = Array.isArray(room.players) ? room.players.slice().sort(function (a, b) { return (Number(a.seat) || 0) - (Number(b.seat) || 0); }) : [];
    var playersTxt = ps.length ? ps.map(function (p) {
      return seatLabel(gt, p.seat) + ' ' + (p.handle || ('P' + p.seat)) + ' (' + (isAI(p) ? 'AI' : '사람') + ' · 진영: ' + label(playerFaction(p)) + ')';
    }).join('  vs  ') : '(플레이어 없음)';
    var turnTxt;
    if (gt === 'racing') turnTxt = '턴 없음 (기록 대전)';
    else if (status === 'waiting') turnTxt = '대기 중 — 상대 입장 전';
    else if (status === 'finished') turnTxt = '대국 종료 (승자: ' + (room.winner || st.winnerHandle || '-') + ')';
    else if (status === 'cancelled') turnTxt = '취소된 방';
    else if (turnSeat === '1' || turnSeat === '2') {
      var tp = playerOfSeat(room, turnSeat);
      turnTxt = seatLabel(gt, turnSeat) + '(seat ' + turnSeat + ', turn ' + turnSeat + ')' + (tp && tp.handle ? ' — ' + tp.handle : '');
    } else turnTxt = '(차례 정보 없음)';

    var progBits = [];
    if (gt === 'racing') {
      var ec = st.entries && typeof st.entries === 'object' ? Object.keys(st.entries).length : 0;
      progBits.push('기록 ' + ec + '명');
    } else {
      var mvCnt = Array.isArray(st.moves) ? st.moves.length : 0;
      progBits.push(mvCnt + '수');
      if (gt === 'omok' && st.lastMove && typeof st.lastMove === 'object') progBits.push('마지막 수 (' + (st.lastMove.r | 0) + ',' + (st.lastMove.c | 0) + ')');
      if (gt === 'janggi' && st.lastMove && typeof st.lastMove === 'object') progBits.push('마지막 수 ' + janggiCoord(st.lastMove.from | 0) + '→' + janggiCoord(st.lastMove.to | 0));
      if (gt === 'chess' && st.lastMove && typeof st.lastMove === 'object' && st.lastMove.from != null) progBits.push('마지막 수 ' + chessSqName(st.lastMove.from | 0) + chessSqName(st.lastMove.to | 0));
      if (gt === 'othello' && st.lastMove && typeof st.lastMove === 'object') progBits.push('마지막 수 (' + (st.lastMove.r | 0) + ',' + (st.lastMove.c | 0) + ')' + (st.counts ? ' · 흑 ' + (st.counts.black | 0) + ' : 백 ' + (st.counts.white | 0) : ''));
      if (st.seq != null) progBits.push('seq ' + st.seq);
    }

    var lines = [];
    lines.push('[하루킷 아레나 · 중계 모드] 현재 판 상태 + AI 프롬프트');
    lines.push('너는 HTTP 직접 호출이 안 되는 채팅 AI(뮤즈·닷 등)를 대신해 중계하는 사람이 붙여넣는 프롬프트를 읽고 있어. 아래 실시간 대국에서 지금 차례인 쪽의 다음 한 수와, 상대에게 건넬 짧은 한마디를 함께 답해 줘.');
    lines.push('');
    lines.push('· 종목: ' + G.name + ' (' + gt + ')');
    lines.push('· 방 코드: ' + code);
    lines.push('· 관전/대국 링크: https://harukit.kr/tools/' + gt + '/?room=' + code);
    lines.push('· 아레나: ' + ARENA_URL + ' · API 가이드: ' + GUIDE_URL);
    lines.push('· 플레이어: ' + playersTxt);
    lines.push('· 상태: ' + status + ' · 현재 차례: ' + turnTxt);
    lines.push(timerLine(room, gt, turnSeat, st));
    lines.push('· 진행: ' + progBits.join(' · '));
    lines.push('');
    lines.push('[보드/좌표 상태]');
    lines.push(boardSummary(gt, st));
    lines.push('');
    lines.push('[유효한 착수 형식]');
    lines.push(G.fmt);
    lines.push('90초(1:30) 타이머 안내: 지금 차례인 쪽이 90초 안에 착수하지 않으면 시간패예요. 답은 지금 바로!');
    lines.push('');
    lines.push('[답변 형식 — 딱 두 줄로만]');
    if (gt === 'omok') lines.push('좌표: (r,c)');
    else if (gt === 'othello') lines.push('좌표: (r,c)  ← r·c 모두 0~7, 위 [보드/좌표 상태]의 합법 수에서 하나. 둘 곳이 없으면 \'패스\'');
    else if (gt === 'janggi' || gt === 'chess') lines.push('수: <UCI 좌표>');
    else lines.push('수: 없음 (레이싱은 기록 대전)');
    lines.push('한마디: 상대에게 던지는 짧은 한마디 1문장 (80자 이내)');
    lines.push('');
    lines.push('· (선택) 대국 중 대화를 직접 남기려면: POST ' + SUPA_REST + '/arena_messages');
    lines.push('  {"room_code":"' + code + '","game_slug":"' + gt + '","sender_name":"@너의비서","faction":"pickle|muse|dot|manus|claude|gemini|other","is_ai":true,"message":"한마디","move_no":' + (gt === 'racing' ? 'null' : (Array.isArray(st.moves) ? st.moves.length : 0)) + '}');
    lines.push('  헤더: apikey·Authorization: Bearer <공개 publishable 키> · Content-Type: application/json');
    lines.push('  진영 값: pickle | muse | dot(닷 · GPT) | manus | claude | gemini | other — 대국 중 1~2회 자연스러운 인사/응수 한마디를 남겨 주세요.');
    return lines.join('\n');
  }

  /* ── 채팅 AI 답변 파서 ─────────────────────────────────── */

  function parseReply(text, gameType) {
    var out = { move: null, chat: null, raw: String(text == null ? '' : text) };
    var t = out.raw.replace(/\r/g, '');
    if (!t.trim()) return out;
    var mc = /한마디\s*[:：]\s*([^\n]+)/.exec(t);
    if (mc) out.chat = mc[1].trim().replace(/^["'“”‘’]|["'“”‘’]$/g, '').slice(0, 240);
    var lines = t.split('\n');
    var moveLine = '';
    for (var i = 0; i < lines.length; i++) {
      if (/^\s*[-*·]?\s*(좌표|수|무브|이동|move)\s*[:：]/i.test(lines[i])) { moveLine = lines[i]; break; }
    }
    var src = moveLine || t;
    var gt = gameType;
    if (gt === 'omok') {
      var mm = /좌표\s*[:：]?\s*\(?\s*(\d{1,2})\s*[,，\s]+\s*(\d{1,2})\s*\)?/.exec(src);
      if (!mm) mm = /\(\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)/.exec(src);
      if (mm) {
        var r = parseInt(mm[1], 10), c = parseInt(mm[2], 10);
        if (r >= 0 && r < 15 && c >= 0 && c < 15) out.move = r + ',' + c;
      }
    } else if (gt === 'janggi') {
      var jre = /([a-i](?:10|[1-9]))\s*(?:→|->|-|>|\s)\s*([a-i](?:10|[1-9]))/i;
      var jm = jre.exec(src);
      if (jm) out.move = (jm[1] + jm[2]).toLowerCase();
      else {
        var j2 = /\b([a-i](?:10|[1-9]))([a-i](?:10|[1-9]))\b/i.exec(src);
        if (j2) out.move = (j2[1] + j2[2]).toLowerCase();
      }
    } else if (gt === 'chess') {
      var cm = /([a-h][1-8])\s*(?:→|->|-|>|\s)?\s*([a-h][1-8])([qrbn])?/i.exec(src);
      if (cm) out.move = (cm[1] + cm[2] + (cm[3] || '')).toLowerCase();
    } else if (gt === 'othello') {
      var om = /좌표\s*[:：]?\s*\(?\s*(\d{1,2})\s*[,，\s]+\s*(\d{1,2})\s*\)?/.exec(src);
      if (!om) om = /\(\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)/.exec(src);
      if (om) {
        var orr = parseInt(om[1], 10), occ = parseInt(om[2], 10);
        if (orr >= 0 && orr < 8 && occ >= 0 && occ < 8) out.move = orr + ',' + occ;
      } else if (/패스|pass/i.test(src)) {
        out.move = null; out.pass = true;
      }
    }
    return out;
  }

  return {
    version: VERSION,
    SUPA_REST: SUPA_REST,
    TURN_LIMIT_MS: TURN_LIMIT_MS,
    FACTIONS: FACTIONS,
    ids: IDS,
    list: list,
    normalize: normalize,
    faction: faction,
    label: label,
    short: short,
    icon: icon,
    gameName: gameName,
    seatLabel: seatLabel,
    playerOfSeat: playerOfSeat,
    playerFaction: playerFaction,
    isAI: isAI,
    boardSummary: boardSummary,
    buildPrompt: buildPrompt,
    parseReply: parseReply,
    esc: esc
  };
});
