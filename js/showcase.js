// Builds a self-contained, privacy-scrubbed showcase page (one HTML file, no scripts) for one project.
import { renderMarkdown, esc, plain } from './md.js';
import { section } from './store.js';
import { agentName } from './charts.js';

// Remove things that should not be public. Returns { text, hits }.
export function scrubber(extraWords = [], privateRepos = []) {
  let hits = 0;
  const rules = [
    [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '（邮箱已隐去）'],
    [/\b[A-Za-z]:\\(?:[^\s\\/:*?"<>|`'）)，。；：、！？【】「」《》]+\\?)+/g, '（本地路径）'],
    [/(?:~|\/(?:Users|home|root|mnt|var|opt|private))\/[^\s`'"）)，。；：、！？【】「」《》]+/g, '（本地路径）'],
    [/\[REDACTED\]/g, '（已隐去）'],
    [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '（地址已隐去）'],
    [/\b(sk-|ghp_|github_pat_|AKIA|AIza|xox[abprs]-)[A-Za-z0-9_\-]{8,}/g, '（密钥已隐去）'],
    ...privateRepos.filter(Boolean).map((r) => [new RegExp(`(?:https?://github\\.com/)?${r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '（私有仓库）']),
    ...extraWords.filter(Boolean).map((w) => [new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '（已隐去）']),
  ];
  const fn = (s) => { let out = String(s ?? ''); for (const [re, rep] of rules) out = out.replace(re, () => { hits++; return rep; }); return out; };
  fn.hits = () => hits;
  return fn;
}

const listOf = (body, h) => section(body, h).split('\n').map((l) => l.replace(/^\s*([-*]|\d+[.、)])\s*/, '').trim()).filter(Boolean);

export function buildShowcase(p, model, o) {
  const s = scrubber(o.hide, o.privateRepos);
  const md = (text) => renderMarkdown(s(text), '').replace(/<a [^>]*href="#\/[^"]*"[^>]*>(.*?)<\/a>/g, '$1');
  const intro = o.intro || plain(p.body.replace(/^#.*$/m, '').split(/^##/m)[0], 400);
  const decisions = model.items.filter((i) => i.project === p.slug && i.subtype === 'decision').sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const sessions = [...p.sessions].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const agents = [...new Set([...p.sessions, ...p.transcripts].map((i) => i.agent).filter(Boolean))];
  const dates = [...p.sessions, ...p.docs, ...p.transcripts].map((i) => String(i.date).slice(0, 10)).filter(Boolean).sort();
  const first = dates[0] || String(p.meta.started || ''), last = dates[dates.length - 1] || first;
  const days = first && last ? Math.max(1, Math.round((new Date(last) - new Date(first)) / 864e5) + 1) : 0;
  const tokens = [...p.sessions, ...p.transcripts].reduce((a, i) => a + (Number(i.meta.tokens) || 0), 0);
  const months = new Map();
  for (const it of sessions) { const m = String(it.date).slice(0, 7); if (!months.has(m)) months.set(m, []); months.get(m).push(it); }
  const STATUS = { active: '进行中', paused: '暂停', done: '已完成', idea: '构想', archived: '已归档' };
  const parts = [];
  parts.push(`<header><p class="eyebrow">PROJECT</p><h1>${esc(s(o.title || p.name))}</h1><p class="lead">${esc(s(intro))}</p>
    <div class="meta"><span>${esc(STATUS[p.status] || p.status)}</span>${first ? `<span>${esc(first)} — ${esc(last)}</span>` : ''}${o.agents && agents.length ? `<span>与 ${agents.map((a) => esc(agentName(a))).join('、')} 协作</span>` : ''}${o.author ? `<span>${esc(o.author)}</span>` : ''}</div></header>`);
  if (o.stats) {
    const cells = [['天', days], ['次会话', p.sessions.length], ['项关键决策', decisions.length], ['个 AI 参与', agents.length]];
    if (o.tokens && tokens) cells.push(['Token', tokens >= 1e6 ? (tokens / 1e6).toFixed(1) + 'M' : tokens.toLocaleString()]);
    parts.push(`<section class="stats">${cells.map(([k, v]) => `<div><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</section>`);
  }
  if (o.about) { const body = p.body.replace(/^#\s+.*$/m, '').split(/^##/m)[0].trim(); if (body) parts.push(`<section><h2>关于</h2>${md(body)}</section>`); }
  if (o.progress) { const l = listOf(p.body, '当前进展'); if (l.length) parts.push(`<section><h2>做到了哪里</h2><ul>${l.map((x) => `<li>${md(x).replace(/^<p>|<\/p>\s*$/g, '')}</li>`).join('')}</ul></section>`); }
  if (o.next) { const l = listOf(p.body, '下一步'); if (l.length) parts.push(`<section><h2>接下来</h2><ul>${l.map((x) => `<li>${md(x).replace(/^<p>|<\/p>\s*$/g, '')}</li>`).join('')}</ul></section>`); }
  if (o.decisions && decisions.length) {
    parts.push(`<section><h2>关键决策</h2>${decisions.map((d) => {
      const what = listOf(d.body, '决定'), why = listOf(d.body, '原因');
      return `<article class="decision"><div class="d-head"><h3>${esc(s(d.title))}</h3><time>${esc(String(d.date).slice(0, 10))}</time></div>
        ${what.length ? `<p class="k">决定</p><ul>${what.slice(0, 5).map((x) => `<li>${esc(s(plain(x, 200)))}</li>`).join('')}</ul>` : ''}
        ${why.length ? `<p class="k">原因</p><ul>${why.slice(0, 5).map((x) => `<li>${esc(s(plain(x, 200)))}</li>`).join('')}</ul>` : ''}
        ${!what.length && !why.length ? `<p>${esc(s(plain(d.body, 260)))}</p>` : ''}</article>`;
    }).join('')}</section>`);
  }
  if (o.timeline && months.size) {
    parts.push(`<section><h2>历程</h2><ol class="timeline">${[...months].map(([m, list]) => `<li><span class="m">${esc(m)}</span><ul>${list.map((it) => `<li>${esc(s(it.title))}${o.agents && it.agent ? ` <em>${esc(agentName(it.agent))}</em>` : ''}</li>`).join('')}</ul></li>`).join('')}</ol></section>`);
  }
  if (o.repos && o.publicRepos.length) parts.push(`<section><h2>代码</h2><ul>${o.publicRepos.map((r) => `<li><a href="https://github.com/${esc(r)}">github.com/${esc(r)}</a></li>`).join('')}</ul></section>`);
  const d = new Date();
  parts.push(`<footer>整理于 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} · 由 HyperBrain 生成</footer>`);
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(s(o.title || p.name))}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:">
<style>${SHOWCASE_CSS}</style></head>
<body><main>${parts.join('\n')}</main></body></html>`;
  return { html, hits: s.hits() };
}

export const SHOWCASE_CSS = `
:root{--bg:#fbfbfa;--fg:#1d1e20;--mut:#6b6f76;--line:#e7e7e4;--acc:#4f7f96;--card:#fff;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0b0c0e;--fg:#e6e7e9;--mut:#8a8f97;--line:#1f2125;--acc:#8ab4c8;--card:#111215}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.75 "Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:760px;margin:0 auto;padding:72px 24px 56px}
.eyebrow{font:11px/1 "JetBrains Mono",ui-monospace,monospace;letter-spacing:.18em;color:var(--mut);margin:0 0 18px}
h1{font-size:36px;line-height:1.25;letter-spacing:-.02em;margin:0 0 14px;font-weight:650}
.lead{font-size:17px;color:var(--mut);margin:0 0 20px}
.meta{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:13px;color:var(--mut)}
.meta span{position:relative}.meta span+span:before{content:"";position:absolute;left:-10px;top:50%;width:3px;height:3px;border-radius:50%;background:var(--line)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));border:1px solid var(--line);border-radius:10px;margin:40px 0;overflow:hidden;background:var(--card)}
.stats div{padding:16px 18px;box-shadow:inset -1px 0 0 var(--line)}.stats b{display:block;font:500 26px/1.2 "JetBrains Mono",ui-monospace,monospace;letter-spacing:-.02em}.stats span{font-size:12px;color:var(--mut)}
section{margin:44px 0}h2{font-size:13px;font-weight:600;letter-spacing:.08em;color:var(--mut);margin:0 0 16px;padding-bottom:10px;border-bottom:1px solid var(--line)}
h3{font-size:16px;margin:0}ul{padding-left:20px;margin:6px 0}li{margin:4px 0}li::marker{color:var(--mut)}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
code{font:13px "JetBrains Mono",ui-monospace,monospace;background:color-mix(in srgb,var(--fg) 7%,transparent);padding:.1em .35em;border-radius:4px}
pre{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:12px 14px;overflow:auto}
.decision{border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:0 0 12px;background:var(--card)}
.d-head{display:flex;justify-content:space-between;gap:12px;align-items:baseline;margin-bottom:6px}
time,.timeline .m{font:12px "JetBrains Mono",ui-monospace,monospace;color:var(--mut)}
.k{font-size:12px;color:var(--mut);margin:10px 0 0}
.timeline{list-style:none;padding:0;margin:0}.timeline>li{display:grid;grid-template-columns:84px 1fr;gap:16px;padding:10px 0;border-top:1px solid var(--line)}
.timeline>li:first-child{border-top:0}.timeline ul{margin:0;padding-left:16px}.timeline em{font-style:normal;font-size:12px;color:var(--mut);margin-left:6px}
footer{margin-top:64px;padding-top:18px;border-top:1px solid var(--line);font-size:12px;color:var(--mut)}
@media (max-width:600px){main{padding:44px 18px}h1{font-size:28px}.timeline>li{grid-template-columns:1fr;gap:4px}}`;
