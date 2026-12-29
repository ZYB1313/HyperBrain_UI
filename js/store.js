// Loads the brain from the private repo (or the bundled demo), keeps it in memory and in IndexedDB,
// and turns raw files into projects, sessions, documents, transcripts and prompts.
import { gh, getConfig, GitHubError } from './github.js';
import { parse } from './frontmatter.js';
import { setAgentRegistry } from './charts.js';

// hyperbrain.json at the root of the data repo: master switches and the agent registry.
export const CONFIG_PATH = 'hyperbrain.json';
export const DEFAULT_HB = {
  version: 1,
  auto_import: { enabled: false, interval_hours: 2 },
  agents: [
    { id: 'claude', name: 'Claude Code', color: '#d39a7a' },
    { id: 'codex', name: 'Codex', color: '#8db8a2' },
    { id: 'antigravity', name: 'Antigravity', color: '#8ea6d6' },
  ],
};

const TRACKED = (p) => p.endsWith('.md') && (p.startsWith('projects/') || p.startsWith('prompts/') || p.startsWith('transcripts/') || p === 'inbox.md');

export const state = {
  mode: 'none',          // 'none' | 'live' | 'demo'
  cfg: getConfig(),
  files: new Map(),      // path -> { sha, meta, body, truncated }
  tree: new Map(),       // path -> sha (all files in repo)
  indexGenerated: '',
  loadedAt: null,
  model: null,
  error: '',
  hb: structuredClone(DEFAULT_HB),   // parsed hyperbrain.json
};
function useHb(obj) {
  state.hb = { ...structuredClone(DEFAULT_HB), ...(obj || {}) };
  if (!Array.isArray(state.hb.agents) || !state.hb.agents.length) state.hb.agents = structuredClone(DEFAULT_HB.agents);
  state.hb.auto_import = { ...DEFAULT_HB.auto_import, ...(state.hb.auto_import || {}) };
}

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { for (const fn of listeners) fn(); }

// ---------- tiny IndexedDB cache ----------
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('hyperbrain', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function cacheGet(key) {
  try { const db = await idb(); return await new Promise((r) => { const q = db.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => r(q.result); q.onerror = () => r(undefined); }); }
  catch { return undefined; }
}
async function cacheSet(key, value) {
  try { const db = await idb(); db.transaction('kv', 'readwrite').objectStore('kv').put(value, key); } catch {}
}
export async function clearCache() {
  try { const db = await idb(); db.transaction('kv', 'readwrite').objectStore('kv').clear(); } catch {}
}
const cacheKey = (c) => `files:${c.owner}/${c.repo}@${c.branch}`;

// ---------- loading ----------
export async function loadDemo() {
  const res = await fetch('demo/index.json', { cache: 'no-store' });
  const idx = await res.json();
  state.mode = 'demo';
  state.files = new Map(Object.entries(idx.files));
  state.tree = new Map([...state.files].map(([p, f]) => [p, f.sha]));
  state.indexGenerated = idx.generated;
  state.loadedAt = new Date();
  state.error = '';
  useHb(idx.config);
  rebuild();
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } });
  await Promise.all(workers);
}

export async function loadLive(progress = () => {}) {
  const cfg = (state.cfg = getConfig());
  state.error = '';
  progress('读取仓库文件列表…');
  let tree;
  try { tree = await gh.tree(cfg); }
  catch (e) {
    if (e instanceof GitHubError && (e.status === 409 || e.status === 404)) {
      throw new Error(e.status === 409 ? '仓库还是空的，还没有任何提交。' : '找不到仓库或分支，或者令牌没有权限读取它。请在"设置"里检查仓库名、分支和令牌。');
    }
    if (e instanceof GitHubError && e.status === 401) throw new Error('令牌无效或已过期，请在"设置"里重新粘贴。');
    throw e;
  }
  state.tree = new Map(tree.tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));

  const cached = (await cacheGet(cacheKey(cfg))) || {};
  const known = new Map(Object.entries(cached));

  const idxSha = state.tree.get('index.json');
  if (idxSha && !(known.get('__index__') === idxSha)) {
    progress('读取索引…');
    try {
      const idx = JSON.parse(await gh.blob(cfg, idxSha));
      state.indexGenerated = idx.generated || '';
      for (const [p, f] of Object.entries(idx.files || {})) {
        const old = known.get(p);
        if (!old || old.sha !== f.sha || (old.truncated && !f.truncated)) known.set(p, f);
      }
      known.set('__index__', idxSha);
    } catch {}
  }

  const cfgSha = state.tree.get(CONFIG_PATH);
  const cachedCfg = known.get('__config__');
  if (!cfgSha) useHb(null);
  else if (cachedCfg && cachedCfg.sha === cfgSha) useHb(cachedCfg.data);
  else {
    try { const data = JSON.parse(await gh.blob(cfg, cfgSha)); useHb(data); known.set('__config__', { sha: cfgSha, data }); }
    catch { useHb(null); }
  }

  const want = [...state.tree].filter(([p]) => TRACKED(p));
  const missing = want.filter(([p, sha]) => { const k = known.get(p); return !k || k.sha !== sha; });
  let done = 0;
  await pool(missing, 8, async ([p, sha]) => {
    const text = await gh.blob(cfg, sha);
    const { meta, body } = parse(text);
    const isT = p.startsWith('transcripts/');
    known.set(p, { sha, meta, body: isT ? body.slice(0, 4000) : body, truncated: isT && body.length > 4000 });
    done++;
    if (done % 5 === 0 || done === missing.length) progress(`读取文件 ${done}/${missing.length}…`);
  });

  state.files = new Map(want.map(([p]) => [p, known.get(p)]));
  const toCache = Object.fromEntries(state.files);
  if (known.has('__index__')) toCache.__index__ = known.get('__index__');
  if (known.has('__config__')) toCache.__config__ = known.get('__config__');
  cacheSet(cacheKey(cfg), toCache);
  state.mode = 'live';
  state.loadedAt = new Date();
  rebuild();
}

