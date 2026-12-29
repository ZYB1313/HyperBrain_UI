// All screens. Each view returns { title, html, mount(el) }.
import { state, project, saveFile, rawText, setField, section, linksIn, loadFullBody, clearCache, saveHb, renameProject, commitFiles, fullBodies, applyHb } from './store.js';
import { renderMarkdown, esc, plain } from './md.js';
import { heatmap, swimlanes, bars, agentColor, agentName, projectColor } from './charts.js';
import { forceGraph } from './graph.js';
import { radar } from './insights.js';
import { Index, paragraphs, REASON_RE, highlight } from './text.js';
import { gh, getConfig, saveConfig, getToken, setToken, forgetToken, tokenRemembered, rate } from './github.js';

// ---------- helpers ----------
const KIND = { project: '项目', session: '会话', doc: '文档', decision: '决策', bug: '问题', transcript: '对话原文', prompt: '提示词', inbox: '收件箱', handoff: '交接单' };
const HSTATUS = { open: '待接手', taken: '接手中', done: '已完成' };
const STATUS = { active: '进行中', paused: '暂停', done: '已完成', idea: '想法', archived: '已归档' };
const fileHref = (p) => '#/file/' + encodeURI(p);
const kindOf = (it) => (it.kind === 'doc' && KIND[it.subtype] ? it.subtype : it.kind);
const fmtDate = (d) => (d ? String(d).replace('T', ' ').slice(0, 16) : '');
const today = () => new Date().toISOString().slice(0, 10);
const nowStamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}${p(d.getMinutes())}`, iso: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}` }; };
const slugify = (s) => String(s).trim().replace(/[\\/:*?"<>|#%{}^~\[\]`]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'untitled';

export function toast(msg, kind = 'ok') {
  let box = document.querySelector('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  box.appendChild(t);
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

function empty(msg, action = '') { return `<div class="empty"><p>${msg}</p>${action}</div>`; }

// Small modal dialog. Returns { el, close }.
function modal(title, html, { wide = false } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn close" type="button" aria-label="关闭"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="modal-body">${html}</div></div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.close').addEventListener('click', close);
  setTimeout(() => { const f = wrap.querySelector('input:not([type=checkbox]), select, button.primary'); if (f) f.focus(); }, 30);
  return { el: wrap, close };
}

async function copy(text, msg = '已复制') {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast('复制失败：浏览器不允许访问剪贴板', 'err'); }
}

// ---------- context for AI agents (mirrors tools/context.mjs in the data repo) ----------
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function presetRange(key) {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const mon = add(now, -((now.getDay() + 6) % 7));
  const R = {
    all: ['', ''], today: [now, now], week: [mon, add(mon, 6)], lastweek: [add(mon, -7), add(mon, -1)], last7: [add(now, -6), now],
    month: [new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 0)],
    lastmonth: [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 0)],
  }[key] || ['', ''];
  return R.map((d) => (d ? ymd(d) : ''));
}
const PRESETS = [['all', '全部'], ['today', '今天'], ['last7', '最近 7 天'], ['week', '本周'], ['lastweek', '上周'], ['month', '本月'], ['lastmonth', '上月'], ['custom', '自定义']];

function contextFiles(p, since, until) {
  const inR = (d) => { const day = (d || '').slice(0, 10); return !day || ((!since || day >= since) && (!until || day <= until)); };
  const extra = state.model.items.filter((i) => i.kind === 'prompt' && String(i.meta.project || '') === p.slug);
  const pick = (list) => list.filter((i) => inR(i.date)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return { readme: p.item ? [p.item] : [], sessions: pick(p.sessions), handoffs: pick(p.handoffs), docs: pick([...p.docs, ...extra]), transcripts: pick(p.transcripts) };
}

async function contextBundle(p, since, until, agent) {
  const f = contextFiles(p, since, until);
  const KINDS = [['readme', '项目卡片'], ['sessions', '会话记录'], ['handoffs', '交接单'], ['docs', '文档'], ['transcripts', '对话原文']];
  const list = KINDS.flatMap(([k, label]) => f[k].map((it) => ({ it, label }))).sort((a, b) => (a.label === '项目卡片' ? -1 : b.label === '项目卡片' ? 1 : (a.it.date || '').localeCompare(b.it.date || '')));
  const range = since || until ? `${since || '最早'} ～ ${until || '现在'}（含两端）` : '全部时间';
  let out = `# HyperBrain 上下文：${p.name}（${p.slug}）\n\n- 时间范围：${range}\n- 包含：共 ${list.length} 个文件 = ${KINDS.map(([k, l]) => `${l} ${f[k].length}`).join(' + ')}\n- 其他项目的内容一律不包含${agent ? `\n- 读取者：${agentName(agent)}` : ''}\n\n## 文件清单\n\n`;
  out += list.map(({ it, label }, i) => `${i + 1}. [${label}] ${it.date ? fmtDate(it.date) + ' · ' : ''}${it.title} — ${it.path}`).join('\n') + '\n';
  let i = 0;
  for (const { it, label } of list) {
    i++;
    out += `\n====== 文件 ${i}/${list.length} · ${label} · ${it.path} ======\n\n${(await rawText(it.path)).replace(/\s+$/, '')}\n`;
  }
  return out + `\n====== 结束：清单里的 ${list.length} 个文件已全部输出 ======\n`;
}

function contextPanel(p) {
  return `<section class="card ctx" id="ctx">
    <div class="section-head"><h2>给 AI 读取上下文</h2><span class="muted small">只含这个项目，时间范围两端都包含</span></div>
    <div class="filters" id="ctx-presets">${PRESETS.map(([k, l]) => `<button type="button" class="chip ${k === 'all' ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <div class="ctx-grid">
      <label>开始<input type="date" id="ctx-since"></label>
      <label>结束<input type="date" id="ctx-until"></label>
      <label>交给哪个智能体<select id="ctx-agent">${p.agents.map((a) => `<option value="${esc(a)}">${esc(agentName(a))}</option>`).join('') || '<option value="">（这个项目还没有授权任何智能体）</option>'}</select></label>
    </div>
    <div class="ctx-out">
      <div class="ctx-line"><span class="lbl">对 AI 说</span><code id="ctx-say"></code><button type="button" class="btn small" data-copy="ctx-say">复制</button></div>
      <div class="ctx-line"><span class="lbl">AI 会运行</span><code id="ctx-cmd"></code><button type="button" class="btn small" data-copy="ctx-cmd">复制</button></div>
      <div class="ctx-foot"><span class="muted small" id="ctx-count"></span><button type="button" class="btn" id="ctx-bundle">复制上下文全文</button></div>
      <p class="muted small">"复制上下文全文"适合网页版 AI（例如在浏览器里用的 ChatGPT、Gemini）：它们不能读你的电脑，直接粘贴给它们即可。</p>
    </div></section>`;
}

function mountContext(el, p) {
  const since = el.querySelector('#ctx-since'), until = el.querySelector('#ctx-until'), agentSel = el.querySelector('#ctx-agent');
  const say = el.querySelector('#ctx-say'), cmd = el.querySelector('#ctx-cmd'), count = el.querySelector('#ctx-count');
  const presets = [...el.querySelectorAll('#ctx-presets .chip')];
  let preset = 'all';
  const update = () => {
    const s = since.value, u = until.value;
    const label = PRESETS.find(([k]) => k === preset)[1];
    const span = s || u ? `${s || '最早'} 到 ${u || '现在'}` : '';
    say.textContent = `读取我第二大脑里「${p.name}」项目${span ? `${preset !== 'custom' && preset !== 'all' ? label : ''}（${span}）` : '全部时间'}的上下文`;
    const a = agentSel.value;
    cmd.textContent = `node tools/context.mjs "${p.slug}"${a ? ` --agent ${a}` : ''}${s ? ` --since ${s}` : ''}${u ? ` --until ${u}` : ''}`;
    const f = contextFiles(p, s, u);
    count.textContent = `会读到 ${f.readme.length + f.sessions.length + f.handoffs.length + f.docs.length + f.transcripts.length} 个文件：项目卡片 ${f.readme.length} · 会话记录 ${f.sessions.length} · 交接单 ${f.handoffs.length} · 文档 ${f.docs.length} · 对话原文 ${f.transcripts.length}`;
  };
  presets.forEach((b) => b.addEventListener('click', () => {
    preset = b.dataset.k;
    presets.forEach((x) => x.classList.toggle('on', x === b));
    if (preset !== 'custom') { const [s, u] = presetRange(preset); since.value = s; until.value = u; } else since.focus();
    update();
  }));
  [since, until].forEach((x) => x.addEventListener('change', () => { preset = 'custom'; presets.forEach((c) => c.classList.toggle('on', c.dataset.k === 'custom')); update(); }));
  agentSel.addEventListener('change', update);
  el.querySelectorAll('#ctx [data-copy]').forEach((b) => b.addEventListener('click', () => copy(el.querySelector('#' + b.dataset.copy).textContent)));
  const bundle = el.querySelector('#ctx-bundle');
  bundle.addEventListener('click', async () => {
    bundle.disabled = true; bundle.textContent = '正在整理…';
    try { await copy(await contextBundle(p, since.value, until.value, agentSel.value), '上下文全文已复制，可以直接粘贴给 AI'); }
    catch (e) { toast(e.message, 'err'); }
    bundle.disabled = false; bundle.textContent = '复制上下文全文';
  });
  update();
}

function handoffPanel(p) {
  const live = p.handoffs.filter((h) => (h.meta.status || 'open') !== 'done');
  if (!live.length) return '';
  return `<section class="card relay" id="relay"><div class="section-head"><h2>接力棒 <span class="muted small">${live.length} 张没完成的交接单</span></h2><a href="#/new?type=handoff&project=${encodeURIComponent(p.slug)}">＋ 写交接单</a></div>
    ${live.map((h) => {
      const st = String(h.meta.status || 'open');
      const to = String(h.meta.to || '');
      const steps = section(h.body, '接下来具体要做').split('\n').map((l) => l.replace(/^\s*(\d+[.、)]|[-*])\s*/, '').trim()).filter(Boolean).slice(0, 3);
      return `<div class="relay-item">
        <div class="relay-head"><span class="pill hs-${esc(st)}">${HSTATUS[st] || esc(st)}</span>
          <a href="${fileHref(h.path)}"><b>${esc(h.title)}</b></a>
          <span class="muted small">${esc(agentName(h.agent))} → ${to ? esc(agentName(to)) : '任何智能体'}${st === 'taken' ? ` · ${esc(agentName(String(h.meta.taken_by || '')))} 接手于 ${esc(fmtDate(h.meta.taken_at))}` : ''} · ${esc(fmtDate(h.date))}</span></div>
        ${steps.length ? `<ol class="relay-steps">${steps.map((s) => `<li>${esc(plain(s, 90))}</li>`).join('')}</ol>` : ''}
        <div class="actions">${st === 'open' ? `<button type="button" class="btn small" data-take="${esc(h.path)}">复制接手指令</button>` : ''}
          <button type="button" class="btn small" data-done="${esc(h.path)}">标记完成</button></div></div>`;
    }).join('')}</section>`;
}

function mountHandoffs(el, p) {
  el.querySelectorAll('[data-take]').forEach((b) => b.addEventListener('click', () => {
    const h = p.handoffs.find((x) => x.path === b.dataset.take);
    const to = String(h.meta.to || '') || '<接手的智能体ID>';
    copy(`接手我第二大脑里「${p.name}」项目的交接单「${h.title}」。\n（AI 会运行：node tools/handoff.mjs take "${p.slug}" --agent ${to}）`, '接手指令已复制，发给要接手的 AI 即可');
  }));
  el.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('把这张交接单标记为已完成？')) return;
    b.disabled = true;
    try {
      await saveFile(b.dataset.done, setField(await rawText(b.dataset.done), 'status', 'done'), 'web: 交接单标记完成');
      toast(`已标记完成${state.mode === 'demo' ? '（示例模式）' : ''}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  }));
}

