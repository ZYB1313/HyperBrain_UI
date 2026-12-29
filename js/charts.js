// Hand-made SVG charts: activity heatmap and agent swimlane timeline. No chart library needed.
import { esc } from './md.js';

// Agent names and colours come from hyperbrain.json (see setAgentRegistry); these are only fallbacks.
const AGENT_COLORS = { claude: '#d39a7a', codex: '#8db8a2', antigravity: '#8ea6d6', other: '#8b8f98', me: '#c9c3a8' };
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', other: '其他', me: '我' };
let registry = new Map();
export function setAgentRegistry(list) { registry = new Map((list || []).filter((a) => a && a.id).map((a) => [String(a.id).toLowerCase(), a])); }

function hashHue(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; }
export function agentColor(a) { const r = registry.get(a); return (r && r.color) || AGENT_COLORS[a] || `hsl(${hashHue(a)} 26% 66%)`; }
export function agentName(a) { const r = registry.get(a); return (r && r.name) || AGENT_NAMES[a] || a || '未知'; }
export function projectColor(slug) { return `hsl(${hashHue(slug + '#')} 30% 64%)`; }

const day = (d) => String(d || '').slice(0, 10);
function addDays(date, n) { const d = new Date(date); d.setDate(d.getDate() + n); return d; }
function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

// GitHub-style heatmap of activity per day over the last `weeks` weeks.
export function heatmap(items, { weeks = 53 } = {}) {
  const counts = new Map();
  const byAgent = new Map();
  for (const it of items) {
    const d = day(it.date);
    if (!d) continue;
    counts.set(d, (counts.get(d) || 0) + 1);
    if (!byAgent.has(d)) byAgent.set(d, {});
    const m = byAgent.get(d); const a = it.agent || 'other'; m[a] = (m[a] || 0) + 1;
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const start = addDays(today, -(weeks * 7 - 1) - today.getDay());
  const max = Math.max(1, ...counts.values());
  const cell = 12, gap = 3, left = 28, top = 18;
  const w = left + weeks * (cell + gap) + 4;
  const h = top + 7 * (cell + gap) + 4;
  let rects = '', months = '';
  let lastMonth = -1;
  for (let wk = 0; wk < weeks; wk++) {
    for (let dow = 0; dow < 7; dow++) {
      const d = addDays(start, wk * 7 + dow);
      if (d > today) continue;
      const key = iso(d);
      const c = counts.get(key) || 0;
      const level = c === 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4));
      const tip = c ? `${key}：${c} 条 · ` + Object.entries(byAgent.get(key)).map(([a, n]) => `${agentName(a)} ${n}`).join('，') : `${key}：没有记录`;
      rects += `<rect class="hm l${level}" x="${left + wk * (cell + gap)}" y="${top + dow * (cell + gap)}" width="${cell}" height="${cell}" rx="2" data-day="${key}"><title>${esc(tip)}</title></rect>`;
      if (dow === 0 && d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        months += `<text class="hm-label" x="${left + wk * (cell + gap)}" y="11">${d.getMonth() + 1}月</text>`;
      }
    }
  }
  const days = ['日', '一', '二', '三', '四', '五', '六'];
  const dayLabels = [1, 3, 5].map((i) => `<text class="hm-label" x="0" y="${top + i * (cell + gap) + 10}">${days[i]}</text>`).join('');
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return `<div class="heatmap-wrap"><svg class="heatmap" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="最近一年每天的活动次数，共 ${total} 条">${months}${dayLabels}${rects}</svg></div>
  <div class="hm-legend"><span>少</span>${[0, 1, 2, 3, 4].map((l) => `<i class="hm l${l}"></i>`).join('')}<span>多</span></div>`;
}