export async function loadFullBody(path) {
  const f = state.files.get(path);
  if (!f || !f.truncated) return f && f.body;
  if (state.mode !== 'live') return f.body;
  const { body } = parse(await gh.blob(state.cfg, f.sha));
  return body;
}

// ---------- writing ----------
export async function saveFile(path, text, message) {
  const existing = state.files.get(path);
  const sha = existing ? existing.sha : state.tree.get(path);
  const { meta, body } = parse(text);
  if (state.mode === 'demo') {
    const fake = 'demo-' + Math.random().toString(16).slice(2);
    state.files.set(path, { sha: fake, meta, body });
    state.tree.set(path, fake);
    rebuild();
    return { demo: true };
  }
  let res;
  try { res = await gh.put(state.cfg, path, text, sha, message || `web: 更新 ${path}`); }
  catch (e) {
    if (e instanceof GitHubError && (e.status === 409 || (e.status === 422 && sha))) throw new Error('保存失败：这个文件刚被别人（可能是某个智能体）改过。请刷新后再改，你写的内容已经复制到剪贴板。');
    if (e instanceof GitHubError && e.status === 422) throw new Error('保存失败：同名文件已经存在，或文件名不合法。');
    if (e instanceof GitHubError && (e.status === 403 || e.status === 404)) throw new Error('保存失败：令牌没有写入权限。请确认令牌的 Contents 权限是 Read and write。');
    throw e;
  }
  const newSha = res.content.sha;
  state.files.set(path, { sha: newSha, meta, body });
  state.tree.set(path, newSha);
  cacheSet(cacheKey(state.cfg), Object.fromEntries(state.files));
  rebuild();
  return res;
}

// Use a new hyperbrain.json that was already committed some other way (e.g. inside commitFiles).
export function applyHb(obj) { useHb(obj); rebuild(); }

