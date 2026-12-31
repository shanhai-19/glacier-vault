/* ============================================================
   冰川知识库 · 联网适配器
   ------------------------------------------------------------
   说明：纯前端无法做通用搜索，这里接入的是公开资讯源：
   · 每日简报（60s）与微博热搜，均来自 https://60s.viki.moe（无需密钥、允许跨域）
   · 抓到的内容只作为「候选」，必须由用户确认才进入记忆
   想换数据源，只需改 BASE 与 dailyNews / weiboHot 两个函数。
   ============================================================ */
(function (global) {
  'use strict';

  var BASE = 'https://60s.viki.moe/v2';
  var TIMEOUT = 9000;
  var CACHE_TTL = 10 * 60 * 1000;

  var CATEGORIES = [
    { id: 'politics', name: '政治时事' },
    { id: 'tech', name: '科技创新' },
    { id: 'arts', name: '音乐艺术' },
    { id: 'sports', name: '体育运动' },
    { id: 'business', name: '经济商企' },
    { id: 'society', name: '社会生活' }
  ];

  /* 关键词归类：顺序即优先级，未命中则归入社会生活 */
  var RULES = [
    { id: 'tech', re: /芯片|人工智能|AI|大模型|机器人|航天|卫星|发射|科技|技术|新能源|电池|算法|开源|数据中心|5G|6G|量子|专利|发布会|手机|操作系统|算力|互联网|软件|硬件/ },
    { id: 'arts', re: /音乐|专辑|歌曲|音乐会|音乐节|演唱会|巡演|演出|艺术|展览|美术馆|绘画|舞蹈|戏剧|话剧|乐队|钢琴|文学|小说|诗歌|电影|剧集|电视剧|综艺|晚会|春晚|导演|演员|歌手|明星|艺人|粉丝|票房|首映|开播/ },
    { id: 'sports', re: /球|赛|队|冠军|奥运|亚运|全运|联赛|NBA|CBA|世界杯|金牌|夺冠|教练|球员|转会|马拉松|运动员|决赛|比分|主场|客场|晋级|绝杀/ },
    { id: 'business', re: /经济|GDP|A股|沪指|创业板|涨停|跌停|上市|股价|市值|融资|营收|财报|企业|工厂|制造|消费|物价|房价|楼市|关税|汇率|出口|进口|就业|公司|集团|收购|并购|品牌|投资|银行|利率|贷款|原油|黄金/ },
    { id: 'politics', re: /政策|会议|主席|总理|外交|国务院|人大|政协|法案|访问|签署|选举|政府|部长|党委|省委|市长|条约|峰会|联合声明/ }
  ];

  var cache = {};

  function classify(text) {
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i].re.test(text)) return RULES[i].id;
    }
    return 'society';
  }

  function categoryName(id) {
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id === id) return CATEGORIES[i].name;
    }
    return '综合';
  }

  function getJSON(path) {
    var hit = cache[path];
    if (hit && Date.now() - hit.at < CACHE_TTL) return Promise.resolve(hit.data);

    var hasAbort = typeof AbortController !== 'undefined';
    var controller = hasAbort ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, TIMEOUT);

    return fetch(BASE + path, {
      signal: controller ? controller.signal : undefined,
      cache: 'no-store'
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (json) {
      cache[path] = { at: Date.now(), data: json };
      return json;
    }).then(function (json) {
      clearTimeout(timer);
      return json;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  /* 每日简报：一句话新闻，天然覆盖时政 / 社会 / 体育 / 娱乐 */
  function dailyNews() {
    return getJSON('/60s').then(function (json) {
      var data = (json && json.data) || {};
      var list = Array.isArray(data.news) ? data.news : [];
      return list.filter(function (t) { return t && String(t).length > 8; }).map(function (t) {
        return {
          title: String(t).slice(0, 110),
          summary: String(t),
          url: '',
          category: classify(String(t)),
          provider: '每日简报'
        };
      });
    });
  }

  /* 微博热搜：补充娱乐与社会的热度话题 */
  function weiboHot() {
    return getJSON('/weibo').then(function (json) {
      var list = json && Array.isArray(json.data) ? json.data : [];
      return list.slice(0, 20).map(function (item) {
        var title = item.title || item.name || '';
        var hot = item.hot ? '（热度 ' + item.hot + '）' : '';
        return {
          title: String(title).slice(0, 110),
          summary: '微博热搜：' + title + hot,
          url: item.url || '',
          category: classify(title),
          provider: '微博热搜'
        };
      }).filter(function (item) { return item.title; });
    });
  }

  function both() {
    return Promise.all([
      dailyNews().catch(function () { return []; }),
      weiboHot().catch(function () { return []; })
    ]).then(function (res) {
      var seen = {};
      return res[0].concat(res[1]).filter(function (item) {
        if (seen[item.title]) return false;
        seen[item.title] = 1;
        return true;
      });
    });
  }

  var api = {
    CATEGORIES: CATEGORIES,
    categoryName: categoryName,
    classify: classify,

    /** 联网搜索：从近期公开资讯里按关键词匹配 */
    search: function (query) {
      var tokens = String(query || '').toLowerCase().split(/[\s,，、;；]+/).filter(function (t) {
        return t.length > 1;
      });
      if (!tokens.length) return Promise.resolve([]);

      return both().then(function (all) {
        return all.map(function (item) {
          var text = (item.title + ' ' + item.summary).toLowerCase();
          var hits = 0;
          tokens.forEach(function (t) { if (text.indexOf(t) > -1) hits += 1; });
          return { item: item, hits: hits };
        }).filter(function (r) { return r.hits > 0; })
          .sort(function (a, b) { return b.hits - a.hits; })
          .slice(0, 3)
          .map(function (r) { return r.item; });
      });
    },

    /** 定期了解：按类别各取几条，最多 10 条 */
    brief: function (categories) {
      var wanted = Array.isArray(categories) && categories.length
        ? categories
        : ['politics', 'tech', 'arts', 'sports', 'business', 'society'];

      return both().then(function (all) {
        var out = [];
        wanted.forEach(function (cat) {
          all.filter(function (item) { return item.category === cat; })
            .slice(0, 3)
            .forEach(function (item) { out.push(item); });
        });
        return out.slice(0, 10);
      });
    },

    /** 供界面展示数据源状态 */
    source: function () { return '60s.viki.moe'; }
  };

  global.GlacierWeb = api;
})(window);
