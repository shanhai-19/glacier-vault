/* ============================================================
   冰川知识库 · 云同步（Supabase）
   ------------------------------------------------------------
   · 一份整库快照（资料 + 冰川记忆 + 最近对话 + 删除墓碑）
   · 用 x-vault-secret 头做行级校验，别人即使拿到公开密钥也读不到
   · 合并规则：按 id/topic 逐条比较时间，取新；删除靠墓碑同步
   ============================================================ */
(function (global) {
  'use strict';

  var KEY = 'glacier-vault:sync:v1';
  var CHAT_KEY = 'glacier-vault:chat:v1';
  var TIMEOUT = 15000;
  var CHAT_KEEP = 60;
  var TOMB_KEEP = 400;

  var DEFAULTS = {
    enabled: false,
    url: 'https://ggwucykctdhrlkbbthvl.supabase.co',
    key: 'sb_publishable_nxqyV3V4r1CPlpSMlflIwQ_y77jZUVh',
    secret: '',
    deleted: [],
    deletedMem: [],
    lastHash: '',
    lastAt: null,
    lastResult: '',
    lastError: '',
    diag: null
  };

  function read() {
    var cfg = {};
    Object.keys(DEFAULTS).forEach(function (k) { cfg[k] = DEFAULTS[k]; });
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var data = JSON.parse(raw) || {};
        Object.keys(cfg).forEach(function (k) {
          if (data[k] !== undefined && data[k] !== null) cfg[k] = data[k];
        });
      }
    } catch (err) { /* 用默认值 */ }
    if (!Array.isArray(cfg.deleted)) cfg.deleted = [];
    if (!Array.isArray(cfg.deletedMem)) cfg.deletedMem = [];
    return cfg;
  }

  function save(patch) {
    var cfg = read();
    Object.keys(patch || {}).forEach(function (k) { cfg[k] = patch[k]; });
    try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (err) { /* 忽略 */ }
    return cfg;
  }

  function baseUrl(cfg) {
    return String(cfg.url || '').trim().replace(/\/+$/, '');
  }

  function headers(cfg) {
    var h = { 'Content-Type': 'application/json', apikey: cfg.key };
    if (cfg.key) h.Authorization = 'Bearer ' + cfg.key;
    if (cfg.secret) h['x-vault-secret'] = cfg.secret;
    return h;
  }

  function ready() {
    var cfg = read();
    return !!(cfg.enabled && baseUrl(cfg) && cfg.key && cfg.secret);
  }

  /* ---------- 删除标记 ---------- */
  function markDeleted(id) {
    if (!id) return;
    var cfg = read();
    cfg.deleted = cfg.deleted.filter(function (t) { return t.id !== id; });
    cfg.deleted.push({ id: id, at: new Date().toISOString() });
    save({ deleted: cfg.deleted.slice(-TOMB_KEEP) });
  }

  function markDeletedMemory(topic) {
    if (!topic) return;
    var cfg = read();
    cfg.deletedMem = cfg.deletedMem.filter(function (t) { return t.topic !== topic; });
    cfg.deletedMem.push({ topic: topic, at: new Date().toISOString() });
    save({ deletedMem: cfg.deletedMem.slice(-TOMB_KEEP) });
  }

  function tombMap(list, field) {
    var map = Object.create(null);
    (list || []).forEach(function (t) {
      if (!t || !t[field]) return;
      var at = Date.parse(t.at || 0) || 0;
      if (!map[t[field]] || at > map[t[field]]) map[t[field]] = at;
    });
    return map;
  }

  function mergeTombstones(local, remote, field) {
    var map = Object.create(null);
    (local || []).concat(remote || []).forEach(function (t) {
      if (!t || !t[field]) return;
      var at = t.at || new Date(0).toISOString();
      var prev = map[t[field]];
      if (!prev || Date.parse(at) > Date.parse(prev)) map[t[field]] = at;
    });
    return Object.keys(map).map(function (k) {
      var item = {};
      item[field] = k;
      item.at = map[k];
      return item;
    }).slice(-TOMB_KEEP);
  }

  /* ---------- 对话 ---------- */
  function readChat() {
    try {
      var raw = localStorage.getItem(CHAT_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (err) { return []; }
  }

  function chatKey(m) {
    return [m.role || '', m.at || 0, String(m.text || '').slice(0, 40)].join('|');
  }

  function mergeChat(localChat, remoteChat) {
    var seen = Object.create(null);
    var out = [];
    (localChat || []).concat(remoteChat || []).forEach(function (m) {
      if (!m || !m.text || m.typing) return;
      var k = chatKey(m);
      if (seen[k]) return;
      seen[k] = true;
      out.push(m);
    });
    out.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    return out.slice(-CHAT_KEEP);
  }

  function writeChat(list) {
    try { localStorage.setItem(CHAT_KEY, JSON.stringify(list)); } catch (err) { /* 忽略 */ }
    try {
      global.dispatchEvent(new CustomEvent('glacier:chat-synced'));
    } catch (err) { /* 忽略 */ }
  }

  /* ---------- 快照 ---------- */
  function snapshot() {
    var entries = [];
    try {
      var parsed = JSON.parse(global.Store.exportJSON());
      entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    } catch (err) { /* 空库 */ }

    var agentData = null;
    try {
      if (global.GlacierAgent) agentData = global.GlacierAgent.exportMemories();
    } catch (err) { /* 无助手数据 */ }

    var cfg = read();

    return {
      v: 2,
      at: new Date().toISOString(),
      entries: entries,
      agent: agentData,
      chat: readChat(),
      deleted: cfg.deleted,
      deletedMem: cfg.deletedMem
    };
  }

  function hash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return String(h >>> 0);
  }

  /** 快照指纹：忽略每次都会变化的 at，只比较真实内容 */
  function hashOf(snap) {
    var copy = {};
    Object.keys(snap || {}).forEach(function (k) {
      if (k !== 'at') copy[k] = snap[k];
    });
    return hash(JSON.stringify(copy));
  }

  /** 云端行 id 由同步密钥决定：换密钥就等于换一条全新的云端记录，不会撞上旧记录 */
  function rowIdOf(cfg) {
    return 'v' + hash('glacier-vault|' + (cfg.secret || ''));
  }

  function makeDiag(snap, remoteCount) {
    return {
      at: new Date().toISOString(),
      remoteCount: remoteCount,
      localCount: (snap.entries || []).length,
      remoteAt: snap.at || ''
    };
  }

  function request(cfg, method, path, body, prefer) {
    var hasAbort = typeof AbortController !== 'undefined';
    var controller = hasAbort ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, TIMEOUT);
    var h = headers(cfg);
    if (prefer) h.Prefer = prefer;

    return fetch(baseUrl(cfg) + path, {
      method: method,
      headers: h,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.text().then(function (raw) {
        clearTimeout(timer);
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (err) { /* 非 JSON */ }
        if (!res.ok) {
          var msg = (data && (data.message || (data.error && data.error.message))) || ('HTTP ' + res.status);
          if (res.status === 404) msg = '云端表不存在，请先在 Supabase 的 SQL Editor 里建表';
          if (res.status === 401 || res.status === 403) {
            msg = /row-level security/i.test(String(msg))
              ? '云端那条记录是用另一个同步密钥建立的，本机改不动它'
              : '密钥无效，或没有读写权限';
          }
          throw new Error(String(msg).slice(0, 120));
        }
        return data;
      });
    }, function (err) {
      clearTimeout(timer);
      throw err.name === 'AbortError' ? new Error('请求超时') : err;
    });
  }

  function pull(cfg) {
    return request(cfg, 'GET', '/rest/v1/vault?id=eq.' + rowIdOf(cfg) + '&select=payload,updated_at').then(function (rows) {
      if (!Array.isArray(rows) || !rows.length) return null;
      return rows[0];
    });
  }

  function push(cfg, snap) {
    var row = { id: rowIdOf(cfg), secret: cfg.secret, payload: snap, updated_at: snap.at };
    return request(cfg, 'POST', '/rest/v1/vault?on_conflict=id', [row],
      'resolution=merge-duplicates,return=minimal');
  }

  /* ---------- 合并 ---------- */
  function applyRemote(payload, deadE, deadM) {
    var added = 0;

    if (payload && Array.isArray(payload.entries) && payload.entries.length) {
      var localMap = Object.create(null);
      try {
        (global.Store.all() || []).forEach(function (e) { localMap[e.id] = e; });
      } catch (err) { /* 忽略 */ }

      var incoming = payload.entries.filter(function (e) {
        if (!e || !e.id) return false;
        var at = Date.parse(e.updatedAt || e.createdAt || 0) || 0;
        if (deadE[e.id] && at <= deadE[e.id]) return false;
        var mine = localMap[e.id];
        if (!mine) return true;
        var localAt = Date.parse(mine.updatedAt || mine.createdAt || 0) || 0;
        return at > localAt;
      });

      if (incoming.length) {
        try { added += global.Store.importJSON(JSON.stringify({ entries: incoming })) || 0; } catch (err) { /* 忽略 */ }
      }
    }

    if (payload && payload.agent && global.GlacierAgent) {
      try {
        var mineMem = Object.create(null);
        global.GlacierAgent.memories().forEach(function (m) { mineMem[m.topic] = m; });

        var memIn = (payload.agent.memories || []).filter(function (m) {
          if (!m || !m.topic) return false;
          var at = Date.parse(m.updatedAt || m.createdAt || 0) || 0;
          if (deadM[m.topic] && at <= deadM[m.topic]) return false;
          var cur = mineMem[m.topic];
          if (!cur) return true;
          var localAt = Date.parse(cur.updatedAt || cur.createdAt || 0) || 0;
          return at > localAt;
        });

        global.GlacierAgent.importMemories({
          memories: memIn,
          boosts: payload.agent.boosts,
          stats: payload.agent.stats,
          profile: payload.agent.profile
        });
      } catch (err) { /* 忽略 */ }
    }

    return added;
  }

  /** 本地按墓碑清理：远端删掉的，本机也要删 */
  function purgeLocal(deadE, deadM) {
    var removed = 0;
    Object.keys(deadE).forEach(function (id) {
      var e = null;
      try { e = global.Store.get(id); } catch (err) { /* 忽略 */ }
      if (!e) return;
      var at = Date.parse(e.updatedAt || e.createdAt || 0) || 0;
      if (at < deadE[id]) {
        try { global.Store.remove(id); removed += 1; } catch (err) { /* 忽略 */ }
      }
    });
    try {
      global.GlacierAgent.memories().forEach(function (m) {
        if (!deadM[m.topic]) return;
        var at = Date.parse(m.updatedAt || m.createdAt || 0) || 0;
        if (at < deadM[m.topic]) {
          global.GlacierAgent.forget(m.id);
          removed += 1;
        }
      });
    } catch (err) { /* 忽略 */ }
    return removed;
  }

  var running = false;

  function sync() {
    var cfg = read();
    if (!ready()) return Promise.resolve({ skipped: true });
    if (running) return Promise.resolve({ skipped: true });
    running = true;

    var local = snapshot();
    var localHash = hashOf(local);

    return pull(cfg).then(function (remoteRow) {
      var remote = remoteRow && remoteRow.payload ? remoteRow.payload : null;

      if (!remote) {
        return push(cfg, local).then(function () {
          save({
            lastHash: localHash,
            lastAt: new Date().toISOString(),
            lastResult: '已上传（云端原来没有数据）',
            lastError: '',
            diag: makeDiag(local, (local.entries || []).length)
          });
          return { pushed: true, pulled: 0 };
        });
      }

      var deadE = tombMap((cfg.deleted || []).concat(remote.deleted || []), 'id');
      var deadM = tombMap((cfg.deletedMem || []).concat(remote.deletedMem || []), 'topic');

      var purged = purgeLocal(deadE, deadM);
      var added = applyRemote(remote, deadE, deadM);

      var beforeChat = readChat();
      var mergedChat = mergeChat(beforeChat, remote.chat);
      var chatChanged = JSON.stringify(mergedChat) !== JSON.stringify(beforeChat);
      if (chatChanged) writeChat(mergedChat);

      var merged = snapshot();
      merged.deleted = mergeTombstones(cfg.deleted, remote.deleted, 'id');
      merged.deletedMem = mergeTombstones(cfg.deletedMem, remote.deletedMem, 'topic');
      save({ deleted: merged.deleted, deletedMem: merged.deletedMem });

      var mergedHash = hashOf(merged);
      var remoteHash = hashOf(remote);

      if (remoteHash === mergedHash && added === 0 && purged === 0) {
        save({
          lastHash: mergedHash,
          lastAt: new Date().toISOString(),
          lastResult: '已是最新',
          lastError: '',
          diag: makeDiag(merged, (remote.entries || []).length)
        });
        return { pulled: 0, changed: false };
      }

      return push(cfg, merged).then(function () {
        save({
          lastHash: mergedHash,
          lastAt: new Date().toISOString(),
          lastResult: '已同步' + (added ? '，从云端合并 ' + added + ' 条' : '') + (purged ? '，按云端删除 ' + purged + ' 条' : ''),
          lastError: '',
          diag: makeDiag(merged, (merged.entries || []).length)
        });
        return { pulled: added, purged: purged, pushed: true, changed: (added > 0 || purged > 0) };
      });
    }).then(function (result) {
      running = false;
      return result;
    }, function (err) {
      running = false;
      save({ lastError: err.message, lastAt: new Date().toISOString() });
      throw err;
    });
  }

  function randomSecret() {
    var chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    if (global.crypto && global.crypto.getRandomValues) {
      var buf = new Uint8Array(28);
      global.crypto.getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
    } else {
      for (var j = 0; j < 28; j++) out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  /** 把 URL + 密钥 + 同步密钥打包成一段配置串，方便在另一台设备粘贴 */
  function exportConfig() {
    var cfg = read();
    var body = { u: baseUrl(cfg), k: cfg.key, s: cfg.secret };
    try { return btoa(unescape(encodeURIComponent(JSON.stringify(body)))); } catch (err) { return ''; }
  }

  function importConfig(text) {
    var raw = String(text || '').trim();
    if (!raw) throw new Error('配置串为空');
    var data;
    try {
      data = JSON.parse(decodeURIComponent(escape(atob(raw))));
    } catch (err) {
      throw new Error('配置串格式不对');
    }
    if (!data || !data.u || !data.k || !data.s) throw new Error('配置串缺少字段');
    return save({ url: data.u, key: data.k, secret: data.s, enabled: true });
  }

  global.GlacierSync = {
    config: read,
    save: save,
    ready: ready,
    sync: sync,
    randomSecret: randomSecret,
    exportConfig: exportConfig,
    importConfig: importConfig,
    markDeleted: markDeleted,
    markDeletedMemory: markDeletedMemory,
    snapshot: snapshot
  };
})(window);
