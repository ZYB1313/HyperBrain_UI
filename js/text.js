// Text matching without a server or a model: Latin words + Chinese character bigrams, a small
// developer-vocabulary synonym table, BM25 ranking and TF-IDF cosine similarity.
// Used by "按意思找" search, "为什么" evidence search, similar content and repeated-problem detection.

// Groups of words that mean the same thing in day-to-day development (Chinese and English).
const SYNONYMS = [
  ['登录', '登陆', '登入', '认证', '鉴权', '身份验证', 'login', 'signin', 'auth', 'authentication', 'oauth', 'sso'],
  ['注册', '开户', 'signup', 'register'],
  ['报错', '错误', '出错', '异常', '崩溃', '闪退', '失败', 'error', 'exception', 'crash', 'fail', 'failed', 'failure', 'bug'],
  ['修复', '修好', '解决', '排查', 'fix', 'fixed', 'debug', 'resolve', 'hotfix'],
  ['部署', '上线', '发布', '发版', 'deploy', 'deployment', 'release', 'ship', 'publish'],
  ['数据库', '库表', '数据表', 'database', 'db', 'sql', 'sqlite', 'mysql', 'postgres', 'postgresql', 'mongodb'],
  ['界面', '页面', '样式', '布局', '前端', '视觉', 'ui', 'css', 'style', 'layout', 'frontend', 'design'],
  ['后端', '服务端', '接口', 'api', 'backend', 'server', 'endpoint', 'rest', 'graphql'],
  ['测试', '单测', '用例', 'test', 'tests', 'testing', 'unittest', 'jest', 'pytest', 'e2e'],
  ['性能', '速度', '卡顿', '很慢', '太慢', '优化', '延迟', 'performance', 'slow', 'latency', 'optimize', 'speed'],
  ['重构', '重写', '整理代码', 'refactor', 'rewrite', 'cleanup'],
  ['缓存', 'cache', 'caching', 'redis', 'indexeddb'],
  ['权限', '授权', '访问控制', 'permission', 'permissions', 'access', 'rbac', 'acl'],
  ['密钥', '令牌', '凭据', '密码', 'token', 'key', 'secret', 'credential', 'password', 'ssh'],
  ['配置', '设置', '环境变量', 'config', 'configuration', 'settings', 'env', 'dotenv'],
  ['依赖', '安装包', '版本冲突', 'dependency', 'dependencies', 'package', 'npm', 'pip', 'install'],
  ['爬虫', '抓取', '采集', 'crawler', 'scraper', 'scrape', 'spider'],
  ['同步', '备份', 'sync', 'backup'],
  ['图表', '可视化', '报表', 'chart', 'charts', 'visualization', 'dashboard', 'report'],
  ['移动端', '手机', '安卓', '苹果', 'mobile', 'android', 'ios', 'flutter'],
  ['选择', '选型', '决定', '方案', '取舍', '权衡', 'decision', 'choose', 'chose', 'tradeoff', 'option'],
  ['原因', '因为', '为什么', '理由', 'reason', 'because', 'why'],
  ['冲突', '合并', 'conflict', 'merge', 'rebase'],
  ['编码', '乱码', '字符集', 'encoding', 'utf8', 'utf-8', 'gbk', 'bom'],
  ['超时', '卡住', '无响应', 'timeout', 'hang', 'stuck'],
  ['内存', '泄漏', 'memory', 'leak', 'oom'],
];
const SYN = new Map();
SYNONYMS.forEach((g, i) => g.forEach((w) => SYN.set(w.toLowerCase(), i)));

const STOP = new Set('the a an and or of to in on for is are was were be been it this that with as at by from we you i not but if then so do does did can could should would will just also into about there here have has had its our your their my me'.split(' '));
const CJK_STOP = new Set(['一个', '这个', '那个', '我们', '你们', '他们', '然后', '就是', '可以', '没有', '什么', '怎么', '还是', '已经', '因为', '所以', '如果', '但是', '这样', '一下', '现在', '时候', '的是', '了一', '是一', '我的', '你的', '一些', '不是', '这里', '进行', '需要']);

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

