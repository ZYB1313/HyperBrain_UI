// App shell: navigation, hash router, loading and sync status.
import { state, loadLive, loadDemo, onChange } from './store.js';
import { getToken, getConfig, rate } from './github.js';
import * as V from './views.js';

const NAV = [
  ['#/', '仪表盘', 'M3 13h8V3H3v10zm0 8h8v-6H3v6zm10 0h8V11h-8v10zm0-18v6h8V3h-8z'],
  ['#/projects', '项目', 'M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z'],
  ['#/timeline', '时间线', 'M3 6h18M3 12h18M3 18h18M7 4v4M15 10v4M10 16v4'],
  ['#/graph', '知识图谱', 'M5 6a2 2 0 1 0 0 .1M19 6a2 2 0 1 0 0 .1M12 18a2 2 0 1 0 0 .1M6.5 7.5l4.5 9M17.5 7.5l-4.5 9M7 6h10'],
  ['#/search', '搜索', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4.3-4.3'],
  ['#/why', '为什么', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01'],
  ['#/insights', '洞察', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
  null,
  ['#/transcripts', '对话原文', 'M4 5h16v10H8l-4 4V5z'],
  ['#/import', '导入对话', 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3'],
  ['#/prompts', '提示词库', 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7L12 3z'],
  ['#/file/inbox.md', '收件箱', 'M3 13l3-8h12l3 8v6H3v-6zm0 0h5l1 3h6l1-3h5'],
  ['#/showcase', '作品集', 'M4 4h16v16H4zM4 15l5-5 4 4 3-3 4 4M15 8h.01'],
  ['#/agents', '智能体权限', 'M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z'],
  ['#/new', '新建', 'M12 5v14M5 12h14'],
  null,
  ['#/guide', '使用指南', 'M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3V4zm0 13a3 3 0 0 1 3-3h11'],
  ['#/architecture', '技术架构', 'M4 4h6v6H4zM14 4h6v6h-6zM9 14h6v6H9zM7 10v2h10v-2M12 12v2'],
  ['#/settings', '设置', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm8.4 4.6l1.6 1.2-2 3.4-1.9-.8a7 7 0 0 1-2 1.2L15.8 21h-4l-.3-2.4a7 7 0 0 1-2-1.2l-1.9.8-2-3.4 1.6-1.2a7 7 0 0 1 0-2.2L5.6 10.2l2-3.4 1.9.8a7 7 0 0 1 2-1.2L11.8 4h4l.3 2.4a7 7 0 0 1 2 1.2l1.9-.8 2 3.4-1.6 1.2a7 7 0 0 1 0 2.2z'],
];

const view = document.getElementById('view');
const nav = document.getElementById('nav');
const status = document.getElementById('status');
let leaveFns = [];
let leaveGuard = null;

const app = {
  onLeave(fn) { leaveFns.push(fn); },
  guardLeave(fn) { leaveGuard = fn; },
  async reload(hash) { if (hash) history.replaceState(null, '', hash); await boot(); },
};

nav.innerHTML = NAV.map((n) => n ? `<a href="${n[0]}" data-route="${n[0]}" title="${n[1]}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${n[2]}"/></svg><span>${n[1]}</span></a>` : '<hr>').join('');

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [pathPart, query = ''] = h.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  return { segs, rest: decodeURI(segs.slice(1).join('/')), params: new URLSearchParams(query), raw: pathPart };
}

function pick({ segs, rest, params }) {
  const r = segs[0] || '';
  const openWithoutData = { guide: () => V.docPage('guide', '使用指南'), architecture: () => V.docPage('architecture', '技术架构'), settings: V.settings };
  if (openWithoutData[r]) return openWithoutData[r]();
  if (!state.model) return V.welcome();
  switch (r) {
    case '': return V.dashboard();
    case 'projects': return V.projects(params);
    case 'project': return V.projectView(rest);
    case 'timeline': return V.timeline(params);
    case 'graph': return V.graphView(params);
    case 'search': return V.search(params);
    case 'file': return V.fileView(rest);
    case 'edit': return V.editor(rest, params);
    case 'new': return V.newFile(params);
    case 'agents': return V.agentsView();
    case 'prompts': return V.prompts();
    case 'transcripts': return V.transcripts(params);
    case 'import': return V.importView();
    case 'insights': return V.insightsView(params);
    case 'why': return V.whyView(params);
    case 'replay': return V.replayView(rest);
    case 'showcase': return V.showcaseView(params);
    default: return { title: '找不到', html: '<div class="empty"><p>这个页面不存在。</p><a class="btn" href="#/">回到仪表盘</a></div>' };
  }
}

let lastHash = location.hash;
function render() {
  if (leaveGuard && leaveGuard() && !confirm('有还没保存的修改，确定离开吗？')) { history.replaceState(null, '', lastHash); return; }
  leaveGuard = null;
  leaveFns.forEach((f) => f()); leaveFns = [];
  lastHash = location.hash;
  const route = parseHash();
  const v = pick(route);
  document.title = (v.title ? v.title + ' · ' : '') + 'HyperBrain';
  view.innerHTML = v.html;
  view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter');
  const base = '#/' + (route.segs[0] || '');
  for (const a of nav.querySelectorAll('a')) {
    const r = a.dataset.route;
    a.classList.toggle('on', r === base || (r === '#/projects' && (base === '#/project' || base === '#/replay')) || (r === '#/file/inbox.md' && location.hash.startsWith('#/file/inbox.md')));
  }
  document.body.classList.remove('nav-open');
  if (v.mount) Promise.resolve(v.mount(view, app)).catch((e) => V.toast(e.message, 'err'));
  window.scrollTo(0, 0);
}

function setStatus() {
  const cfg = getConfig();
  if (state.mode === 'live') {
    const exp = cfg.tokenExpires ? Math.ceil((new Date(cfg.tokenExpires) - Date.now()) / 864e5) : null;
    status.innerHTML = `<span class="live-dot"></span><span>${cfg.owner}/${cfg.repo}</span><button class="btn small" id="refresh" title="重新读取 GitHub 上的最新内容">刷新</button>`
      + (exp !== null && exp <= 14 ? `<a class="warn" href="#/settings">令牌${exp <= 0 ? '已过期' : `还有 ${exp} 天过期`}</a>` : '');
    status.querySelector('#refresh').onclick = () => app.reload();
  } else if (state.mode === 'demo') {
    status.innerHTML = `<span class="demo-badge">示例数据</span><a class="btn small" href="#/settings">连接我的数据</a>`;
  } else status.innerHTML = `<a class="btn small primary" href="#/">连接</a>`;
}

const overlay = document.getElementById('loading');
async function boot() {
  const demo = localStorage.getItem('hb.demo') === '1';
  overlay.classList.add('show');
  const msg = overlay.querySelector('p');
  try {
    if (demo) await loadDemo();
    else if (getToken()) await loadLive((m) => { msg.textContent = m; });
    else { state.model = null; state.mode = 'none'; }
  } catch (e) {
    state.model = null; state.mode = 'none';
    V.toast(e.message, 'err');
    if (!location.hash.startsWith('#/settings') && !location.hash.startsWith('#/guide')) history.replaceState(null, '', '#/settings');
  } finally {
    overlay.classList.remove('show');
    msg.textContent = '正在连接你的第二大脑…';
  }
  setStatus();
  render();
}

onChange(setStatus);
window.addEventListener('hashchange', render);
window.addEventListener('beforeunload', (e) => { if (leaveGuard && leaveGuard()) { e.preventDefault(); e.returnValue = ''; } });
document.getElementById('menu').addEventListener('click', (e) => { e.stopPropagation(); document.body.classList.toggle('nav-open'); });
// Tap outside the open drawer (on the dimmed area) to close it.
document.addEventListener('click', (e) => { if (document.body.classList.contains('nav-open') && !e.target.closest('.side')) document.body.classList.remove('nav-open'); });

// Global search box: type and press Enter, or press "/" anywhere to focus it.
const gs = document.getElementById('gsearch');
gs.addEventListener('keydown', (e) => { if (e.key === 'Enter' && gs.value.trim()) { location.hash = '#/search?q=' + encodeURIComponent(gs.value.trim()); gs.blur(); } });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); gs.focus(); }
});

boot();
