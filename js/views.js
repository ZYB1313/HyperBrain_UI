// All screens. Each view returns { title, html, mount(el) }.
import { state, project, saveFile, rawText, setField, section, linksIn, loadFullBody, clearCache } from './store.js';
import { renderMarkdown, esc, plain } from './md.js';
import { heatmap, swimlanes, bars, agentColor, agentName, projectColor } from './charts.js';
import { forceGraph } from './graph.js';
import { gh, getConfig, saveConfig, getToken, setToken, forgetToken, tokenRemembered, rate } from './github.js';

// ---------- helpers ----------
const KIND = { project: '项目', session: '会话', doc: '文档', decision: '决策', bug: '问题', transcript: '对话原文', prompt: '提示词', inbox: '收件箱' };
const STATUS = { active: '进行中', paused: '暂停', done: '已完成', idea: '想法', archived: '已归档' };
const fileHref = (p) => '#/file/' + encodeURI(p);
const kindOf = (it) => (it.kind === 'doc' && KIND[it.subtype] ? it.subtype : it.kind);
const fmtDate = (d) => (d ? String(d).replace('T', ' ').slice(0, 16) : '');
const today = () => new Date().toISOString().slice(0, 10);
const nowStamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}${p(d.getMinutes())}`, iso: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` }; };
const slugify = (s) => String(s).trim().replace(/[\\/:*?"<>|#%{}^~\[\]`]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'untitled';

export function toast(msg, kind = 'ok') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 7000 : 3000);
}

function agentChip(a) { return `<span class="chip agent" style="--c:${agentColor(a)}"><i></i>${esc(agentName(a))}</span>`; }
function statusPill(s) { return `<span class="pill st-${esc(s)}">${esc(STATUS[s] || s)}</span>`; }
function tagChips(tags) { return tags.map((t) => `<a class="chip tag" href="#/search?q=${encodeURIComponent('#' + t)}">#${esc(t)}</a>`).join(''); }

function row(it, { showProject = true } = {}) {
  const k = kindOf(it);
  return `<a class="row" href="${fileHref(it.path)}">
    <span class="dot" style="background:${agentColor(it.agent || 'other')}"></span>
    <span class="row-main"><span class="row-title">${esc(it.title)}</span>
      <span class="row-sub">${esc(plain(it.kind === 'transcript' ? it.body.replace(/^###\s+(我|AI)\b[^\n]*$/gm, '').replace(/<\/?(details|summary)[^>]*>/g, ' ') : it.body, 110))}</span></span>
    <span class="row-meta"><span class="kind k-${k}">${KIND[k] || k}</span>
      ${showProject && it.project ? `<span>${esc(projName(it.project))}</span>` : ''}
      ${it.agent ? `<span>${esc(agentName(it.agent))}</span>` : ''}
      <span>${esc(fmtDate(it.date))}</span></span></a>`;
}
function projName(slug) { const p = project(slug); return p ? p.name : slug; }

function empty(msg, action = '') { return `<div class="empty"><div class="empty-orb"></div><p>${msg}</p>${action}</div>`; }

function projectCard(p) {
  const next = section(p.body, '下一步').split('\n').filter((l) => l.trim().replace(/^[-*]\s*/, '')).slice(0, 2);
  return `<a class="card project-card" href="#/project/${encodeURIComponent(p.slug)}" style="--pc:${projectColor(p.slug)}">
    <div class="pc-head"><span class="pc-name">${esc(p.name)}</span>${statusPill(p.status)}</div>
    <p class="pc-desc">${esc(plain(p.body.replace(/^#.*$/m, '').split(/^##/m)[0], 90)) || '<span class="muted">还没有项目说明</span>'}</p>
    ${next.length ? `<div class="pc-next"><span>下一步</span>${next.map((l) => `<div>${esc(plain(l.replace(/^[-*]\s*/, ''), 60))}</div>`).join('')}</div>` : ''}
    <div class="pc-foot"><span class="agents">${p.agents.map(agentChip).join('')}</span>
      <span class="muted">${p.activityCount} 次会话 · ${esc(fmtDate(p.lastActivity).slice(0, 10) || '无记录')}</span></div></a>`;
}

const needData = () => (!state.model ? { title: '', html: empty('还没有连接数据。', '<a class="btn primary" href="#/settings">去连接</a> <a class="btn" href="#/guide">看使用指南</a>') } : null);

// ---------- welcome ----------
export function welcome() {
  return {
    title: '欢迎',
    html: `<section class="hero">
      <div class="hero-glow"></div>
      <h1>HyperBrain <span>第二大脑</span></h1>
      <p class="lead">把你和 Claude、Codex、Antigravity 一起做过的每个项目、每次对话、每个决定，都放在一个地方看清楚。</p>
      <form id="connect" class="connect card">
        <label>粘贴你的 GitHub 令牌（fine-grained token）</label>
        <input id="tok" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…" required>
        <label class="check"><input id="remember" type="checkbox" checked> 在这台电脑上记住（借来的电脑请取消勾选）</label>
        <div class="actions"><button class="btn primary" type="submit">连接我的第二大脑</button>
          <button class="btn" type="button" id="demo">先看示例数据</button></div>
        <p class="muted small">令牌只保存在这个浏览器里，只会发送给 api.github.com。不知道怎么建令牌？看 <a href="#/guide">使用指南</a>。</p>
      </form></section>`,
    mount(el, app) {
      el.querySelector('#connect').addEventListener('submit', (e) => {
        e.preventDefault();
        setToken(el.querySelector('#tok').value, el.querySelector('#remember').checked);
        localStorage.removeItem('hb.demo');
        app.reload();
      });
      el.querySelector('#demo').addEventListener('click', () => { localStorage.setItem('hb.demo', '1'); app.reload(); });
    },
  };
}

