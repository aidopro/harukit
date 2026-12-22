/*!
 * harukit-live.js v1.0.0 — harukit.kr 실시간 공용 헬퍼 (Supabase REST + Realtime)
 * ────────────────────────────────────────────────────────────────────────
 *  · 외부 CDN 0개 — fetch 기반 PostgREST + WebSocket(Phoenix) Realtime
 *  · 설정은 window.HARUKIT_SYNC_CONFIG { url, anonKey } 재사용
 *  · 들어가는 키는 anon(publishable) 공개 키뿐입니다. service_role 금지.
 *
 *  사용:
 *    HarukitLive.rest('GET', '/rest/v1/game_rankings?...')
 *    HarukitLive.rpc('harukit_bump_ranking', { p_game_type:'omok', ... })
 *    var rt = HarukitLive.realtime({ onStatus: function(s){...} });
 *    var ch = rt.channel({ topic:'game-room-ab12cd', table:'game_rooms',
 *                          filter:'room_code=eq.AB12CD', onData:function(type, rec, old){...} });
 *    rt.removeChannel(ch); rt.close();
 * ────────────────────────────────────────────────────────────────────────
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.HarukitLive = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var VERSION = '1.0.0';

  function enc(v) { return encodeURIComponent(String(v == null ? '' : v)); }
  function trimUrl(u) { return String(u || '').replace(/\/+$/, ''); }
  function sdkError(code, message, status) {
    var e = new Error(message);
    e.code = code;
    if (status) e.status = status;
    return e;
  }
  function looksLikeJwt(v) {
    return typeof v === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
  }

  function config() {
    var c = (root && root.HARUKIT_SYNC_CONFIG) || {};
    var url = trimUrl(c.url || '');
    var key = String(c.anonKey || c.key || '');
    return { url: url, anonKey: key, configured: !!(url && key) };
  }

  /* ── PostgREST ── */
  function rest(method, path, body, prefer, opts) {
    opts = opts || {};
    var cfg = config();
    if (!cfg.configured) return Promise.reject(sdkError('unconfigured', '실시간 서버 설정이 없어요.'));
    var fetchImpl = opts.fetch || (root && typeof root.fetch === 'function' ? root.fetch.bind(root) : null);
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
      return fetchImpl(cfg.url + path, init);
    }).then(function (res) {
      if (!res || !res.ok) {
        var status = res ? res.status : 0;
        return Promise.resolve(res && typeof res.text === 'function' ? res.text() : '')
          .catch(function () { return ''; })
          .then(function (t) {
            throw sdkError('http_' + status, 'Supabase ' + status + (t ? ': ' + String(t).slice(0, 240) : ''), status);
          });
      }
      if (res.status === 204) return null;
      if (typeof res.text !== 'function') return null;
      return res.text().then(function (t) {
        if (!t) return null;
        try { return JSON.parse(t); } catch (e) { return t; }
      });
    });
  }

  function rpc(name, args) {
    return rest('POST', '/rest/v1/rpc/' + enc(name), args || {});
  }

  /* ── Realtime (Phoenix) ── */
  function parseFilter(filter) {
    var m = /^([A-Za-z0-9_]+)=eq\.(.*)$/.exec(String(filter || ''));
    return m ? { col: m[1], val: m[2] } : null;
  }

  function realtime(opts) {
    opts = opts || {};
    var cfg = config();
    var WSImpl = opts.WebSocket !== undefined ? opts.WebSocket
      : (root && typeof root.WebSocket === 'function' ? root.WebSocket : null);
    var channels = [];
    var ws = null, refSeq = 0, hbTimer = null, reconnectTimer = null;
    var closed = false, delay = 1500, lastMsgAt = 0, status = 'idle';
    var setT = (root && typeof root.setTimeout === 'function') ? root.setTimeout.bind(root) : setTimeout;
    var clearT = (root && typeof root.clearTimeout === 'function') ? root.clearTimeout.bind(root) : clearTimeout;
    var setI = (root && typeof root.setInterval === 'function') ? root.setInterval.bind(root) : setInterval;
    var clearI = (root && typeof root.clearInterval === 'function') ? root.clearInterval.bind(root) : clearInterval;

    function setStatus(s) {
      if (status === s) return;
      status = s;
      if (typeof opts.onStatus === 'function') { try { opts.onStatus(s); } catch (e) {} }
    }
    function wsUrl() {
      var base = cfg.url;
      if (base.indexOf('https://') === 0) base = 'wss://' + base.slice(8);
      else if (base.indexOf('http://') === 0) base = 'ws://' + base.slice(7);
      else return null;
      return base + '/realtime/v1/websocket?apikey=' + enc(cfg.anonKey) + '&vsn=1.0.0';
    }
    function send(obj) {
      try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch (e) {}
    }
    function joinChannel(ch) {
      if (!ws || ws.readyState !== 1 || ch.joined) return;
      refSeq += 1;
      var ref = String(refSeq);
      ch.joinRef = ref;
      var pc = { event: '*', schema: 'public', table: ch.table };
      if (ch.filter) pc.filter = ch.filter;
      var payload = { config: { postgres_changes: [pc] } };
      if (looksLikeJwt(cfg.anonKey)) payload.access_token = cfg.anonKey;
      send({
        topic: 'realtime:' + ch.topic,
        event: 'phx_join',
        payload: payload,
        ref: ref,
        join_ref: ref
      });
    }
    function handleMessage(raw) {
      var msg;
      try { msg = JSON.parse(typeof raw === 'string' ? raw : String(raw)); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      lastMsgAt = Date.now();

      if (msg.event === 'phx_reply') {
        for (var i = 0; i < channels.length; i++) {
          var ch = channels[i];
          if (ch.joinRef && String(ch.joinRef) === String(msg.ref)) {
            var ok = !!(msg.payload && msg.payload.status === 'ok');
            ch.joined = ok;
            if (!ok) ch.joinRef = null;
            if (typeof ch.onJoin === 'function') { try { ch.onJoin(ok); } catch (e) {} }
            break;
          }
        }
        return;
      }

      if (msg.event === 'postgres_changes') {
        var data = (msg.payload && msg.payload.data) || msg.payload || {};
        var type = String(data.type || data.eventType || 'UPDATE').toUpperCase();
        var rec = data.record || data.new || null;
        var old = data.old_record || data.old || null;
        var table = data.table || null;
        for (var j = 0; j < channels.length; j++) {
          var c2 = channels[j];
          if (table && c2.table !== table) continue;
          if (msg.topic && msg.topic !== 'realtime:' + c2.topic) continue;
          if (c2.filter) {
            var pf = parseFilter(c2.filter);
            if (pf) {
              var row = rec || old || {};
              if (String(row[pf.col]) !== String(pf.val)) continue;
            }
          }
          try { c2.onData(type, rec, old); } catch (e) {}
        }
        return;
      }

      if (msg.event === 'phx_error' || msg.event === 'phx_close') {
        for (var k = 0; k < channels.length; k++) {
          if ('realtime:' + channels[k].topic === msg.topic) {
            channels[k].joined = false;
            channels[k].joinRef = null;
          }
        }
      }
    }
    function stopHb() { if (hbTimer) { clearI(hbTimer); hbTimer = null; } }
    function startHb() {
      stopHb();
      lastMsgAt = Date.now();
      hbTimer = setI(function () {
        if (!ws || ws.readyState !== 1) return;
        if (Date.now() - lastMsgAt > 60000) { try { ws.close(); } catch (e) {} return; }
        send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: 'hb' + (++refSeq) });
      }, 25000);
    }
    function scheduleReconnect() {
      if (reconnectTimer || closed) return;
      reconnectTimer = setT(function () {
        reconnectTimer = null;
        delay = Math.min(Math.round(delay * 1.8), 20000);
        connect();
      }, delay);
    }
    function connect() {
      if (closed) return;
      if (!cfg.configured || !WSImpl) { setStatus('offline'); return; }
      var url = wsUrl();
      if (!url) { setStatus('offline'); return; }
      var cur;
      try { cur = new WSImpl(url); } catch (e) { ws = null; setStatus('reconnecting'); scheduleReconnect(); return; }
      ws = cur;
      setStatus('connecting');
      cur.onopen = function () {
        if (cur !== ws) return;
        delay = 1500;
        setStatus('connected');
        startHb();
        for (var i = 0; i < channels.length; i++) joinChannel(channels[i]);
      };
      cur.onmessage = function (ev) {
        if (cur !== ws) return;
        handleMessage(ev && ev.data !== undefined ? ev.data : ev);
      };
      cur.onclose = function () {
        if (cur !== ws) return;
        ws = null;
        stopHb();
        for (var i = 0; i < channels.length; i++) { channels[i].joined = false; channels[i].joinRef = null; }
        if (closed) return;
        setStatus('reconnecting');
        scheduleReconnect();
      };
      cur.onerror = function () {};
    }

    var api = {
      channels: channels,
      status: function () { return status; },
      channel: function (def) {
        def = def || {};
        var ch = {
          topic: String(def.topic || ('ch' + channels.length)),
          table: def.table,
          filter: def.filter || '',
          onData: def.onData || function () {},
          onJoin: def.onJoin || null,
          joined: false,
          joinRef: null
        };
        channels.push(ch);
        joinChannel(ch);
        return ch;
      },
      removeChannel: function (ch) {
        var i = channels.indexOf(ch);
        if (i !== -1) channels.splice(i, 1);
        if (ch && ch.joinRef !== null) {
          refSeq += 1;
          send({ topic: 'realtime:' + ch.topic, event: 'phx_leave', payload: {}, ref: String(refSeq), join_ref: ch.joinRef });
        }
      },
      isJoined: function (ch) { return !!(ch && ch.joined); },
      anyJoined: function () {
        for (var i = 0; i < channels.length; i++) if (channels[i].joined) return true;
        return false;
      },
      connect: connect,
      close: function () {
        closed = true;
        if (reconnectTimer) { clearT(reconnectTimer); reconnectTimer = null; }
        stopHb();
        if (ws) {
          try {
            ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
            ws.close();
          } catch (e) {}
          ws = null;
        }
        channels.length = 0;
        setStatus('closed');
      }
    };

    if (opts.auto !== false) connect();
    return api;
  }

  return {
    version: VERSION,
    config: config,
    rest: rest,
    rpc: rpc,
    realtime: realtime,
    enc: enc
  };
});