// Save hyperbrain.json (master switches, agent registry).
export async function saveHb(next, message) {
  const text = JSON.stringify(next, null, 2) + '\n';
  if (state.mode === 'live') {
    try { await gh.put(state.cfg, CONFIG_PATH, text, state.tree.get(CONFIG_PATH), message); }
    catch (e) {
      if (e instanceof GitHubError && (e.status === 409 || e.status === 422)) throw new Error('保存失败：设置文件刚被改过，请刷新页面后再试。');
      if (e instanceof GitHubError && (e.status === 403 || e.status === 404)) throw new Error('保存失败：令牌没有写入权限。');
      throw e;
    }
    const tree = await gh.tree(state.cfg);
    state.tree = new Map(tree.tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
    const cached = (await cacheGet(cacheKey(state.cfg))) || {};
    cached.__config__ = { sha: state.tree.get(CONFIG_PATH), data: next };
    cacheSet(cacheKey(state.cfg), cached);
  }
  useHb(next);
  rebuild();
}

// Write many files in ONE commit with the Git Data API (used by rename, chat import, handoffs).
// changes: { path, content } writes text, { path, delete: true } removes, { path, from } copies the blob at `from`.
// expect: { path: sha } — refuse if any of these changed on GitHub since the page loaded.
// guardPrefix: also refuse if new files appeared under this folder.
export async function commitFiles(changes, message, { expect = {}, guardPrefix = '' } = {}) {
  const asFile = (path, text, sha) => {
    const { meta, body } = parse(text);
    const isT = path.startsWith('transcripts/');
    return { sha, meta, body: isT ? body.slice(0, 4000) : body, truncated: isT && body.length > 4000 };
  };
  if (state.mode === 'demo') {
    for (const c of changes) {
      if (c.delete) { state.files.delete(c.path); state.tree.delete(c.path); continue; }
      const sha = 'demo-' + Math.random().toString(16).slice(2);
      if (c.from) { const f = state.files.get(c.from); state.tree.set(c.path, sha); if (f) state.files.set(c.path, f); continue; }
      state.tree.set(c.path, sha);
      if (TRACKED(c.path)) state.files.set(c.path, asFile(c.path, c.content, sha));
    }
    rebuild();
    return { demo: true };
  }
  const cfg = state.cfg;
  if (Object.keys(expect).length || guardPrefix) {
    const fresh = new Map((await gh.tree(cfg)).tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
    const changed = Object.entries(expect).some(([k, sha]) => fresh.get(k) !== sha)
      || (guardPrefix && [...fresh.keys()].some((k) => k.startsWith(guardPrefix) && !state.tree.has(k)));
    if (changed) throw new Error('要修改的内容刚被更新过（可能是某个智能体），请点"刷新"后再试。');
  }
  const entries = changes.map((c) => c.delete ? { path: c.path, mode: '100644', type: 'blob', sha: null }
    : c.from ? { path: c.path, mode: '100644', type: 'blob', sha: state.tree.get(c.from) }
    : { path: c.path, mode: '100644', type: 'blob', content: c.content });
  const head = (await gh.ref(cfg)).object.sha;
  const base = await gh.commit(cfg, head);
  const tree = await gh.createTree(cfg, base.tree.sha, entries);
  const commit = await gh.createCommit(cfg, message, tree.sha, head);
  try { await gh.updateRef(cfg, commit.sha); }
  catch (e) {
    if (e instanceof GitHubError && e.status === 422) throw new Error('保存失败：仓库刚被别人推送过，请刷新后再试。');
    if (e instanceof GitHubError && (e.status === 403 || e.status === 404)) throw new Error('保存失败：令牌没有写入权限。');
    throw e;
  }
  const newTree = new Map((await gh.tree(cfg)).tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
  for (const c of changes) {
    if (c.delete) state.files.delete(c.path);
    else if (c.from) { const f = state.files.get(c.from); if (f) state.files.set(c.path, { ...f, sha: newTree.get(c.path) }); }
    else if (TRACKED(c.path)) state.files.set(c.path, asFile(c.path, c.content, newTree.get(c.path)));
  }
  state.tree = newTree;
  const toCache = Object.fromEntries(state.files);
  const cached = (await cacheGet(cacheKey(cfg))) || {};
  if (cached.__index__) toCache.__index__ = cached.__index__;
  if (cached.__config__) toCache.__config__ = cached.__config__;
  cacheSet(cacheKey(cfg), toCache);
  rebuild();
  return { commit: commit.sha };
}

// Full text of many files (transcripts are only partly kept in memory), cached for this page view.
const fullCache = new Map();
export async function fullBodies(items, progress = () => {}) {
  const need = items.filter((it) => it.truncated && !fullCache.has(it.path + '@' + (state.files.get(it.path) || {}).sha));
  let done = 0;
  await pool(need, 6, async (it) => {
    const sha = (state.files.get(it.path) || {}).sha;
    fullCache.set(it.path + '@' + sha, await loadFullBody(it.path));
    done++; progress(done, need.length);
  });
  return new Map(items.map((it) => [it.path, it.truncated ? fullCache.get(it.path + '@' + (state.files.get(it.path) || {}).sha) || it.body : it.body]));
}

// Rename a project: its display name, and optionally its folder. Moving the folder rewrites every file
// under it, every transcript/prompt that points at it and links from other projects, in ONE commit.
export async function renameProject(slug, { name, newSlug, aliases: wanted }) {
  const p = state.model.projects.find((x) => x.slug === slug);
  if (!p || !p.exists) throw new Error('找不到这个项目');
  newSlug = (newSlug || slug).trim();
  const moving = newSlug !== slug;
  if (moving && !/^[a-z0-9][a-z0-9-]*$/.test(newSlug)) throw new Error('文件夹名只能用小写英文、数字和连字符，并且以字母或数字开头');
  if (moving && [...state.tree.keys()].some((k) => k.startsWith(`projects/${newSlug}/`))) throw new Error(`已经有一个叫 ${newSlug} 的项目文件夹了`);

  let readme = await rawText(p.path);
  const oldName = p.name;
  if (name && name !== oldName) {
    readme = setField(readme, 'name', name);
    readme = readme.replace(new RegExp(`^#\\s+${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm'), `# ${name}`);
  }
  const current = (Array.isArray(p.meta.aliases) ? p.meta.aliases : p.meta.aliases ? [p.meta.aliases] : []).map(String);
  const renamed = !!(name && name !== oldName);
  if (moving || renamed || wanted) {
    // Old names stay as aliases, so "read the context of <old name>" still finds the project.
    const aliases = [...new Set([...(wanted || current), ...(moving ? [slug] : []), ...(renamed ? [oldName] : [])].map((a) => String(a).trim()))]
      .filter((a) => a && a !== (name || oldName) && a !== newSlug);
    readme = setField(readme, 'aliases', aliases);
  }
  if (!moving) return saveFile(p.path, readme, `web: 更新项目 ${slug} 的名称和别名`);

  const prefix = `projects/${slug}/`, nextPrefix = `projects/${newSlug}/`;
  const linkRe = new RegExp(`(\\]\\((?:(?:\\.\\./)+(?:projects/)?|/?projects/))${slug}/`, 'g');
  const writes = new Map();   // path -> text
  const moves = [];           // [from, to]
  for (const path of state.tree.keys()) if (path.startsWith(prefix)) moves.push([path, nextPrefix + path.slice(prefix.length)]);
  for (const it of state.model.items) {
    if (it.path.startsWith(prefix)) continue;
    const pointsHere = (it.kind === 'transcript' || it.kind === 'prompt') && String(it.meta.project || '') === slug;
    const links = it.kind !== 'transcript' && linkRe.test(it.body); linkRe.lastIndex = 0;
    if (!pointsHere && !links) continue;
    let raw = await rawText(it.path);
    if (pointsHere) raw = setField(raw, 'project', newSlug);
    if (links) raw = raw.replace(linkRe, `$1${newSlug}/`);
    writes.set(it.path, raw);
  }

  const expect = {};
  for (const [from] of moves) expect[from] = state.tree.get(from);
  for (const path of writes.keys()) expect[path] = state.tree.get(path);
  const changes = [];
  for (const [from, to] of moves) {
    changes.push(from === p.path ? { path: to, content: readme } : { path: to, from });
    changes.push({ path: from, delete: true });
  }
  for (const [path, text] of writes) changes.push({ path, content: text });
  await commitFiles(changes, `web: 项目 ${slug} 重命名为 ${newSlug}${name ? `（${name}）` : ''}`, { expect, guardPrefix: prefix });
  return { moved: moves.length, updated: writes.size };
}

// Raw text of a file, reassembled from meta + body when we only hold the parsed form.
export async function rawText(path) {
  if (state.mode === 'live' && state.tree.get(path)) return gh.blob(state.cfg, state.tree.get(path));
  const f = state.files.get(path);
  if (!f) return '';
  return serialize(f.meta, f.body);
}

export function serialize(meta, body) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(meta || {})) {
    if (Array.isArray(v)) lines.push(`${k}: [${v.map(yamlScalar).join(', ')}]`);
    else lines.push(`${k}: ${yamlScalar(v)}`);
  }
  lines.push('---', '');
  return lines.join('\n') + (body || '');
}
function yamlScalar(v) {
  const s = String(v ?? '');
  return /^[\w\u4e00-\u9fff .:+\-\/]*$/.test(s) && !/^\s|\s$/.test(s) && !s.includes(': ') ? s : JSON.stringify(s);
}

// Change one front matter field in raw text, keeping everything else as it is.
export function setField(text, key, value) {
  const line = Array.isArray(value) ? `${key}: [${value.map(yamlScalar).join(', ')}]` : `${key}: ${yamlScalar(value)}`;
  const m = text.match(/^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!m) return `---\n${line}\n---\n\n` + text;
  const lines = m[2].split(/\r?\n/);
  const out = [];
  let replaced = false;
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`^${key}\\s*:`).test(lines[i])) {
      out.push(line); replaced = true;
      while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) i++;
    } else out.push(lines[i]);
  }
  if (!replaced) out.push(line);
  return m[1] + out.join('\n') + m[3] + text.slice(m[0].length);
}

