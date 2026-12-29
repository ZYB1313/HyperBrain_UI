// Thin GitHub REST API client. The token never leaves this browser except in requests to api.github.com.
const API = 'https://api.github.com';
const TOKEN_KEY = 'hb.token';
const CONFIG_KEY = 'hb.config';

export const DEFAULT_CONFIG = { owner: 'ZYB1313', repo: 'HyperBrain', branch: 'main', tokenExpires: '' };

export function getConfig() {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') }; }
  catch { return { ...DEFAULT_CONFIG }; }
}
export function saveConfig(cfg) { localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)); }

export function getToken() { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''; }
export function setToken(token, remember) {
  forgetToken();
  (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token.trim());
}
export function forgetToken() { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); }
export function tokenRemembered() { return !!localStorage.getItem(TOKEN_KEY); }

export const rate = { remaining: null, limit: null };

export class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(path, { method = 'GET', body, raw = false, auth = true } = {}) {
  const headers = { Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const rem = res.headers.get('x-ratelimit-remaining');
  if (rem !== null) { rate.remaining = +rem; rate.limit = +res.headers.get('x-ratelimit-limit'); }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).message || msg; } catch {}
    throw new GitHubError(res.status, msg);
  }
  if (res.status === 204) return null;
  return raw ? res.text() : res.json();
}

export function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
export function utf8ToB64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

export const gh = {
  repo: (c) => request(`/repos/${c.owner}/${c.repo}`),
  tree: (c) => request(`/repos/${c.owner}/${c.repo}/git/trees/${encodeURIComponent(c.branch)}?recursive=1`),
  blob: async (c, sha) => b64ToUtf8((await request(`/repos/${c.owner}/${c.repo}/git/blobs/${sha}`)).content),
  file: (c, path) => request(`/repos/${c.owner}/${c.repo}/contents/${enc(path)}?ref=${encodeURIComponent(c.branch)}`),
  put: (c, path, text, sha, message) => request(`/repos/${c.owner}/${c.repo}/contents/${enc(path)}`, {
    method: 'PUT',
    body: { message, content: utf8ToB64(text), branch: c.branch, ...(sha ? { sha } : {}) },
  }),
  commits: (fullName, n = 15) => request(`/repos/${fullName}/commits?per_page=${n}`),
  fileCommits: (c, path, n = 40) => request(`/repos/${c.owner}/${c.repo}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(c.branch)}&per_page=${n}`),
  fileAt: async (c, path, ref) => b64ToUtf8((await request(`/repos/${c.owner}/${c.repo}/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`)).content),
  // Git Data API: used to move many files in one atomic commit (renaming a project).
  ref: (c) => request(`/repos/${c.owner}/${c.repo}/git/ref/heads/${enc(c.branch)}`),
  commit: (c, sha) => request(`/repos/${c.owner}/${c.repo}/git/commits/${sha}`),
  createTree: (c, base_tree, tree) => request(`/repos/${c.owner}/${c.repo}/git/trees`, { method: 'POST', body: { base_tree, tree } }),
  createCommit: (c, message, tree, parent) => request(`/repos/${c.owner}/${c.repo}/git/commits`, { method: 'POST', body: { message, tree, parents: [parent] } }),
  updateRef: (c, sha) => request(`/repos/${c.owner}/${c.repo}/git/refs/heads/${enc(c.branch)}`, { method: 'PATCH', body: { sha, force: false } }),
};
