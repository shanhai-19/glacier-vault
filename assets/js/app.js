/* ============================================================
   冰川知识库 · 交互层
   ------------------------------------------------------------
   结构：路由 → 渲染三个视图（概览 / 资料库 / 设置）+ 两个弹层（编辑 / 详情）。
   所有按钮通过 data-action 事件委托处理，新增按钮时记得在这里补分支。
   ============================================================ */
(function () {
  'use strict';

  var Store = window.GlacierStore;

  var ROUTE_TITLES = { overview: '概览', library: '资料库', agent: '冰川助手', settings: '设置与数据' };

  var state = {
    route: 'overview',
    query: '',
    category: 'all',
    tag: '',
    sort: 'updated',
    chat: [],
    voice: { listening: false },
    intel: { loading: false, error: '' }
  };

  state.chat = loadChatLog();

  var els = {};
  var lastFocused = null;
  var suggestTimer = null;

  /* ---------- 小工具 ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function formatDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formatRelative(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var diff = Date.now() - d.getTime();
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 7 * 86400000) return Math.floor(diff / 86400000) + ' 天前';
    return formatDate(iso);
  }

  function greeting() {
    var h = new Date().getHours();
    if (h < 6) return '夜深了';
    if (h < 11) return '早上好';
    if (h < 13) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }

  function todayLabel() {
    var d = new Date();
    var week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · ' + week;
  }

  function excerpt(text, len) {
    var flat = String(text || '').replace(/\s+/g, ' ').trim();
    return flat.length > len ? flat.slice(0, len) + '…' : flat;
  }

  function toast(msg) {
    var node = document.createElement('div');
    node.className = 'toast';
    node.textContent = msg;
    els.toastRoot.appendChild(node);
    setTimeout(function () {
      node.style.transition = 'opacity .3s ease, transform .3s ease';
      node.style.opacity = '0';
      node.style.transform = 'translateY(8px)';
      setTimeout(function () { node.remove(); }, 320);
    }, 2200);
  }

  /* ---------- 主题 ---------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    els.themeBtn.textContent = theme === 'light' ? '☀' : '☾';
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#eef8ff' : '#061423');
  }

  function toggleTheme() {
    var next = Store.getTheme() === 'light' ? 'dark' : 'light';
    Store.setTheme(next);
    applyTheme(next);
    syncThemeSeg();
  }

  /** 主题开关只切换分段按钮的选中态，不重绘整页 */
  function syncThemeSeg() {
    var theme = Store.getTheme();
    $$('[data-action="theme"]').forEach(function (btn) {
      btn.classList.toggle('is-active', btn.getAttribute('data-theme') === theme);
    });
  }

  /* ---------- 路由 ---------- */
  function parseRoute() {
    var raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return ROUTE_TITLES[raw] ? raw : 'overview';
  }

  function syncRoute() {
    var route = parseRoute();
    if (route !== state.route) {
      state.query = '';
      state.category = 'all';
      state.tag = '';
      state.sort = 'updated';
    }
    state.route = route;
    render();
  }

  /* ---------- 渲染入口 ---------- */
  function render() {
    $$('[data-nav]').forEach(function (link) {
      link.classList.toggle('is-active', link.getAttribute('data-nav') === state.route);
    });
    els.topbarTitle.textContent = ROUTE_TITLES[state.route];

    if (state.route === 'library') {
      els.view.innerHTML = libraryHTML();
      renderList();
    } else if (state.route === 'agent') {
      ensureGreeting();
      els.view.innerHTML = agentHTML();
      renderChat(true);
      if (agent() && agent().settings().autoBrief) loadBrief(false);
    } else if (state.route === 'settings') {
      els.view.innerHTML = settingsHTML();
    } else {
      els.view.innerHTML = overviewHTML();
    }
    window.scrollTo(0, 0);
  }

  /* ---------- 条目卡片 ---------- */
  function entryCard(entry) {
    var tags = (entry.tags || []).slice(0, 3).map(function (t) {
      return '<span class="tag">#' + esc(t) + '</span>';
    }).join('');

    return '' +
      '<div class="entry" role="button" tabindex="0" data-action="open" data-id="' + esc(entry.id) + '">' +
        '<div class="entry__top">' +
          '<span class="badge">' + esc(Store.categoryName(entry.category)) + '</span>' +
          (entry.pinned ? '<span class="pin-badge" title="已置顶">★ 置顶</span>' : '') +
        '</div>' +
        '<h3 class="entry__title">' + esc(entry.title) + '</h3>' +
        '<p class="entry__excerpt">' + esc(excerpt(entry.content, 110)) + '</p>' +
        '<div class="entry__foot">' +
          '<span class="meta">更新于 ' + esc(formatRelative(entry.updatedAt || entry.createdAt)) + '</span>' +
          tags +
        '</div>' +
      '</div>';
  }

  function emptyHTML(title, text, actionLabel) {
    return '' +
      '<div class="empty">' +
        '<div class="empty__mark" aria-hidden="true">❄</div>' +
        '<p class="empty__title">' + esc(title) + '</p>' +
        '<p class="empty__text">' + esc(text) + '</p>' +
        (actionLabel ? '<button class="btn btn--primary" type="button" data-action="new">' + esc(actionLabel) + '</button>' : '') +
      '</div>';
  }

  /* ---------- 概览 ---------- */
  function overviewHTML() {
    var stats = Store.stats();
    var entries = Store.all().sort(sortByUpdated);
    var recent = entries.slice(0, 5);

    var statCards = [
      { label: '资料总数', value: stats.total, hint: '条已归档资料' },
      { label: '分类', value: stats.categories, hint: '个正在使用的分类' },
      { label: '标签', value: stats.tags, hint: '个可用于检索的标签' },
      { label: '近 7 天更新', value: stats.fresh, hint: '条资料被新增或修改' }
    ].map(function (s) {
      return '<div class="stat">' +
        '<p class="stat__label">' + esc(s.label) + '</p>' +
        '<p class="stat__value">' + esc(s.value) + '</p>' +
        '<p class="stat__hint">' + esc(s.hint) + '</p>' +
      '</div>';
    }).join('');

    var distRows = Store.CATEGORIES.map(function (c) {
      return { name: c.name, count: stats.byCategory[c.id] || 0 };
    }).filter(function (r) { return r.count > 0; })
      .sort(function (a, b) { return b.count - a.count; });

    var maxCount = distRows.reduce(function (m, r) { return Math.max(m, r.count); }, 1);

    var distribution = distRows.length
      ? distRows.map(function (r) {
          return '<div class="dist-row">' +
            '<span class="dist-row__name">' + esc(r.name) + '</span>' +
            '<span class="dist-row__track"><span class="dist-row__fill" style="width:' + Math.round(r.count / maxCount * 100) + '%"></span></span>' +
            '<span class="dist-row__num">' + r.count + '</span>' +
          '</div>';
        }).join('')
      : '<p class="page-sub">还没有分类数据，先添加第一条资料吧。</p>';

    var tagCloud = stats.topTags.length
      ? '<section class="section-head"><h2>常用标签</h2></section>' +
        '<div class="panel" style="padding:16px 18px">' +
          '<div class="chips">' + stats.topTags.map(function (t) {
            return '<button class="chip" type="button" data-action="filter-tag" data-tag="' + esc(t.name) + '">#' + esc(t.name) + ' · ' + t.count + '</button>';
          }).join('') + '</div>' +
        '</div>'
      : '';

    return '' +
      '<section class="page-hero">' +
        '<p class="eyebrow">' + esc(todayLabel()) + '</p>' +
        '<h1 class="page-title">' + greeting() + '，这里是你的冰川资料库</h1>' +
        '<p class="page-sub">把零散的资料、摘录与想法沉淀下来，需要时用关键词一秒找回。所有内容只保存在你自己的浏览器里。</p>' +
      '</section>' +

      '<div class="stats">' + statCards + '</div>' +

      '<div class="quick">' +
        '<button class="quick__item" type="button" data-action="new">' +
          '<span class="quick__title">＋ 新增一条资料</span>' +
          '<span class="quick__desc">标题、分类、标签、正文，一次录入即可长期检索。</span>' +
        '</button>' +
        '<button class="quick__item" type="button" data-action="go-library">' +
          '<span class="quick__title">◇ 浏览资料库</span>' +
          '<span class="quick__desc">按分类、标签或关键词筛选已收录的内容。</span>' +
        '</button>' +
        '<button class="quick__item" type="button" data-action="go-agent">' +
          '<span class="quick__title">✦ 问问冰川</span>' +
          '<span class="quick__desc">本地助手帮你从已有资料里找答案，越喂越准。</span>' +
        '</button>' +
        '<button class="quick__item" type="button" data-action="go-settings">' +
          '<span class="quick__title">❖ 备份与导入</span>' +
          '<span class="quick__desc">导出 JSON 备份，或批量导入 Markdown 笔记。</span>' +
        '</button>' +
      '</div>' +

      '<section class="section-head">' +
        '<h2>最近更新</h2>' +
        (entries.length > 5 ? '<a class="link-more" href="#/library">查看全部 →</a>' : '') +
      '</section>' +
      (recent.length
        ? '<div class="entries" id="recentList">' + recent.map(entryCard).join('') + '</div>'
        : emptyHTML('这里还很空', '添加第一条资料，它会出现在最近更新里。', '新增资料')) +

      '<section class="section-head"><h2>分类分布</h2></section>' +
      '<div class="panel distribution">' + distribution + '</div>' +

      tagCloud;
  }

  /* ---------- 资料库 ---------- */
  function libraryHTML() {
    var all = Store.all();
    var counts = {};
    all.forEach(function (e) { counts[e.category] = (counts[e.category] || 0) + 1; });

    var catChips = '<button class="chip' + (state.category === 'all' ? ' is-active' : '') + '" type="button" data-action="filter-cat" data-cat="all">全部 · ' + all.length + '</button>' +
      Store.CATEGORIES.filter(function (c) { return counts[c.id]; }).map(function (c) {
        return '<button class="chip' + (state.category === c.id ? ' is-active' : '') + '" type="button" data-action="filter-cat" data-cat="' + esc(c.id) + '">' +
          esc(c.name) + ' · ' + counts[c.id] + '</button>';
      }).join('');

    var tagList = Store.stats().topTags;
    var tagChips = tagList.length
      ? '<div class="chips" style="flex-basis:100%">' +
          '<button class="chip' + (state.tag === '' ? ' is-active' : '') + '" type="button" data-action="filter-tag" data-tag="">全部标签</button>' +
          tagList.map(function (t) {
            return '<button class="chip' + (state.tag === t.name ? ' is-active' : '') + '" type="button" data-action="filter-tag" data-tag="' + esc(t.name) + '">#' + esc(t.name) + '</button>';
          }).join('') +
        '</div>'
      : '';

    var sortOptions = [
      { id: 'updated', label: '最近更新' },
      { id: 'created', label: '最近创建' },
      { id: 'title', label: '标题排序' }
    ].map(function (o) {
      return '<option value="' + o.id + '"' + (state.sort === o.id ? ' selected' : '') + '>' + o.label + '</option>';
    }).join('');

    return '' +
      '<section class="page-hero">' +
        '<p class="eyebrow">Library</p>' +
        '<h1 class="page-title">资料库</h1>' +
        '<p class="page-sub">共 ' + all.length + ' 条资料。支持多关键词搜索，空格分隔表示同时满足。</p>' +
      '</section>' +

      '<div class="toolbar">' +
        '<div class="searchbox">' +
          '<span class="searchbox__icon" aria-hidden="true">⌕</span>' +
          '<input id="searchInput" type="search" autocomplete="off" placeholder="搜索标题、正文或标签…" value="' + esc(state.query) + '" aria-label="搜索资料" />' +
          '<span class="searchbox__kbd">/</span>' +
        '</div>' +
        '<div class="toolbar__row">' +
          '<div class="chips">' + catChips + '</div>' +
          '<select class="select" id="sortSelect" aria-label="排序方式">' + sortOptions + '</select>' +
        '</div>' +
        (tagChips ? '<div class="toolbar__row">' + tagChips + '</div>' : '') +
      '</div>' +

      '<div class="result-meta" id="listMeta"></div>' +
      '<div class="entries" id="entryList"></div>';
  }

  function sortByUpdated(a, b) {
    if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
    return new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
  }

  function filtered() {
    var keywords = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var list = Store.all().filter(function (e) {
      if (state.category !== 'all' && e.category !== state.category) return false;
      if (state.tag && (e.tags || []).indexOf(state.tag) === -1) return false;
      if (!keywords.length) return true;
      var haystack = [e.title, e.content, (e.tags || []).join(' '), Store.categoryName(e.category), e.source]
        .join(' ').toLowerCase();
      return keywords.every(function (k) { return haystack.indexOf(k) > -1; });
    });

    if (state.sort === 'title') {
      list.sort(function (a, b) { return a.title.localeCompare(b.title, 'zh-CN'); });
    } else if (state.sort === 'created') {
      list.sort(function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); });
    } else {
      list.sort(sortByUpdated);
    }
    return list;
  }

  function renderList() {
    var listEl = $('#entryList');
    var metaEl = $('#listMeta');
    if (!listEl || !metaEl) return;

    var list = filtered();
    var conditions = [];
    if (state.category !== 'all') conditions.push(Store.categoryName(state.category));
    if (state.tag) conditions.push('#' + state.tag);
    if (state.query.trim()) conditions.push('“' + state.query.trim() + '”');

    metaEl.textContent = conditions.length
      ? '筛选条件：' + conditions.join(' · ') + ' —— 命中 ' + list.length + ' 条'
      : '共 ' + list.length + ' 条资料';

    if (!list.length) {
      listEl.innerHTML = emptyHTML(
        conditions.length ? '没有匹配的资料' : '资料库还是空的',
        conditions.length ? '试试更短的关键词，或点「全部」清除筛选条件。' : '把第一条资料放进来，之后就能随时检索。',
        conditions.length ? '' : '新增资料'
      );
      return;
    }
    listEl.innerHTML = list.map(entryCard).join('');
  }

  /** 概览页只替换「最近更新」列表，不重绘整页 */
  function refreshRecent() {
    var recent = $('#recentList');
    if (!recent) return;
    recent.innerHTML = Store.all().sort(sortByUpdated).slice(0, 5).map(entryCard).join('');
  }

  /* ---------- 设置 ---------- */
  function settingsHTML() {
    var theme = Store.getTheme();
    var size = 0;
    try { size = new Blob([Store.exportJSON()]).size; } catch (err) { size = Store.exportJSON().length; }

    var net = agent() ? agent().settings() : null;
    var netCard = '';
    var personaCard = '';
    var syncCfg = window.GlacierSync ? window.GlacierSync.config() : null;
    var syncCard = '';

    if (syncCfg) {
      syncCard =
        '<div class="setting-card">' +
          '<h3>云同步（Supabase）</h3>' +
          '<p>把资料与冰川记忆存进你自己的 Supabase，手机和电脑看到同一份。' +
            '每台设备首次填一次配置；「配置串」可把三样设置打包，在另一台设备粘贴即完成配置。' +
            '同步密钥同时也是云端空间的钥匙：换了密钥就等于换一间空房间，本机会把现有资料重新上传一份。</p>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>启用云同步</strong><em>每 30 秒检查一次，失败不影响本地使用</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="syncEnabled"' + (syncCfg.enabled ? ' checked' : '') + ' />' +
          '</label>' +
          '<div class="field" style="margin-top:14px">' +
            '<span class="field__label">Project URL</span>' +
            '<input type="url" data-sync="url" placeholder="https://xxxx.supabase.co" value="' + esc(syncCfg.url) + '" />' +
          '</div>' +
          '<div class="field">' +
            '<span class="field__label">公开密钥（sb_publishable_…）</span>' +
            '<input type="text" data-sync="key" placeholder="sb_publishable_..." value="' + esc(syncCfg.key) + '" />' +
          '</div>' +
          '<div class="field">' +
            '<span class="field__label">同步密钥</span>' +
            '<input type="text" data-sync="secret" placeholder="点「生成密钥」，两端必须一致" value="' + esc(syncCfg.secret) + '" />' +
          '</div>' +
          '<div class="setting-card__actions">' +
            '<button class="btn btn--sm" type="button" data-action="sync-now">立即同步</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="sync-secret">生成密钥</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="sync-copy">复制配置串</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="sync-paste">粘贴配置串</button>' +
          '</div>' +
          '<p class="field__hint" id="syncStatus" style="margin-top:10px">' + esc(syncStatusText(syncCfg)) + '</p>' +
        '</div>';
    }

    if (net) {
      var catChips = (window.GlacierWeb ? window.GlacierWeb.CATEGORIES : []).map(function (c) {
        var on = net.briefCategories.indexOf(c.id) > -1;
        return '<button class="chip' + (on ? ' is-active' : '') + '" type="button" data-action="toggle-cat" data-cat="' + esc(c.id) + '">' + esc(c.name) + '</button>';
      }).join('');

      netCard =
        '<div class="setting-card">' +
          '<h3>冰川的联网能力</h3>' +
          '<p>开启后，冰川可在你提问时或定期从公开资讯源了解近期信息。联网获得的内容按 <strong>0.5</strong> 系数计入成长值，并且必须由你确认才会进入记忆。</p>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>提问时联网补充</strong><em>本地资料答不上来时，去公开资讯源查一下</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="allowWeb"' + (net.allowWeb ? ' checked' : '') + ' />' +
          '</label>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>定期了解近期信息</strong><em>开启后每 6 小时最多自动获取一次</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="autoBrief"' + (net.autoBrief ? ' checked' : '') + ' />' +
          '</label>' +
          '<div class="suggest" style="margin-top:12px">' +
            '<span class="suggest__label">关注类别：</span>' + catChips +
          '</div>' +
          '<div class="setting-card__actions" style="margin-top:12px">' +
            '<button class="btn btn--sm" type="button" data-action="brief-now">现在了解一次</button>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="go-agent">查看待确认</button>' +
          '</div>' +
          '<p class="field__hint" style="margin-top:10px">数据来源：60s 公开资讯 API（每日简报 + 微博热搜）。查询时只会把问题关键词发给该服务，不上传你的资料；该服务可能限流，失败时会提示。</p>' +
        '</div>';

      personaCard =
        '<div class="setting-card">' +
          '<h3>冰川的性格</h3>' +
          '<p>冰川把自己当作这座资料库的管家，而你是主人：保管与检索归它，判断归你。开启下面这项后，当你有明确判断、且资料里找得到依据时，它会提一个相反视角帮你检验；没依据时不会硬凑。</p>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>辩证反问</strong><em>有依据才反问；随时说「别反驳」即可让它收敛</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="dialectic"' + (net.dialectic !== false ? ' checked' : '') + ' />' +
          '</label>' +
        '</div>';
    }

    return '' +
      '<section class="page-hero">' +
        '<p class="eyebrow">Settings</p>' +
        '<h1 class="page-title">设置与数据</h1>' +
        '<p class="page-sub">管理外观与本地数据。资料保存在当前浏览器，清理浏览器数据会一并清除，请定期导出备份。</p>' +
      '</section>' +

      '<div class="settings-grid">' +
        '<div class="setting-card">' +
          '<h3>外观主题</h3>' +
          '<p>深色冰川适合夜间阅读，浅色冰川在强光下更清晰。</p>' +
          '<div class="seg" role="group" aria-label="主题选择">' +
            '<button class="seg__btn' + (theme === 'dark' ? ' is-active' : '') + '" type="button" data-action="theme" data-theme="dark">深色冰川</button>' +
            '<button class="seg__btn' + (theme === 'light' ? ' is-active' : '') + '" type="button" data-action="theme" data-theme="light">浅色冰川</button>' +
          '</div>' +
        '</div>' +

        syncCard +
        netCard +
        personaCard +

        '<div class="setting-card">' +
          '<h3>对话记忆</h3>' +
          '<p>冰川会保留本机最近 40 条对话；说「记住……」或自然说出「我叫…／我习惯…」这类自述，会自动沉淀成教学卡片。每台设备各存一份，手机与电脑之间不互通。</p>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>从对话中沉淀记忆</strong><em>关掉后只留对话记录，不再自动收卡片</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="chatMemory"' + (net && net.chatMemory !== false ? ' checked' : '') + ' />' +
          '</label>' +
          '<label class="switch-row">' +
            '<span class="switch-row__text"><strong>语音输入</strong><em>' +
              (voiceCtor() ? '在输入框旁显示麦克风，说话即提问（需麦克风权限）' : '当前浏览器不支持语音，开关不生效') +
            '</em></span>' +
            '<input class="switch" type="checkbox" data-toggle="voiceInput"' + (net && net.voiceInput !== false ? ' checked' : '') + ' />' +
          '</label>' +
          '<div class="setting-card__actions" style="margin-top:12px">' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="clear-chat">清空对话记录</button>' +
            '<span class="fb-note">当前 ' + state.chat.length + ' 条</span>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>导出备份</h3>' +
          '<p>把全部资料导出为 JSON 文件，当前约 ' + Math.max(1, Math.round(size / 1024)) + ' KB。可用于跨设备迁移或存档。</p>' +
          '<div class="setting-card__actions">' +
            '<button class="btn btn--primary" type="button" data-action="export">导出 JSON</button>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>导入备份</h3>' +
          '<p>选择之前导出的 JSON 文件，资料会按 id 合并：相同的更新，新的追加。</p>' +
          '<div class="setting-card__actions">' +
            '<button class="btn" type="button" data-action="import-json">选择 JSON 文件</button>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>批量导入笔记</h3>' +
          '<p>支持 .md / .markdown / .txt。文件名或首行 # 标题会成为资料标题，正文里的 #标签 会被识别。</p>' +
          '<div class="setting-card__actions">' +
            '<button class="btn" type="button" data-action="import-text">选择文本文件</button>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>清空全部资料</h3>' +
          '<p>删除本地保存的所有资料，操作不可撤销。建议先导出备份。</p>' +
          '<div class="setting-card__actions">' +
            '<button class="btn btn--danger" type="button" data-action="clear-all">清空资料库</button>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>冰川助手</h3>' +
          '<p>助手的教学卡片、点赞反馈与成长记录单独保存在本地。重置只清空这些学习成果，不会动你的资料。</p>' +
          '<div class="setting-card__actions">' +
            '<button class="btn btn--danger" type="button" data-action="reset-agent">重置助手</button>' +
          '</div>' +
        '</div>' +

        '<div class="setting-card">' +
          '<h3>关于与源码</h3>' +
          '<p>纯静态站点，无需构建与后端，可自由修改后重新部署。当前页面版本 <code>20261231a</code>——电脑和手机显示同一个版本号，才说明两端都已经是新代码。</p>' +
          '<ul class="about-list">' +
            '<li><code>index.html</code> 页面骨架与导航</li>' +
            '<li><code>assets/css/style.css</code> 冰川配色与响应式样式（改 :root 变量即可换色）</li>' +
            '<li><code>assets/js/store.js</code> 数据读写与导入导出（可替换为接口请求）</li>' +
            '<li><code>assets/js/agent.js</code> 冰川助手的检索、建议与学习逻辑（可替换为大模型接口）</li>' +
            '<li><code>assets/js/web.js</code> 联网适配器（公开资讯源抓取与分类，可换成自己的接口）</li>' +
            '<li><code>assets/js/app.js</code> 视图渲染与交互逻辑</li>' +
          '</ul>' +
        '</div>' +
      '</div>';
  }

  /* ---------- 冰川助手 ---------- */
  function agent() { return window.GlacierAgent; }

  function ensureGreeting() {
    if (state.chat.length || !agent()) return;
    var g = agent().greeting();
    state.chat.push({ role: 'agent', text: g.text, followups: g.followups || [], entries: [], tokens: [] });
    saveChatLog();
  }

  /* 对话记录存在本机，刷新或下次打开还在（每台设备各自一份） */
  var CHAT_KEY = 'glacier-vault:chat:v1';

  function loadChatLog() {
    try {
      var raw = localStorage.getItem(CHAT_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(function (m) { return m && !m.typing; }).slice(-40) : [];
    } catch (err) {
      return [];
    }
  }

  function saveChatLog() {
    try {
      var now = Date.now();
      var keep = state.chat.filter(function (m) { return m && !m.typing; }).slice(-40).map(function (m) {
        if (!m.at) m.at = now;
        return m;
      });
      localStorage.setItem(CHAT_KEY, JSON.stringify(keep));
    } catch (err) { /* 隐私模式写入失败，忽略 */ }
  }

  function miniHTML(entry) {
    return '<button class="mini" type="button" data-action="open" data-id="' + esc(entry.id) + '">' +
      '<span class="mini__title">' + esc(entry.title) + '</span>' +
      '<span class="mini__text">' + esc(excerpt(entry.content, 80)) + '</span>' +
    '</button>';
  }

  function ageLabel(g) {
    var days = g.ageDays || 0;
    if (days < 365) return days + ' 天';
    var years = Math.floor(days / 365);
    var rest = days % 365;
    return years + ' 岁' + (rest ? ' ' + rest + ' 天' : '');
  }

  function agentPanelHTML() {
    var g = agent().stats();
    var hint = g.nextXp === null
      ? '已达到最高等级，继续喂数据我会保持敏锐'
      : '距离下一等级还需 ' + Math.max(0, g.nextXp - g.xp) + ' 成长值';

    var stats = [
      { label: '已学资料', value: g.entries },
      { label: '教学卡片', value: g.memories },
      { label: '词汇量', value: g.vocab },
      { label: '回答命中率', value: g.accuracy === null ? '—' : g.accuracy + '%' }
    ].map(function (s) {
      return '<div class="agent-stat"><span>' + esc(s.label) + '</span><strong>' + esc(s.value) + '</strong></div>';
    }).join('');

    return '<div class="agent-panel">' +
      '<div class="agent-avatar">' +
        '<img src="' + esc(g.avatar) + '" alt="冰川 Lv.' + g.levelIndex + ' 形象" />' +
      '</div>' +
      '<div class="agent-meta">' +
        '<div class="agent-name"><strong>冰川</strong>' +
          '<span class="agent-level">Lv.' + g.levelIndex + ' · ' + esc(g.levelName) + '</span>' +
        '</div>' +
        '<p class="agent-meta-line">创建于 ' + esc(formatDate(g.createdAt)) + '　·　岁数 ' + esc(ageLabel(g)) + '</p>' +
        '<p class="agent-desc">成长值 ' + g.xp + '　|　' + esc(hint) + '</p>' +
        '<div class="progress"><span class="progress__fill" style="width:' + Math.round(g.progress * 100) + '%"></span></div>' +
      '</div>' +
      '<div class="agent-stats">' + stats + '</div>' +
    '</div>';
  }

  function stageGalleryHTML(g) {
    var levels = agent().levels();
    var cards = levels.map(function (lv, i) {
      var n = i + 1;
      var current = n === g.levelIndex;
      var locked = n > g.levelIndex;
      return '<div class="stage' + (current ? ' is-current' : '') + (locked ? ' is-locked' : '') + '">' +
        '<img src="assets/img/icecore-' + n + '.svg" alt="Lv.' + n + ' ' + esc(lv.name) + '" loading="lazy" />' +
        '<span class="stage__lv">Lv.' + n + '</span>' +
        '<span class="stage__name">' + esc(lv.name) + '</span>' +
        '<span class="stage__lock">' + (locked ? lv.min + ' 成长值解锁' : (current ? '当前形象' : '已解锁')) + '</span>' +
      '</div>';
    }).join('');

    return '<div class="subpanel">' +
      '<div class="subpanel__head"><h2>形象图鉴</h2><span>随等级蜕变，共 ' + levels.length + ' 个阶段</span></div>' +
      '<div class="stage-gallery">' + cards + '</div>' +
    '</div>';
  }

  /* ---------- 联网：候选确认 ---------- */
  /** 每条联网信息都要能点开一个地址；没有原文链接时给出搜索页，并如实标注 */
  function sourceLink(url, title) {
    var href = String(url || '').trim();
    var isSearch = false;
    if (!href) {
      var q = String(title || '').trim().slice(0, 40);
      if (!q) return '';
      href = 'https://www.baidu.com/s?wd=' + encodeURIComponent(q);
      isSearch = true;
    }
    return '<a class="intel-link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' +
      (isSearch ? '搜索相关报道' : '原文链接') + '</a>';
  }

  function candidateHTML(item) {
    var name = (window.GlacierWeb ? window.GlacierWeb.categoryName(item.category) : '近期信息');
    var actions = item.status === 'accepted'
      ? '<span class="fb-note">已收录</span>'
      : item.status === 'dropped'
        ? '<span class="fb-note">已忽略</span>'
        : '<button class="btn btn--sm btn--primary" type="button" data-action="accept-intel" data-id="' + esc(item.id) + '">记住</button>' +
          '<button class="btn btn--sm btn--ghost" type="button" data-action="drop-intel" data-id="' + esc(item.id) + '">忽略</button>';

    return '<div class="intel-item">' +
      '<div class="intel-item__body">' +
        '<div class="intel-item__title">' + esc(item.title) + '</div>' +
        '<div class="intel-item__meta">' + esc(name) + ' · ' + esc(item.provider || '公开资讯') +
          ' · ' + esc(formatRelative(item.at)) + '</div>' +
        '<div class="intel-item__link">' + sourceLink(item.url, item.title) + '</div>' +
      '</div>' +
      '<div class="intel-item__actions">' + actions + '</div>' +
    '</div>';
  }

  function intelHTML() {
    var settings = agent().settings();
    var pending = agent().pending();
    var body;

    if (state.intel.loading) {
      body = '<p class="page-sub">正在从公开资讯源获取…</p>';
    } else if (state.intel.error) {
      body = '<p class="page-sub">' + esc(state.intel.error) + '</p>';
    } else if (!pending.length) {
      body = '<p class="page-sub">暂无待确认的信息。' +
        (settings.autoBrief ? '开启期间每 6 小时会自动获取一次。' : '可在「设置与数据」开启定期了解。') + '</p>';
    } else {
      body = '<div class="intel-list">' + pending.map(candidateHTML).join('') + '</div>';
    }

    return '<div class="subpanel" id="intelPanel">' +
      '<div class="subpanel__head"><h2>近期情报</h2>' +
        '<span>待确认 ' + pending.length + ' 条 · 收录后按 0.5 权重计入成长</span></div>' +
      body +
      '<div class="subpanel__actions">' +
        '<button class="btn btn--sm" type="button" data-action="brief-now">现在了解一次</button>' +
        (pending.length ? '<button class="btn btn--sm btn--ghost" type="button" data-action="intel-ignore-all">一键忽略 ' + pending.length + ' 条</button>' : '') +
        '<button class="btn btn--sm btn--ghost" type="button" data-action="go-settings">联网设置</button>' +
      '</div>' +
    '</div>';
  }

  function refreshIntel() {
    var panel = $('#intelPanel');
    if (!panel || !agent()) return;
    panel.outerHTML = intelHTML();
  }

  function loadBrief(force) {
    var Web = window.GlacierWeb;
    if (!Web || !agent() || state.intel.loading) return;

    var settings = agent().settings();
    if (!force) {
      var last = settings.lastBriefAt ? new Date(settings.lastBriefAt).getTime() : 0;
      if (!settings.autoBrief || Date.now() - last < 6 * 3600 * 1000) return;
    }

    state.intel = { loading: true, error: '' };
    refreshIntel();

    Web.brief(settings.briefCategories).then(function (items) {
      var added = agent().addPending(items);
      agent().setSetting('lastBriefAt', new Date().toISOString());
      state.intel = { loading: false, error: items.length ? '' : '资讯源暂时没有返回内容，稍后再试。' };
      refreshIntel();
      if (added.length) toast('新收到 ' + added.length + ' 条信息，等你确认');
    }, function () {
      state.intel = { loading: false, error: '联网失败：公开资讯源不可达或被限流，请稍后再试。' };
      refreshIntel();
    });
  }

  /* ---------- 联网记忆 ---------- */
  function webMemoryHTML() {
    var list = (agent().webMemories && agent().webMemories()) || [];
    var shown = state.webAll ? list : list.slice(0, 3);
    var body;

    if (!list.length) {
      body = '<p class="page-sub">还没有从联网确认的资料。在「近期情报」里点「记住」，就会出现在这里。</p>';
    } else {
      body = '<div class="intel-list">' + shown.map(function (m) {
        var w = m.web || {};
        return '<div class="intel-item intel-item--click" data-action="open-web" data-id="' + esc(m.id) + '">' +
          '<div class="intel-item__body">' +
            '<div class="intel-item__title">' + esc(m.topic) + '</div>' +
            '<div class="intel-item__meta">' + esc(w.provider || '公开资讯') +
              ' · 收录于 ' + esc(formatRelative(m.createdAt)) + '</div>' +
            '<div class="intel-item__link">' + sourceLink(w.url, m.topic) + '</div>' +
          '</div>' +
          '<div class="intel-item__actions"><span class="tag">查看原文</span></div>' +
        '</div>';
      }).join('') + '</div>';

      if (list.length > 3) {
        body += '<div class="subpanel__actions">' +
          '<button class="btn btn--sm btn--ghost" type="button" data-action="web-toggle">' +
            (state.webAll ? '收起，只看最近 3 条' : '展开全部 ' + list.length + ' 条') +
          '</button></div>';
      }
    }

    return '<div class="subpanel" id="webMemoryPanel">' +
      '<div class="subpanel__head"><h2>已确认的联网记忆</h2><span>' + list.length + ' 条 · 权重 0.5</span></div>' +
      body +
    '</div>';
  }

  /** 展开 / 收起只替换这一块，不重绘整页 */
  function refreshWebMemory() {
    var panel = $('#webMemoryPanel');
    if (!panel || !agent()) return;
    panel.outerHTML = webMemoryHTML();
  }

  function openWebDetail(id) {
    var list = (agent().webMemories && agent().webMemories()) || [];
    var m = list.filter(function (x) { return x.id === id; })[0];
    if (!m) return;

    var w = m.web || {};
    var inner =
      '<div class="modal__head">' +
        '<div>' +
          '<h2 class="modal__title">' + esc(m.topic) + '</h2>' +
          '<p class="modal__sub">' + esc(w.provider || '公开资讯') + ' · 收录于 ' + esc(formatDate(m.createdAt)) + '</p>' +
        '</div>' +
        '<button class="modal__close" type="button" data-action="close-modal" aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal__body">' +
        '<div class="detail__content">' + esc(w.summary || m.answer) + '</div>' +
        '<dl class="web-meta">' +
          '<dt>网站地址</dt><dd>' +
            (w.url
              ? '<a href="' + esc(w.url) + '" target="_blank" rel="noopener noreferrer">' + esc(w.url) + '</a>'
              : sourceLink('', m.topic) + '（该条目未提供原文，仅能搜索相关报道）') +
          '</dd>' +
          '<dt>资讯来源</dt><dd>' + esc(w.provider || '公开资讯') + '</dd>' +
          '<dt>抓取时间</dt><dd>' + esc(w.fetchedAt ? formatDate(w.fetchedAt) : '未记录') + '</dd>' +
          (w.publishedAt ? '<dt>发布时间</dt><dd>' + esc(w.publishedAt) + '</dd>' : '') +
          '<dt>成长贡献</dt><dd>0.5（联网收录）</dd>' +
        '</dl>' +
      '</div>' +
      '<div class="modal__foot">' +
        '<span class="spacer"></span>' +
        '<button class="btn btn--ghost" type="button" data-action="close-modal">关闭</button>' +
      '</div>';

    openModal(modalShell({ label: m.topic, inner: inner }));
  }

  function agentHTML() {
    if (!agent()) return emptyHTML('助手没有加载', '请检查 assets/js/agent.js 是否存在。', '');

    var g = agent().stats();
    var memories = agent().memories();
    var journal = agent().log();

    var memoryHTML = memories.length
      ? '<div class="memory-list">' + memories.slice(0, 8).map(function (m) {
          return '<div class="memory">' +
            '<div class="memory__body">' +
              '<div class="memory__topic">' + esc(m.topic) +
                (m.source === 'web' ? ' <span class="tag">联网 · 权重 0.5</span>' : '') +
              '</div>' +
              '<div class="memory__text">' + esc(m.answer) + '</div>' +
            '</div>' +
            '<button class="btn btn--sm btn--ghost" type="button" data-action="forget" data-id="' + esc(m.id) + '">删除</button>' +
          '</div>';
        }).join('') + '</div>'
      : '<p class="page-sub" style="margin-top:14px">还没有教学卡片。把你脑子里的经验写下来喂给它。</p>';

    var journalHTML = journal.length
      ? '<div class="journal">' + journal.map(function (j) {
          return '<div class="journal__row"><time>' + esc(formatRelative(j.at)) + '</time><span>' + esc(j.text) + '</span></div>';
        }).join('') + '</div>'
      : '<p class="page-sub">还没有学习记录。</p>';

    var quick = ['最近更新了什么', '有哪些标签', '我的资料有多少条', '你能做什么？'];

    return '' +
      '<section class="page-hero">' +
        '<p class="eyebrow">Agent</p>' +
        '<h1 class="page-title">冰川 · 会成长的本地助手</h1>' +
        '<p class="page-sub">它从你的资料、你教它的卡片、还有你的点赞里学习。不联网、不外传，你喂多少，它就懂多少。</p>' +
      '</section>' +

      agentPanelHTML() +
      stageGalleryHTML(g) +

      '<div class="chat">' +
        '<div class="chat__log" id="chatLog" aria-live="polite"></div>' +
        '<div class="chat__quick">' + quick.map(function (t) {
          return '<button class="followup" type="button" data-action="prompt" data-text="' + esc(t) + '">' + esc(t) + '</button>';
        }).join('') + '</div>' +
        '<form class="chat__composer" id="chatForm">' +
          '<input id="chatInput" type="text" autocomplete="off" placeholder="问我：我的资料里关于…的内容" aria-label="向冰川提问" />' +
          voiceButtonHTML() +
          '<button class="btn btn--primary" type="submit">发送</button>' +
        '</form>' +
      '</div>' +

      intelHTML() +

      webMemoryHTML() +

      '<div class="subpanel">' +
        '<div class="subpanel__head"><h2>教我新知识</h2>' +
          '<span>本地 ' + g.localMemories + ' 张 · 联网 ' + g.webMemories + ' 张</span></div>' +
        '<form class="teach-grid" id="teachForm">' +
          '<input id="teachTopic" type="text" maxlength="60" autocomplete="off" placeholder="主题，例如：周报写法" aria-label="教学主题" />' +
          '<textarea id="teachAnswer" placeholder="要点，例如：先写结论，再写数据支撑，最后写下一步动作。" aria-label="教学要点"></textarea>' +
          '<button class="btn btn--primary" type="submit">教给它</button>' +
        '</form>' +
        memoryHTML +
      '</div>' +

      '<div class="subpanel">' +
        '<div class="subpanel__head"><h2>成长日志</h2><span>最近 8 条</span></div>' +
        journalHTML +
      '</div>';
  }

  function messageHTML(msg, index) {
    if (msg.role === 'user') {
      return '<div class="msg msg--user">' +
        '<div class="msg__avatar" aria-hidden="true">我</div>' +
        '<div class="msg__body"><div class="msg__bubble">' + esc(msg.text) + '</div></div>' +
      '</div>';
    }

    var bubble = msg.typing
      ? '<span class="typing" aria-label="正在思考"><i></i><i></i><i></i></span>'
      : esc(msg.text);

    var entries = (msg.entries || []).length
      ? '<div class="msg__entries">' + msg.entries.map(miniHTML).join('') + '</div>'
      : '';

    var candidates = (msg.candidates || []).length
      ? '<div class="msg__entries">' + msg.candidates.map(candidateHTML).join('') + '</div>'
      : '';

    var counter = msg.counter
      ? '<div class="msg__aside msg__aside--counter"><span class="msg__label">反方视角</span>' + esc(msg.counter) + '</div>'
      : '';

    var guide = msg.guide
      ? '<div class="msg__aside msg__aside--guide"><span class="msg__label">管家提示</span>' + esc(msg.guide) + '</div>'
      : '';

    var noted = msg.note
      ? '<div class="msg__aside msg__aside--guide"><span class="msg__label">已记住</span>' + esc(msg.note) + '</div>'
      : '';

    var followups = (msg.followups || []).length
      ? '<div class="msg__followups">' + msg.followups.map(function (t) {
          return '<button class="followup" type="button" data-action="prompt" data-text="' + esc(t) + '">' + esc(t) + '</button>';
        }).join('') + '</div>'
      : '';

    var feedback = (!msg.typing && (msg.tokens || []).length)
      ? '<div class="msg__fb">' + (msg.feedback
          ? '<span class="fb-note">' + (msg.feedback === 'up' ? '已记住：这类回答是对的' : '已记住：下次换个思路') + '</span>'
          : '<button class="fb-btn" type="button" data-action="fb" data-index="' + index + '" data-dir="up">👍 有用</button>' +
            '<button class="fb-btn" type="button" data-action="fb" data-index="' + index + '" data-dir="down">👎 不准</button>') +
        '</div>'
      : '';

    var badge = '';

    return '<div class="msg">' +
      '<div class="msg__avatar" aria-hidden="true">❄</div>' +
      '<div class="msg__body">' +
        '<div class="msg__bubble">' + bubble + '</div>' + badge + entries + candidates + counter + guide + noted + followups + feedback +
      '</div>' +
    '</div>';
  }

  function renderChat(toBottom) {
    var log = $('#chatLog');
    if (!log) return;
    var previousTop = log.scrollTop;
    log.innerHTML = state.chat.map(messageHTML).join('');
    log.scrollTop = toBottom ? log.scrollHeight : previousTop;
    saveChatLog();
  }

  function refreshAgentPanel() {
    var panel = $('.agent-panel');
    if (!panel || !agent()) return;
    panel.outerHTML = agentPanelHTML();
  }

  function markCandidate(id, status) {
    state.chat.forEach(function (msg) {
      (msg.candidates || []).forEach(function (item) {
        if (item.id === id) item.status = status;
      });
    });
  }

  /* 本地答不上来时，按设置决定是否联网补充；结果先入「待确认」 */
  function maybeWebSupplement(question) {
    var Web = window.GlacierWeb;
    if (!Web || !agent() || !agent().settings().allowWeb) return;

    Web.search(question).then(function (items) {
      if (!items.length) return;
      var added = agent().addPending(items);
      if (!added.length) return;

      state.chat.push({
        role: 'agent',
        text: '我联网查到 ' + added.length + ' 条近期信息，可能对这个问题有帮助。要让我记住吗？确认后按 0.5 权重计入成长。',
        entries: [],
        followups: [],
        tokens: [],
        candidates: added
      });
      renderChat(true);
      refreshIntel();
    }, function () {
      /* 联网失败就不打扰，保留原来的回答 */
    });
  }

  /* ---------- 语音输入（用浏览器自带识别，可选） ---------- */
  var MIC_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>';

  var recognition = null;

  function voiceCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function voiceButtonHTML() {
    if (!voiceCtor() || !agent() || agent().settings().voiceInput === false) return '';
    var on = state.voice.listening;
    return '<button class="mic' + (on ? ' is-listening' : '') + '" type="button" data-action="voice" aria-label="语音输入" title="语音输入">' +
      MIC_SVG + '<span>' + (on ? '听…' : '语音') + '</span></button>';
  }

  function stopVoice() {
    if (recognition) {
      try { recognition.stop(); } catch (err) { /* 已经结束 */ }
    }
    state.voice.listening = false;
    var btn = $('.mic');
    if (btn) {
      btn.classList.remove('is-listening');
      btn.innerHTML = MIC_SVG + '<span>语音</span>';
    }
  }

  function startVoice() {
    var Ctor = voiceCtor();
    if (!Ctor) { toast('当前浏览器不支持语音输入'); return; }
    if (state.voice.listening) { stopVoice(); return; }

    var rec = new Ctor();
    recognition = rec;
    rec.lang = 'zh-CN';
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    function reset() {
      state.voice.listening = false;
      var btn = $('.mic');
      if (btn) {
        btn.classList.remove('is-listening');
        btn.innerHTML = MIC_SVG + '<span>语音</span>';
      }
    }

    rec.onstart = function () {
      state.voice.listening = true;
      var btn = $('.mic');
      if (btn) {
        btn.classList.add('is-listening');
        btn.innerHTML = MIC_SVG + '<span>听…</span>';
      }
    };
    rec.onend = reset;
    rec.onerror = function (event) {
      reset();
      var map = {
        'not-allowed': '麦克风权限被拒绝，请在地址栏允许后重试',
        'service-not-allowed': '浏览器未允许使用语音服务',
        'audio-capture': '没有找到麦克风',
        'network': '语音识别服务不可达（国内网络常见），可换浏览器或改用键盘',
        'no-speech': '没听清，再说一次'
      };
      toast(map[event.error] || ('语音输入失败：' + event.error));
    };
    rec.onresult = function (event) {
      var text = '';
      for (var i = 0; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
      }
      text = text.trim();
      if (!text) return;
      var input = $('#chatInput');
      if (input) input.value = text;
      reset();
      submitChat(text);
    };

    try {
      rec.start();
    } catch (err) {
      reset();
      toast('无法启动语音：' + err.message);
    }
  }

  function submitChat(text) {
    var Agent = agent();
    if (!Agent) return;
    if (state.voice.listening) stopVoice();
    var input = $('#chatInput');
    var question = String(text == null ? (input ? input.value : '') : text).trim();
    if (!question) return;
    if (input) input.value = '';

    var typing = { role: 'agent', typing: true };
    state.chat.push({ role: 'user', text: question }, typing);
    renderChat(true);

    setTimeout(function () {
      var answer = Agent.ask(question);
      var noted = Agent.rememberFromChat(question);
      var message = {
        role: 'agent',
        text: answer.text,
        entries: answer.entries || [],
        followups: answer.followups || [],
        tokens: answer.tokens || [],
        counter: answer.counter || null,
        guide: answer.guide || null,
        note: noted ? noted.topic : null,
        feedback: null
      };

      function place(msg) {
        var at = state.chat.indexOf(typing);
        if (at > -1) state.chat[at] = msg;
        else state.chat.push(msg);
        renderChat(true);
        refreshAgentPanel();
      }

      function focusInput() {
        var box = $('#chatInput');
        if (box) box.focus();
      }

      place(message);
      if (answer.kind === 'none') maybeWebSupplement(question);
      focusInput();
    }, 400);
  }

  /* 编辑时根据已学内容给出标签 / 分类建议 */
  function updateSuggestions() {
    var box = $('#tagSuggest');
    if (!box || !agent()) return;
    var title = ($('#fTitle') || {}).value || '';
    var content = ($('#fContent') || {}).value || '';
    var text = title + ' ' + content;
    if (text.trim().length < 4) { box.innerHTML = ''; return; }

    var suggestedTags = agent().suggestTags(text, 4);
    var suggestedCat = agent().suggestCategory(text);
    var currentCat = ($('#fCategory') || {}).value;
    var picked = (($('#fTags') || {}).value || '').toLowerCase();

    var parts = [];
    if (suggestedCat && suggestedCat.id !== currentCat) {
      parts.push('<button class="suggest__chip" type="button" data-action="apply-cat" data-cat="' + esc(suggestedCat.id) + '">分类改为「' + esc(suggestedCat.name) + '」</button>');
    }
    suggestedTags.forEach(function (t) {
      if (picked.indexOf(t.tag.toLowerCase()) > -1) return;
      parts.push('<button class="suggest__chip" type="button" data-action="apply-tag" data-tag="' + esc(t.tag) + '">#' + esc(t.tag) + '</button>');
    });
    parts = parts.slice(0, 4);

    box.innerHTML = parts.length ? '<span class="suggest__label">冰川建议：</span>' + parts.join('') : '';
  }

  /* ---------- 弹层基础 ---------- */
  function openModal(inner) {
    lastFocused = document.activeElement;
    els.modalRoot.innerHTML = '<div class="modal">' +
      '<div class="modal__scrim" data-action="close-modal"></div>' +
      inner +
    '</div>';
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    els.modalRoot.innerHTML = '';
    document.body.style.overflow = '';
    if (lastFocused && lastFocused.focus) lastFocused.focus();
  }

  function modalShell(opts) {
    return '<div class="modal__panel" role="dialog" aria-modal="true" aria-label="' + esc(opts.label) + '">' + opts.inner + '</div>';
  }

  /* ---------- 编辑弹层 ---------- */
  function openEditor(id) {
    var entry = id ? Store.get(id) : null;
    if (id && !entry) { toast('该资料已被删除'); return; }

    var options = Store.CATEGORIES.map(function (c) {
      var selected = entry ? entry.category === c.id : c.id === 'tech';
      return '<option value="' + c.id + '"' + (selected ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');

    var inner =
      '<form id="entryForm" data-id="' + (entry ? esc(entry.id) : '') + '">' +
        '<div class="modal__head">' +
          '<div>' +
            '<h2 class="modal__title">' + (entry ? '编辑资料' : '新增资料') + '</h2>' +
            '<p class="modal__sub">' + (entry ? '最后更新于 ' + esc(formatRelative(entry.updatedAt)) : '标题尽量写成一句完整的话，方便日后检索') + '</p>' +
          '</div>' +
          '<button class="modal__close" type="button" data-action="close-modal" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="modal__body">' +
          '<div class="field">' +
            '<label class="field__label" for="fTitle">标题</label>' +
            '<input id="fTitle" name="title" type="text" maxlength="200" placeholder="例如：CSS 容器查询的适用场景" value="' + esc(entry ? entry.title : '') + '" autocomplete="off" />' +
          '</div>' +
          '<div class="field-row">' +
            '<div class="field">' +
              '<label class="field__label" for="fCategory">分类</label>' +
              '<select id="fCategory" name="category">' + options + '</select>' +
            '</div>' +
            '<div class="field">' +
              '<label class="field__label" for="fTags">标签</label>' +
              '<input id="fTags" name="tags" type="text" placeholder="用逗号或空格分隔" value="' + esc(entry ? (entry.tags || []).join(', ') : '') + '" autocomplete="off" />' +
            '</div>' +
          '</div>' +
          '<div class="suggest" id="tagSuggest"></div>' +
          '<div class="field">' +
            '<label class="field__label" for="fContent">正文</label>' +
            '<textarea id="fContent" name="content" placeholder="资料原文、摘录、自己的理解…">' + esc(entry ? entry.content : '') + '</textarea>' +
            '<span class="field__hint">纯文本保存，换行会被保留。</span>' +
          '</div>' +
          '<div class="field" style="margin-bottom:0">' +
            '<label class="field__label" for="fSource">来源链接（选填）</label>' +
            '<input id="fSource" name="source" type="url" placeholder="https://" value="' + esc(entry ? entry.source : '') + '" autocomplete="off" />' +
          '</div>' +
        '</div>' +
        '<div class="modal__foot">' +
          '<button class="btn btn--ghost" type="button" data-action="close-modal">取消</button>' +
          '<span class="spacer"></span>' +
          '<button class="btn btn--primary" type="submit">' + (entry ? '保存修改' : '保存资料') + '</button>' +
        '</div>' +
      '</form>';

    openModal(modalShell({ label: entry ? '编辑资料' : '新增资料', inner: inner }));
    var titleInput = $('#fTitle');
    if (titleInput) {
      titleInput.focus();
      try { titleInput.setSelectionRange(titleInput.value.length, titleInput.value.length); } catch (err) {}
    }
    updateSuggestions();
  }

  /* ---------- 详情弹层 ---------- */
  function openDetail(id) {
    var entry = Store.get(id);
    if (!entry) { toast('该资料已被删除'); return; }

    var tags = (entry.tags || []).map(function (t) { return '<span class="tag">#' + esc(t) + '</span>'; }).join('');
    var source = entry.source
      ? '<a class="detail__source" href="' + esc(entry.source) + '" target="_blank" rel="noopener noreferrer">' + esc(entry.source) + '</a>'
      : '';

    var related = agent() ? agent().related(entry.id, 3) : [];
    var relatedHTML = related.length
      ? '<div class="detail__related"><h4>冰川找到的相关资料</h4>' + related.map(miniHTML).join('') + '</div>'
      : '';

    var inner =
      '<div class="modal__head">' +
        '<div>' +
          '<h2 class="modal__title">' + esc(entry.title) + '</h2>' +
          '<p class="modal__sub">创建于 ' + esc(formatDate(entry.createdAt)) + ' · 更新于 ' + esc(formatRelative(entry.updatedAt)) + '</p>' +
        '</div>' +
        '<button class="modal__close" type="button" data-action="close-modal" aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="modal__body">' +
        '<div class="detail__meta">' +
          '<span class="badge">' + esc(Store.categoryName(entry.category)) + '</span>' +
          (entry.pinned ? '<span class="pin-badge">★ 置顶</span>' : '') +
          tags +
        '</div>' +
        '<div class="detail__content">' + (entry.content ? esc(entry.content) : '（这条资料还没有正文）') + '</div>' +
        source +
        relatedHTML +
      '</div>' +
      '<div class="modal__foot">' +
        '<button class="btn btn--sm" type="button" data-action="pin" data-id="' + esc(entry.id) + '">' + (entry.pinned ? '取消置顶' : '置顶') + '</button>' +
        '<button class="btn btn--sm" type="button" data-action="copy" data-id="' + esc(entry.id) + '">复制正文</button>' +
        '<span class="spacer"></span>' +
        '<button class="btn btn--sm btn--danger" type="button" data-action="delete" data-id="' + esc(entry.id) + '">删除</button>' +
        '<button class="btn btn--sm btn--primary" type="button" data-action="edit" data-id="' + esc(entry.id) + '">编辑</button>' +
      '</div>';

    openModal(modalShell({ label: entry.title, inner: inner }));
  }

  /* ---------- 文件相关 ---------- */
  function pickFile(accept, multiple, onPicked) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = !!multiple;
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.remove();
      if (files.length) onPicked(files);
    });
    input.click();
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsText(file, 'utf-8');
    });
  }

  /* ---------- 云同步 ---------- */
  function syncStatusText(cfg) {
    if (!cfg) return '';
    if (!cfg.enabled) return '未启用。填好三项后打开上面的开关。';
    if (!cfg.secret) return '还差同步密钥：点「生成密钥」，再用配置串同步到另一台设备。';
    if (cfg.lastError) return '上次失败：' + cfg.lastError;

    var text = cfg.lastAt
      ? '上次同步 ' + formatRelative(cfg.lastAt) + '：' + (cfg.lastResult || '完成')
      : '已配置，等待首次同步…';

    // 诊断数字：两端对不上时，看这两个数就知道卡在哪一步
    if (cfg.diag && typeof cfg.diag.remoteCount === 'number') {
      text += ' · 云端 ' + cfg.diag.remoteCount + ' 条 / 本机 ' + cfg.diag.localCount + ' 条';
      if (cfg.diag.remoteAt) text += '（云端更新于 ' + formatRelative(cfg.diag.remoteAt) + '）';
    }
    return text;
  }

  var syncTimer = null;

  function runSync(manual) {
    if (!window.GlacierSync || !window.GlacierSync.ready()) {
      if (manual) toast('先把 URL、公开密钥、同步密钥填完整');
      return Promise.resolve(null);
    }
    return window.GlacierSync.sync().then(function (result) {
      if (manual) {
        toast(result.skipped ? '正在同步，请稍等' : (result.pulled ? '已从云端合并 ' + result.pulled + ' 条' : '已是最新'));
      }

      // 状态文字就地更新，不整页重绘，避免每 30 秒闪一次
      var statusEl = $('#syncStatus');
      if (statusEl) statusEl.textContent = syncStatusText(window.GlacierSync.config());

      if (result && result.changed) {
        var active = document.activeElement;
        var typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
        // 设置页只更新状态文字，不同步重绘（否则刚按下开关就跳页）
        if (!typing && state.route !== 'settings') render();
      }
      return result;
    }, function (err) {
      if (manual) toast('同步失败：' + err.message);
      var failed = $('#syncStatus');
      if (failed) failed.textContent = syncStatusText(window.GlacierSync.config());
      return null;
    });
  }

  function startSync() {
    if (!window.GlacierSync) return;
    runSync(false);
    if (syncTimer) clearInterval(syncTimer);
    syncTimer = setInterval(function () { runSync(false); }, 30000);

    // 手机端切到后台时定时器会被系统暂停，回到页面立刻补一次
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) runSync(false);
    });
    window.addEventListener('focus', function () { runSync(false); });
  }

  function exportJSON() {
    var payload;
    try { payload = JSON.parse(Store.exportJSON()); } catch (err) { payload = { entries: [] }; }
    if (agent()) payload.agent = agent().exportMemories();

    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    a.href = url;
    a.download = 'glacier-vault-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast('已导出备份文件');
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('正文已复制'); }, fallback);
    } else {
      fallback();
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('正文已复制'); }
      catch (err) { toast('复制失败，请手动选择文本'); }
      ta.remove();
    }
  }

  /* ---------- 事件 ---------- */
  function bind() {
    els.themeBtn.addEventListener('click', toggleTheme);
    els.newEntryBtn.addEventListener('click', function () { openEditor(null); });

    window.addEventListener('glacier:chat-synced', function () {
      state.chat = loadChatLog();
      if (state.route === 'agent') renderChat(true);
    });

    document.addEventListener('click', function (event) {
      if (!event.target || !event.target.closest) return;
      if (event.target.closest('a')) return;
      var el = event.target.closest('[data-action]');
      if (!el) return;
      var action = el.getAttribute('data-action');
      var id = el.getAttribute('data-id');

      switch (action) {
        case 'new':
          openEditor(null);
          break;
        case 'open':
          openDetail(id);
          break;
        case 'edit':
          closeModal();
          openEditor(id);
          break;
        case 'pin':
          Store.togglePin(id);
          openDetail(id);
          // 只刷新列表，弹窗背后的页面保持原位，不整页重绘
          renderList();
          refreshRecent();
          break;
        case 'copy': {
          var entry = Store.get(id);
          if (entry) copyText(entry.title + '\n\n' + entry.content);
          break;
        }
        case 'delete':
          if (el.getAttribute('data-confirmed') === '1') {
            Store.remove(id);
            if (window.GlacierSync) window.GlacierSync.markDeleted(id);
            closeModal();
            render();
            toast('已删除该资料');
          } else {
            el.setAttribute('data-confirmed', '1');
            el.textContent = '确认删除？';
            setTimeout(function () {
              if (el.isConnected) {
                el.removeAttribute('data-confirmed');
                el.textContent = '删除';
              }
            }, 3000);
          }
          break;
        case 'prompt':
          submitChat(el.getAttribute('data-text') || '');
          break;
        case 'fb': {
          var msg = state.chat[Number(el.getAttribute('data-index'))];
          if (msg && agent()) {
            agent().feedback(msg.tokens, el.getAttribute('data-dir'));
            msg.feedback = el.getAttribute('data-dir');
            renderChat(false);
            refreshAgentPanel();
            toast('已记录，我会记住这种方式');
          }
          break;
        }
        case 'forget':
          if (agent()) {
            var forgetting = agent().memories().filter(function (m) { return m.id === id; })[0];
            agent().forget(id);
            if (forgetting && window.GlacierSync) window.GlacierSync.markDeletedMemory(forgetting.topic);
            render();
            toast('已删除这张教学卡片');
          }
          break;
        case 'apply-tag': {
          var tagsInput = $('#fTags');
          var newTag = el.getAttribute('data-tag');
          if (tagsInput && newTag) {
            var current = tagsInput.value.split(/[,，、\s]+/).filter(Boolean);
            if (current.indexOf(newTag) === -1) current.push(newTag);
            tagsInput.value = current.join(', ');
          }
          updateSuggestions();
          break;
        }
        case 'apply-cat': {
          var catSelect = $('#fCategory');
          if (catSelect) catSelect.value = el.getAttribute('data-cat');
          updateSuggestions();
          break;
        }
        case 'reset-agent':
          if (el.getAttribute('data-confirmed') === '1') {
            if (agent()) agent().reset();
            state.chat = [];
            render();
            toast('助手已重置，资料保持完整');
          } else {
            el.setAttribute('data-confirmed', '1');
            el.textContent = '再次点击确认重置';
            setTimeout(function () {
              if (el.isConnected) {
                el.removeAttribute('data-confirmed');
                el.textContent = '重置助手';
              }
            }, 4000);
          }
          break;
        case 'brief-now':
          if (!agent()) break;
          if (state.route !== 'agent') {
            location.hash = '#/agent';
            setTimeout(function () { loadBrief(true); }, 120);
          } else {
            loadBrief(true);
          }
          break;
        case 'toggle-cat': {
          if (!agent()) break;
          var catId = el.getAttribute('data-cat');
          var chosen = agent().settings().briefCategories.slice();
          var pos = chosen.indexOf(catId);
          if (pos > -1) {
            if (chosen.length === 1) { toast('至少保留一个类别'); break; }
            chosen.splice(pos, 1);
          } else {
            chosen.push(catId);
          }
          agent().setSetting('briefCategories', chosen);
          el.classList.toggle('is-active');
          break;
        }
        case 'accept-intel': {
          if (!agent()) break;
          var accepted = agent().acceptPending(id);
          markCandidate(id, 'accepted');
          refreshIntel();
          renderChat(false);
          refreshAgentPanel();
          toast(accepted ? '已收录，联网知识按 0.5 权重计入成长' : '这条候选已失效');
          break;
        }
        case 'drop-intel':
          if (agent()) {
            agent().dropPending(id);
            markCandidate(id, 'dropped');
            refreshIntel();
            renderChat(false);
          }
          break;
        case 'intel-ignore-all': {
          if (!agent()) break;
          var ignoring = agent().pending();
          if (!ignoring.length) { toast('暂时没有待确认的信息'); break; }
          ignoring.forEach(function (p) { markCandidate(p.id, 'dropped'); });
          var ignoredCount = agent().dropAllPending();
          refreshIntel();
          renderChat(false);
          toast('已忽略 ' + ignoredCount + ' 条待确认信息');
          break;
        }
        case 'voice':
          startVoice();
          break;
        case 'sync-now':
          runSync(true);
          break;
        case 'sync-secret':
          if (!window.GlacierSync) break;
          window.GlacierSync.save({ secret: window.GlacierSync.randomSecret() });
          render();
          toast('已生成同步密钥，记得复制配置串到另一台设备');
          break;
        case 'sync-copy':
          if (!window.GlacierSync) break;
          if (!window.GlacierSync.config().secret) { toast('先生成同步密钥'); break; }
          copyText(window.GlacierSync.exportConfig());
          toast('配置串已复制，去另一台设备点「粘贴配置串」');
          break;
        case 'sync-paste': {
          if (!window.GlacierSync) break;
          var cfgText = window.prompt('粘贴配置串：');
          if (!cfgText) break;
          try {
            window.GlacierSync.importConfig(cfgText);
            render();
            toast('配置已导入，正在同步');
            runSync(true);
          } catch (err) {
            toast(err.message);
          }
          break;
        }
        case 'clear-chat':
          state.chat = [];
          saveChatLog();
          ensureGreeting();
          renderChat(true);
          render();
          toast('对话记录已清空');
          break;
        case 'open-web':
          openWebDetail(id);
          break;
        case 'web-toggle':
          state.webAll = !state.webAll;
          refreshWebMemory();
          break;
        case 'close-modal':
          closeModal();
          break;
        case 'filter-cat':
          state.category = el.getAttribute('data-cat') || 'all';
          // 只切换选中态并刷新列表，保留当前滚动位置
          $$('[data-action="filter-cat"]').forEach(function (btn) {
            btn.classList.toggle('is-active', (btn.getAttribute('data-cat') || 'all') === state.category);
          });
          renderList();
          break;
        case 'filter-tag': {
          var tag = el.getAttribute('data-tag') || '';
          if (state.route !== 'library') {
            state.route = 'library';
            state.tag = tag;
            state.category = 'all';
            if (location.hash !== '#/library') location.hash = '#/library';
            else render();
            break;
          }
          state.tag = tag;
          state.category = 'all';
          $$('[data-action="filter-tag"]').forEach(function (btn) {
            btn.classList.toggle('is-active', (btn.getAttribute('data-tag') || '') === state.tag);
          });
          $$('[data-action="filter-cat"]').forEach(function (btn) {
            btn.classList.toggle('is-active', (btn.getAttribute('data-cat') || 'all') === 'all');
          });
          renderList();
          break;
        }
        case 'go-library':
          location.hash = '#/library';
          break;
        case 'go-agent':
          location.hash = '#/agent';
          break;
        case 'go-settings':
          location.hash = '#/settings';
          break;
        case 'theme':
          Store.setTheme(el.getAttribute('data-theme'));
          applyTheme(Store.getTheme());
          syncThemeSeg();
          break;
        case 'export':
          exportJSON();
          break;
        case 'import-json':
          pickFile('.json,application/json', false, function (files) {
            readFile(files[0]).then(function (text) {
              try {
                var added = Store.importJSON(text);
                var parsed = JSON.parse(text);
                var learned = 0;
                if (parsed && parsed.agent && agent()) learned = agent().importMemories(parsed.agent);
                state.chat = [];
                render();
                toast(added || learned
                  ? '已导入 ' + added + ' 条资料' + (learned ? '、' + learned + ' 张教学卡片' : '')
                  : '没有新增内容（可能已是最新备份）');
              } catch (err) {
                toast('导入失败：文件格式不正确');
              }
            });
          });
          break;
        case 'import-text':
          pickFile('.md,.markdown,.txt,text/plain', true, function (files) {
            Promise.all(files.map(readFile)).then(function (texts) {
              var count = 0;
              files.forEach(function (file, i) {
                if (texts[i].trim()) {
                  Store.importTextFile(file.name, texts[i]);
                  count += 1;
                }
              });
              render();
              toast(count ? '已导入 ' + count + ' 个文件' : '文件内容为空');
            });
          });
          break;
        case 'clear-all':
          if (el.getAttribute('data-confirmed') === '1') {
            Store.clearAll();
            state.chat = [];
            render();
            toast('资料库已清空');
          } else {
            el.setAttribute('data-confirmed', '1');
            el.textContent = '再次点击确认清空';
            setTimeout(function () {
              if (el.isConnected) {
                el.removeAttribute('data-confirmed');
                el.textContent = '清空资料库';
              }
            }, 4000);
          }
          break;
      }
    });

    document.addEventListener('input', function (event) {
      if (event.target.id === 'searchInput') {
        state.query = event.target.value;
        renderList();
      }
      if (event.target.id === 'fTitle' || event.target.id === 'fContent') {
        clearTimeout(suggestTimer);
        suggestTimer = setTimeout(updateSuggestions, 320);
      }
    });

    document.addEventListener('change', function (event) {
      if (event.target.id === 'sortSelect') {
        state.sort = event.target.value;
        renderList();
      }

      var attr = event.target.getAttribute ? event.target : null;

      var syncField = attr ? attr.getAttribute('data-sync') : null;
      if (syncField && window.GlacierSync) {
        var sp = {};
        sp[syncField] = String(event.target.value || '').trim();
        window.GlacierSync.save(sp);
        toast('已保存');
        return;
      }

      var toggle = attr ? attr.getAttribute('data-toggle') : null;
      if (!toggle) return;

      // 开关只写入设置和自身状态，不重绘整页，避免一按就整页刷新
      if (toggle === 'syncEnabled') {
        if (window.GlacierSync) {
          window.GlacierSync.save({ enabled: !!event.target.checked });
          var cfgNow = window.GlacierSync.config();
          var syncTip = $('#syncStatus');
          if (syncTip) syncTip.textContent = syncStatusText(cfgNow);
          if (event.target.checked) runSync(true);
        }
        return;
      }

      if (agent()) {
        agent().setSetting(toggle, !!event.target.checked);
        if (toggle === 'autoBrief' && event.target.checked) loadBrief(true);
        toast(event.target.checked ? '已开启' : '已关闭');
      }
    });

    document.addEventListener('submit', function (event) {
      var form = event.target;

      if (form.id === 'chatForm') {
        event.preventDefault();
        submitChat();
        return;
      }

      if (form.id === 'teachForm') {
        event.preventDefault();
        var Agent = agent();
        if (!Agent) return;
        var topicInput = $('#teachTopic');
        var answerInput = $('#teachAnswer');
        var topic = topicInput ? topicInput.value.trim() : '';
        var knowledge = answerInput ? answerInput.value.trim() : '';
        if (!topic || !knowledge) {
          toast('主题和要点都要填一下');
          if (topicInput && !topic) topicInput.focus();
          else if (answerInput) answerInput.focus();
          return;
        }
        Agent.teach(topic, knowledge);
        render();
        toast('记住了，下次问「' + topic.slice(0, 12) + '」我会优先讲这条');
      }

      if (form.id !== 'entryForm') return;
      event.preventDefault();
      var data = new FormData(form);
      var title = String(data.get('title') || '').trim();
      if (!title) {
        toast('请先填写标题');
        var input = $('#fTitle');
        if (input) input.focus();
        return;
      }
      var payload = {
        title: title,
        category: data.get('category'),
        tags: data.get('tags'),
        content: data.get('content'),
        source: data.get('source')
      };
      var id = form.getAttribute('data-id');
      if (id) {
        Store.update(id, payload);
        closeModal();
        render();
        toast('修改已保存');
      } else {
        Store.add(payload);
        closeModal();
        render();
        toast('资料已保存');
      }
    });

    document.addEventListener('keydown', function (event) {
      var isTyping = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');

      // 让 role="button" 的资料卡片支持回车 / 空格打开
      var card = event.target && event.target.closest ? event.target.closest('[data-action][role="button"]') : null;
      if (card && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        card.click();
        return;
      }

      if (event.key === 'Escape' && els.modalRoot.innerHTML) {
        closeModal();
        return;
      }
      if ((event.key === '/' && !isTyping) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')) {
        event.preventDefault();
        if (state.route !== 'library') {
          location.hash = '#/library';
          setTimeout(function () {
            var input = $('#searchInput');
            if (input) input.focus();
          }, 60);
        } else {
          var box = $('#searchInput');
          if (box) box.focus();
        }
      }
    });

    window.addEventListener('hashchange', syncRoute);
  }

  function init() {
    els.view = $('#view');
    els.modalRoot = $('#modalRoot');
    els.toastRoot = $('#toastRoot');
    els.themeBtn = $('#themeBtn');
    els.newEntryBtn = $('#newEntryBtn');
    els.topbarTitle = $('#topbarTitle');

    applyTheme(Store.getTheme());
    bind();
    syncRoute();
    startSync();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