// ---------- dashboard ----------
export function dashboard() {
  const n = needData(); if (n) return n;
  const { items, projects, agents } = state.model;
  const sessions = items.filter((i) => i.kind === 'session');
  const transcripts = items.filter((i) => i.kind === 'transcript');
  const docs = items.filter((i) => i.kind === 'doc');
  const month = today().slice(0, 7);
  const activity = items.filter((i) => i.kind === 'session' || i.kind === 'transcript');
  const tokens = sessions.reduce((a, s) => a + (+s.meta.tokens || 0), 0);
  const cost = sessions.reduce((a, s) => a + (+s.meta.cost_usd || 0), 0);
  const active = projects.filter((p) => p.status === 'active');
  const agentRows = agents.map((a) => ({ label: agentName(a), value: activity.filter((i) => (i.agent || 'other') === a).length, color: agentColor(a) })).filter((r) => r.value || ['claude', 'codex', 'antigravity'].includes(r.label.toLowerCase()));
  const recent = items.filter((i) => ['session', 'doc', 'transcript'].includes(i.kind)).slice(0, 10);
  const tiles = [
    ['项目', projects.length, `${active.length} 个进行中`],
    ['会话记录', sessions.length, `本月 ${sessions.filter((s) => s.date.startsWith(month)).length} 条`],
    ['文档与决策', docs.length, `${docs.filter((d) => d.subtype === 'decision').length} 条决策`],
    ['对话原文', transcripts.length, '完整的你说 / AI 答'],
    ['Token', tokens ? tokens.toLocaleString() : '—', cost ? `约 $${cost.toFixed(2)}` : '会话里填写后统计'],
  ];
  return {
    title: '仪表盘',
    html: `<div class="page-head"><h1>仪表盘</h1><p class="muted">数据更新于 ${esc(fmtDate(state.indexGenerated) || '刚刚')}</p></div>
      <div class="tiles">${tiles.map(([k, v, s]) => `<div class="tile card"><span class="tile-k">${k}</span><span class="tile-v">${esc(v)}</span><span class="tile-s">${esc(s)}</span></div>`).join('')}</div>
      <div class="grid-2">
        <section class="card"><h2>活跃度 <span class="muted small">最近一年，每格一天</span></h2>${heatmap(activity)}</section>
        <section class="card"><h2>智能体分工</h2>${bars(agentRows)}
          <form id="quick" class="quick"><input id="quick-text" placeholder="随手记一条，存进收件箱…" autocomplete="off"><button class="btn primary">记下</button></form></section>
      </div>
      <section><div class="section-head"><h2>进行中的项目</h2><a href="#/projects">全部项目 →</a></div>
        <div class="cards">${active.map(projectCard).join('') || empty('还没有进行中的项目。', '<a class="btn primary" href="#/new?type=project">新建项目</a>')}</div></section>
      <section class="card"><div class="section-head"><h2>最近动态</h2><a href="#/timeline">时间线 →</a></div>
        <div class="rows">${recent.map((i) => row(i)).join('') || empty('还没有记录。智能体完成工作后会自动写在这里。')}</div></section>`,
    mount(el, app) {
      el.querySelector('#quick').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = el.querySelector('#quick-text');
        const text = input.value.trim();
        if (!text) return;
        try {
          let raw = state.files.has('inbox.md') ? await rawText('inbox.md') : '---\ntype: inbox\ntitle: 收件箱\n---\n# 收件箱\n';
          raw = raw.replace(/\s*$/, '\n') + `- ${today()} ${text.replace(/\n/g, ' ')}\n`;
          await saveFile('inbox.md', raw, 'web: 收件箱新增一条');
          input.value = '';
          toast(state.mode === 'demo' ? '已记下（示例模式，不会保存到 GitHub）' : '已记到收件箱');
        } catch (err) { toast(err.message, 'err'); }
      });
    },
  };
}

// ---------- projects ----------
export function projects(params) {
  const n = needData(); if (n) return n;
  const filter = params.get('status') || 'all';
  const list = state.model.projects.filter((p) => filter === 'all' || p.status === filter);
  const statuses = ['all', ...new Set(state.model.projects.map((p) => p.status))];
  return {
    title: '项目',
    html: `<div class="page-head"><h1>项目</h1><a class="btn primary" href="#/new?type=project">＋ 新建项目</a></div>
      <div class="filters">${statuses.map((s) => `<a class="chip ${s === filter ? 'on' : ''}" href="#/projects?status=${s}">${s === 'all' ? '全部' : esc(STATUS[s] || s)}</a>`).join('')}</div>
      <div class="cards">${list.map(projectCard).join('') || empty('没有符合条件的项目。')}</div>`,
  };
}

