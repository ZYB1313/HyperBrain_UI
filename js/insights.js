// Numbers and warnings computed from the brain: cost/efficiency per project, agent and task type,
// and a "risk radar" of things that need attention.
import { section } from './store.js';
import { Index, paragraphs } from './text.js';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const day = (d) => String(d || '').slice(0, 10);
const daysSince = (d) => { if (!d) return Infinity; const t = new Date(String(d).length <= 10 ? d + 'T12:00' : d).getTime(); return (Date.now() - t) / 864e5; };

// Task types guessed from titles, tags and the first message.
export const TASKS = [
  ['bug', '修问题', /bug|修复|修好|报错|错误|异常|崩溃|失败|fix|error|crash|issue|排查/i],
  ['feature', '做新功能', /新增|添加|实现|支持|功能|开发|feature|add|implement|build|做一个|写一个/i],
  ['refactor', '重构整理', /重构|重写|整理|优化代码|拆分|refactor|cleanup|rewrite/i],
  ['ui', '界面设计', /界面|页面|样式|布局|设计|视觉|配色|ui|css|layout|design|style|前端/i],
  ['test', '测试', /测试|单测|用例|test|jest|pytest|e2e/i],
  ['docs', '文档写作', /文档|说明|指南|readme|注释|写作|文章|docs?|guide|blog|博客/i],
  ['ops', '部署配置', /部署|上线|发布|配置|环境|ci|docker|deploy|config|setup|脚本|ssh|git/i],
  ['data', '数据与爬虫', /数据|爬虫|抓取|数据库|sql|分析|报表|chart|crawler|scrape|data/i],
  ['research', '调研问答', /调研|研究|比较|选型|为什么|怎么|如何|解释|是什么|research|compare|why|how/i],
];
export function taskOf(it) {
  const hay = `${it.title}\n${(it.tags || []).join(' ')}\n${it.kind === 'transcript' ? String(it.body || '').slice(0, 400) : ''}`;
  for (const [k, , re] of TASKS) if (re.test(hay)) return k;
  return 'other';
}

export function usage(items, { since = '' } = {}) {
  const acts = items.filter((i) => (i.kind === 'session' || i.kind === 'transcript') && (!since || day(i.date) >= since));
  const rec = (it) => ({
    tokens: num(it.meta.tokens),
    cost: num(it.meta.cost_usd),
    minutes: num(it.meta.duration_min),
    turns: num(it.meta.turns),
    actions: num(it.meta.actions),
    rating: num(it.meta.rating),
  });
  const blank = () => ({ n: 0, sessions: 0, transcripts: 0, tokens: 0, cost: 0, minutes: 0, turns: 0, actions: 0, ratingSum: 0, ratingN: 0, last: '' });
  const addTo = (acc, it) => {
    const r = rec(it);
    acc.n++; acc[it.kind === 'session' ? 'sessions' : 'transcripts']++;
    acc.tokens += r.tokens; acc.cost += r.cost; acc.minutes += r.minutes; acc.turns += r.turns; acc.actions += r.actions;
    if (r.rating) { acc.ratingSum += r.rating; acc.ratingN++; }
    if ((it.date || '') > acc.last) acc.last = it.date;
  };
  const total = blank(), byProject = new Map(), byAgent = new Map(), byModel = new Map(), byMonth = new Map(), matrix = new Map();
  for (const it of acts) {
    addTo(total, it);
    const p = it.project || '';
    if (!byProject.has(p)) byProject.set(p, blank()); addTo(byProject.get(p), it);
    const a = it.agent || 'other';
    if (!byAgent.has(a)) byAgent.set(a, blank()); addTo(byAgent.get(a), it);
    if (it.meta.model) { const m = String(it.meta.model); if (!byModel.has(m)) byModel.set(m, blank()); addTo(byModel.get(m), it); }
    const mo = day(it.date).slice(0, 7);
    if (mo) { if (!byMonth.has(mo)) byMonth.set(mo, new Map()); const mm = byMonth.get(mo); mm.set(a, (mm.get(a) || 0) + rec(it).tokens); }
    const k = `${a}|${taskOf(it)}`;
    if (!matrix.has(k)) matrix.set(k, blank()); addTo(matrix.get(k), it);
  }
  return { total, byProject, byAgent, byModel, byMonth, matrix, count: acts.length };
}