// ---------- model ----------
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
function dateFromName(name) {
  const m = name.match(/(\d{4}-\d{2}-\d{2})(?:-(\d{2})(\d{2}))?/);
  return m ? (m[2] ? `${m[1]}T${m[2]}:${m[3]}` : m[1]) : '';
}
function agentFromName(name) {
  const m = name.match(/^\d{4}-\d{2}-\d{2}(?:-\d{4})?-([a-z0-9]+)-/i);
  return m ? m[1].toLowerCase() : '';
}
function titleFrom(meta, body, name) {
  if (meta.title) return String(meta.title);
  if (meta.name) return String(meta.name);
  const h = (body || '').match(/^#\s+(.+)$/m);
  if (h) return h[1].trim();
  return name.replace(/\.md$/, '');
}

export function linksIn(body, fromPath) {
  const out = [];
  const re = /\]\(([^)\s#]+\.md)(?:#[^)]*)?\)/g;
  let m;
  while ((m = re.exec(body || ''))) {
    const target = m[1];
    if (/^[a-z]+:/i.test(target)) continue;
    out.push(resolvePath(fromPath, target));
  }
  return out;
}
export function resolvePath(from, rel) {
  if (rel.startsWith('/')) return rel.slice(1);
  const parts = from.split('/'); parts.pop();
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}

export function section(body, heading) {
  const re = new RegExp(`^##\\s+${heading}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, 'm');
  const m = (body || '').match(re);
  return m ? m[1].trim() : '';
}

function rebuild() {
  const projects = new Map();
  const items = [];
  const ensure = (slug) => {
    if (!projects.has(slug)) projects.set(slug, { slug, path: `projects/${slug}/README.md`, meta: {}, body: '', name: slug, exists: false, sessions: [], docs: [], transcripts: [], handoffs: [] });
    return projects.get(slug);
  };

  for (const [path, f] of state.files) {
    if (!f) continue;
    const meta = f.meta || {};
    const name = path.split('/').pop();
    const parts = path.split('/');
    let kind = 'doc';
    let project = '';
    if (parts[0] === 'projects' && parts.length >= 3) {
      project = parts[1];
      if (parts.length === 3 && name === 'README.md') kind = 'project';
      else if (parts[2] === 'sessions') kind = 'session';
      else if (parts[2] === 'handoffs') kind = 'handoff';
      else kind = 'doc';
    } else if (parts[0] === 'transcripts') { kind = 'transcript'; project = meta.project || ''; }
    else if (parts[0] === 'prompts') kind = 'prompt';
    else if (path === 'inbox.md') kind = 'inbox';

    const item = {
      path, kind, project,
      meta, body: f.body || '', truncated: !!f.truncated,
      title: titleFrom(meta, f.body, name),
      date: String(meta.date || meta.started || dateFromName(name) || ''),
      agent: String(meta.agent || meta.from || (kind === 'session' || kind === 'handoff' ? agentFromName(name) : '') || '').toLowerCase(),
      subtype: String(meta.type || kind),
      tags: asList(meta.tags).map(String),
    };
    items.push(item);

    if (kind === 'project') {
      const p = ensure(project);
      Object.assign(p, { meta, body: item.body, name: String(meta.name || project), exists: true, item });
    } else if (project) {
      const p = ensure(project);
      if (kind === 'session') p.sessions.push(item);
      else if (kind === 'transcript') p.transcripts.push(item);
      else if (kind === 'handoff') p.handoffs.push(item);
      else p.docs.push(item);
    }
  }

  const byDate = (a, b) => (b.date || '').localeCompare(a.date || '');
  for (const p of projects.values()) {
    p.sessions.sort(byDate); p.docs.sort(byDate); p.transcripts.sort(byDate); p.handoffs.sort(byDate);
    p.status = String(p.meta.status || 'active');
    p.agents = asList(p.meta.agents).map((a) => String(a).toLowerCase());
    p.repos = asList(p.meta.repos).map(String);
    p.tags = asList(p.meta.tags).map(String);
    const dates = [...p.sessions, ...p.docs, ...p.transcripts, ...p.handoffs].map((x) => x.date).filter(Boolean).sort();
    p.lastActivity = dates[dates.length - 1] || String(p.meta.started || '');
    p.activityCount = p.sessions.length + p.transcripts.length;
  }

  setAgentRegistry(state.hb.agents);
  const agents = new Set(state.hb.agents.map((a) => a.id));
  for (const it of items) if (it.agent) agents.add(it.agent);
  for (const p of projects.values()) p.agents.forEach((a) => agents.add(a));

  state.model = {
    items: items.sort(byDate),
    projects: [...projects.values()].sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || '')),
    agents: [...agents],
    byPath: new Map(items.map((i) => [i.path, i])),
  };
  emit();
}

export function project(slug) { return state.model && state.model.projects.find((p) => p.slug === slug); }