export function projectView(slug) {
  const n = needData(); if (n) return n;
  const p = project(slug);
  if (!p) return { title: '找不到', html: empty(`找不到项目 ${esc(slug)}。`) };
  const all = [...p.sessions, ...p.docs, ...p.transcripts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const months = new Map();
  for (const it of all) { const m = (it.date || '未标日期').slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(it); }
  const body = p.body.replace(/^#\s+.*$/m, '').trim();
  return {
    title: p.name,
    html: `<div class="project-hero card" style="--pc:${projectColor(p.slug)}">
        <div><div class="crumbs"><a href="#/projects">项目</a> / ${esc(p.slug)}</div>
          <h1>${esc(p.name)} ${statusPill(p.status)}</h1>
          <div class="meta-line">${p.meta.started ? `<span>开始于 ${esc(p.meta.started)}</span>` : ''}<span>${p.sessions.length} 次会话</span><span>${p.docs.length} 篇文档</span><span>${p.transcripts.length} 份对话原文</span></div>
          <div class="chips">${p.agents.map(agentChip).join('')}${tagChips(p.tags)}</div>
          <div class="chips">${p.repos.map((r) => `<a class="chip repo" href="https://github.com/${esc(r)}" target="_blank" rel="noopener noreferrer">⎇ ${esc(r)}</a>`).join('')}</div></div>
        <div class="hero-actions">
          ${p.exists ? `<a class="btn" href="#/edit/${encodeURI(p.path)}">编辑项目卡片</a>` : ''}
          <a class="btn primary" href="#/new?type=session&project=${encodeURIComponent(p.slug)}">＋ 会话记录</a>
          <a class="btn" href="#/new?type=doc&project=${encodeURIComponent(p.slug)}">＋ 文档</a></div></div>
      <div class="grid-2 wide-left">
        <section class="card prose">${renderMarkdown(body || '_还没有项目说明。_', p.path)}</section>
        <section class="card"><h2>时间线</h2>
          ${[...months].map(([m, list]) => `<div class="tl-month"><div class="tl-m">${esc(m)}</div>${list.map((it) => `
            <a class="tl-item" href="${fileHref(it.path)}"><span class="tl-bullet" style="background:${agentColor(it.agent || 'other')}"></span>
              <span><span class="kind k-${kindOf(it)}">${KIND[kindOf(it)]}</span> ${esc(it.title)}<br><span class="muted small">${esc(fmtDate(it.date))} · ${esc(agentName(it.agent))}</span></span></a>`).join('')}</div>`).join('') || '<p class="muted">还没有记录。</p>'}
        </section></div>
      ${p.repos.length ? `<section class="card"><div class="section-head"><h2>关联仓库的最近提交</h2><button class="btn" id="load-commits">加载提交记录</button></div><div id="commits" class="rows"></div></section>` : ''}`,
    mount(el) {
      const btn = el.querySelector('#load-commits');
      if (!btn) return;
      btn.addEventListener('click', async () => {
        if (state.mode !== 'live') { toast('示例模式不能读取 GitHub 提交记录', 'err'); return; }
        btn.disabled = true; btn.textContent = '加载中…';
        const box = el.querySelector('#commits');
        let html = '';
        for (const r of p.repos) {
          try {
            const commits = await gh.commits(r, 10);
            html += `<h3>${esc(r)}</h3>` + commits.map((c) => `<a class="row" href="${esc(c.html_url)}" target="_blank" rel="noopener noreferrer"><span class="dot commit"></span>
              <span class="row-main"><span class="row-title">${esc(c.commit.message.split('\n')[0])}</span><span class="row-sub">${esc(c.commit.author?.name || '')}</span></span>
              <span class="row-meta"><span>${esc(c.sha.slice(0, 7))}</span><span>${esc(fmtDate(c.commit.author?.date))}</span></span></a>`).join('');
          } catch (e) { html += `<h3>${esc(r)}</h3><p class="muted">读取失败：${esc(e.message)}。私有仓库需要令牌也授权这个仓库。</p>`; }
        }
        box.innerHTML = html;
        btn.textContent = '刷新'; btn.disabled = false;
      });
    },
  };
}

// ---------- timeline ----------
export function timeline(params) {
  const n = needData(); if (n) return n;
  const range = params.get('range') || '180';
  const proj = params.get('project') || '';
  const from = range === 'all' ? undefined : new Date(Date.now() - +range * 864e5).toISOString();
  let items = state.model.items;
  if (proj) items = items.filter((i) => i.project === proj);
  const visible = items.filter((i) => ['session', 'doc', 'transcript'].includes(i.kind) && (!from || i.date >= from.slice(0, 10)));
  const used = [...new Set(visible.map((i) => i.project).filter(Boolean))];
  const q = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); return '#/timeline?' + p.toString(); };
  return {
    title: '时间线',
    html: `<div class="page-head"><h1>时间线</h1><p class="muted">每一行是一个智能体，每个点是一次会话（圆点）、文档（菱形）或对话原文（小点），颜色代表项目。</p></div>
      <div class="filters">${[['30', '30 天'], ['90', '90 天'], ['180', '半年'], ['365', '一年'], ['all', '全部']].map(([v, l]) => `<a class="chip ${v === range ? 'on' : ''}" href="${q('range', v)}">${l}</a>`).join('')}
        <select id="proj"><option value="">全部项目</option>${state.model.projects.map((p) => `<option value="${esc(p.slug)}" ${p.slug === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <section class="card scroll-x">${swimlanes(visible, state.model.agents, { from })}
        <div class="legend">${used.map((s) => `<span><i style="background:${projectColor(s)}"></i>${esc(projName(s))}</span>`).join('')}</div></section>
      <section class="card"><h2>按时间排列</h2><div class="rows">${visible.slice(0, 200).map((i) => row(i)).join('') || empty('这个时间段没有记录。')}</div></section>`,
    mount(el) { el.querySelector('#proj').addEventListener('change', (e) => { location.hash = q('project', e.target.value); }); },
  };
}

// ---------- graph ----------
export function graphView(params) {
  const n = needData(); if (n) return n;
  const showSessions = params.get('sessions') !== '0';
  const showTags = params.get('tags') !== '0';
  const showTranscripts = params.get('transcripts') === '1';
  const q = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); return '#/graph?' + p.toString(); };
  return {
    title: '知识图谱',
    html: `<div class="page-head"><h1>知识图谱</h1><p class="muted">拖动节点，拖动空白处平移，滚轮缩放，点击节点打开。</p></div>
      <div class="filters">
        <a class="chip ${showSessions ? 'on' : ''}" href="${q('sessions', showSessions ? '0' : '1')}">会话</a>
        <a class="chip ${showTranscripts ? 'on' : ''}" href="${q('transcripts', showTranscripts ? '0' : '1')}">对话原文</a>
        <a class="chip ${showTags ? 'on' : ''}" href="${q('tags', showTags ? '0' : '1')}">标签</a>
        <span class="legend"><span><i class="g-key project"></i>项目</span><span><i class="g-key agent"></i>智能体</span><span><i class="g-key doc"></i>文档</span><span><i class="g-key session"></i>会话</span><span><i class="g-key repo"></i>仓库</span><span><i class="g-key tag"></i>标签</span></span></div>
      <section class="card graph-host" id="graph"></section>`,
    mount(el, app) {
      const nodes = [], edges = [], seen = new Set();
      const add = (n) => { if (!seen.has(n.id)) { seen.add(n.id); nodes.push(n); } };
      for (const a of state.model.agents) add({ id: 'agent:' + a, label: agentName(a), kind: 'agent', color: agentColor(a), r: 13 });
      for (const p of state.model.projects) {
        add({ id: 'file:' + p.path, label: p.name, kind: 'project', color: projectColor(p.slug), r: 16, href: '#/project/' + encodeURIComponent(p.slug) });
        p.agents.forEach((a) => edges.push({ source: 'file:' + p.path, target: 'agent:' + a, kind: 'agent' }));
        p.repos.forEach((r) => { add({ id: 'repo:' + r, label: r.split('/').pop(), title: r, kind: 'repo', color: '#c7cde0', r: 7, href: 'https://github.com/' + r }); edges.push({ source: 'file:' + p.path, target: 'repo:' + r, kind: 'repo' }); });
        if (showTags) p.tags.forEach((t) => { add({ id: 'tag:' + t, label: '#' + t, kind: 'tag', color: '#8b93a8', r: 5 }); edges.push({ source: 'file:' + p.path, target: 'tag:' + t, kind: 'tag' }); });
      }
      for (const it of state.model.items) {
        if (it.kind === 'project' || it.kind === 'inbox') continue;
        if (it.kind === 'session' && !showSessions) continue;
        if (it.kind === 'transcript' && !showTranscripts) continue;
        const r = it.kind === 'doc' ? 8 : it.kind === 'prompt' ? 7 : 5;
        add({ id: 'file:' + it.path, label: it.title, kind: it.kind, color: it.kind === 'doc' ? '#f5c451' : it.kind === 'prompt' ? '#d58cff' : agentColor(it.agent || 'other'), r, href: fileHref(it.path), title: `${KIND[kindOf(it)]}：${it.title}` });
        const pr = project(it.project);
        if (pr) edges.push({ source: 'file:' + it.path, target: 'file:' + pr.path, kind: 'belongs' });
        if (it.agent && it.kind !== 'doc') edges.push({ source: 'file:' + it.path, target: 'agent:' + it.agent, kind: 'by' });
        if (showTags) it.tags.forEach((t) => { add({ id: 'tag:' + t, label: '#' + t, kind: 'tag', color: '#8b93a8', r: 5 }); edges.push({ source: 'file:' + it.path, target: 'tag:' + t, kind: 'tag' }); });
        for (const target of linksIn(it.body, it.path)) edges.push({ source: 'file:' + it.path, target: 'file:' + target, kind: 'link' });
      }
      for (const p of state.model.projects) for (const target of linksIn(p.body, p.path)) edges.push({ source: 'file:' + p.path, target: 'file:' + target, kind: 'link' });
      const g = forceGraph(el.querySelector('#graph'), nodes, edges, {
        onOpen: (n) => { if (n.href.startsWith('http')) window.open(n.href, '_blank', 'noopener'); else location.hash = n.href; },
      });
      app.onLeave(() => g.destroy());
    },
  };
}

// ---------- search ----------
export function search(params) {
  const n = needData(); if (n) return n;
  const q = (params.get('q') || '').trim();
  const kind = params.get('kind') || '';
  let results = [];
  if (q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (const it of state.model.items) {
      if (kind && kindOf(it) !== kind && it.kind !== kind) continue;
      const hay = (it.title + '\n' + it.tags.map((t) => '#' + t).join(' ') + '\n' + it.agent + ' ' + agentName(it.agent) + '\n' + it.project + '\n' + it.body).toLowerCase();
      let score = 0, ok = true;
      for (const t of terms) {
        const c = hay.split(t).length - 1;
        if (!c) { ok = false; break; }
        score += c + (it.title.toLowerCase().includes(t) ? 20 : 0) + (t.startsWith('#') ? 10 : 0);
      }
      if (ok) results.push({ it, score });
    }
    results.sort((a, b) => b.score - a.score || (b.it.date || '').localeCompare(a.it.date || ''));
  }
  const snippet = (it) => {
    const body = plain(it.body, 100000);
    const t = q.toLowerCase().split(/\s+/)[0];
    const i = body.toLowerCase().indexOf(t);
    const s = i < 0 ? body.slice(0, 160) : (i > 60 ? '…' : '') + body.slice(Math.max(0, i - 60), i + 120);
    return esc(s).replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  };
  const kq = (k) => `#/search?q=${encodeURIComponent(q)}${k ? '&kind=' + k : ''}`;
  return {
    title: '搜索',
    html: `<div class="page-head"><h1>搜索</h1></div>
      <form id="sf" class="search-big"><input id="sq" value="${esc(q)}" placeholder="搜索项目、会话、文档、对话原文…（多个词用空格隔开，#标签）" autofocus></form>
      <div class="filters">${['', 'project', 'session', 'doc', 'decision', 'bug', 'transcript', 'prompt'].map((k) => `<a class="chip ${k === kind ? 'on' : ''}" href="${kq(k)}">${k ? KIND[k] : '全部'}</a>`).join('')}</div>
      ${q ? `<p class="muted">找到 ${results.length} 条</p>` : ''}
      <div class="rows card">${results.slice(0, 150).map(({ it }) => `<a class="row" href="${fileHref(it.path)}"><span class="dot" style="background:${agentColor(it.agent || 'other')}"></span>
        <span class="row-main"><span class="row-title">${esc(it.title)}</span><span class="row-sub">${snippet(it)}</span></span>
        <span class="row-meta"><span class="kind k-${kindOf(it)}">${KIND[kindOf(it)]}</span>${it.project ? `<span>${esc(projName(it.project))}</span>` : ''}<span>${esc(fmtDate(it.date))}</span></span></a>`).join('') || (q ? empty('没有找到。换个词试试？') : empty('输入关键词开始搜索。'))}</div>`,
    mount(el) {
      el.querySelector('#sf').addEventListener('submit', (e) => { e.preventDefault(); location.hash = `#/search?q=${encodeURIComponent(el.querySelector('#sq').value)}${kind ? '&kind=' + kind : ''}`; });
      const inp = el.querySelector('#sq'); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
    },
  };
}

// ---------- single file ----------
export function fileView(path) {
  const n = needData(); if (n) return n;
  const it = state.model.byPath.get(path);
  if (!it) return { title: '找不到', html: empty(`找不到文件 ${esc(path)}。`) };
  if (it.kind === 'project') { location.replace('#/project/' + encodeURIComponent(it.project)); return { title: '', html: '' }; }
  const m = it.meta;
  const facts = [
    ['类型', KIND[kindOf(it)] || it.subtype], ['日期', fmtDate(it.date)], ['智能体', it.agent ? agentName(it.agent) : ''], ['模型', m.model],
    ['项目', it.project ? `<a href="#/project/${encodeURIComponent(it.project)}">${esc(projName(it.project))}</a>` : ''], ['时长', m.duration_min ? m.duration_min + ' 分钟' : ''],
    ['Token', m.tokens], ['费用', m.cost_usd ? '$' + m.cost_usd : ''], ['评分', m.rating ? '★'.repeat(+m.rating || 0) : ''], ['轮数', m.turns],
  ].filter(([, v]) => v);
  const cfg = getConfig();
  const ghUrl = `https://github.com/${cfg.owner}/${cfg.repo}/blob/${cfg.branch}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const backlinks = state.model.items.filter((o) => o.path !== path && linksIn(o.body, o.path).includes(path));
  const commits = Array.isArray(m.commits) ? m.commits.filter(Boolean) : [];
  return {
    title: it.title,
    html: `<div class="crumbs">${it.project ? `<a href="#/project/${encodeURIComponent(it.project)}">${esc(projName(it.project))}</a> / ` : ''}${esc(path)}</div>
      <div class="page-head"><h1>${esc(it.title)}</h1><div class="actions">
        ${it.kind !== 'transcript' ? `<a class="btn primary" href="#/edit/${encodeURI(path)}">编辑</a>` : ''}
        ${state.mode === 'live' ? `<a class="btn" href="${esc(ghUrl)}" target="_blank" rel="noopener noreferrer">在 GitHub 查看</a>` : ''}
        <button class="btn" id="copy">复制全文</button></div></div>
      <div class="facts">${facts.map(([k, v]) => `<div><span>${k}</span><b>${k === '项目' ? v : esc(v)}</b></div>`).join('')}</div>
      ${it.tags.length || commits.length ? `<div class="chips">${tagChips(it.tags)}${commits.map((c) => `<span class="chip">⎔ ${esc(c)}</span>`).join('')}</div>` : ''}
      <article class="card prose ${it.kind === 'transcript' ? 'transcript' : ''}" id="body">${renderMarkdown(it.body, path)}</article>
      ${it.truncated ? `<div class="center"><button class="btn primary" id="more">加载完整对话原文</button></div>` : ''}
      ${backlinks.length ? `<section class="card"><h2>引用了这篇的文件</h2><div class="rows">${backlinks.map((b) => row(b)).join('')}</div></section>` : ''}`,
    mount(el) {
      const bodyEl = el.querySelector('#body');
      let fullBody = it.body;
      // Speaker labels in transcripts are "### 我 · time" / "### AI · time"; style only those, not the AI's own headings.
      const markSpeakers = () => {
        if (it.kind !== 'transcript') return;
        for (const h of bodyEl.querySelectorAll('h3')) {
          const t = h.textContent.trim();
          if (/^我(\s·|$)/.test(t)) h.classList.add('spk', 'me');
          else if (/^AI(\s·|$)/.test(t)) h.classList.add('spk', 'ai');
        }
      };
      markSpeakers();
      el.querySelector('#copy').addEventListener('click', async () => { await navigator.clipboard.writeText(fullBody); toast('已复制'); });
      const more = el.querySelector('#more');
      const loadMore = async () => {
        more.disabled = true; more.textContent = '正在加载完整对话…';
        try { fullBody = await loadFullBody(path); bodyEl.innerHTML = renderMarkdown(fullBody, path); markSpeakers(); more.remove(); }
        catch (e) { toast(e.message, 'err'); more.disabled = false; more.textContent = '加载完整对话原文'; }
      };
      if (more) { more.addEventListener('click', loadMore); if (state.mode === 'live') loadMore(); }
      if (it.kind === 'prompt') for (const pre of el.querySelectorAll('pre')) {
        const b = document.createElement('button'); b.className = 'btn small copy-code'; b.textContent = '复制';
        b.onclick = async () => { await navigator.clipboard.writeText(pre.innerText); toast('提示词已复制'); };
        pre.appendChild(b);
      }
    },
  };
}

// ---------- new file ----------
const TEMPLATES = {
  project: ({ slug, title }) => `---\ntype: project\nname: ${title}\nstatus: active\nstarted: ${today()}\nrepos: []\nagents: [claude, codex, antigravity]\ntags: []\nlocal_paths: []\n---\n# ${title}\n\n一句话说明这个项目是做什么的。\n\n## 当前进展\n\n- \n\n## 下一步\n\n- \n\n## 关键背景\n\n`,
  session: ({ title, agent }) => `---\ntype: session\ndate: ${nowStamp().iso}\nagent: ${agent}\nmodel: \ntitle: ${title}\ntags: []\nduration_min: \ntokens: \ncost_usd: \ncommits: []\n---\n## 我的需求\n\n\n\n## AI 做了什么\n\n\n\n## 结果\n\n\n\n## 决定与原因\n\n- \n\n## 问题与解决\n\n- \n\n## 下一步\n\n- \n`,
  doc: ({ title, subtype, agent }) => `---\ntype: ${subtype}\ndate: ${today()}\ntitle: ${title}\nagent: ${agent}\ntags: []\n---\n# ${title}\n\n`,
  prompt: ({ title }) => `---\ntype: prompt\ntitle: ${title}\nrating: 5\nagents: [claude, codex, antigravity]\ntags: []\n---\n## 用途\n\n\n\n## 提示词\n\n\`\`\`\n在这里写提示词\n\`\`\`\n\n## 效果说明\n\n`,
};

export function newFile(params) {
  const n = needData(); if (n) return n;
  const type = params.get('type') || 'session';
  const proj = params.get('project') || (state.model.projects[0] && state.model.projects[0].slug) || '';
  const types = [['session', '会话记录'], ['doc', '文档 / 决策 / 问题'], ['project', '新项目'], ['prompt', '提示词']];
  return {
    title: '新建',
    html: `<div class="page-head"><h1>新建</h1></div>
      <form id="nf" class="card form">
        <div class="seg">${types.map(([v, l]) => `<a class="chip ${v === type ? 'on' : ''}" href="#/new?type=${v}${proj ? '&project=' + encodeURIComponent(proj) : ''}">${l}</a>`).join('')}</div>
        <label>标题<input id="title" required placeholder="${type === 'project' ? '例如：登录系统' : '一句话说清楚这是什么'}"></label>
        ${type === 'project' ? `<label>文件夹名（小写英文和连字符）<input id="slug" required pattern="[a-z0-9][a-z0-9\\-]*" placeholder="例如 login-system"></label>` : ''}
        ${type === 'session' || type === 'doc' ? `<label>项目<select id="project">${state.model.projects.map((p) => `<option value="${esc(p.slug)}" ${p.slug === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        ${type === 'doc' ? `<label>种类<select id="subtype"><option value="doc">普通文档</option><option value="decision">决策记录</option><option value="bug">问题与解决</option></select></label>` : ''}
        ${type === 'session' || type === 'doc' ? `<label>记录者<select id="agent"><option value="me">我自己</option>${state.model.agents.map((a) => `<option value="${esc(a)}">${esc(agentName(a))}</option>`).join('')}</select></label>` : ''}
        <div class="actions"><button class="btn primary">下一步：填写内容</button></div>
      </form>`,
    mount(el) {
      el.querySelector('#nf').addEventListener('submit', (e) => {
        e.preventDefault();
        const v = (id) => (el.querySelector('#' + id) || {}).value || '';
        const title = v('title').trim();
        const s = nowStamp();
        let path, text;
        if (type === 'project') {
          const slug = v('slug').trim();
          if (project(slug)) { toast('这个文件夹名已经有项目在用了', 'err'); return; }
          path = `projects/${slug}/README.md`; text = TEMPLATES.project({ slug, title });
        } else if (type === 'session') {
          path = `projects/${v('project')}/sessions/${s.date}-${s.time}-${v('agent')}-${slugify(title)}.md`; text = TEMPLATES.session({ title, agent: v('agent') });
        } else if (type === 'doc') {
          path = `projects/${v('project')}/docs/${s.date}-${slugify(title)}.md`; text = TEMPLATES.doc({ title, subtype: v('subtype'), agent: v('agent') });
        } else {
          path = `prompts/${slugify(title)}.md`; text = TEMPLATES.prompt({ title });
        }
        if (state.tree.has(path)) { toast('同名文件已经存在，换个标题吧', 'err'); return; }
        sessionStorage.setItem('hb.draft:' + path, text);
        location.hash = '#/edit/' + encodeURI(path) + '?new=1';
      });
    },
  };
}

// ---------- editor ----------
export function editor(path, params) {
  const n = needData(); if (n) return n;
  const isNew = params.get('new') === '1';
  return {
    title: '编辑',
    html: `<div class="crumbs">${esc(path)}</div>
      <div class="page-head"><h1>${isNew ? '新建文件' : '编辑'}</h1><div class="actions">
        <a class="btn" href="${isNew ? '#/' : fileHref(path)}">取消</a><button class="btn primary" id="save" disabled>保存到 GitHub</button></div></div>
      ${state.mode === 'demo' ? '<p class="notice">示例模式：保存只会改动这个页面里的数据，不会写入 GitHub。</p>' : ''}
      <p class="muted small">开头 <code>---</code> 之间是文件头（日期、智能体、标签等），网页靠它整理内容，请保留格式。<code>tags: [a, b]</code> 这样写列表。</p>
      <div class="editor"><textarea id="src" spellcheck="false" placeholder="加载中…"></textarea><div class="card prose" id="preview"></div></div>`,
    async mount(el, app) {
      const src = el.querySelector('#src'), prev = el.querySelector('#preview'), save = el.querySelector('#save');
      const draftKey = 'hb.draft:' + path;
      let original = '';
      try { original = isNew ? sessionStorage.getItem(draftKey) || '' : await rawText(path); }
      catch (e) { toast('读取失败：' + e.message, 'err'); }
      src.value = original;
      const { parse } = await import('./frontmatter.js');
      const update = () => { prev.innerHTML = renderMarkdown(parse(src.value).body, path); save.disabled = !isNew && src.value === original; };
      let t; src.addEventListener('input', () => { clearTimeout(t); t = setTimeout(update, 150); });
      src.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save.click(); } });
      update(); save.disabled = !isNew && true;
      app.guardLeave(() => src.value !== original && !save.dataset.saved);
      save.addEventListener('click', async () => {
        save.disabled = true; save.textContent = '保存中…';
        try {
          await saveFile(path, src.value, `web: ${isNew ? '新建' : '更新'} ${path}`);
          save.dataset.saved = '1';
          sessionStorage.removeItem(draftKey);
          toast(state.mode === 'demo' ? '已保存（示例模式）' : '已保存到 GitHub');
          const slug = path.match(/^projects\/([^/]+)\/README\.md$/);
          location.hash = slug ? '#/project/' + encodeURIComponent(slug[1]) : fileHref(path);
        } catch (e) {
          try { await navigator.clipboard.writeText(src.value); } catch {}
          toast(e.message, 'err');
          save.disabled = false; save.textContent = '保存到 GitHub';
        }
      });
    },
  };
}

// ---------- agents permission grid ----------
export function agentsView() {
  const n = needData(); if (n) return n;
  const { projects, agents, items } = state.model;
  const count = (a) => items.filter((i) => i.agent === a && (i.kind === 'session' || i.kind === 'transcript')).length;
  return {
    title: '智能体权限',
    html: `<div class="page-head"><h1>智能体权限</h1><button class="btn primary" id="save" disabled>保存更改</button></div>
      <p class="muted">勾选表示这个智能体可以读写这个项目。保存后会修改各项目 README 文件头里的 <code>agents</code>，智能体按 AGENTS.md 的规则遵守。这是约定，不是强制的访问控制。</p>
      <div class="agent-cards">${agents.map((a) => `<div class="card agent-card" style="--c:${agentColor(a)}"><span class="agent-dot"></span><b>${esc(agentName(a))}</b><span class="muted">${count(a)} 次记录 · 可访问 ${projects.filter((p) => p.agents.includes(a)).length} 个项目</span></div>`).join('')}</div>
      <section class="card scroll-x"><table class="grid-table"><thead><tr><th>项目</th>${agents.map((a) => `<th><span class="th-agent" style="--c:${agentColor(a)}">${esc(agentName(a))}</span></th>`).join('')}</tr></thead>
        <tbody>${projects.filter((p) => p.exists).map((p) => `<tr><td><a href="#/project/${encodeURIComponent(p.slug)}">${esc(p.name)}</a> ${statusPill(p.status)}</td>
          ${agents.map((a) => `<td><label class="switch"><input type="checkbox" data-p="${esc(p.slug)}" data-a="${esc(a)}" ${p.agents.includes(a) ? 'checked' : ''}><span></span></label></td>`).join('')}</tr>`).join('')}</tbody></table></section>`,
    mount(el) {
      const save = el.querySelector('#save');
      const boxes = [...el.querySelectorAll('input[type=checkbox]')];
      const changed = () => boxes.filter((b) => b.checked !== b.defaultChecked);
      boxes.forEach((b) => b.addEventListener('change', () => { b.closest('td').classList.toggle('dirty', b.checked !== b.defaultChecked); save.disabled = !changed().length; }));
      save.addEventListener('click', async () => {
        const slugs = [...new Set(changed().map((b) => b.dataset.p))];
        save.disabled = true; save.textContent = '保存中…';
        try {
          for (const slug of slugs) {
            const p = project(slug);
            const list = boxes.filter((b) => b.dataset.p === slug && b.checked).map((b) => b.dataset.a);
            const raw = await rawText(p.path);
            await saveFile(p.path, setField(raw, 'agents', list), `web: 更新 ${slug} 的智能体权限`);
          }
          toast(`已保存 ${slugs.length} 个项目的权限${state.mode === 'demo' ? '（示例模式）' : ''}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) { toast(e.message, 'err'); save.disabled = false; save.textContent = '保存更改'; }
      });
    },
  };
}

// ---------- prompts / transcripts ----------
export function prompts() {
  const n = needData(); if (n) return n;
  const list = state.model.items.filter((i) => i.kind === 'prompt').sort((a, b) => (+b.meta.rating || 0) - (+a.meta.rating || 0));
  return {
    title: '提示词库',
    html: `<div class="page-head"><h1>提示词库</h1><a class="btn primary" href="#/new?type=prompt">＋ 新提示词</a></div>
      <div class="cards">${list.map((p) => `<a class="card prompt-card" href="${fileHref(p.path)}"><div class="pc-head"><span class="pc-name">${esc(p.title)}</span><span class="stars">${'★'.repeat(+p.meta.rating || 0)}</span></div>
        <p class="pc-desc">${esc(plain(section(p.body, '用途') || p.body, 120))}</p><div class="chips">${tagChips(p.tags)}</div></a>`).join('') || empty('还没有提示词。好用的提示词可以存在这里。')}</div>`,
  };
}

export function transcripts(params) {
  const n = needData(); if (n) return n;
  const agent = params.get('agent') || '';
  const proj = params.get('project') || '';
  const text = (params.get('q') || '').toLowerCase();
  const all = state.model.items.filter((i) => i.kind === 'transcript');
  const list = all.filter((i) => (!agent || i.agent === agent) && (!proj || (proj === '_none' ? !i.project : i.project === proj))
    && (!text || (i.title + '\n' + (i.meta.cwd || '') + '\n' + i.body).toLowerCase().includes(text)));
  const q = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); return '#/transcripts?' + p.toString(); };
  const opts = state.model.projects.filter((p) => p.exists).map((p) => `<option value="${esc(p.slug)}">${esc(p.name)}</option>`).join('');
  return {
    title: '对话原文',
    html: `<div class="page-head"><h1>对话原文</h1><p class="muted">你发给 AI 的每一句话和 AI 的完整回复，由导入脚本从 Claude Code、Codex、Antigravity 的本地记录生成。勾选多段对话，可以一次性归入某个项目。</p></div>
      <div class="filters"><a class="chip ${!agent ? 'on' : ''}" href="${q('agent', '')}">全部</a>${[...new Set(all.map((i) => i.agent))].map((a) => `<a class="chip ${a === agent ? 'on' : ''}" href="${q('agent', a)}">${esc(agentName(a))}</a>`).join('')}
        <select id="proj"><option value="">全部项目</option><option value="_none" ${proj === '_none' ? 'selected' : ''}>未归类</option>${state.model.projects.map((p) => `<option value="${esc(p.slug)}" ${p.slug === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <form id="tq" class="inline-search"><input id="tqi" value="${esc(params.get('q') || '')}" placeholder="按标题、文件夹或内容筛选…"></form></div>
      <div class="batch card" id="batch">
        <label class="check"><input type="checkbox" id="all"> 全选当前列表（${list.length} 段）</label>
        <span class="muted" id="count">已选 0 段</span>
        <select id="target"><option value="">归入哪个项目？</option>${opts}<option value="_none">（移出项目，设为未归类）</option></select>
        <button class="btn primary" id="apply" disabled>批量归入</button>
      </div>
      <div class="rows card">${list.map((i) => `<div class="row-pick"><input type="checkbox" class="pick" data-path="${esc(i.path)}" aria-label="选择 ${esc(i.title)}">${row(i)}</div>`).join('') || empty('还没有导入对话原文。', '<a class="btn" href="#/guide">怎么导入？</a>')}</div>`,
    mount(el) {
      el.querySelector('#proj').addEventListener('change', (e) => { location.hash = q('project', e.target.value); });
      el.querySelector('#tq').addEventListener('submit', (e) => { e.preventDefault(); location.hash = q('q', el.querySelector('#tqi').value.trim()); });
      const picks = [...el.querySelectorAll('.pick')];
      const allBox = el.querySelector('#all'), apply = el.querySelector('#apply'), target = el.querySelector('#target'), count = el.querySelector('#count');
      const sync = () => { const k = picks.filter((p) => p.checked).length; count.textContent = `已选 ${k} 段`; apply.disabled = !k || !target.value; allBox.checked = k && k === picks.length; };
      picks.forEach((p) => p.addEventListener('change', sync));
      allBox.addEventListener('change', () => { picks.forEach((p) => { p.checked = allBox.checked; }); sync(); });
      target.addEventListener('change', sync);
      apply.addEventListener('click', async () => {
        const chosen = picks.filter((p) => p.checked).map((p) => p.dataset.path);
        const slug = target.value === '_none' ? '' : target.value;
        const name = slug ? projName(slug) : '未归类';
        if (!confirm(`把 ${chosen.length} 段对话归入"${name}"？每段会在 GitHub 上生成一次提交。`)) return;
        apply.disabled = true;
        let done = 0;
        try {
          for (const path of chosen) {
            apply.textContent = `处理中 ${done + 1}/${chosen.length}…`;
            const raw = await rawText(path);
            await saveFile(path, setField(raw, 'project', slug), `web: 对话原文归入 ${slug || '未归类'}`);
            done++;
          }
          toast(`已把 ${done} 段对话归入"${name}"${state.mode === 'demo' ? '（示例模式）' : ''}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) {
          toast(`已完成 ${done} 段，之后出错：${e.message}`, 'err');
          apply.textContent = '批量归入'; apply.disabled = false;
        }
      });
    },
  };
}

// ---------- static docs (guide / architecture) ----------
export function docPage(name, title) {
  return {
    title,
    html: `<article class="card prose doc-page" id="doc"><p class="muted">加载中…</p></article>`,
    async mount(el) {
      try {
        const res = await fetch(`docs/${name}.md`, { cache: 'no-cache' });
        const text = await res.text();
        const box = el.querySelector('#doc');
        box.innerHTML = renderMarkdown(text, `docs/${name}.md`);
        // Build a table of contents from h2 headings.
        const hs = [...box.querySelectorAll('h2')];
        if (hs.length > 2) {
          const toc = document.createElement('nav'); toc.className = 'toc';
          toc.innerHTML = '<b>目录</b>' + hs.map((h, i) => { h.id = 'sec-' + i; return `<button type="button" data-to="sec-${i}">${esc(h.textContent)}</button>`; }).join('');
          toc.addEventListener('click', (e) => { const id = e.target.dataset && e.target.dataset.to; if (id) document.getElementById(id).scrollIntoView({ behavior: 'smooth' }); });
          box.prepend(toc);
        }
      } catch (e) { el.querySelector('#doc').textContent = '加载失败：' + e.message; }
    },
  };
}

// ---------- settings ----------
export function settings() {
  const cfg = getConfig();
  const has = !!getToken();
  return {
    title: '设置',
    html: `<div class="page-head"><h1>设置</h1></div>
      <form id="sf" class="card form">
        <h2>数据仓库</h2>
        <div class="grid-3"><label>拥有者<input id="owner" value="${esc(cfg.owner)}" required></label>
          <label>仓库名<input id="repo" value="${esc(cfg.repo)}" required></label>
          <label>分支<input id="branch" value="${esc(cfg.branch)}" required></label></div>
        <h2>令牌</h2>
        <p class="muted small">${has ? `已保存令牌（${tokenRemembered() ? '记住在这台电脑上' : '只在这个标签页里，关闭后清除'}）。留空表示不修改。` : '还没有令牌。'}</p>
        <label>新令牌<input id="tok" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…"></label>
        <label class="check"><input id="remember" type="checkbox" ${!has || tokenRemembered() ? 'checked' : ''}> 在这台电脑上记住</label>
        <label>令牌到期日（可选，快到期时提醒你）<input id="exp" type="date" value="${esc(cfg.tokenExpires || '')}"></label>
        <div class="actions"><button class="btn primary">保存并重新连接</button>
          ${has ? '<button type="button" class="btn danger" id="forget">从这台电脑删除令牌</button>' : ''}
          <button type="button" class="btn" id="clear">清除本地缓存</button>
          <button type="button" class="btn" id="demo">切换到示例数据</button></div>
        <p class="muted small">${rate.remaining !== null ? `GitHub API 本小时还剩 ${rate.remaining}/${rate.limit} 次请求。` : ''}</p>
      </form>`,
    mount(el, app) {
      el.querySelector('#sf').addEventListener('submit', (e) => {
        e.preventDefault();
        const v = (id) => el.querySelector('#' + id).value.trim();
        saveConfig({ owner: v('owner'), repo: v('repo'), branch: v('branch'), tokenExpires: v('exp') });
        if (v('tok')) setToken(v('tok'), el.querySelector('#remember').checked);
        else if (getToken()) setToken(getToken(), el.querySelector('#remember').checked);
        localStorage.removeItem('hb.demo');
        app.reload('#/');
      });
      const f = el.querySelector('#forget');
      if (f) f.addEventListener('click', () => { forgetToken(); clearCache(); toast('令牌已删除'); app.reload('#/'); });
      el.querySelector('#clear').addEventListener('click', async () => { await clearCache(); toast('缓存已清除'); });
      el.querySelector('#demo').addEventListener('click', () => { localStorage.setItem('hb.demo', '1'); app.reload('#/'); });
    },
  };
}