// ---------------------------------------------------------------- risk radar
// Each finding: { level: 'high' | 'mid' | 'low', title, detail, href }
export function radar(model, { stallDays = 21, nextDays = 14 } = {}) {
  const out = [];
  const enc = encodeURIComponent;
  for (const p of model.projects.filter((x) => x.exists)) {
    const idle = daysSince(p.lastActivity);
    const next = section(p.body, '下一步').split('\n').map((l) => l.replace(/^\s*([-*]|\d+[.、)])\s*/, '').trim()).filter(Boolean);
    if ((p.status === 'active') && idle >= stallDays) {
      out.push({ level: idle >= stallDays * 2 ? 'high' : 'mid', title: `「${p.name}」已经 ${Math.floor(idle)} 天没有动静`, detail: next.length ? `搁置的下一步：${next.slice(0, 2).join('；')}` : '项目状态还是"进行中"，要不要改成暂停？', href: `#/project/${enc(p.slug)}` });
    } else if (p.status === 'active' && next.length && idle >= nextDays) {
      out.push({ level: 'mid', title: `「${p.name}」的下一步搁置了 ${Math.floor(idle)} 天`, detail: next.slice(0, 2).join('；'), href: `#/project/${enc(p.slug)}` });
    }
    if (p.status === 'active' && !next.length) out.push({ level: 'low', title: `「${p.name}」没有写"下一步"`, detail: '智能体接手时不知道从哪开始。', href: `#/edit/${encodeURI(p.path)}` });
    if (!p.agents.length) out.push({ level: 'low', title: `「${p.name}」没有授权任何智能体`, detail: '按规则，所有 AI 都不会读写它。', href: '#/agents' });
    if (p.status === 'active' && !(Array.isArray(p.meta.local_paths) ? p.meta.local_paths : p.meta.local_paths ? [p.meta.local_paths] : []).length) {
      out.push({ level: 'low', title: `「${p.name}」没有填本地文件夹`, detail: 'AI 在项目文件夹里工作时认不出它，对话原文也不会自动归入。', href: `#/edit/${encodeURI(p.path)}` });
    }
    for (const h of p.handoffs) {
      const st = String(h.meta.status || 'open');
      if (st === 'open' && daysSince(h.date) >= 2) out.push({ level: daysSince(h.date) >= 7 ? 'high' : 'mid', title: `交接单「${h.title}」${Math.floor(daysSince(h.date))} 天没人接手`, detail: `${p.name} · 交给 ${h.meta.to || '任何智能体'}`, href: `#/file/${encodeURI(h.path)}` });
      if (st === 'taken' && daysSince(h.meta.taken_at || h.date) >= 7) out.push({ level: 'mid', title: `交接单「${h.title}」接手 ${Math.floor(daysSince(h.meta.taken_at || h.date))} 天还没完成`, detail: `${p.name} · ${h.meta.taken_by || ''} 接手`, href: `#/file/${encodeURI(h.path)}` });
    }
  }

  // Repeated problems: bug docs + "问题与解决" bullets from sessions, grouped by similarity.
  const probs = [];
  for (const it of model.items) {
    if (it.kind === 'doc' && it.subtype === 'bug') probs.push({ id: it.path, text: `${it.title}\n${String(it.body).slice(0, 600)}`, it, label: it.title });
    if (it.kind === 'session') {
      section(it.body, '问题与解决').split('\n').map((l) => l.replace(/^\s*[-*]\s*/, '').trim()).filter((l) => l.length > 6).forEach((l, i) => probs.push({ id: `${it.path}#${i}`, text: l, it, label: l }));
    }
  }
  if (probs.length > 1) {
    const idx = new Index(probs);
    const used = new Set();
    const clusters = [];
    for (const pr of probs) {
      if (used.has(pr.id)) continue;
      const sims = idx.similar(pr.id, { limit: 8 }).filter((s) => s.score >= 0.32 && s.doc.it.path !== pr.it.path && !used.has(s.doc.id));
      if (!sims.length) continue;
      const group = [pr, ...sims.map((s) => s.doc)];
      group.forEach((g) => used.add(g.id));
      const projects = [...new Set(group.map((g) => g.it.project).filter(Boolean))];
      const labels = [...new Set(group.map((g) => String(g.label).slice(0, 36)))];
      clusters.push({ level: group.length >= 4 ? 'high' : 'mid', size: group.length, title: `类似的问题出现了 ${group.length} 次`, detail: `${labels.slice(0, 3).map((l) => `"${l}"`).join('、')}${projects.length ? ' · ' + projects.join('、') : ''}。也许值得写一篇问题记录或加个测试。`, href: `#/file/${encodeURI(pr.it.path)}`, group: group.map((g) => g.it.path) });
    }
    out.push(...clusters.sort((a, b) => b.size - a.size).slice(0, 5));
  }

  const loose = model.items.filter((i) => i.kind === 'transcript' && !i.project).length;
  if (loose) out.push({ level: 'low', title: `${loose} 段对话原文还没归类`, detail: '归入项目后，读取项目上下文时才会包含它们。', href: '#/transcripts?project=_none' });

  // Token spike: this month vs. the average of the three months before.
  const u = usage(model.items);
  const months = [...u.byMonth.keys()].sort();
  const now = new Date(); const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const sum = (m) => [...(u.byMonth.get(m) || new Map()).values()].reduce((a, b) => a + b, 0);
  const prev = months.filter((m) => m < cur).slice(-3);
  if (prev.length && sum(cur)) {
    const avg = prev.reduce((a, m) => a + sum(m), 0) / prev.length;
    if (avg && sum(cur) > avg * 2) out.push({ level: 'mid', title: `本月 token 用量是前几个月平均的 ${(sum(cur) / avg).toFixed(1)} 倍`, detail: `本月 ${sum(cur).toLocaleString()}，之前平均 ${Math.round(avg).toLocaleString()}。`, href: '#/insights' });
  }

  const rank = { high: 0, mid: 1, low: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

export { paragraphs };