function renameDialog(p, app) {
  const aliases = (Array.isArray(p.meta.aliases) ? p.meta.aliases : p.meta.aliases ? [p.meta.aliases] : []).join('，');
  const owned = [...state.tree.keys()].filter((k) => k.startsWith(`projects/${p.slug}/`)).length;
  const m = modal('重命名项目', `<form class="form" id="rn">
      <label>显示名称<input id="rn-name" value="${esc(p.name)}" required maxlength="80"></label>
      <label>别名（用逗号分隔；对 AI 说这些名字也能找到这个项目）<input id="rn-alias" value="${esc(aliases)}" placeholder="例如：第二大脑，hb"></label>
      <label>文件夹名（小写英文、数字和连字符）<input id="rn-slug" value="${esc(p.slug)}" required pattern="[a-z0-9][a-z0-9\\-]*"></label>
      <p class="muted small" id="rn-hint">只改名称和别名，只会修改项目卡片。</p>
      <div class="actions"><button class="btn primary" id="rn-go">保存</button><button class="btn" type="button" id="rn-cancel">取消</button></div></form>`);
  const f = m.el.querySelector('#rn'), slugIn = m.el.querySelector('#rn-slug'), hint = m.el.querySelector('#rn-hint');
  const pointing = p.transcripts.length + state.model.items.filter((i) => i.kind === 'prompt' && i.meta.project === p.slug).length;
  slugIn.addEventListener('input', () => {
    hint.textContent = slugIn.value.trim() && slugIn.value.trim() !== p.slug
      ? `改文件夹名会在一次提交里移动 ${owned} 个文件，并把 ${pointing} 段对话原文/提示词改为归属新文件夹。旧文件夹名 ${p.slug} 会自动记为别名，智能体用旧名字也能找到。`
      : '只改名称和别名，只会修改项目卡片。';
  });
  m.el.querySelector('#rn-cancel').addEventListener('click', m.close);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const go = m.el.querySelector('#rn-go');
    go.disabled = true; go.textContent = '保存中…';
    const newSlug = slugIn.value.trim();
    try {
      await renameProject(p.slug, { name: m.el.querySelector('#rn-name').value.trim(), newSlug, aliases: m.el.querySelector('#rn-alias').value.split(/[,，、]/).map((s) => s.trim()).filter(Boolean) });
      m.close();
      toast(`已保存${state.mode === 'demo' ? '（示例模式）' : ''}`);
      if (newSlug !== p.slug && state.mode === 'live') app.reload('#/project/' + encodeURIComponent(newSlug));
      else if (newSlug !== p.slug) location.hash = '#/project/' + encodeURIComponent(newSlug);
      else window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) { toast(err.message, 'err'); go.disabled = false; go.textContent = '保存'; }
  });
}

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
      <p class="eyebrow">HYPERBRAIN · 第二大脑</p>
      <h1>你和 AI 一起做过的一切，<br>都在这里。</h1>
      <p class="lead">每个项目、每次对话、每个决定，按时间和项目整理好。任何智能体都能按项目和时段精确读取。</p>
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
  const agentRows = agents.map((a) => ({ label: agentName(a), value: activity.filter((i) => (i.agent || 'other') === a).length, color: agentColor(a) })).filter((r, i) => r.value || state.hb.agents.some((x) => x.id === agents[i]));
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
      ${(() => { const r = radar(state.model); const top = r.filter((x) => x.level !== 'low').slice(0, 4); return top.length ? `<section class="card"><div class="section-head"><h2>需要留意 <span class="muted small">${r.length} 条</span></h2><a href="#/insights?tab=radar">风险雷达 →</a></div>${radarList(top)}</section>` : ''; })()}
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
  const all = [...p.sessions, ...p.handoffs, ...p.docs, ...p.transcripts].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const months = new Map();
  for (const it of all) { const m = (it.date || '未标日期').slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(it); }
  const body = p.body.replace(/^#\s+.*$/m, '').trim();
  return {
    title: p.name,
    html: `<div class="project-hero card" style="--pc:${projectColor(p.slug)}">
        <div><div class="crumbs"><a href="#/projects">项目</a> / ${esc(p.slug)}${(Array.isArray(p.meta.aliases) ? p.meta.aliases : p.meta.aliases ? [p.meta.aliases] : []).length ? ` <span class="muted">· 别名 ${esc([].concat(p.meta.aliases).join('、'))}</span>` : ''}</div>
          <h1>${esc(p.name)} ${statusPill(p.status)}</h1>
          <div class="meta-line">${p.meta.started ? `<span>开始于 ${esc(p.meta.started)}</span>` : ''}<span>${p.sessions.length} 次会话</span><span>${p.docs.length} 篇文档</span><span>${p.transcripts.length} 份对话原文</span></div>
          <div class="chips">${p.agents.map(agentChip).join('')}${tagChips(p.tags)}</div>
          <div class="chips">${p.repos.map((r) => `<a class="chip repo" href="https://github.com/${esc(r)}" target="_blank" rel="noopener noreferrer">⎇ ${esc(r)}</a>`).join('')}</div></div>
        <div class="hero-actions">
          <a class="btn" href="#/replay/${encodeURIComponent(p.slug)}">时间回放</a>
          ${p.exists ? `<button class="btn" id="rename" type="button">重命名</button><a class="btn" href="#/edit/${encodeURI(p.path)}">编辑项目卡片</a>` : ''}
          <a class="btn primary" href="#/new?type=session&project=${encodeURIComponent(p.slug)}">＋ 会话记录</a>
          <a class="btn" href="#/new?type=doc&project=${encodeURIComponent(p.slug)}">＋ 文档</a>
          <a class="btn" href="#/new?type=handoff&project=${encodeURIComponent(p.slug)}">＋ 交接单</a></div></div>
      ${handoffPanel(p)}
      ${p.exists ? contextPanel(p) : ''}
      <div class="grid-2 wide-left">
        <section class="card prose">${renderMarkdown(body || '_还没有项目说明。_', p.path)}</section>
        <section class="card tl-card"><h2>时间线 <span class="muted small">${all.length} 条</span></h2>
          ${[...months].map(([m, list]) => `<div class="tl-month"><div class="tl-m">${esc(m)}</div>${list.map((it) => `
            <a class="tl-item" href="${fileHref(it.path)}"><span class="tl-bullet" style="background:${agentColor(it.agent || 'other')}"></span>
              <span><span class="kind k-${kindOf(it)}">${KIND[kindOf(it)]}</span> ${esc(it.title)}<br><span class="muted small">${esc(fmtDate(it.date))} · ${esc(agentName(it.agent))}</span></span></a>`).join('')}</div>`).join('') || '<p class="muted">还没有记录。</p>'}
        </section></div>
      ${p.repos.length ? `<section class="card"><div class="section-head"><h2>关联仓库的最近提交</h2><button class="btn" id="load-commits">加载提交记录</button></div><div id="commits" class="rows"></div></section>` : ''}`,
    mount(el, app) {
      const rn = el.querySelector('#rename');
      if (rn) rn.addEventListener('click', () => renameDialog(p, app));
      if (el.querySelector('#ctx')) mountContext(el, p);
      mountHandoffs(el, p);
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
        p.repos.forEach((r) => { add({ id: 'repo:' + r, label: r.split('/').pop(), title: r, kind: 'repo', color: '#9aa0aa', r: 7, href: 'https://github.com/' + r }); edges.push({ source: 'file:' + p.path, target: 'repo:' + r, kind: 'repo' }); });
        if (showTags) p.tags.forEach((t) => { add({ id: 'tag:' + t, label: '#' + t, kind: 'tag', color: '#5d626b', r: 4 }); edges.push({ source: 'file:' + p.path, target: 'tag:' + t, kind: 'tag' }); });
      }
      for (const it of state.model.items) {
        if (it.kind === 'project' || it.kind === 'inbox') continue;
        if (it.kind === 'session' && !showSessions) continue;
        if (it.kind === 'transcript' && !showTranscripts) continue;
        const r = it.kind === 'doc' ? 8 : it.kind === 'prompt' ? 7 : 5;
        add({ id: 'file:' + it.path, label: it.title, kind: it.kind, color: it.kind === 'doc' ? '#c9c3a8' : it.kind === 'prompt' ? '#b7a6cf' : agentColor(it.agent || 'other'), r, href: fileHref(it.path), title: `${KIND[kindOf(it)]}：${it.title}` });
        const pr = project(it.project);
        if (pr) edges.push({ source: 'file:' + it.path, target: 'file:' + pr.path, kind: 'belongs' });
        if (it.agent && it.kind !== 'doc') edges.push({ source: 'file:' + it.path, target: 'agent:' + it.agent, kind: 'by' });
        if (showTags) it.tags.forEach((t) => { add({ id: 'tag:' + t, label: '#' + t, kind: 'tag', color: '#5d626b', r: 4 }); edges.push({ source: 'file:' + it.path, target: 'tag:' + t, kind: 'tag' }); });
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
  const mode = params.get('mode') || 'meaning';
  let results = [];
  if (q && mode === 'meaning') {
    results = semanticIndex().search(q, { limit: 150, filter: (d) => !kind || kindOf(d.it) === kind || d.it.kind === kind }).map((h) => ({ it: h.doc.it, score: h.score }));
  } else if (q) {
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
    if (mode === 'meaning') {
      const paras = paragraphs(it.body).filter((p) => p.text.length > 8);
      if (!paras.length) return esc(plain(it.body, 160));
      const best = new Index(paras.map((p, i) => ({ id: i, text: p.text, p }))).search(q, { limit: 1 })[0];
      return highlight(esc(plain((best ? best.doc.p.text : paras[0].text), 220)), q);
    }
    const body = plain(it.body, 100000);
    const t = q.toLowerCase().split(/\s+/)[0];
    const i = body.toLowerCase().indexOf(t);
    const s = i < 0 ? body.slice(0, 160) : (i > 60 ? '…' : '') + body.slice(Math.max(0, i - 60), i + 120);
    return esc(s).replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  };
  const kq = (k, m = mode) => `#/search?q=${encodeURIComponent(q)}${k ? '&kind=' + k : ''}&mode=${m}`;
  return {
    title: '搜索',
    html: `<div class="page-head"><h1>搜索</h1></div>
      <form id="sf" class="search-big"><input id="sq" value="${esc(q)}" placeholder="搜索项目、会话、文档、对话原文…（多个词用空格隔开，#标签）" autofocus></form>
      <div class="seg tabs"><a class="chip ${mode === 'meaning' ? 'on' : ''}" href="${kq(kind, 'meaning')}">按意思找</a><a class="chip ${mode === 'exact' ? 'on' : ''}" href="${kq(kind, 'exact')}">精确关键词</a>
        <span class="muted small">${mode === 'meaning' ? '会把"登录"和"认证、auth"这类意思相近的词一起算上，按相关程度排序' : '所有词都必须出现'}</span></div>
      <div class="filters">${['', 'project', 'session', 'handoff', 'doc', 'decision', 'bug', 'transcript', 'prompt'].map((k) => `<a class="chip ${k === kind ? 'on' : ''}" href="${kq(k)}">${k ? KIND[k] : '全部'}</a>`).join('')}</div>
      ${q ? `<p class="muted">找到 ${results.length} 条</p>` : ''}
      <div class="rows card">${results.slice(0, 150).map(({ it }) => `<a class="row" href="${fileHref(it.path)}"><span class="dot" style="background:${agentColor(it.agent || 'other')}"></span>
        <span class="row-main"><span class="row-title">${esc(it.title)}</span><span class="row-sub">${snippet(it)}</span></span>
        <span class="row-meta"><span class="kind k-${kindOf(it)}">${KIND[kindOf(it)]}</span>${it.project ? `<span>${esc(projName(it.project))}</span>` : ''}<span>${esc(fmtDate(it.date))}</span></span></a>`).join('') || (q ? empty('没有找到。换个词试试？') : empty('输入关键词开始搜索。'))}</div>`,
    mount(el) {
      el.querySelector('#sf').addEventListener('submit', (e) => { e.preventDefault(); location.hash = `#/search?q=${encodeURIComponent(el.querySelector('#sq').value)}${kind ? '&kind=' + kind : ''}&mode=${mode}`; });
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
    ['状态', it.kind === 'handoff' ? `${HSTATUS[m.status || 'open'] || m.status}${m.taken_by ? ' · ' + agentName(String(m.taken_by)) : ''}` : ''], ['交给', it.kind === 'handoff' ? (m.to ? agentName(String(m.to)) : '任何智能体') : ''],
    ['Token', m.tokens ? Number(m.tokens).toLocaleString() : ''], ['费用', m.cost_usd ? '$' + m.cost_usd : ''], ['评分', m.rating ? '★'.repeat(+m.rating || 0) : ''], ['轮数', m.turns],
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
      ${(() => { const sim = similarItems(path, 6); return sim.length ? `<section class="card"><h2>相似内容 <span class="muted small">按意思找到的相近记录，可能是以前解决过的类似问题</span></h2><div class="rows">${sim.map((s) => row(s.doc.it)).join('')}</div></section>` : ''; })()}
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
  handoff: ({ title, agent, to }) => `---\ntype: handoff\ndate: ${nowStamp().iso}\nfrom: ${agent}\nto: ${to}\nstatus: open\ntitle: ${title}\ntaken_by: \ntaken_at: \n---\n## 目标\n\n\n\n## 已经完成\n\n- \n\n## 进行到一半 / 卡在哪里\n\n- \n\n## 接下来具体要做\n\n1. \n\n## 关键文件和位置\n\n- \n\n## 注意事项和坑\n\n- \n\n## 怎么验证做对了\n\n- \n`,
  prompt: ({ title }) => `---\ntype: prompt\ntitle: ${title}\nrating: 5\nagents: [claude, codex, antigravity]\ntags: []\n---\n## 用途\n\n\n\n## 提示词\n\n\`\`\`\n在这里写提示词\n\`\`\`\n\n## 效果说明\n\n`,
};

export function newFile(params) {
  const n = needData(); if (n) return n;
  const type = params.get('type') || 'session';
  const proj = params.get('project') || (state.model.projects[0] && state.model.projects[0].slug) || '';
  const types = [['session', '会话记录'], ['doc', '文档 / 决策 / 问题'], ['handoff', '交接单'], ['project', '新项目'], ['prompt', '提示词']];
  return {
    title: '新建',
    html: `<div class="page-head"><h1>新建</h1></div>
      <form id="nf" class="card form">
        <div class="seg">${types.map(([v, l]) => `<a class="chip ${v === type ? 'on' : ''}" href="#/new?type=${v}${proj ? '&project=' + encodeURIComponent(proj) : ''}">${l}</a>`).join('')}</div>
        <label>标题<input id="title" required placeholder="${type === 'project' ? '例如：登录系统' : '一句话说清楚这是什么'}"></label>
        ${type === 'project' ? `<label>文件夹名（小写英文和连字符）<input id="slug" required pattern="[a-z0-9][a-z0-9\\-]*" placeholder="例如 login-system"></label>` : ''}
        ${type === 'session' || type === 'doc' || type === 'handoff' ? `<label>项目<select id="project">${state.model.projects.map((p) => `<option value="${esc(p.slug)}" ${p.slug === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
        ${type === 'doc' ? `<label>种类<select id="subtype"><option value="doc">普通文档</option><option value="decision">决策记录</option><option value="bug">问题与解决</option></select></label>` : ''}
        ${type === 'handoff' ? `<label>交给谁<select id="to"><option value="">任何智能体</option>${state.model.agents.map((a) => `<option value="${esc(a)}">${esc(agentName(a))}</option>`).join('')}</select></label>` : ''}
        ${type === 'session' || type === 'doc' || type === 'handoff' ? `<label>${type === 'handoff' ? '交接人' : '记录者'}<select id="agent"><option value="me">我自己</option>${state.model.agents.map((a) => `<option value="${esc(a)}">${esc(agentName(a))}</option>`).join('')}</select></label>` : ''}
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
        } else if (type === 'handoff') {
          path = `projects/${v('project')}/handoffs/${s.date}-${s.time}-${v('agent')}-${slugify(title)}.md`; text = TEMPLATES.handoff({ title, agent: v('agent'), to: v('to') });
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
const AUTO_PHRASE = '开启自动导入';

function autoImportCard() {
  if (state.mode === 'none') return '';
  const a = state.hb.auto_import;
  return `<section class="card form" id="auto">
    <h2>自动导入对话原文</h2>
    <div class="state-line"><span class="state-dot ${a.enabled ? 'on' : ''}"></span><b>${a.enabled ? `已开启 · 每 ${esc(a.interval_hours)} 小时` : '已关闭'}</b>
      <span class="muted small">${a.enabled ? '总开关开着，装了定时任务的电脑会按时导入并上传' : '默认关闭。对话原文只会在你手动运行导入命令时上传'}</span></div>
    ${a.enabled ? `<p class="muted small">总开关开启后，还要在每台想自动导入的电脑上，进入第二大脑文件夹运行一次下面的命令。</p>
      <div class="ctx-line"><code id="auto-on">git pull; node tools/auto-import.mjs on</code><button type="button" class="btn small" data-copy="auto-on">复制</button></div>
      <p class="muted small">关闭后，各电脑上的定时任务会在下一次运行时自动删除自己，不用一台台去关。</p>
      <div class="actions"><button type="button" class="btn danger" id="auto-off">关闭自动导入</button></div>`
    : `<div class="actions"><button type="button" class="btn" id="auto-start">手动开启…</button></div>`}
  </section>`;
}

function agentsCard() {
  if (state.mode === 'none') return '';
  const used = (id) => state.model.items.filter((i) => i.agent === id).length + state.model.projects.filter((p) => p.agents.includes(id)).length;
  return `<section class="card form" id="reg">
    <h2>智能体</h2>
    <p class="muted small">这里登记的智能体会出现在图表、权限表和新建记录里。接入一个新智能体只要三步：在这里登记 → 在「智能体权限」里给它勾选项目 → 把下面的规则放进它的全局规则文件。</p>
    <div class="reg-list">${state.hb.agents.map((a) => `<div class="reg-row" data-id="${esc(a.id)}">
      <input type="color" value="${esc(a.color || '#8b8f98')}" aria-label="${esc(a.id)} 的颜色">
      <code>${esc(a.id)}</code><input class="reg-name" value="${esc(a.name || a.id)}" aria-label="${esc(a.id)} 的显示名称">
      <button type="button" class="btn small" data-del ${used(a.id) ? `disabled title="已有 ${used(a.id)} 条记录或授权，不能删除"` : ''}>删除</button></div>`).join('')}</div>
    <div class="reg-row add"><input type="color" id="reg-color" value="#9aa6b2" aria-label="新智能体的颜色"><input id="reg-id" placeholder="ID，例如 cursor" pattern="[a-z0-9][a-z0-9\\-]{0,30}"><input id="reg-name2" placeholder="显示名称，例如 Cursor"><button type="button" class="btn small" id="reg-add">添加</button></div>
    <div class="actions"><button type="button" class="btn primary" id="reg-save" disabled>保存智能体列表</button></div>
    <details class="rules"><summary>给新智能体的全局规则（复制到它的规则文件里）</summary>
      <div class="grid-2 tight"><label>给哪个智能体<select id="rules-agent"></select></label>
      <label>第二大脑在那台电脑上的文件夹<input id="rules-dir" value="${esc(localStorage.getItem('hb.localDir') || '')}" placeholder="例如 D:\\HyperBrain 或 ~/HyperBrain"></label></div>
      <pre id="rules-text"></pre><button type="button" class="btn small" data-copy="rules-text">复制规则</button>
      <p class="muted small">常见位置：Claude Code <code>~/.claude/CLAUDE.md</code>，Codex <code>~/.codex/AGENTS.md</code>，Gemini CLI / Antigravity <code>~/.gemini/GEMINI.md</code>，Qwen Code <code>~/.qwen/QWEN.md</code>，opencode <code>~/.config/opencode/AGENTS.md</code>，Windsurf <code>~/.codeium/windsurf/memories/global_rules.md</code>，Cursor 在 Settings → Rules 里粘贴。配置脚本会自动写入已安装的这些位置。</p>
    </details>
  </section>`;
}

function rulesText(dir, id) {
  const d = dir || '<第二大脑文件夹>';
  const s = /\\/.test(d) ? '\\' : '/';
  return `## HyperBrain 第二大脑

用户的第二大脑在本机文件夹 \`${d}\`，记录用户和各个 AI 一起做的项目。你的智能体 ID 是 \`${id || '<你的ID>'}\`。**按需使用，节省 token：**

- **只在要动手做项目里的事时**（改代码或文档、排查问题、出方案）读一次：运行 \`node "${d}${s}tools${s}brief.mjs" --here --agent ${id || '<你的ID>'}\`，约 20 行（进展、下一步、待接手的交接单）。一次对话只读一次。打招呼、闲聊、一般问答、和项目无关的事都不读；它说当前文件夹不属于任何项目就到此为止。不要整篇读 AGENTS.md。
- **只在做完有实际成果的工作时记一条**（改了文件、做了决定、解决了问题），在收尾时记，一次对话最多一条：\`node "${d}${s}tools${s}record.mjs" --here --agent ${id || '<你的ID>'} --title "<标题>" --body-file <UTF-8 临时文件> [--progress "<一条进展>"]... [--next "<一条下一步>"]...\`。正文写 3–8 行要点；\`--progress\`/\`--next\` 会整节替换项目 README 的那一节，没变化就不加。闲聊、问答、一两行的小改动、用户说"不要记录"都不记。
- 用户要"读取某项目某时段的上下文"时：运行 \`node "${d}${s}tools${s}context.mjs" "<项目名>" --agent ${id || '<你的ID>'} --since <开始日期> --until <结束日期>\`，读到最后"结束"那一行，只用这份输出。
- 用户说"接手/交接给某个 AI"或问"当初为什么……"时：才去读 \`${d}${s}AGENTS.md\` 里对应的那一小节，按它运行 \`tools${s}handoff.mjs\` 或 \`tools${s}why.mjs\`。
- 绝对不要把密钥、令牌、密码写进第二大脑。`;
}

function enableAutoDialog(app) {
  const m = modal('开启自动导入', `<div class="steps"><span class="on">1 了解</span><span>2 确认</span></div>
    <div id="s1"><p>开启后，装了定时任务的电脑会每隔几小时，把这台电脑上 <b>所有</b> Claude Code、Codex、Antigravity 的对话原文导入第二大脑，并自动提交、推送到 GitHub 私有仓库。</p>
      <ul class="muted"><li>对话里如果有隐私内容，也会一起上传。常见的密钥格式会被替换成 [REDACTED]，但不能保证全部识别。</li>
      <li>推送后的内容会留在 Git 提交历史里，之后删除文件也能在历史里找到。</li>
      <li>没有匹配到项目的对话也会导入，记为"未归类"。</li></ul>
      <label class="check"><input type="checkbox" id="ack"> 我已了解上面的内容</label>
      <div class="actions"><button class="btn primary" id="next" disabled>下一步</button><button class="btn" type="button" data-close>取消</button></div></div>
    <div id="s2" hidden><label>多久导入一次<select id="hours">${[1, 2, 4, 6, 12, 24].map((h) => `<option value="${h}" ${h === 2 ? 'selected' : ''}>每 ${h} 小时</option>`).join('')}</select></label>
      <label>二次确认：请输入「${AUTO_PHRASE}」<input id="phrase" autocomplete="off" spellcheck="false"></label>
      <div class="actions"><button class="btn danger" id="go" disabled>确认开启</button><button class="btn" type="button" id="back">上一步</button></div></div>`);
  const $ = (s) => m.el.querySelector(s);
  m.el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', m.close));
  $('#ack').addEventListener('change', () => { $('#next').disabled = !$('#ack').checked; });
  $('#next').addEventListener('click', () => { $('#s1').hidden = true; $('#s2').hidden = false; m.el.querySelectorAll('.steps span')[1].classList.add('on'); $('#phrase').focus(); });
  $('#back').addEventListener('click', () => { $('#s2').hidden = true; $('#s1').hidden = false; m.el.querySelectorAll('.steps span')[1].classList.remove('on'); });
  $('#phrase').addEventListener('input', () => { $('#go').disabled = $('#phrase').value.trim() !== AUTO_PHRASE; });
  $('#go').addEventListener('click', async () => {
    if ($('#phrase').value.trim() !== AUTO_PHRASE || !$('#ack').checked) return;
    $('#go').disabled = true; $('#go').textContent = '保存中…';
    try {
      const next = structuredClone(state.hb);
      next.auto_import = { ...next.auto_import, enabled: true, interval_hours: +$('#hours').value, changed: new Date().toISOString().slice(0, 10) };
      await saveHb(next, 'web: 开启自动导入对话原文（已二次确认）');
      m.close(); toast(`总开关已开启${state.mode === 'demo' ? '（示例模式）' : ''}。还要在电脑上运行一次开启命令。`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) { toast(e.message, 'err'); $('#go').disabled = false; $('#go').textContent = '确认开启'; }
  });
}

export function settings() {
  const cfg = getConfig();
  const has = !!getToken();
  return {
    title: '设置',
    html: `<div class="page-head"><h1>设置</h1></div>
      <div class="settings">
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
          ${has ? '<button type="button" class="btn danger" id="forget">从这台电脑删除令牌</button>' : ''}</div>
        <p class="muted small">${rate.remaining !== null ? `GitHub API 本小时还剩 ${rate.remaining}/${rate.limit} 次请求。` : ''}</p>
      </form>
      ${autoImportCard()}
      ${agentsCard()}
      <section class="card form"><h2>这个浏览器</h2>
        <div class="actions"><button type="button" class="btn" id="clear">清除本地缓存</button>
          <button type="button" class="btn" id="demo">${state.mode === 'demo' ? '重新载入示例数据' : '切换到示例数据'}</button></div></section>
      </div>`,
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
      el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(el.querySelector('#' + b.dataset.copy).textContent)));

      const start = el.querySelector('#auto-start');
      if (start) start.addEventListener('click', () => enableAutoDialog(app));
      const off = el.querySelector('#auto-off');
      if (off) off.addEventListener('click', async () => {
        off.disabled = true; off.textContent = '关闭中…';
        try {
          const next = structuredClone(state.hb);
          next.auto_import = { ...next.auto_import, enabled: false, changed: new Date().toISOString().slice(0, 10) };
          await saveHb(next, 'web: 关闭自动导入对话原文');
          toast('已关闭自动导入');
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) { toast(e.message, 'err'); off.disabled = false; off.textContent = '关闭自动导入'; }
      });

      const reg = el.querySelector('#reg');
      if (!reg) return;
      const save = reg.querySelector('#reg-save');
      const list = reg.querySelector('.reg-list');
      const dirty = () => { save.disabled = false; };
      list.addEventListener('input', dirty);
      list.addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (b && !b.disabled) { b.closest('.reg-row').remove(); dirty(); } });
      reg.querySelector('#reg-add').addEventListener('click', () => {
        const id = reg.querySelector('#reg-id').value.trim().toLowerCase();
        const name = reg.querySelector('#reg-name2').value.trim() || id;
        if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(id)) { toast('ID 只能用小写英文、数字和连字符，例如 cursor', 'err'); return; }
        if (list.querySelector(`[data-id="${CSS.escape(id)}"]`) || ['me', 'other'].includes(id)) { toast('这个 ID 已经存在', 'err'); return; }
        const row = document.createElement('div');
        row.className = 'reg-row'; row.dataset.id = id;
        row.innerHTML = `<input type="color" value="${esc(reg.querySelector('#reg-color').value)}"><code>${esc(id)}</code><input class="reg-name" value="${esc(name)}"><button type="button" class="btn small" data-del>删除</button>`;
        list.appendChild(row);
        reg.querySelector('#reg-id').value = ''; reg.querySelector('#reg-name2').value = '';
        dirty(); rules();
      });
      save.addEventListener('click', async () => {
        save.disabled = true; save.textContent = '保存中…';
        try {
          const next = structuredClone(state.hb);
          next.agents = [...list.querySelectorAll('.reg-row')].map((r) => ({ id: r.dataset.id, name: r.querySelector('.reg-name').value.trim() || r.dataset.id, color: r.querySelector('input[type=color]').value }));
          await saveHb(next, 'web: 更新智能体列表');
          toast(`智能体列表已保存${state.mode === 'demo' ? '（示例模式）' : ''}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } catch (e) { toast(e.message, 'err'); save.disabled = false; save.textContent = '保存智能体列表'; }
      });
      const dir = reg.querySelector('#rules-dir'), pre = reg.querySelector('#rules-text'), who = reg.querySelector('#rules-agent');
      const rules = () => {
        const ids = [...list.querySelectorAll('.reg-row')].map((r) => r.dataset.id);
        const keep = who.value;
        who.innerHTML = ids.map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join('');
        if (ids.includes(keep)) who.value = keep; else if (ids.length) who.value = ids[ids.length - 1];
        pre.textContent = rulesText(dir.value.trim(), who.value);
      };
      dir.addEventListener('input', () => { localStorage.setItem('hb.localDir', dir.value.trim()); rules(); });
      who.addEventListener('change', rules);
      rules();
    },
  };
}

// ---------- import chats from other AIs ----------
const IMPORT_AGENTS = { chatgpt: { name: 'ChatGPT', color: '#9cc3b0' }, 'claude-web': { name: 'Claude 网页版', color: '#c9a48d' } };

export function importView() {
  const n = needData(); if (n) return n;
  const projOpts = state.model.projects.filter((p) => p.exists).map((p) => `<option value="${esc(p.slug)}">${esc(p.name)}</option>`).join('');
  const agentOpts = (sel) => [...new Set([...state.model.agents, 'chatgpt', 'claude-web', 'gemini', 'deepseek', 'other'])].map((a) => `<option value="${esc(a)}" ${a === sel ? 'selected' : ''}>${esc(agentName(a) === a && IMPORT_AGENTS[a] ? IMPORT_AGENTS[a].name : agentName(a))}</option>`).join('');
  return {
    title: '导入对话',
    html: `<div class="page-head"><h1>导入对话</h1><p class="muted">把其他地方的 AI 聊天记录存进第二大脑，格式和本机导入的对话原文一样。常见的密钥格式会替换成 [REDACTED]。导入前可以先预览、勾选。</p></div>
      <div class="seg tabs" id="src"><button type="button" class="chip on" data-src="file">ChatGPT / Claude.ai 导出文件</button><button type="button" class="chip" data-src="paste">粘贴文字（任何 AI）</button></div>
      <section class="card form" id="src-file">
        <p class="muted small">ChatGPT：设置 → 数据管理 → 导出数据，邮件里下载 zip 并解压。Claude.ai：Settings → Privacy → Export data。两者都选里面的 <code>conversations.json</code>。文件只在这个浏览器里读取。</p>
        <label>选择 conversations.json<input type="file" id="file" accept=".json,application/json"></label>
      </section>
      <section class="card form" id="src-paste" hidden>
        <p class="muted small">每段话前面写上说话人，例如 <code>我：</code> / <code>AI：</code>，或 <code>User:</code> / <code>Assistant:</code>。从 ChatGPT 网页直接复制时自带的 "You said:" / "ChatGPT said:" 也能识别。</p>
        <div class="grid-3"><label>标题<input id="p-title" placeholder="不填就用第一句话"></label><label>对话时间<input id="p-date" type="datetime-local"></label><label>是哪个 AI<select id="p-agent">${agentOpts('chatgpt')}</select></label></div>
        <label>对话内容<textarea id="p-text" rows="12" placeholder="我：帮我看看这段代码为什么报错&#10;AI：问题出在第 12 行……"></textarea></label>
        <div class="actions"><button type="button" class="btn" id="p-parse">识别</button></div>
      </section>
      <section class="card" id="preview" hidden>
        <div class="section-head"><h2 id="pv-title">预览</h2><input id="pv-q" placeholder="按标题筛选…" class="pv-q"></div>
        <div class="batch">
          <label class="check"><input type="checkbox" id="pv-all"> 全选</label><span class="muted" id="pv-count"></span>
          <label class="inline">存为<select id="pv-agent">${agentOpts('chatgpt')}</select></label>
          <label class="inline">归入<select id="pv-proj"><option value="">未归类</option>${projOpts}</select></label>
          <button class="btn primary" id="pv-go" disabled>导入</button>
        </div>
        <div class="rows" id="pv-list"></div>
      </section>`,
    mount(el, app) {
      const $ = (s) => el.querySelector(s);
      let convs = [], kind = '';
      const tabs = [...el.querySelectorAll('#src .chip')];
      tabs.forEach((b) => b.addEventListener('click', () => {
        tabs.forEach((x) => x.classList.toggle('on', x === b));
        $('#src-file').hidden = b.dataset.src !== 'file'; $('#src-paste').hidden = b.dataset.src !== 'paste';
      }));
      const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      $('#p-date').value = d.toISOString().slice(0, 16);
      let mod;
      const lib = async () => (mod ||= await import('./chatimport.js'));
      const pathFor = (c, agent) => mod.transcriptPath(agent, c);
      const render = () => {
        const agent = $('#pv-agent').value;
        const qv = $('#pv-q').value.trim().toLowerCase();
        const shown = convs.map((c, i) => ({ c, i })).filter(({ c }) => !qv || c.title.toLowerCase().includes(qv));
        $('#pv-list').innerHTML = shown.slice(0, 600).map(({ c, i }) => {
          const exists = state.tree.has(pathFor(c, agent));
          const first = (c.turns.find((t) => t.role === 'user') || {}).text || '';
          return `<div class="row-pick"><input type="checkbox" class="pick" data-i="${i}" ${c._on ? 'checked' : ''} aria-label="选择 ${esc(c.title)}">
            <div class="row"><span class="dot" style="background:${agentColor(agent)}"></span><span class="row-main"><span class="row-title">${esc(c.title || '未命名对话')}</span><span class="row-sub">${esc(plain(first, 100))}</span></span>
            <span class="row-meta">${exists ? '<span class="kind">已导入过，会更新</span>' : ''}<span>${c.turns.filter((t) => t.role !== 'note').length} 轮</span><span>${esc(localDate(c.start))}</span></span></div></div>`;
        }).join('') + (shown.length > 600 ? `<p class="muted small">只显示前 600 段，用上面的筛选缩小范围。</p>` : '') || empty('没有对话。');
        sync();
      };
      const localDate = (dt) => mod ? mod.localStamp(dt) : '';
      const sync = () => {
        const k = convs.filter((c) => c._on).length;
        $('#pv-count').textContent = `共 ${convs.length} 段，已选 ${k} 段`;
        $('#pv-go').disabled = !k;
        $('#pv-all').checked = k && k === convs.length;
      };
      const show = (list, k, label) => {
        convs = list; kind = k;
        convs.forEach((c) => { c._on = list.length === 1; });
        if (IMPORT_AGENTS[k]) $('#pv-agent').value = k;
        $('#pv-title').textContent = label;
        $('#preview').hidden = false;
        render();
        $('#preview').scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      $('#file').addEventListener('change', async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try {
          await lib();
          const { kind: k, convs: list } = mod.parseExport(await f.text());
          show(list, k, `${k === 'chatgpt' ? 'ChatGPT' : 'Claude.ai'} 导出 · ${list.length} 段对话`);
        } catch (err) { toast(err.message, 'err'); }
      });
      $('#p-parse').addEventListener('click', async () => {
        await lib();
        const text = $('#p-text').value;
        const c = mod.parsePasted(text, { title: $('#p-title').value.trim(), date: $('#p-date').value ? new Date($('#p-date').value) : new Date() });
        if (!c.turns.some((t) => t.role === 'user') || !c.turns.some((t) => t.role === 'assistant')) { toast('没有识别出"我"和"AI"两方。请在每段话前面写上「我：」或「AI：」。', 'err'); return; }
        $('#pv-agent').value = $('#p-agent').value;
        show([c], 'paste', `粘贴的对话 · ${c.turns.length} 段发言`);
      });
      $('#pv-q').addEventListener('input', render);
      $('#pv-agent').addEventListener('change', render);
      $('#pv-list').addEventListener('change', (e) => { if (e.target.classList.contains('pick')) { convs[+e.target.dataset.i]._on = e.target.checked; sync(); } });
      $('#pv-all').addEventListener('change', () => { const qv = $('#pv-q').value.trim().toLowerCase(); convs.forEach((c) => { if (!qv || c.title.toLowerCase().includes(qv)) c._on = $('#pv-all').checked; }); render(); });
      $('#pv-go').addEventListener('click', async () => {
        const agent = $('#pv-agent').value, slug = $('#pv-proj').value;
        const chosen = convs.filter((c) => c._on);
        if (!confirm(`把 ${chosen.length} 段对话导入第二大脑${slug ? `，归入「${projName(slug)}」` : '（未归类）'}？会在 GitHub 上生成一次提交。`)) return;
        const go = $('#pv-go'); go.disabled = true; go.textContent = '导入中…';
        try {
          let red = 0;
          const changes = [];
          for (const c of chosen) {
            const path = pathFor(c, agent);
            const old = state.files.get(path);
            const keep = !slug && old ? String(old.meta.project || '') : slug;
            const md = mod.toMarkdown(c, { agent, project: keep });
            red += md.redactions;
            changes.push({ path, content: md.text });
          }
          let nextHb = null;
          if (!state.hb.agents.some((a) => a.id === agent) && agent !== 'other') {
            nextHb = structuredClone(state.hb);
            const preset = IMPORT_AGENTS[agent];
            nextHb.agents.push({ id: agent, name: preset ? preset.name : agent, color: preset ? preset.color : '#9aa6b2' });
            changes.push({ path: 'hyperbrain.json', content: JSON.stringify(nextHb, null, 2) + '\n' });
          }
          await commitFiles(changes, `web: 导入 ${chosen.length} 段 ${agentName(agent)} 对话`);
          if (nextHb) applyHb(nextHb);
          toast(`已导入 ${chosen.length} 段对话${red ? `，替换了 ${red} 处疑似密钥` : ''}${state.mode === 'demo' ? '（示例模式）' : ''}`);
          location.hash = '#/transcripts' + (slug ? '?project=' + encodeURIComponent(slug) : '?agent=' + encodeURIComponent(agent));
        } catch (err) { toast(err.message, 'err'); go.disabled = false; go.textContent = '导入'; }
      });
    },
  };
}

// ---------- insights: cost & efficiency + risk radar ----------
function radarList(list, { limit = 100 } = {}) {
  if (!list.length) return empty('一切正常，没有需要留意的事。');
  return `<div class="radar">${list.slice(0, limit).map((r) => `<a class="radar-item lv-${r.level}" href="${r.href}"><span class="lv"></span>
    <span class="row-main"><span class="row-title">${esc(r.title)}</span><span class="radar-detail">${esc(r.detail)}</span></span></a>`).join('')}</div>`;
}

export function insightsView(params) {
  const n = needData(); if (n) return n;
  const tab = params.get('tab') || 'cost';
  const range = params.get('range') || 'all';
  const q = (k, v) => { const p = new URLSearchParams(params); p.set(k, v); return '#/insights?' + p.toString(); };
  const head = `<div class="page-head"><h1>洞察</h1><p class="muted">花了多少、谁擅长什么、哪里需要留意。数据来自会话记录和对话原文的文件头。</p></div>
    <div class="seg tabs"><a class="chip ${tab === 'cost' ? 'on' : ''}" href="${q('tab', 'cost')}">成本与效率</a><a class="chip ${tab === 'radar' ? 'on' : ''}" href="${q('tab', 'radar')}">风险雷达</a></div>`;
  return {
    title: '洞察',
    html: head + '<div id="ins"><p class="muted">计算中…</p></div>',
    async mount(el) {
      const I = await import('./insights.js');
      const C = await import('./charts.js');
      const box = el.querySelector('#ins');
      if (tab === 'radar') {
        const list = I.radar(state.model);
        const c = (l) => list.filter((r) => r.level === l).length;
        box.innerHTML = `<div class="tiles"><div class="tile"><span class="tile-k">需要尽快处理</span><span class="tile-v lv-text-high">${c('high')}</span></div>
          <div class="tile"><span class="tile-k">值得留意</span><span class="tile-v lv-text-mid">${c('mid')}</span></div><div class="tile"><span class="tile-k">小建议</span><span class="tile-v">${c('low')}</span></div></div>
          <section class="card">${radarList(list)}</section>
          <p class="muted small">规则：进行中的项目 21 天没有记录算停滞；"下一步"14 天没推进算搁置；交接单 2 天没人接手、接手 7 天没完成会提醒；不同记录里相似的问题出现 2 次以上会合并提醒；本月 token 超过前三个月平均 2 倍会提醒。</p>`;
        return;
      }
      const since = range === 'all' ? '' : new Date(Date.now() - +range * 864e5).toISOString().slice(0, 10);
      const u = I.usage(state.model.items, { since });
      const t = u.total;
      const avg = (a, b) => (b ? a / b : 0);
      const fmtMin = (m) => (m >= 60 ? `${(m / 60).toFixed(1)} 小时` : `${Math.round(m)} 分钟`);
      const projRows = [...u.byProject].sort((a, b) => b[1].tokens - a[1].tokens || b[1].n - a[1].n);
      const maxTok = Math.max(1, ...projRows.map(([, v]) => v.tokens));
      const agentRows = [...u.byAgent].sort((a, b) => b[1].n - a[1].n);
      const months = [...u.byMonth.keys()].sort().slice(-12);
      const tasks = [...I.TASKS.map(([k, l]) => [k, l]), ['other', '其他']];
      const agentsUsed = agentRows.map(([a]) => a);
      const cell = (a, k) => u.matrix.get(`${a}|${k}`);
      const maxCell = Math.max(1, ...[...u.matrix.values()].map((v) => v.n));
      box.innerHTML = `
        <div class="filters">${[['30', '30 天'], ['90', '90 天'], ['365', '一年'], ['all', '全部']].map(([v, l]) => `<a class="chip ${v === range ? 'on' : ''}" href="${q('range', v)}">${l}</a>`).join('')}</div>
        <div class="tiles">
          <div class="tile"><span class="tile-k">Token</span><span class="tile-v">${C.compact(t.tokens)}</span><span class="tile-s">${t.tokens.toLocaleString()}</span></div>
          <div class="tile"><span class="tile-k">记录的费用</span><span class="tile-v">${t.cost ? '$' + t.cost.toFixed(2) : '—'}</span><span class="tile-s">会话记录里填的 cost_usd</span></div>
          <div class="tile"><span class="tile-k">记录的时长</span><span class="tile-v">${t.minutes ? fmtMin(t.minutes) : '—'}</span><span class="tile-s">会话记录里填的 duration_min</span></div>
          <div class="tile"><span class="tile-k">对话轮数</span><span class="tile-v">${t.turns.toLocaleString()}</span><span class="tile-s">${t.actions.toLocaleString()} 次 AI 操作</span></div>
          <div class="tile"><span class="tile-k">记录</span><span class="tile-v">${t.n}</span><span class="tile-s">${t.sessions} 会话 · ${t.transcripts} 原文</span></div>
        </div>
        <section class="card"><h2>每月 token <span class="muted small">按智能体分色</span></h2>
          ${C.stackedColumns(months.map((m) => ({ label: m.slice(2).replace('-', '/'), parts: agentsUsed.map((a) => ({ key: a, value: u.byMonth.get(m).get(a) || 0 })) })))}
          <div class="legend">${agentsUsed.map((a) => `<span><i style="background:${agentColor(a)}"></i>${esc(agentName(a))}</span>`).join('')}</div></section>
        <section class="card scroll-x"><h2>每个项目</h2>
          <table class="data-table"><thead><tr><th>项目</th><th>Token</th><th></th><th>费用</th><th>时长</th><th>会话</th><th>原文</th><th>最近</th></tr></thead><tbody>
          ${projRows.map(([slug, v]) => `<tr><td>${slug ? `<a href="#/project/${encodeURIComponent(slug)}">${esc(projName(slug))}</a>` : '<span class="muted">未归类</span>'}</td>
            <td class="num">${v.tokens ? v.tokens.toLocaleString() : '—'}</td><td class="bar-cell"><span class="bar-track"><span class="bar-fill" style="width:${(v.tokens / maxTok) * 100}%;background:${slug ? projectColor(slug) : 'var(--faint)'}"></span></span></td>
            <td class="num">${v.cost ? '$' + v.cost.toFixed(2) : '—'}</td><td class="num">${v.minutes ? fmtMin(v.minutes) : '—'}</td><td class="num">${v.sessions}</td><td class="num">${v.transcripts}</td><td class="num muted">${esc(fmtDate(v.last).slice(0, 10))}</td></tr>`).join('')}
          </tbody></table></section>
        <section class="card scroll-x"><h2>每个智能体</h2>
          <table class="data-table"><thead><tr><th>智能体</th><th>记录</th><th>Token</th><th>每段对话平均 token</th><th>平均轮数</th><th>每轮操作</th><th>平均时长</th><th>平均评分</th></tr></thead><tbody>
          ${agentRows.map(([a, v]) => `<tr><td><span class="th-agent" style="--c:${agentColor(a)}">${esc(agentName(a))}</span></td><td class="num">${v.n}</td><td class="num">${C.compact(v.tokens)}</td>
            <td class="num">${v.transcripts ? C.compact(avg(v.tokens, v.n)) : '—'}</td><td class="num">${v.transcripts ? avg(v.turns, v.transcripts).toFixed(1) : '—'}</td><td class="num">${v.turns ? avg(v.actions, v.turns).toFixed(1) : '—'}</td>
            <td class="num">${v.minutes ? fmtMin(avg(v.minutes, v.sessions)) : '—'}</td><td class="num">${v.ratingN ? '★ ' + avg(v.ratingSum, v.ratingN).toFixed(1) : '—'}</td></tr>`).join('')}
          </tbody></table></section>
        <section class="card scroll-x"><h2>谁在做什么 <span class="muted small">按标题、标签和第一句话猜任务类型；格子越亮次数越多</span></h2>
          <table class="data-table matrix"><thead><tr><th></th>${tasks.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
          ${agentsUsed.map((a) => `<tr><td><span class="th-agent" style="--c:${agentColor(a)}">${esc(agentName(a))}</span></td>${tasks.map(([k, l]) => { const v = cell(a, k); return `<td class="mx" style="--a:${v ? (0.12 + 0.6 * v.n / maxCell).toFixed(2) : 0}" title="${v ? esc(`${agentName(a)} · ${l}：${v.n} 次${v.tokens ? `，平均 ${C.compact(v.tokens / v.n)} token` : ''}${v.turns ? `，平均 ${(v.turns / Math.max(1, v.transcripts)).toFixed(1)} 轮` : ''}${v.ratingN ? `，平均评分 ${(v.ratingSum / v.ratingN).toFixed(1)}` : ''}`) : ''}">${v ? v.n : ''}</td>`; }).join('')}</tr>`).join('')}
          </tbody></table>
          <p class="muted small">这里只统计次数和用量，不代表做得好不好。在会话记录的文件头里填 <code>rating: 1-5</code>，"平均评分"就会出现，之后可以看出谁在哪类任务上更靠谱。</p></section>
        ${u.byModel.size ? `<section class="card"><h2>模型</h2>${bars([...u.byModel].sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 10).map(([m, v]) => ({ label: m, value: v.tokens || v.n, color: 'var(--accent)' })))}<p class="muted small">有 token 数据时按 token，否则按记录数。</p></section>` : ''}`;
    },
  };
}

// ---------- time replay of one project ----------
export function replayView(slug) {
  const n = needData(); if (n) return n;
  const p = project(slug);
  if (!p) return { title: '找不到', html: empty(`找不到项目 ${esc(slug)}。`) };
  const events = [...p.sessions, ...p.docs, ...p.transcripts, ...p.handoffs].filter((i) => i.date).sort((a, b) => a.date.localeCompare(b.date));
  if (!events.length) return { title: '时间回放', html: `<div class="crumbs"><a href="#/project/${encodeURIComponent(slug)}">${esc(p.name)}</a> / 时间回放</div>` + empty('这个项目还没有带日期的记录，没法回放。') };
  return {
    title: `${p.name} · 时间回放`,
    html: `<div class="crumbs"><a href="#/projects">项目</a> / <a href="#/project/${encodeURIComponent(slug)}">${esc(p.name)}</a> / 时间回放</div>
      <div class="page-head"><h1>${esc(p.name)} <span class="muted">时间回放</span></h1>
        <div class="actions"><button class="btn primary" id="rp-play">▶ 播放</button><select id="rp-speed"><option value="1">1×</option><option value="2" selected>2×</option><option value="5">5×</option></select></div></div>
      <section class="card replay-stage">
        <div class="rp-date"><span id="rp-day"></span><span class="muted" id="rp-step"></span></div>
        <div id="rp-chart"></div>
        <input type="range" id="rp-range" min="0" max="${events.length - 1}" value="0" aria-label="拖动时间">
        <p class="muted small">拖动滑块、点图上的点，或用键盘 ← → 一步步看。</p>
      </section>
      <div class="grid-2 wide-left">
        <section class="card"><div id="rp-event"></div></section>
        <section class="card"><h2>到这一刻为止</h2><div id="rp-stats"></div>
          <h2 class="rp-h2">当时的项目卡片</h2><div id="rp-readme">${state.mode === 'live' ? '<button class="btn small" id="rp-hist">加载项目卡片的历史版本</button><p class="muted small">从 GitHub 读取 README 的修改历史（会用掉十几到几十次 API 请求）。</p>' : '<p class="muted small">示例模式没有修改历史。连接真实数据后，这里会显示每个时刻项目卡片上写的"当前进展"和"下一步"。</p>'}</div></section>
      </div>`,
    mount(el, app) {
      const $ = (s) => el.querySelector(s);
      const t = (it) => new Date(it.date.length <= 10 ? it.date + 'T12:00' : it.date).getTime();
      const t0 = t(events[0]), t1 = Math.max(t(events[events.length - 1]), t0 + 864e5);
      const W = 900, H = 170, L = 10, R = 10, T = 14, B = 24;
      const x = (ts) => L + ((ts - t0) / (t1 - t0)) * (W - L - R);
      const y = (k) => H - B - (k / events.length) * (H - B - T);
      let path = `M ${x(t0)} ${y(0)}`;
      events.forEach((e, i) => { path += ` L ${x(t(e))} ${y(i)} L ${x(t(e))} ${y(i + 1)}`; });
      const dots = events.map((e, i) => `<circle class="rp-dot" data-i="${i}" cx="${x(t(e))}" cy="${y(i + 1)}" r="${e.kind === 'session' ? 5.5 : 4.5}" fill="${agentColor(e.agent || 'other')}"><title>${esc(`${fmtDate(e.date)} · ${KIND[kindOf(e)] || e.kind} · ${e.title}`)}</title></circle>`).join('');
      const ticks = []; const span = t1 - t0; const step = span > 300 * 864e5 ? 'm3' : span > 60 * 864e5 ? 'm' : 'w';
      for (let d = new Date(t0); d.getTime() <= t1; ) {
        if (step === 'w') { ticks.push(new Date(d)); d.setDate(d.getDate() + 7); } else { d = new Date(d.getFullYear(), d.getMonth() + (ticks.length ? (step === 'm3' ? 3 : 1) : 1), 1); if (d.getTime() <= t1) ticks.push(new Date(d)); }
      }
      $('#rp-chart').innerHTML = `<svg class="rp-svg" viewBox="0 0 ${W} ${H}">
        ${ticks.map((d) => `<line class="tl-grid" x1="${x(d.getTime())}" x2="${x(d.getTime())}" y1="${T}" y2="${H - B}"/><text class="tl-tick" x="${x(d.getTime()) + 3}" y="${H - 8}">${d.getMonth() + 1}/${d.getDate()}</text>`).join('')}
        <path class="rp-area" d="${path} L ${x(t1)} ${y(events.length)} L ${x(t1)} ${H - B} L ${x(t0)} ${H - B} Z"/><path class="rp-line" d="${path}"/>
        <line id="rp-cursor" class="rp-cursor" y1="${T - 6}" y2="${H - B}"/>${dots}</svg>`;
      const svg = $('.rp-svg');
      let readmeHist = null;   // [{ date, text }]
      const sectionList = (body, h) => section(body, h).split('\n').map((l) => l.replace(/^\s*([-*]|\d+[.、)])\s*/, '').trim()).filter(Boolean);
      const show = (i) => {
        const e = events[i];
        $('#rp-range').value = i;
        $('#rp-day').textContent = fmtDate(e.date);
        const days = Math.floor((t(e) - t0) / 864e5) + 1;
        $('#rp-step').textContent = ` · 第 ${days} 天 · 第 ${i + 1}/${events.length} 条`;
        const cx = x(t(e));
        const cur = svg.querySelector('#rp-cursor'); cur.setAttribute('x1', cx); cur.setAttribute('x2', cx);
        svg.querySelectorAll('.rp-dot').forEach((d) => { const k = +d.dataset.i; d.classList.toggle('future', k > i); d.classList.toggle('now', k === i); });
        const parts = e.kind === 'session' ? ['AI 做了什么', '结果', '决定与原因'].map((h) => [h, section(e.body, h)]).filter(([, v]) => v)
          : e.kind === 'handoff' ? [['接下来具体要做', section(e.body, '接下来具体要做')]] : [];
        const excerpt = parts.length ? parts.map(([h, v]) => `<h3>${h}</h3><p>${esc(plain(v, 220))}</p>`).join('') : `<p>${esc(plain(e.kind === 'transcript' ? e.body.replace(/^###\s+(我|AI)\b[^\n]*$/gm, '') : e.body, 320))}</p>`;
        const recent = events.slice(Math.max(0, i - 5), i).reverse();
        $('#rp-event').innerHTML = `<div class="rp-kind"><span class="kind k-${kindOf(e)}">${KIND[kindOf(e)] || e.kind}</span><span class="muted small">${esc(agentName(e.agent))} · ${esc(fmtDate(e.date))}</span></div>
          <h2 class="rp-title"><a href="${fileHref(e.path)}">${esc(e.title)}</a></h2><div class="rp-excerpt">${excerpt}</div>
          ${recent.length ? `<h3>在这之前</h3><div class="rows">${recent.map((r, k) => `<a class="row" style="opacity:${1 - k * 0.15}" href="${fileHref(r.path)}"><span class="dot" style="background:${agentColor(r.agent || 'other')}"></span><span class="row-main"><span class="row-title">${esc(r.title)}</span></span><span class="row-meta"><span>${esc(fmtDate(r.date))}</span></span></a>`).join('')}</div>` : ''}`;
        const upto = events.slice(0, i + 1);
        const by = new Map(); upto.forEach((u) => by.set(u.agent || 'other', (by.get(u.agent || 'other') || 0) + 1));
        const cnt = (k) => upto.filter((u) => u.kind === k).length;
        const tok = upto.reduce((a, u) => a + (Number(u.meta.tokens) || 0), 0);
        $('#rp-stats').innerHTML = `<div class="facts rp-facts"><div><span>天数</span><b>${days}</b></div><div><span>会话</span><b>${cnt('session')}</b></div><div><span>文档</span><b>${cnt('doc')}</b></div><div><span>对话原文</span><b>${cnt('transcript')}</b></div>${tok ? `<div><span>Token</span><b>${tok.toLocaleString()}</b></div>` : ''}</div>`
          + bars([...by].sort((a, b) => b[1] - a[1]).map(([a, v]) => ({ label: agentName(a), value: v, color: agentColor(a) })));
        if (readmeHist) {
          const v = [...readmeHist].reverse().find((h) => new Date(h.date).getTime() <= t(e) + 60000) || readmeHist[0];
          const prog = sectionList(v.text, '当前进展'), next = sectionList(v.text, '下一步');
          $('#rp-readme').innerHTML = `<p class="muted small">项目卡片在 ${esc(fmtDate(v.date))} 的版本</p><h3>当前进展</h3>${prog.length ? `<ul>${prog.map((l) => `<li>${esc(plain(l, 120))}</li>`).join('')}</ul>` : '<p class="muted">（空）</p>'}<h3>下一步</h3>${next.length ? `<ul>${next.map((l) => `<li>${esc(plain(l, 120))}</li>`).join('')}</ul>` : '<p class="muted">（空）</p>'}`;
        }
      };
      let i = 0, timer = null;
      const stop = () => { clearInterval(timer); timer = null; $('#rp-play').textContent = '▶ 播放'; };
      const play = () => {
        if (i >= events.length - 1) i = 0;
        $('#rp-play').textContent = '❚❚ 暂停';
        timer = setInterval(() => { if (i >= events.length - 1) { stop(); return; } show(++i); }, 1000 / +$('#rp-speed').value);
      };
      $('#rp-play').addEventListener('click', () => (timer ? stop() : play()));
      $('#rp-speed').addEventListener('change', () => { if (timer) { stop(); play(); } });
      $('#rp-range').addEventListener('input', (e) => { stop(); i = +e.target.value; show(i); });
      svg.addEventListener('click', (e) => { const d = e.target.closest('.rp-dot'); if (d) { stop(); i = +d.dataset.i; show(i); } });
      const onKey = (e) => { if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.id !== 'rp-range') return; if (e.key === 'ArrowRight' && i < events.length - 1) { stop(); show(++i); e.preventDefault(); } if (e.key === 'ArrowLeft' && i > 0) { stop(); show(--i); e.preventDefault(); } };
      document.addEventListener('keydown', onKey);
      app.onLeave(() => { stop(); document.removeEventListener('keydown', onKey); });
      const hist = $('#rp-hist');
      if (hist) hist.addEventListener('click', async () => {
        hist.disabled = true; hist.textContent = '读取中…';
        try {
          const commits = (await gh.fileCommits(state.cfg, p.path, 40)).reverse();
          const out = [];
          for (const c of commits) out.push({ date: c.commit.committer.date, text: await gh.fileAt(state.cfg, p.path, c.sha) });
          readmeHist = out.length ? out : null;
          if (!readmeHist) $('#rp-readme').innerHTML = '<p class="muted">没有找到修改历史。</p>';
          show(i);
        } catch (e) { toast(e.message, 'err'); hist.disabled = false; hist.textContent = '加载项目卡片的历史版本'; }
      });
      show(0);
    },
  };
}

// ---------- "why" — find the records that explain a decision ----------
function passagesOf(items, bodies) {
  const docs = [];
  for (const it of items) {
    const body = bodies.get(it.path) ?? it.body;
    const decision = it.subtype === 'decision';
    paragraphs(body).forEach((para, i) => {
      if (para.text.length < 12) return;
      const me = /^我(\s|·|$)/.test(para.heading);
      let boost = 1;
      if (decision) boost *= 1.8;
      if (/决定|原因|决策|取舍/.test(para.heading)) boost *= 1.6;
      if (REASON_RE.test(para.text)) boost *= 1.3;
      if (me) boost *= 0.8;
      if (it.kind === 'project') boost *= 0.9;
      docs.push({ id: `${it.path}#${i}`, text: `${it.title}\n${para.heading}\n${para.text}`, it, para, boost });
    });
  }
  return docs;
}

export function whyView(params) {
  const n = needData(); if (n) return n;
  const qv = params.get('q') || '';
  const proj = params.get('project') || '';
  return {
    title: '为什么',
    html: `<div class="page-head"><h1>为什么</h1><p class="muted">问"当初为什么这样做"，从决策记录、会话记录和对话原文里找出原话，并标明出处。这里只负责找证据；想要一段总结，把结果交给 AI，它会只根据这些原文回答。</p></div>
      <form id="wf" class="card why-form"><input id="wq" value="${esc(qv)}" placeholder="例如：为什么用 GitHub Pages 而不是自己的服务器？" autocomplete="off">
        <select id="wp"><option value="">全部项目</option>${state.model.projects.map((p) => `<option value="${esc(p.slug)}" ${p.slug === proj ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <button class="btn primary">找原因</button></form>
      <div id="why-out"></div>`,
    async mount(el) {
      el.querySelector('#wf').addEventListener('submit', (e) => {
        e.preventDefault();
        const p = new URLSearchParams(); p.set('q', el.querySelector('#wq').value.trim()); if (el.querySelector('#wp').value) p.set('project', el.querySelector('#wp').value);
        location.hash = '#/why?' + p.toString();
      });
      if (!qv) { el.querySelector('#wq').focus(); el.querySelector('#why-out').innerHTML = `<div class="card muted small why-tips"><b>可以这样问</b><ul><li>为什么数据和网页要分成两个仓库？</li><li>登录为什么不用第三方 OAuth？</li><li>当初为什么放弃了 SQLite？</li></ul>在命令行里，智能体用 <code>node tools/why.mjs "&lt;问题&gt;" --project &lt;项目&gt; --agent &lt;ID&gt;</code> 做同样的事。</div>`; return; }
      const out = el.querySelector('#why-out');
      const scope = state.model.items.filter((i) => ['project', 'session', 'doc', 'transcript', 'handoff'].includes(i.kind) && (!proj || i.project === proj));
      out.innerHTML = '<p class="muted">正在读取全文…</p>';
      const bodies = await fullBodies(scope.filter((i) => i.kind === 'transcript'), (d, t) => { out.innerHTML = `<p class="muted">正在读取对话原文全文 ${d}/${t}…</p>`; });
      const docs = passagesOf(scope, bodies);
      const idx = new Index(docs);
      const seen = new Map();
      const hits = idx.search(qv, { limit: 60 }).map((h) => ({ ...h, score: h.score * h.doc.boost })).sort((a, b) => b.score - a.score)
        .filter((h) => { const k = h.doc.it.path; seen.set(k, (seen.get(k) || 0) + 1); return seen.get(k) <= 3; }).slice(0, 12);
      if (!hits.length) { out.innerHTML = empty('没有找到相关记录。可能当时没有记下原因，或者换个说法再试试。'); return; }
      const brief = `问题：${qv}\n\n下面是我第二大脑里的原始记录。请只根据这些原文回答"为什么"，每个结论后用 [编号] 标出来源；原文里没写原因的部分请直接说"记录里没有写原因"，不要猜。\n\n` +
        hits.map((h, i) => `[${i + 1}] ${KIND[kindOf(h.doc.it)] || h.doc.it.kind} · ${fmtDate(h.doc.it.date) || '无日期'} · ${h.doc.it.path}${h.doc.para.heading ? ' › ' + h.doc.para.heading : ''}\n${h.doc.para.text}`).join('\n\n');
      out.innerHTML = `<div class="section-head"><p class="muted">在 ${docs.length.toLocaleString()} 段文字里找到最相关的 ${hits.length} 段</p><button class="btn" id="brief">复制给 AI 总结</button></div>
        <div class="why-list">${hits.map((h, i) => { const it = h.doc.it; return `<article class="card why-hit">
          <div class="why-head"><span class="why-n">[${i + 1}]</span><span class="kind k-${kindOf(it)}">${KIND[kindOf(it)] || it.kind}</span><a href="${fileHref(it.path)}">${esc(it.title)}</a>
            <span class="muted small">${esc([it.project ? projName(it.project) : '', agentName(it.agent), fmtDate(it.date)].filter(Boolean).join(' · '))}</span></div>
          ${h.doc.para.heading ? `<div class="why-sec">${esc(h.doc.para.heading)}</div>` : ''}
          <div class="why-text">${highlight(esc(h.doc.para.text.length > 900 ? h.doc.para.text.slice(0, 900) + '…' : h.doc.para.text), qv)}</div></article>`; }).join('')}</div>`;
      out.querySelector('#brief').addEventListener('click', () => copy(brief, '已复制：问题和 12 段原文，粘贴给任何 AI 即可'));
    },
  };
}

// ---------- shared index for "search by meaning" and "similar content" ----------
let semCache = { model: null, idx: null };
function semanticIndex() {
  if (semCache.model === state.model) return semCache.idx;
  const docs = state.model.items.filter((i) => i.kind !== 'inbox').map((it) => ({
    id: it.path, it,
    text: `${it.title}\n${it.title}\n${it.tags.join(' ')}\n${(it.kind === 'transcript' ? it.body.replace(/^###\s+(我|AI)\b[^\n]*$/gm, '') : it.body).slice(0, 6000)}`,
  }));
  semCache = { model: state.model, idx: new Index(docs) };
  return semCache.idx;
}
export function similarItems(path, limit = 6) {
  return semanticIndex().similar(path, { limit, filter: (d) => d.it.kind !== 'project' || true });
}

// ---------- showcase: a public, privacy-scrubbed page for one project ----------
export function showcaseView(params) {
  const n = needData(); if (n) return n;
  const list = state.model.projects.filter((p) => p.exists);
  const slug = params.get('project') || (list[0] && list[0].slug) || '';
  const p = project(slug);
  if (!p) return { title: '作品集', html: empty('还没有项目。') };
  const cfg = getConfig();
  const chk = (id, label, on = true) => `<label class="check"><input type="checkbox" id="o-${id}" ${on ? 'checked' : ''}> ${label}</label>`;
  return {
    title: '作品集',
    html: `<div class="page-head"><h1>作品集</h1><p class="muted">把一个项目整理成一页可以公开给别人看的介绍：只放你勾选的部分，对话原文一律不放，邮箱、本地路径、IP、密钥、私有仓库名会自动去掉。生成的是一个独立的 HTML 文件。</p></div>
      <div class="sc-layout">
        <form class="card form sc-form" id="sc">
          <label>项目<select id="o-project">${list.map((x) => `<option value="${esc(x.slug)}" ${x.slug === slug ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
          <label>展示标题<input id="o-title" value="${esc(p.name)}"></label>
          <label>一句话介绍<textarea id="o-intro" rows="3">${esc(plain(p.body.replace(/^#.*$/m, '').split(/^##/m)[0], 300))}</textarea></label>
          <label>署名（可选）<input id="o-author" placeholder="例如：你的名字或网名"></label>
          <div class="sc-checks"><b>包含哪些部分</b>${chk('stats', '数字概览')}${chk('tokens', '其中显示 token 用量', false)}${chk('about', '项目介绍')}${chk('progress', '做到了哪里（当前进展）')}${chk('decisions', '关键决策')}${chk('timeline', '历程（会话标题）')}${chk('agents', '显示用了哪些 AI')}${chk('next', '接下来（下一步）', false)}</div>
          ${p.repos.length ? `<div class="sc-checks"><b>哪些仓库是公开的</b><span class="muted small">没勾的仓库名会被当成隐私去掉</span>${p.repos.map((r) => `<label class="check"><input type="checkbox" class="o-repo" value="${esc(r)}"> ${esc(r)}</label>`).join('')}</div>` : ''}
          <label>额外要隐去的词（逗号分隔，例如真实姓名、公司名）<input id="o-hide"></label>
          <p class="muted small" id="sc-hits"></p>
          <div class="actions"><button type="button" class="btn primary" id="sc-dl">下载 HTML</button><button type="button" class="btn" id="sc-save">存进第二大脑</button></div>
          <details class="rules"><summary>怎么公开发布到网上？</summary>
            <p class="muted small">先点"存进第二大脑"，然后在第二大脑文件夹运行下面的命令。它会再检查一遍隐私、要你确认，然后发布到 <code>https://${esc(cfg.owner.toLowerCase())}.github.io/HyperBrain_UI/showcase/${esc(slug)}.html</code>。也可以把下载的 HTML 发给别人，或者放到任何网站上。</p>
            <div class="ctx-line"><code id="sc-cmd">node tools/showcase.mjs publish ${esc(slug)}</code><button type="button" class="btn small" data-copy="sc-cmd">复制</button></div></details>
        </form>
        <section class="card sc-preview"><div class="section-head"><h2>预览</h2><span class="muted small">发布出去就是这个样子（会随系统切换深浅色）</span></div><div id="sc-host"></div></section>
      </div>`,
    async mount(el) {
      const { buildShowcase } = await import('./showcase.js');
      const $ = (s) => el.querySelector(s);
      const host = $('#sc-host').attachShadow({ mode: 'open' });
      let current = '';
      const opts = () => {
        const on = (id) => !!($('#o-' + id) && $('#o-' + id).checked);
        const repos = [...el.querySelectorAll('.o-repo')];
        return {
          title: $('#o-title').value.trim(), intro: $('#o-intro').value.trim(), author: $('#o-author').value.trim(),
          stats: on('stats'), tokens: on('tokens'), about: on('about'), progress: on('progress'), decisions: on('decisions'), timeline: on('timeline'), agents: on('agents'), next: on('next'), repos: true,
          publicRepos: repos.filter((r) => r.checked).map((r) => r.value),
          privateRepos: [`${cfg.owner}/${cfg.repo}`, ...repos.filter((r) => !r.checked).map((r) => r.value)],
          hide: $('#o-hide').value.split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
        };
      };
      const update = () => {
        const { html, hits } = buildShowcase(p, state.model, opts());
        current = html;
        host.innerHTML = html.replace(/^[\s\S]*?<style>/, '<style>').replace(/<\/head>\s*<body>/, '').replace(/<\/body>\s*<\/html>\s*$/, '').replace(':root{', ':host{display:block;').replace(':root{', ':host{').replace('html,body{', ':host{');
        $('#sc-hits').textContent = hits ? `已自动去掉 ${hits} 处可能的隐私内容。` : '没有发现需要去掉的隐私内容。';
      };
      $('#o-project').addEventListener('change', (e) => { location.hash = '#/showcase?project=' + encodeURIComponent(e.target.value); });
      $('#sc').addEventListener('input', update);
      $('#sc').addEventListener('change', update);
      $('#sc-dl').addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([current], { type: 'text/html' }));
        a.download = `${slug}.html`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
      $('#sc-save').addEventListener('click', async () => {
        const b = $('#sc-save'); b.disabled = true;
        try {
          await commitFiles([{ path: `showcase/${slug}.html`, content: current }], `web: 生成 ${slug} 的作品集页面`);
          toast(`已存到第二大脑的 showcase/${slug}.html${state.mode === 'demo' ? '（示例模式）' : ''}`);
        } catch (e) { toast(e.message, 'err'); }
        b.disabled = false;
      });
      el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(el.querySelector('#' + b.dataset.copy).textContent)));
      update();
    },
  };
}
