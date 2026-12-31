/* ============================================================
   冰川知识库 · 数据层
   ------------------------------------------------------------
   所有资料保存在浏览器 localStorage 中，键名为 STORAGE_KEY。
   想换成云端存储时，只需替换本文件里的 read / write 两个函数。
   ============================================================ */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'glacier-vault:v1';
  var SCHEMA_VERSION = 1;

  /** 分类定义：可自由增删，id 仅用于内部存储 */
  var CATEGORIES = [
    { id: 'tech', name: '技术笔记' },
    { id: 'reading', name: '阅读摘录' },
    { id: 'literature', name: '文学艺术' },
    { id: 'diary', name: '日记写作' },
    { id: 'project', name: '项目记录' },
    { id: 'industry', name: '行业资料' },
    { id: 'idea', name: '灵感想法' },
    { id: 'life', name: '生活备忘' },
    { id: 'other', name: '其他' }
  ];

  function categoryName(id) {
    var hit = CATEGORIES.filter(function (c) { return c.id === id; })[0];
    return hit ? hit.name : '其他';
  }

  function uid() {
    return 'e_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function now() {
    return new Date().toISOString();
  }

  /** 首次访问时的示例资料，删除后不会再出现 */
  function seed() {
    var t = Date.now();
    function iso(offsetMin) { return new Date(t - offsetMin * 60000).toISOString(); }
    return [
      {
        id: uid() + 'a',
        title: '欢迎来到王云祺的冰川知识库',
        category: 'tech',
        tags: ['使用说明', '入门'],
        pinned: true,
        source: '',
        content: '这是一个纯前端、零依赖的个人资料库，用来把零散的资料沉淀成可检索的知识。\n\n三步开始：\n1. 点击右上角「新增资料」，填写标题、分类、标签与正文；\n2. 在「资料库」里用关键词、分类或标签快速筛选；\n3. 定期到「设置与数据」导出 JSON 备份，换设备时再导入。\n\n资料只保存在当前浏览器，不会上传到任何服务器。',
        createdAt: iso(30),
        updatedAt: iso(30)
      },
      {
        id: uid() + 'b',
        title: '资料整理方法：先用起来，再谈体系',
        category: 'idea',
        tags: ['方法论', '笔记'],
        pinned: false,
        source: '',
        content: '知识库最常见的失败原因不是工具不好，而是录入成本太高、从不回顾。\n\n可执行的几个原则：\n· 一条资料只解决一个问题，标题写成一句完整的话；\n· 录入时顺手打 2-3 个标签，检索时才找得到；\n· 摘录必须加一句自己的理解，否则只是收藏夹；\n· 每周花十分钟浏览「最近更新」，把重复的合并、过时的删掉。\n\n结构是长出来的，不是一次性设计出来的。',
        createdAt: iso(240),
        updatedAt: iso(200)
      },
      {
        id: uid() + 'c',
        title: '收藏：值得反复读的四个信息源',
        category: 'reading',
        tags: ['信息源', '订阅'],
        pinned: false,
        source: 'https://example.com/reading-list',
        content: '技术：官方文档的 Changelog 与设计文档，比二手教程更可靠。\n行业：垂类媒体的年度报告，用于建立基本盘的数字感。\n方法：长文与书籍的读书笔记，注意区分观点与事实。\n灵感：随手记录，不必立刻判断价值。\n\n（这条是示例条目，可自行编辑或删除。）',
        createdAt: iso(1500),
        updatedAt: iso(1400)
      },
      {
        id: uid() + 'd',
        title: '项目复盘模板（可直接复用）',
        category: 'project',
        tags: ['模板', '复盘'],
        pinned: false,
        source: '',
        content: '一、目标\n当初要解决什么问题，成功标准是什么。\n\n二、结果\n实际达成的指标，与原目标的差距。\n\n三、过程\n关键决策点，以及当时的信息依据。\n\n四、结论\n做对了什么、做错了什么、下次如何调整。\n\n把复盘写在这里，下次启动新项目时先搜一遍「复盘」。',
        createdAt: iso(3000),
        updatedAt: iso(2900)
      }
    ];
  }

  function emptyState() {
    return { version: SCHEMA_VERSION, theme: 'dark', entries: seed() };
  }

  function read() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        var initial = emptyState();
        write(initial);
        return initial;
      }
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.entries)) return emptyState();
      parsed.entries = parsed.entries.filter(function (e) { return e && e.id && typeof e.title === 'string'; });
      parsed.theme = parsed.theme === 'light' ? 'light' : 'dark';
      return parsed;
    } catch (err) {
      return emptyState();
    }
  }

  function write(state) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      return false;
    }
  }

  function normalizeTags(input) {
    if (Array.isArray(input)) {
      return dedupe(input.map(function (t) { return String(t).trim(); }));
    }
    return dedupe(String(input || '').split(/[,，、;；\s]+/).map(function (t) { return t.trim(); }));
  }

  function dedupe(list) {
    var out = [];
    list.forEach(function (item) {
      if (item && out.indexOf(item) === -1) out.push(item);
    });
    return out.slice(0, 12);
  }

  function cleanEntry(payload) {
    return {
      title: String(payload.title || '').trim().slice(0, 200) || '未命名资料',
      category: CATEGORIES.some(function (c) { return c.id === payload.category; }) ? payload.category : 'other',
      tags: normalizeTags(payload.tags),
      content: String(payload.content || ''),
      source: String(payload.source || '').trim().slice(0, 500),
      pinned: !!payload.pinned
    };
  }

  var api = {
    CATEGORIES: CATEGORIES,
    categoryName: categoryName,

    /** 读取全部资料（按置顶 + 更新时间排序的副本） */
    all: function () {
      return read().entries.slice();
    },

    get: function (id) {
      return read().entries.filter(function (e) { return e.id === id; })[0] || null;
    },

    add: function (payload) {
      var state = read();
      var entry = cleanEntry(payload);
      entry.id = uid();
      entry.createdAt = now();
      entry.updatedAt = entry.createdAt;
      state.entries.unshift(entry);
      write(state);
      return entry;
    },

    update: function (id, payload) {
      var state = read();
      var idx = -1;
      state.entries.forEach(function (e, i) { if (e.id === id) idx = i; });
      if (idx < 0) return null;
      var merged = cleanEntry(Object.assign({}, state.entries[idx], payload));
      merged.id = id;
      merged.createdAt = state.entries[idx].createdAt || now();
      merged.updatedAt = now();
      state.entries[idx] = merged;
      write(state);
      return merged;
    },

    togglePin: function (id) {
      var state = read();
      var target = null;
      state.entries.forEach(function (e) {
        if (e.id === id) { e.pinned = !e.pinned; e.updatedAt = now(); target = e; }
      });
      write(state);
      return target;
    },

    remove: function (id) {
      var state = read();
      state.entries = state.entries.filter(function (e) { return e.id !== id; });
      write(state);
      return true;
    },

    clearAll: function () {
      var state = read();
      state.entries = [];
      write(state);
    },

    /** 统计：总数、分类分布、标签数 */
    stats: function () {
      var entries = read().entries;
      var byCategory = {};
      var tagSet = {};
      var weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
      var fresh = 0;
      entries.forEach(function (e) {
        byCategory[e.category] = (byCategory[e.category] || 0) + 1;
        (e.tags || []).forEach(function (t) { tagSet[t] = (tagSet[t] || 0) + 1; });
        if (new Date(e.updatedAt || e.createdAt).getTime() >= weekAgo) fresh += 1;
      });
      return {
        total: entries.length,
        categories: Object.keys(byCategory).length,
        tags: Object.keys(tagSet).length,
        fresh: fresh,
        byCategory: byCategory,
        topTags: Object.keys(tagSet)
          .map(function (t) { return { name: t, count: tagSet[t] }; })
          .sort(function (a, b) { return b.count - a.count; })
          .slice(0, 12)
      };
    },

    getTheme: function () { return read().theme; },
    setTheme: function (theme) {
      var state = read();
      state.theme = theme === 'light' ? 'light' : 'dark';
      write(state);
    },

    exportJSON: function () {
      var state = read();
      return JSON.stringify({
        app: 'glacier-vault',
        version: SCHEMA_VERSION,
        exportedAt: now(),
        entries: state.entries
      }, null, 2);
    },

    /** 导入 JSON：合并到现有资料，同 id 视为同一条并覆盖 */
    importJSON: function (text) {
      var data = JSON.parse(text);
      var incoming = Array.isArray(data) ? data : data.entries;
      if (!Array.isArray(incoming)) throw new Error('文件格式不正确');
      var state = read();
      var added = 0;
      incoming.forEach(function (raw) {
        if (!raw || !raw.title) return;
        var entry = cleanEntry(raw);
        entry.id = raw.id || uid();
        entry.createdAt = raw.createdAt || now();
        entry.updatedAt = raw.updatedAt || entry.createdAt;
        var existing = state.entries.filter(function (e) { return e.id === entry.id; })[0];
        if (existing) {
          Object.assign(existing, entry);
        } else {
          state.entries.unshift(entry);
          added += 1;
        }
      });
      write(state);
      return added;
    },

    /** 导入纯文本 / Markdown 文件为资料 */
    importTextFile: function (filename, text) {
      var title = filename.replace(/\.(md|markdown|txt)$/i, '');
      var body = text;
      var firstLine = text.split('\n')[0] || '';
      if (/^#\s+/.test(firstLine)) {
        title = firstLine.replace(/^#\s+/, '').trim();
        body = text.slice(firstLine.length).replace(/^\n+/, '');
      }
      var tagMatches = body.match(/(?:^|\s)#([\u4e00-\u9fa5\w-]+)/g) || [];
      var tags = tagMatches.map(function (m) { return m.trim().slice(1); }).slice(0, 6);
      return api.add({
        title: title,
        category: 'reading',
        tags: tags,
        content: body,
        source: ''
      });
    }
  };

  global.GlacierStore = api;
})(window);