// Text → list of terms. Synonym-group words also emit a "~group" term so that different words
// for the same idea match each other.
export function terms(text, { expand = true } = {}) {
  const out = [];
  const s = String(text || '').toLowerCase();
  // Latin words / numbers / identifiers
  for (const m of s.matchAll(/[a-z][a-z0-9_\-.]{1,40}|\d{3,}/g)) {
    const w = m[0].replace(/[.\-_]+$/, '');
    if (w.length < 2 || STOP.has(w)) continue;
    out.push(w);
    if (expand && SYN.has(w)) out.push('~' + SYN.get(w));
  }
  // Chinese: character bigrams within each run of CJK characters, plus whole synonym words
  for (const m of s.matchAll(/[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    const run = m[0];
    if (run.length === 1) { out.push(run); continue; }
    for (let i = 0; i < run.length - 1; i++) {
      const bg = run.slice(i, i + 2);
      if (!CJK_STOP.has(bg)) out.push(bg);
    }
    if (expand) for (const [w, g] of SYN) if (CJK.test(w) && run.includes(w)) out.push('~' + g);
  }
  return out;
}

const counts = (list) => { const m = new Map(); for (const t of list) m.set(t, (m.get(t) || 0) + 1); return m; };

// A small search index over documents [{ id, text, ...anything }].
export class Index {
  constructor(docs) {
    this.docs = docs.map((d) => { const tf = counts(terms(d.text)); let len = 0; for (const v of tf.values()) len += v; return { ...d, tf, len }; });
    this.df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.N = this.docs.length || 1;
    this.avg = this.docs.reduce((a, d) => a + d.len, 0) / this.N || 1;
  }
  idf(t) { const df = this.df.get(t) || 0; return Math.log(1 + (this.N - df + 0.5) / (df + 0.5)); }
  // BM25. Synonym-group terms count a little less than exact terms.
  search(query, { limit = 50, filter } = {}) {
    const q = [...counts(terms(query)).keys()];
    if (!q.length) return [];
    const k1 = 1.2, b = 0.75;
    const res = [];
    for (const d of this.docs) {
      if (filter && !filter(d)) continue;
      let score = 0, hit = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        hit++;
        score += (t.startsWith('~') ? 0.6 : 1) * this.idf(t) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / this.avg));
      }
      if (score > 0) res.push({ doc: d, score: score * (0.5 + 0.5 * hit / q.length), hit });
    }
    return res.sort((a, b2) => b2.score - a.score).slice(0, limit);
  }
  vector(d) { const v = new Map(); let n = 0; for (const [t, f] of d.tf) { const w = (1 + Math.log(f)) * this.idf(t); v.set(t, w); n += w * w; } return { v, n: Math.sqrt(n) || 1 }; }
  // Documents most similar to one document (TF-IDF cosine).
  similar(id, { limit = 6, filter } = {}) {
    const base = this.docs.find((d) => d.id === id);
    if (!base) return [];
    const a = this.vector(base);
    const res = [];
    for (const d of this.docs) {
      if (d.id === id || (filter && !filter(d))) continue;
      const bv = this.vector(d);
      let dot = 0;
      const [small, big] = a.v.size < bv.v.size ? [a.v, bv.v] : [bv.v, a.v];
      for (const [t, w] of small) { const w2 = big.get(t); if (w2) dot += w * w2; }
      const sim = dot / (a.n * bv.n);
      if (sim > 0.08) res.push({ doc: d, score: sim });
    }
    return res.sort((x, y) => y.score - x.score).slice(0, limit);
  }
}

// Split markdown into paragraphs (keeps headings as context for the paragraph under them).
export function paragraphs(body) {
  const out = [];
  let heading = '';
  for (const block of String(body || '').replace(/<\/?(details|summary)[^>]*>/g, '\n').split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b) continue;
    const h = b.match(/^#{1,4}\s+(.+)$/m);
    if (h && b.split('\n').length === 1) { heading = h[1].trim(); continue; }
    out.push({ heading, text: b });
  }
  return out;
}

// Words that signal a reason or a decision; used to boost passages that explain "why".
export const REASON_RE = /因为|原因|所以|为了|决定|选择|选用|改用|放弃|不用|而不是|取舍|权衡|考虑到|优点|缺点|代价|风险|because|reason|decid|chose|instead of|trade-?off|rather than/i;

// Highlight query terms in already-escaped text.
export function highlight(escaped, query) {
  const words = [...new Set(String(query).toLowerCase().match(/[a-z0-9]{2,}|[\u3400-\u9fff]{2,}/g) || [])];
  const parts = [];
  for (const w of words) {
    if (CJK.test(w)) for (let i = 0; i < w.length - 1; i++) parts.push(w.slice(i, i + 2)); else parts.push(w);
    if (SYN.has(w)) for (const s of SYNONYMS[SYN.get(w)]) parts.push(s);
  }
  for (const [w, g] of SYN) if (CJK.test(w) && String(query).includes(w)) SYNONYMS[g].forEach((s) => parts.push(s));
  const uniq = [...new Set(parts)].filter((p) => p.length >= 2).sort((a, b) => b.length - a.length).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!uniq.length) return escaped;
  return escaped.replace(new RegExp(`(${uniq.join('|')})`, 'gi'), '<mark>$1</mark>');
}