// Swimlane timeline: one row per agent, one dot per session/transcript, coloured by project.
export function swimlanes(items, agents, { from, to, width = 1000 } = {}) {
  const dated = items.filter((i) => i.date && (i.kind === 'session' || i.kind === 'transcript' || i.kind === 'doc'));
  if (!dated.length) return '<p class="muted">还没有带日期的记录。</p>';
  const times = dated.map((i) => new Date(i.date.length <= 10 ? i.date + 'T12:00' : i.date).getTime()).filter((t) => !isNaN(t));
  const t0 = from ? new Date(from).getTime() : Math.min(...times) - 86400000;
  const t1 = to ? new Date(to).getTime() : Math.max(...times, Date.now()) + 86400000;
  const rows = agents.filter((a) => dated.some((i) => (i.agent || 'other') === a) || registry.has(a));
  const left = 110, rowH = 46, top = 28;
  const h = top + rows.length * rowH + 10;
  const x = (t) => left + ((t - t0) / (t1 - t0)) * (width - left - 16);
  let grid = '';
  const span = t1 - t0;
  const stepDays = span > 400 * 864e5 ? 90 : span > 120 * 864e5 ? 30 : span > 30 * 864e5 ? 7 : 1;
  const firstTick = new Date(t0); firstTick.setHours(0, 0, 0, 0); if (stepDays >= 30) firstTick.setDate(1);
  for (let d = firstTick; d.getTime() <= t1; d = stepDays >= 30 ? new Date(d.getFullYear(), d.getMonth() + stepDays / 30, 1) : addDays(d, stepDays)) {
    if (d.getTime() < t0) continue;
    const xx = x(d.getTime());
    grid += `<line class="tl-grid" x1="${xx}" x2="${xx}" y1="${top - 6}" y2="${h - 6}"/><text class="tl-tick" x="${xx + 3}" y="${top - 12}">${stepDays >= 30 ? `${d.getFullYear() % 100}/${d.getMonth() + 1}` : `${d.getMonth() + 1}/${d.getDate()}`}</text>`;
  }
  let lanes = '';
  rows.forEach((a, r) => {
    const y = top + r * rowH + rowH / 2;
    lanes += `<line class="tl-lane" x1="${left}" x2="${width - 10}" y1="${y}" y2="${y}"/>
      <rect x="10" y="${y - 4}" width="8" height="8" rx="1.5" fill="${agentColor(a)}"/><text class="tl-agent" x="26" y="${y + 4}">${esc(agentName(a))}</text>`;
  });
  let dots = '';
  for (const it of dated) {
    const t = new Date(it.date.length <= 10 ? it.date + 'T12:00' : it.date).getTime();
    if (isNaN(t) || t < t0 || t > t1) continue;
    const r = rows.indexOf(it.agent || 'other');
    if (r < 0) continue;
    const y = top + r * rowH + rowH / 2 + (it.kind === 'doc' ? -10 : it.kind === 'transcript' ? 10 : 0);
    const shape = it.kind === 'doc'
      ? `<rect x="${x(t) - 5}" y="${y - 5}" width="10" height="10" rx="2" transform="rotate(45 ${x(t)} ${y})"`
      : `<circle cx="${x(t)}" cy="${y}" r="${it.kind === 'transcript' ? 4 : 6}"`;
    dots += `<a href="#/file/${encodeURI(it.path)}">${shape} class="tl-dot" fill="${projectColor(it.project || 'none')}"><title>${esc(`${it.date.replace('T', ' ')} · ${agentName(it.agent)} · ${it.project || '未归类'}\n${it.title}`)}</title>${it.kind === 'doc' ? '</rect>' : '</circle>'}</a>`;
  }
  return `<svg class="swimlanes" viewBox="0 0 ${width} ${h}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="各智能体的活动时间线">${grid}${lanes}${dots}</svg>`;
}

// Horizontal bars, e.g. activity per agent.
export function bars(rows) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="bars">${rows.map((r) => `
    <div class="bar-row"><span class="bar-label">${esc(r.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.value / max) * 100}%;background:${r.color}"></span></span>
      <span class="bar-value">${r.value}</span></div>`).join('')}</div>`;
}

// Stacked columns, e.g. tokens per month split by agent. rows: [{ label, parts: [{ key, value }] }]
export function stackedColumns(rows, { height = 180, fmt = (v) => v.toLocaleString() } = {}) {
  if (!rows.length) return '<p class="muted">还没有数据。</p>';
  const max = Math.max(1, ...rows.map((r) => r.parts.reduce((a, p) => a + p.value, 0)));
  const w = 760, left = 8, bottom = 22, top = 10;
  const colW = (w - left) / rows.length;
  const bw = Math.min(34, colW * 0.6);
  let bars = '';
  rows.forEach((r, i) => {
    let y = height - bottom;
    const x = left + i * colW + (colW - bw) / 2;
    const total = r.parts.reduce((a, p) => a + p.value, 0);
    for (const p of r.parts) {
      if (!p.value) continue;
      const h = (p.value / max) * (height - bottom - top);
      y -= h;
      bars += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(1, h - 1)}" rx="1.5" fill="${agentColor(p.key)}"><title>${esc(`${r.label} · ${agentName(p.key)}：${fmt(p.value)}`)}</title></rect>`;
    }
    bars += `<text class="col-label" x="${x + bw / 2}" y="${height - 6}" text-anchor="middle">${esc(r.label)}</text>`;
    if (total) bars += `<text class="col-value" x="${x + bw / 2}" y="${Math.max(10, y - 4)}" text-anchor="middle">${esc(compact(total))}</text>`;
  });
  return `<svg class="columns" viewBox="0 0 ${w} ${height}" role="img" aria-label="按月统计">${bars}</svg>`;
}

export function compact(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(Math.round(n));
}
