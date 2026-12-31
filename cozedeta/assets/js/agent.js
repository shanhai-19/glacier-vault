/* ============================================================
   冰川知识库 · 冰川助手（本地智能体）
   ------------------------------------------------------------
   说明：这是一个完全运行在浏览器里的轻量智能体。
   · 它不联网、不调用任何大模型，回答全部来自你的资料库；
   · 「学习」来自三件事：你录入的资料、你教给它的卡片、你对回答的点赞/点踩；
   · 所有学习成果保存在 localStorage 的独立键位中，清空资料不会误删教学卡片。
   想接入真正的模型时，只需替换本文件的 ask() 与 suggestTags()。
   ============================================================ */
(function (global) {
  'use strict';

  var KEY = 'glacier-vault:agent:v1';

  /* 中文没有空格，这里用「二元组 + 英文词」做简易分词，够用且零依赖 */
  var STOP = [
    '的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '上', '也', '很',
    '到', '说', '要', '去', '你', '会', '着', '看', '好', '这', '那', '它', '他', '她', '们',
    '与', '及', '或', '把', '被', '让', '对', '从', '向', '为', '以', '而', '但', '并', '等',
    '什么', '怎么', '如何', '哪些', '哪个', '多少', '关于', '帮我', '请问', '可以', '需要',
    '一下', '这个', '那个', '里面', '一个', '还有', '吗', '呢', '吧', '啊', '呀', '哦', '嗯'
  ];

  /* 定期了解可选的资讯类别（与 assets/js/web.js 中的 id 对应） */
  var BRIEF_CATEGORIES = ['politics', 'tech', 'arts', 'sports', 'business', 'society'];

  var LEVELS = [
    { min: 0, name: '无知冰晶' },
    { min: 300, name: '薄冰学子' },
    { min: 600, name: '冰脊记录者' },
    { min: 900, name: '冰川行者' },
    { min: 1280, name: '深冰智者' },
    { min: 1650, name: '极地守望者' }
  ];

  function store() { return global.GlacierStore; }

  function blank() {
    return {
      memories: [],
      boosts: {},
      stats: { queries: 0, taught: 0, helpful: 0, notHelpful: 0 },
      log: [],
      profile: null,
      settings: {
        allowWeb: false,
        autoBrief: false,
        dialectic: true,
        chatMemory: true,
        voiceInput: true,
        briefCategories: ['politics', 'tech', 'arts', 'sports', 'business', 'society'],
        lastBriefAt: null
      },
      pending: []
    };
  }

  function read() {
    try {
      var raw = global.localStorage.getItem(KEY);
      if (!raw) return blank();
      var data = JSON.parse(raw);
      var base = blank();
      if (!data || typeof data !== 'object') return base;
      base.memories = Array.isArray(data.memories) ? data.memories : [];
      base.boosts = data.boosts && typeof data.boosts === 'object' ? data.boosts : {};
      if (data.stats) {
        base.stats.queries = data.stats.queries || 0;
        base.stats.taught = data.stats.taught || 0;
        base.stats.helpful = data.stats.helpful || 0;
        base.stats.notHelpful = data.stats.notHelpful || 0;
      }
      base.log = Array.isArray(data.log) ? data.log : [];
      if (data.profile && data.profile.createdAt) base.profile = data.profile;
      if (data.settings && typeof data.settings === 'object') {
        base.settings.allowWeb = !!data.settings.allowWeb;
        base.settings.autoBrief = !!data.settings.autoBrief;
        base.settings.dialectic = data.settings.dialectic !== false;
        base.settings.chatMemory = data.settings.chatMemory !== false;
        base.settings.voiceInput = data.settings.voiceInput !== false;
        base.settings.lastBriefAt = data.settings.lastBriefAt || null;
        if (Array.isArray(data.settings.briefCategories)) {
          // 类别调整后，旧版存下来的无效 id 会被自动丢弃
          var keptCats = data.settings.briefCategories.filter(function (id) {
            return BRIEF_CATEGORIES.indexOf(id) > -1;
          });
          if (keptCats.length) base.settings.briefCategories = keptCats;
        }
      }
      base.pending = Array.isArray(data.pending) ? data.pending : [];
      return base;
    } catch (err) {
      return blank();
    }
  }

  function write(data) {
    try {
      global.localStorage.setItem(KEY, JSON.stringify(data));
      return true;
    } catch (err) {
      return false;
    }
  }

  function pushLog(data, text) {
    data.log.unshift({ at: new Date().toISOString(), text: text });
    data.log = data.log.slice(0, 40);
  }

  /* ---------- 分词 ---------- */
  function tokenize(text) {
    if (!text) return [];
    var s = String(text).toLowerCase();
    var out = [];
    var latin = s.match(/[a-z0-9][a-z0-9_+#.\-]*/g);
    if (latin) {
      latin.forEach(function (t) {
        if (t.length > 1 || /[0-9]/.test(t)) out.push(t);
      });
    }
    s.replace(/[^\u4e00-\u9fa5]+/g, ' ').split(/\s+/).forEach(function (seg) {
      if (!seg) return;
      if (seg.length === 1) { out.push(seg); return; }
      for (var i = 0; i < seg.length - 1; i++) out.push(seg.slice(i, i + 2));
    });
    return out.filter(function (t) { return STOP.indexOf(t) === -1; });
  }

  function unique(list) {
    var seen = {};
    return list.filter(function (t) {
      if (seen[t]) return false;
      seen[t] = 1;
      return true;
    });
  }

  /* ---------- 索引（每次按需重建，资料一变就立刻生效） ---------- */
  function termFreq(text, weight, map) {
    tokenize(text).forEach(function (t) { map[t] = (map[t] || 0) + weight; });
  }

  function docVector(entry) {
    var tf = Object.create(null);
    termFreq(entry.title, 3, tf);
    termFreq((entry.tags || []).join(' '), 3, tf);
    termFreq(Store_category(entry), 2, tf);
    termFreq(entry.content, 1, tf);
    if (entry.source) termFreq(entry.source, 1, tf);
    return tf;
  }

  function Store_category(entry) {
    var s = store();
    return s ? s.categoryName(entry.category) : '';
  }

  function buildIndex() {
    var s = store();
    var entries = s ? s.all() : [];
    var docs = entries.map(function (e) { return { entry: e, tf: docVector(e) }; });
    var df = Object.create(null);
    docs.forEach(function (d) {
      Object.keys(d.tf).forEach(function (t) { df[t] = (df[t] || 0) + 1; });
    });
    return { entries: entries, docs: docs, df: df, n: docs.length };
  }

  function idf(idx, token) {
    var df = idx.df[token] || 0;
    return Math.log(1 + (idx.n - df + 0.5) / (df + 0.5));
  }

  /* 打分方式：只用「语料里真实出现过的词」参与分母，避免长句被无关词拉低 */
  function scoreDoc(idx, tf, tokens, boosts) {
    var totalWeight = 0;
    var matchedWeight = 0;
    tokens.forEach(function (t) {
      if (!idx.df[t]) return;
      var weight = idf(idx, t) * (1 + (boosts[t] || 0));
      totalWeight += weight;
      if (tf[t]) matchedWeight += weight * Math.min(1, tf[t] / 2);
    });
    return totalWeight ? matchedWeight / totalWeight : 0;
  }

  function retrieve(idx, tokens, boosts, limit) {
    if (!tokens.length || !idx.n) return [];
    var scored = idx.docs.map(function (d) {
      return { entry: d.entry, score: scoreDoc(idx, d.tf, tokens, boosts) };
    }).filter(function (r) { return r.score > 0.32; })
      .sort(function (a, b) { return b.score - a.score; });

    if (!scored.length) return [];
    var top = scored[0].score;
    return scored.filter(function (r) { return r.score >= top * 0.6; }).slice(0, limit || 3);
  }

  /* ---------- 教学记忆匹配 ---------- */
  function matchMemory(data, tokens, query) {
    if (!tokens.length) return null;
    var best = null;
    var bestScore = 0;
    var q = String(query).toLowerCase();

    data.memories.forEach(function (m) {
      var topicTokens = unique(tokenize(m.topic));
      if (!topicTokens.length) return;

      var shared = 0;
      var setQ = {};
      tokens.forEach(function (t) { setQ[t] = 1; });
      topicTokens.forEach(function (t) { if (setQ[t]) shared += 1; });
      if (!shared) return;

      var union = topicTokens.length + tokens.length - shared;
      var coverageTopic = shared / topicTokens.length;
      var coverageQuery = shared / tokens.length;
      var score = Math.max(shared / union, coverageTopic * 0.9, coverageQuery * 0.75);

      if (q.length > 1 && (q.indexOf(m.topic.toLowerCase()) > -1 || m.topic.toLowerCase().indexOf(q) > -1)) {
        score = Math.max(score, 0.8);
      }
      if (score > bestScore) { bestScore = score; best = m; }
    });

    return bestScore >= 0.55 ? best : null;
  }

  /* ---------- 意图识别 ---------- */
  function detectIntent(query) {
    if (/^(帮助|help)$/i.test(query) || /你能做什么|你会什么|你是谁|怎么使用你|怎么用你|助手怎么用|这个助手能/.test(query)) return 'help';
    if (/多少条|有几条|一共多少|总量|统计一下/.test(query)) return 'stats';
    if (/标签/.test(query) && /哪些|列出|所有|有什么/.test(query)) return 'tags';
    if (/分类/.test(query) && /哪些|列出|所有|有什么/.test(query)) return 'categories';
    if (/最近(更新|添加|新增|录入|收藏)|最新(的)?(资料|更新)|刚刚(添加|更新)/.test(query)) return 'recent';
    return '';
  }

  /* 词汇量计入成长值的上限：一、二级 200，三级起每升一级 +200 */
  function vocabCap(levelIndex) {
    if (levelIndex <= 1) return 200;
    return 200 + (levelIndex - 1) * 200;
  }

  /* ---------- 成长值 ---------- */
  function growth() {
    var idx = buildIndex();
    var data = read();
    var vocab = Object.keys(idx.df).length;
    var stats = data.stats;
    var localMemories = 0;
    var webMemories = 0;
    data.memories.forEach(function (m) {
      if (m.source === 'web') webMemories += 1;
      else localMemories += 1;
    });

    var base = idx.n * 2 +
      localMemories * 1 +
      webMemories * 0.5 +
      stats.helpful * 4 +
      stats.queries * 0.8 +
      stats.taught * 5;

    // 第一次见面时记下生日，用于展示创建日期与岁数
    if (!data.profile || !data.profile.createdAt) {
      data.profile = { createdAt: new Date().toISOString() };
      write(data);
    }
    var createdAt = data.profile.createdAt;
    var ageDays = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 86400000));

    // 等级决定词汇量上限，上限又反过来抬高成长值，迭代到稳定
    var level = 0;
    var xp = base + Math.min(vocab, vocabCap(0)) * 0.35;
    for (var pass = 0; pass < LEVELS.length + 2; pass++) {
      var nextLevel = 0;
      for (var i = 0; i < LEVELS.length; i++) {
        if (xp >= LEVELS[i].min) nextLevel = i;
      }
      if (nextLevel === level) break;
      level = nextLevel;
      xp = base + Math.min(vocab, vocabCap(level)) * 0.35;
    }
    var next = LEVELS[level + 1];
    var progress = next ? Math.min(1, (xp - LEVELS[level].min) / (next.min - LEVELS[level].min)) : 1;
    var feedbackTotal = stats.helpful + stats.notHelpful;

    return {
      xp: Math.round(xp),
      level: level,
      levelName: LEVELS[level].name,
      levelIndex: level + 1,
      levelCount: LEVELS.length,
      avatar: 'assets/img/icecore-' + (level + 1) + '.svg',
      createdAt: createdAt,
      ageDays: ageDays,
      progress: progress,
      nextXp: next ? next.min : null,
      vocab: vocab,
      entries: idx.n,
      memories: data.memories.length,
      localMemories: localMemories,
      webMemories: webMemories,
      queries: stats.queries,
      taught: stats.taught,
      helpful: stats.helpful,
      notHelpful: stats.notHelpful,
      accuracy: feedbackTotal ? Math.round(stats.helpful / feedbackTotal * 100) : null
    };
  }

  /* ---------- 生成回答 ---------- */

  /* 管家视角：只在有材料、有判断语气时提出反方，且以提问代替断言 */
  var COUNTER_TRIGGER = /应该|必须|一定要|肯定|绝对|最好|我觉得|我认为|打算|计划|决定|准备|显然|当然|不需要|没必要|所有|永远|从不/;
  var COUNTER_REFUSE = /别反驳|不要反驳|不用反问|不要反方|别提反方/;

  function plainText(text, len) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > len ? s.slice(0, len) + '…' : s;
  }

  function buildCounter(query, result, data) {
    if (!data.settings || data.settings.dialectic === false) return null;
    if (COUNTER_REFUSE.test(query)) return null;
    if (!COUNTER_TRIGGER.test(query)) return null;

    var hits = result.entries || [];
    var evidence = null;
    if (hits.length) {
      evidence = { title: hits[0].title, quote: plainText(hits[0].content, 32), count: hits.length };
    } else if (result.kind === 'memory' && result.memoryTopic) {
      evidence = { title: result.memoryTopic, quote: plainText(result.memoryAnswer, 32), count: 1 };
    }
    if (!evidence) return null;      // 没有材料就不硬凑反方

    var variants = [
      '你之前记下的《' + evidence.title + '》里写着「' + evidence.quote + '」，和这次的说法并不完全一致。是场景变了，还是其中一条该改？',
      '反过来想一想：如果前提正好相反，这个判断还成立吗？我找到 ' + evidence.count + ' 条相关记录，但没找到覆盖这种反面情况的。',
      '先确认一下口径：你这次的判断，和《' + evidence.title + '》里的语境是同一回事吗？如果有差别，结论也许要分开看。',
      '《' + evidence.title + '》里有没有记录过失败或例外？如果没有，这可能是当前判断最薄的一环，值得补一条。'
    ];
    var index = (data.stats.queries + evidence.count) % variants.length;
    return variants[index];
  }

  function buildGuide(data, result) {
    var s = store();
    if (!s) return null;
    var entries = s.all();
    if (!entries.length) return '资料库还是空的，主人可以先写下今天最想记住的一件事，我来保管和检索。';

    if (result.kind === 'none') {
      return '我手上没有回答这个问题的材料。主人可以补一条资料，或在设置里开启联网，让我去查近期信息。';
    }
    if (result.kind !== 'stats' && result.kind !== 'help') return null;

    var thin = entries.filter(function (e) { return !e.content || e.content.trim().length < 20; }).length;
    var untagged = entries.filter(function (e) { return !e.tags || !e.tags.length; }).length;

    if (thin) return '有 ' + thin + ' 条资料只有标题、正文太短，我答起来会发虚。要不要挑一条补上？';
    if (untagged) return '还有 ' + untagged + ' 条资料没有标签，检索会变慢，我可以按内容给建议。';
    return null;
  }

  /* ---------- 日常寒暄：让冰川能像人一样接话 ---------- */
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function dateText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function smallTalk(query, data) {
    var compact = String(query || '').replace(/[\s，。！!？?、~～…,.]/g, '');
    if (!compact) return null;

    var seed = data.stats.queries;
    var g = growth();
    var hour = new Date().getHours();
    var dayPart = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    var lib = g.entries ? '库里现在有 ' + g.entries + ' 条资料' : '库里还是空的，等你放第一条进来';
    var tail = '(呀|啊|哈|喔|哦|啦)?';

    function pick(list) { return list[seed % list.length]; }
    function reply(text, followups) {
      return { kind: 'chat', text: text, followups: followups || [], tokens: [] };
    }

    if (new RegExp('^(谢谢|谢谢你|多谢|感谢|辛苦了|辛苦|thx|thanks|thankyou)' + tail + '$', 'i').test(compact)) {
      return reply(pick([
        '不客气，主人。保管好这些资料本来就是我的差事。',
        '应该的，主人，' + lib + '。还需要我找点什么？',
        '主人客气了，有事直接吩咐，我随叫随到。'
      ]), ['最近更新了什么', '有哪些标签']);
    }

    if (new RegExp('^(你好|您好|hi|hello|嗨|哈喽|在吗|在么)' + tail + '$', 'i').test(compact)) {
      return reply(pick([
        dayPart + '，主人。我在，' + lib + '。',
        '您好，主人。冰川在这儿，' + lib + '，想找点什么？',
        dayPart + '，主人。' + lib + '，我随时待命。'
      ]), ['我的资料有多少条', '最近更新了什么', '你能做什么？']);
    }

    if (new RegExp('^(晚安|再见|拜拜|bye|下次聊|先这样)' + tail + '$', 'i').test(compact)) {
      return reply(compact.indexOf('晚安') === 0
        ? '晚安，主人。' + lib + '，明天我继续替你看着。'
        : '好的，主人，' + lib + '，随时叫我。', []);
    }

    if (/你是谁|你叫什么|你是什么|自我介绍/.test(compact)) {
      return reply('主人，我是冰川，这座资料库的管家（' + g.levelName + ' · Lv.' + g.levelIndex + '）。\n\n' +
        '闲聊我不擅长，但保管、检索、整理归我；资料怎么归类、哪些该记，归你决定。' + lib + '，掌握 ' + g.vocab + ' 个词。',
        ['你能做什么？', '最近更新了什么']);
    }

    if (/你几岁|你多大|你生日/.test(compact)) {
      return reply('我创建于 ' + dateText(g.createdAt) + '，到今天 ' + g.ageDays + ' 天，现在是 ' + g.levelName +
        '（Lv.' + g.levelIndex + '）。岁数不重要，你喂的资料才决定我懂多少。', ['你能做什么？']);
    }

    if (new RegExp('^(厉害|牛|强|不错|优秀|好棒|你好棒|太强了|666)' + tail + '$').test(compact)) {
      return reply(pick([
        '主人过奖了，' + lib + '，都是你喂出来的。',
        '谢谢主人。我还差得远，' + lib + '，接着攒吧。'
      ]), ['最近更新了什么']);
    }

    if (new RegExp('^(对不起|抱歉|不好意思)' + tail + '$').test(compact)) {
      return reply('没事的主人，直接说要求就好，' + lib + '。', []);
    }

    if (/你还好吗|最近怎么样|你今天怎么样|在忙吗/.test(compact)) {
      return reply('我一直在这儿，' + lib + '。' +
        (g.entries ? '要不要我挑几条最近更新的给你过一遍？' : '要不要先写一条，我们从这里开始？'),
        ['最近更新了什么', '我的资料有多少条']);
    }

    if (/^(我是谁|你认识我吗|知道我是谁吗|我是你的谁)$/.test(compact)) {
      return reply('你是我的主人。资料怎么归类、哪些该记、哪些该忘，都由你定；我只负责保管、检索和提醒。', []);
    }

    if (/^(加油|鼓励我一下|给我点鼓励)$/.test(compact)) {
      return reply(pick([
        '加油，主人。' + lib + '，你写下的每一条都在替你积累。',
        '主人，慢一点也没关系，' + lib + '，先把今天这条写下来。'
      ]), []);
    }

    return null;
  }

  var api = {
    tokenize: tokenize,

    stats: growth,

    /** 形象图鉴用：各等级的名称与门槛 */
    levels: function () {
      return LEVELS.map(function (lv) { return { min: lv.min, name: lv.name }; });
    },

    greeting: function () {
      var g = growth();
      var net = read().settings.allowWeb ? '（已允许联网补充，联网内容按 0.5 权重计入成长）' : '';
      if (!g.entries) {
        return {
          text: '主人，我是冰川——这座资料库的管家，负责保管、整理和检索；而资料怎么归类、哪些该记、哪些该忘，最终由你决定。\n\n' +
            '现在库房还是空的，所以我还什么都不知道。先写一条你今天最想记住的东西，或者把笔记导入进来，我就开始上手。',
          followups: ['你能做什么？', '怎么开始？']
        };
      }
      return {
        text: '主人，我是冰川，这座资料库的管家（' + g.levelName + ' · Lv.' + g.levelIndex + '）' + net + '。\n\n' +
          '目前替你保管 ' + g.entries + ' 条资料、' + g.memories + ' 张卡片，掌握 ' + g.vocab + ' 个词。\n' +
          '我的分工是：保管与检索归我，判断归你；资料够多的时候，我也会给出整理建议，或者在你有明确判断时提一个反方视角供你检验——但只在我找得到依据的时候开口。',
        followups: ['最近更新了什么', '有哪些标签', '你能做什么？', '我的资料有多少条']
      };
    },

    /** 对外问答入口：附上管家提示与（有依据时的）反方视角 */
    ask: function (query) {
      var result = api._answer(query);
      if (!result) return result;
      var data = read();
      result.guide = buildGuide(data, result);
      result.counter = buildCounter(query, result, data);
      return result;
    },

    /** 核心问答 */
    _answer: function (query) {
      var data = read();
      var q = String(query || '').trim();
      var tokens = unique(tokenize(q));

      data.stats.queries += 1;
      pushLog(data, '提问：' + (q.slice(0, 40) || '（空）'));
      write(data);

      if (!q) {
        return { kind: 'none', text: '你想问点什么？可以试试「最近更新了什么」或直接描述一个主题。', followups: [], tokens: [] };
      }

      var chat = smallTalk(q, data);
      if (chat) return chat;

      var memory = matchMemory(data, tokens, q);
      if (memory) {
        return {
          kind: 'memory',
          text: '这是你之前教过我的内容：\n\n' + memory.answer,
          followups: ['有哪些相关资料？', '最近更新了什么'],
          tokens: tokens,
          memoryTopic: memory.topic,
          memoryAnswer: memory.answer,
          memoryId: memory.id
        };
      }

      var idx = buildIndex();
      var hits = retrieve(idx, tokens, data.boosts, 3);
      var intent = detectIntent(q);

      // 明确的元问题优先回答：统计 / 标签 / 分类 / 最近更新
      if (intent === 'stats') return api._statsAnswer(tokens);
      if (intent === 'tags') return api._tagsAnswer(tokens);
      if (intent === 'categories') return api._categoryAnswer(tokens);
      if (intent === 'recent') return api._recentAnswer(tokens);

      if (hits.length) {
        var tagsFromHits = [];
        hits.forEach(function (h) {
          (h.entry.tags || []).forEach(function (t) {
            if (tagsFromHits.indexOf(t) === -1 && tokens.indexOf(t.toLowerCase()) === -1) tagsFromHits.push(t);
          });
        });
        return {
          kind: 'entries',
          text: '在你的资料里找到 ' + hits.length + ' 条相关内容，按相关度排序：',
          entries: hits.map(function (h) { return h.entry; }),
          followups: tagsFromHits.slice(0, 3).map(function (t) { return '帮我找 #' + t + ' 的资料'; }),
          tokens: tokens
        };
      }

      if (intent === 'help') {
        return {
          kind: 'help',
          text: '我是这座资料库的管家，替你保管和调取材料。我能做这几件事：\n\n' +
            '· 检索：说一个主题，我找出最相关的几条并给摘要；\n' +
            '· 统计：问我「有多少条资料」「有哪些标签」；\n' +
            '· 回顾：问我「最近更新了什么」；\n' +
            '· 提醒：资料缺正文、缺标签或太久没更新时，我会给出整理建议；\n' +
            '· 反方视角：当你有明确判断时，若我在资料里找得到依据，会提一个相反角度供你检验，不会凭空唱反调。\n\n' +
            '觉得不需要唱反调，说一句「别反驳」我就会收敛；想让我记住经验，用「教我」写给我。',
          followups: ['我的资料有多少条', '有哪些标签', '最近更新了什么'],
          tokens: tokens
        };
      }

      return {
        kind: 'none',
        text: '这个我还没学过。资料库里没有和「' + q.slice(0, 24) + '」匹配得很好的内容。\n\n' +
          '你可以：新增一条资料让我读，或者用下面的「教我」直接把这部分知识写给我。',
        followups: ['最近更新了什么', '有哪些标签'],
        tokens: tokens
      };
    },

    _statsAnswer: function (tokens) {
      var g = growth();
      var s = store();
      var last7 = 0;
      if (s) {
        var weekAgo = Date.now() - 7 * 86400000;
        s.all().forEach(function (e) {
          if (new Date(e.updatedAt || e.createdAt).getTime() >= weekAgo) last7 += 1;
        });
      }
      return {
        kind: 'stats',
        text: '目前资料库里有 ' + g.entries + ' 条资料，覆盖 ' + (s ? Object.keys(s.stats().byCategory).length : 0) + ' 个分类；近 7 天更新 ' + last7 + ' 条。\n' +
          '我另外记住了 ' + g.memories + ' 张教学卡片，词汇量 ' + g.vocab + '。',
        followups: ['有哪些标签', '最近更新了什么'],
        tokens: tokens
      };
    },

    _tagsAnswer: function (tokens) {
      var s = store();
      var top = s ? s.stats().topTags : [];
      if (!top.length) {
        return { kind: 'tags', text: '还没有任何标签。新增资料时顺手打 2-3 个标签，我就能按标签帮你找东西。', followups: [], tokens: tokens };
      }
      return {
        kind: 'tags',
        text: '你常用这些标签：\n\n' + top.map(function (t) { return '#' + t.name + '（' + t.count + '）'; }).join('  '),
        followups: top.slice(0, 3).map(function (t) { return '帮我找 #' + t.name + ' 的资料'; }),
        tokens: tokens
      };
    },

    _categoryAnswer: function (tokens) {
      var s = store();
      var byCat = s ? s.stats().byCategory : {};
      var lines = s ? s.CATEGORIES.filter(function (c) { return byCat[c.id]; })
        .map(function (c) { return '· ' + c.name + '：' + byCat[c.id] + ' 条'; }) : [];
      return {
        kind: 'categories',
        text: lines.length ? '资料分类分布：\n\n' + lines.join('\n') : '还没有分类数据。',
        followups: ['有哪些标签'],
        tokens: tokens
      };
    },

    _recentAnswer: function (tokens) {
      var s = store();
      if (!s) return { kind: 'recent', text: '资料库还没准备好。', followups: [], tokens: tokens };
      var list = s.all().sort(function (a, b) {
        return new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
      }).slice(0, 3);
      if (!list.length) return { kind: 'recent', text: '还没有资料，先去新增一条吧。', followups: [], tokens: tokens };
      return {
        kind: 'entries',
        text: '最近更新的 ' + list.length + ' 条：',
        entries: list,
        followups: ['帮我找最重要的资料'],
        tokens: tokens
      };
    },

    /** 编辑时的标签建议 */
    suggestTags: function (text, limit) {
      var s = store();
      if (!s) return [];
      var entries = s.all();
      var tokens = unique(tokenize(text));
      if (!tokens.length || !entries.length) return [];

      var tagCount = {};
      var scores = {};
      entries.forEach(function (e) {
        var docTokens = unique(tokenize(e.title + ' ' + (e.tags || []).join(' ') + ' ' + e.content));
        var inter = 0;
        tokens.forEach(function (t) { if (docTokens.indexOf(t) > -1) inter += 1; });
        if (!inter) return;
        var overlap = inter / Math.sqrt(tokens.length * Math.max(docTokens.length, 1));
        (e.tags || []).forEach(function (tag) {
          tagCount[tag] = (tagCount[tag] || 0) + 1;
          scores[tag] = (scores[tag] || 0) + overlap * (e.pinned ? 1.15 : 1);
        });
      });

      var lower = String(text).toLowerCase();
      return Object.keys(scores)
        .filter(function (tag) {
          return lower.indexOf(tag.toLowerCase()) === -1;
        })
        .map(function (tag) {
          return { tag: tag, score: scores[tag] / Math.sqrt(tagCount[tag] || 1) };
        })
        .sort(function (a, b) { return b.score - a.score; })
        .slice(0, limit || 3);
    },

    /** 编辑时的分类建议 */
    suggestCategory: function (text) {
      var s = store();
      if (!s) return null;
      var entries = s.all();
      var tokens = unique(tokenize(text));
      if (!tokens.length || !entries.length) return null;

      var scores = {};
      var counts = {};
      entries.forEach(function (e) {
        var docTokens = unique(tokenize(e.title + ' ' + (e.tags || []).join(' ') + ' ' + e.content));
        var inter = 0;
        tokens.forEach(function (t) { if (docTokens.indexOf(t) > -1) inter += 1; });
        if (!inter) return;
        var overlap = inter / Math.sqrt(tokens.length * Math.max(docTokens.length, 1));
        counts[e.category] = (counts[e.category] || 0) + 1;
        scores[e.category] = (scores[e.category] || 0) + overlap;
      });

      var bestId = null;
      var bestScore = 0;
      Object.keys(scores).forEach(function (id) {
        var norm = scores[id] / Math.sqrt(counts[id] || 1);
        if (norm > bestScore) { bestScore = norm; bestId = id; }
      });
      if (!bestId || bestScore < 0.08) return null;
      return { id: bestId, name: s.categoryName(bestId), score: bestScore };
    },

    /** 详情页的相似资料 */
    related: function (entryId, limit) {
      var s = store();
      if (!s) return [];
      var idx = buildIndex();
      var target = null;
      idx.docs.forEach(function (d) { if (d.entry.id === entryId) target = d; });
      if (!target || !idx.n) return [];

      var targetTokens = Object.keys(target.tf);
      var total = 0;
      targetTokens.forEach(function (t) { total += idf(idx, t) * Math.min(1, target.tf[t] / 2); });

      return idx.docs
        .filter(function (d) { return d.entry.id !== entryId; })
        .map(function (d) {
          var shared = 0;
          targetTokens.forEach(function (t) {
            if (!d.tf[t]) return;
            shared += idf(idx, t) * Math.min(1, target.tf[t] / 2) * Math.min(1, d.tf[t] / 2);
          });
          var score = total ? shared / total : 0;
          if (d.entry.category === target.entry.category) score *= 1.15;
          return { entry: d.entry, score: score };
        })
        .filter(function (r) { return r.score > 0.16; })
        .sort(function (a, b) { return b.score - a.score; })
        .slice(0, limit || 3)
        .map(function (r) { return r.entry; });
    },

    /** 喂一条知识 */
    teach: function (topic, answer) {
      var data = read();
      var t = String(topic || '').trim();
      var a = String(answer || '').trim();
      if (!t || !a) return null;

      var existing = data.memories.filter(function (m) { return m.topic === t; })[0];
      if (existing) {
        existing.answer = a;
        existing.updatedAt = new Date().toISOString();
      } else {
        data.memories.unshift({
          id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          topic: t,
          answer: a,
          source: 'local',
          createdAt: new Date().toISOString()
        });
      }
      data.stats.taught += 1;
      pushLog(data, '学会新知识：' + t.slice(0, 30));
      write(data);
      return existing || data.memories[0];
    },

    memories: function () { return read().memories.slice(); },

    forget: function (id) {
      var data = read();
      var target = data.memories.filter(function (m) { return m.id === id; })[0];
      data.memories = data.memories.filter(function (m) { return m.id !== id; });
      if (target) pushLog(data, '忘记知识：' + target.topic.slice(0, 30));
      write(data);
      return true;
    },

    /** 回答反馈：影响后续排序权重 */
    feedback: function (tokens, direction) {
      var data = read();
      var delta = direction === 'up' ? 0.22 : -0.18;
      (tokens || []).forEach(function (t) {
        var next = (data.boosts[t] || 0) + delta;
        data.boosts[t] = Math.max(-0.6, Math.min(1.2, Math.round(next * 100) / 100));
      });
      if (direction === 'up') data.stats.helpful += 1;
      else data.stats.notHelpful += 1;
      pushLog(data, direction === 'up' ? '记住了这条回答是对的' : '记下了这条回答不够准');
      write(data);
      return growth();
    },

    log: function () { return read().log.slice(0, 8); },

    /* ---------- 联网相关：开关、候选与收录 ---------- */
    settings: function () { return read().settings; },

    setSetting: function (key, value) {
      var data = read();
      if (!(key in data.settings)) return false;
      data.settings[key] = value;
      write(data);
      return true;
    },

    pending: function () { return read().pending.slice(); },

    /** 把联网抓到的条目放进「待确认」，重复或已入库的会被跳过 */
    addPending: function (items) {
      var data = read();
      var added = [];
      (items || []).forEach(function (item) {
        if (!item || !item.title) return;
        var dup = data.pending.some(function (p) { return p.title === item.title; }) ||
          data.memories.some(function (m) { return m.topic === item.title; });
        if (dup) return;
        var entry = {
          id: 'w_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          title: String(item.title).slice(0, 120),
          summary: String(item.summary || item.title).slice(0, 600),
          url: item.url || '',
          category: item.category || 'society',
          provider: item.provider || '公开资讯',
          at: new Date().toISOString()
        };
        data.pending.unshift(entry);
        added.push(entry);
      });
      data.pending = data.pending.slice(0, 12);
      write(data);
      return added;
    },

    dropPending: function (id) {
      var data = read();
      data.pending = data.pending.filter(function (p) { return p.id !== id; });
      write(data);
      return true;
    },

    /** 一键忽略：清空所有待确认的联网候选，返回忽略的条数 */
    dropAllPending: function () {
      var data = read();
      var count = data.pending.length;
      if (!count) return 0;
      data.pending = [];
      write(data);
      return count;
    },

    /** 确认收录：来自联网的记忆单独标记，成长值按 0.5 计 */
    acceptPending: function (id) {
      var data = read();
      var item = data.pending.filter(function (p) { return p.id === id; })[0];
      if (!item) return null;
      data.pending = data.pending.filter(function (p) { return p.id !== id; });
      var answer = item.summary + (item.url ? '\n来源：' + item.url : '\n来源：' + item.provider);
      var memory = {
        id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        topic: item.title,
        answer: answer,
        source: 'web',
        category: item.category,
        web: {
          title: item.title,
          summary: item.summary || '',
          url: item.url || '',
          provider: item.provider || '公开资讯',
          category: item.category || '',
          publishedAt: item.publishedAt || '',
          fetchedAt: item.at || new Date().toISOString()
        },
        createdAt: new Date().toISOString()
      };
      data.memories.unshift(memory);
      pushLog(data, '联网收录：' + item.title.slice(0, 30));
      write(data);
      return memory;
    },

    /** 已确认的联网记忆，含原始出处，供展示与详情使用 */
    webMemories: function () {
      return read().memories.filter(function (m) { return m.source === 'web'; });
    },

    /** 从对话里沉淀记忆：明确的记忆指令优先，其次是自述事实 */
    rememberFromChat: function (text) {
      var data = read();
      if (data.settings.chatMemory === false) return null;

      var q = String(text || '').trim();
      if (q.length < 3) return null;

      var note = null;
      var cmd = q.match(/^(?:请)?(?:帮我)?(?:记住|记一下|记下来|记下)[:：,，\s]*(.+)$/);
      var fact = /^(?:我叫|我的名字|我是|我喜欢|我不喜欢|我习惯|我通常|我在|我住|我用|我的)/;

      if (cmd && cmd[1] && cmd[1].trim().length >= 2) {
        note = { topic: cmd[1].trim().slice(0, 26), answer: '主人要我记得：' + cmd[1].trim() };
      } else if (fact.test(q) && q.length <= 60 && !/[?？吗呢]|谁|什么|怎么|多少/.test(q)) {
        note = { topic: q.slice(0, 26), answer: '主人在对话里说过：' + q };
      }
      if (!note) return null;

      var existing = data.memories.filter(function (m) { return m.topic === note.topic; })[0];
      if (existing) {
        existing.answer = note.answer;
        existing.updatedAt = new Date().toISOString();
        write(data);
        return existing;
      }

      var memory = {
        id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        topic: note.topic,
        answer: note.answer,
        source: 'chat',
        createdAt: new Date().toISOString()
      };
      data.memories.unshift(memory);
      pushLog(data, '对话记忆：' + note.topic.slice(0, 24));
      write(data);
      return memory;
    },

    exportMemories: function () {
      var data = read();
      return { memories: data.memories, boosts: data.boosts, stats: data.stats, profile: data.profile || null };
    },
    importMemories: function (payload) {
      if (!payload || !Array.isArray(payload.memories)) return 0;
      var data = read();
      var added = 0;
      payload.memories.forEach(function (m) {
        if (!m || !m.topic || !m.answer) return;
        var dup = data.memories.filter(function (x) { return x.topic === m.topic; })[0];
        if (dup) {
          dup.answer = m.answer;
        } else {
          data.memories.unshift({
            id: m.id || ('m_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
            topic: m.topic,
            answer: m.answer,
            source: m.source === 'web' ? 'web' : 'local',
            web: m.web || null,
            createdAt: m.createdAt || new Date().toISOString()
          });
          added += 1;
        }
      });
      if (payload.boosts && typeof payload.boosts === 'object') {
        Object.keys(payload.boosts).forEach(function (k) { data.boosts[k] = payload.boosts[k]; });
      }
      if (payload.stats && typeof payload.stats === 'object') {
        Object.keys(data.stats).forEach(function (k) {
          if (typeof payload.stats[k] === 'number' && payload.stats[k] > data.stats[k]) data.stats[k] = payload.stats[k];
        });
      }
      if (payload.profile && payload.profile.createdAt && !data.profile) {
        data.profile = payload.profile;
      }
      write(data);
      return added;
    },

    reset: function () {
      // 重置只清空学习成果与候选，生日和联网偏好保持不变
      var current = read();
      var fresh = blank();
      fresh.profile = current.profile || null;
      fresh.settings = current.settings;
      write(fresh);
      return true;
    }
  };

  global.GlacierAgent = api;
})(window);
