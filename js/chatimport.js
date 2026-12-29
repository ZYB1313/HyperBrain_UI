// Turns chats from other places into HyperBrain transcripts (same format as tools/import-transcripts.mjs):
//   - ChatGPT data export: conversations.json
//   - Claude.ai data export: conversations.json
//   - pasted text from any AI, with speaker markers ("我：" / "AI：", "You said:" / "ChatGPT said:", "User:" / "Assistant:" …)

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_\-]{16,}/g,
  /\bsk-[A-Za-z0-9_\-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_\-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9\-]{10,}/g,
  /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}/g,
  /(Bearer\s+)[A-Za-z0-9._\-]{20,}/gi,
  /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token)\s*[:=]\s*)["']?[^\s"'`,;]{8,}["']?/gi,
];
function redactor() {
  let n = 0;
  const fn = (s) => {
    let out = String(s || '');
    for (const re of SECRET_PATTERNS) out = out.replace(re, (m, prefix) => { if (m.includes('[REDACTED]')) return m; n++; return (typeof prefix === 'string' && m.startsWith(prefix) ? prefix : '') + '[REDACTED]'; });
    return out;
  };
  fn.count = () => n;
  return fn;
}

const p2 = (n) => String(n).padStart(2, '0');
export function localStamp(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
const toDate = (v) => (v == null || v === '' ? null : typeof v === 'number' ? new Date(v * (v < 1e12 ? 1000 : 1)) : new Date(v));

function hashId(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 + c, 2246822519) >>> 0; }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'));
}

// conv: { id, title, start: Date, model, source, turns: [{ role, text, ts: Date, actions: [], thinking: [] }] }
function newConv(source) { return { id: '', title: '', start: null, model: '', source, turns: [] }; }
function add(c, role, text, ts) {
  text = String(text || '').trim();
  if (!text) return;
  const last = c.turns[c.turns.length - 1];
  if (last && last.role === role && role !== 'note') last.text = last.text ? last.text + '\n\n' + text : text;
  else c.turns.push({ role, text, ts: ts || null, actions: [], thinking: [] });
}
function lastAI(c, ts) {
  let last = c.turns[c.turns.length - 1];
  if (!last || last.role !== 'assistant') { last = { role: 'assistant', text: '', ts: ts || null, actions: [], thinking: [] }; c.turns.push(last); }
  return last;
}

// ---------------------------------------------------------------- ChatGPT
function chatgptConversation(raw) {
  const c = newConv('chatgpt-export');
  c.id = String(raw.conversation_id || raw.id || '');
  c.title = String(raw.title || '');
  c.start = toDate(raw.create_time);
  c.model = String(raw.default_model_slug || '');
  const map = raw.mapping || {};
  // Follow the branch that was showing last (current_node → parents), not abandoned regenerations.
  const chain = [];
  let node = raw.current_node && map[raw.current_node] ? raw.current_node : Object.keys(map).find((k) => !(map[k].children || []).length);
  const seen = new Set();
  while (node && map[node] && !seen.has(node)) { seen.add(node); chain.push(map[node]); node = map[node].parent; }
  chain.reverse();
  for (const n of chain) {
    const m = n.message;
    if (!m || !m.content) continue;
    const meta = m.metadata || {};
    if (meta.is_visually_hidden_from_conversation) continue;
    const role = m.author && m.author.role;
    const ct = m.content.content_type;
    const ts = toDate(m.create_time);
    if (!c.model && meta.model_slug) c.model = meta.model_slug;
    if (role === 'system' || ct === 'user_editable_context' || ct === 'model_editable_context') continue;
    const partsText = () => (m.content.parts || []).map((p) => (typeof p === 'string' ? p : p && p.content_type === 'image_asset_pointer' ? '[图片]' : p && p.text ? p.text : '')).filter(Boolean).join('\n\n');
    if (role === 'user') { if (ct === 'text' || ct === 'multimodal_text') add(c, 'user', partsText(), ts); continue; }
    if (role === 'assistant') {
      if (ct === 'text' || ct === 'multimodal_text') add(c, 'assistant', partsText(), ts);
      else if (ct === 'code') lastAI(c, ts).actions.push(`运行代码：${String(m.content.text || '').split('\n')[0].slice(0, 120)}`);
      else if (ct === 'thoughts') (m.content.thoughts || []).forEach((t) => { const s = [t.summary, t.content].filter(Boolean).join('：'); if (s) lastAI(c, ts).thinking.push(s); });
      continue;
    }
    if (role === 'tool') {
      const name = (m.author && m.author.name) || '工具';
      if (/dalle|image_gen|t2uay3k/i.test(name)) lastAI(c, ts).actions.push('生成图片');
      else if (/browser|web|search/i.test(name)) lastAI(c, ts).actions.push('网络搜索 / 浏览网页');
      else if (/python/i.test(name)) { /* the code action above already covers it */ }
      else lastAI(c, ts).actions.push(`使用工具：${name}`);
    }
  }
  return c;
}

// ---------------------------------------------------------------- Claude.ai
function claudeAiConversation(raw) {
  const c = newConv('claude-ai-export');
  c.id = String(raw.uuid || '');
  c.title = String(raw.name || '');
  c.start = toDate(raw.created_at);
  for (const m of raw.chat_messages || []) {
    const ts = toDate(m.created_at);
    const role = m.sender === 'human' ? 'user' : m.sender === 'assistant' ? 'assistant' : '';
    if (!role) continue;
    const blocks = Array.isArray(m.content) && m.content.length ? m.content : [{ type: 'text', text: m.text }];
    const texts = [];
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text' && b.text) texts.push(b.text);
      else if (role === 'assistant' && b.type === 'tool_use') lastAI(c, ts).actions.push(`使用工具 ${b.name || ''}${b.input && (b.input.query || b.input.title) ? '：' + (b.input.query || b.input.title) : ''}`);
      else if (role === 'assistant' && b.type === 'thinking' && b.thinking) lastAI(c, ts).thinking.push(b.thinking);
    }
    const files = [...(m.attachments || []), ...(m.files || [])].map((f) => f && (f.file_name || f.name)).filter(Boolean);
    if (role === 'user' && files.length) texts.push(files.map((f) => `[附件：${f}]`).join(' '));
    add(c, role, texts.join('\n\n'), ts);
  }
  return c;
}

// ---------------------------------------------------------------- pasted text
const ME = /^(?:#{1,4}\s*)?(?:\*\*)?(我|用户|提问|问|me|user|you|human|q)(?:\*\*)?\s*(?:said|说)?\s*[:：]\s*/i;
const AI = /^(?:#{1,4}\s*)?(?:\*\*)?(ai|助手|回答|答|assistant|chatgpt|gpt-?[\w.]*|claude|gemini|copilot|deepseek|kimi|豆包|通义|文心|a)(?:\*\*)?\s*(?:said|说)?\s*[:：]\s*/i;
// The ChatGPT web page copies as "You said:" / "ChatGPT said:" on their own lines.
const ME_LINE = /^(?:#{1,4}\s*)?(?:you said|我说|你说|user|用户|我)\s*[:：]?\s*$/i;
const AI_LINE = /^(?:#{1,4}\s*)?(?:chatgpt said|claude said|gemini said|ai|assistant|chatgpt|claude|gemini|助手)\s*[:：]?\s*$/i;

export function parsePasted(text, { title = '', date = null, agentLabel = '' } = {}) {
  const c = newConv('paste');
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let role = '', buf = [];
  const flush = () => { if (role && buf.join('\n').trim()) add(c, role, buf.join('\n'), null); buf = []; };
  let fence = false;
  for (const line of lines) {
    let m;
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence || /^\s*(```|~~~)/.test(line)) { buf.push(line); continue; }
    if (ME_LINE.test(line.trim())) { flush(); role = 'user'; continue; }
    if (AI_LINE.test(line.trim())) { flush(); role = 'assistant'; continue; }
    if ((m = line.match(ME))) { flush(); role = 'user'; buf.push(line.slice(m[0].length)); continue; }
    if ((m = line.match(AI))) { flush(); role = 'assistant'; buf.push(line.slice(m[0].length)); continue; }
    buf.push(line);
  }
  flush();
  c.id = 'p' + hashId(text).slice(0, 15);
  c.start = date || new Date();
  c.title = title || (c.turns.find((t) => t.role === 'user') || {}).text?.split('\n')[0].slice(0, 50) || '粘贴的对话';
  if (agentLabel) c.model = agentLabel;
  return c;
}

// ---------------------------------------------------------------- detection
export function parseExport(jsonText) {
  let data;
  try { data = JSON.parse(jsonText); } catch { throw new Error('不是有效的 JSON 文件。ChatGPT 和 Claude.ai 的导出是 zip，请先解压，再选里面的 conversations.json。'); }
  const list = Array.isArray(data) ? data : Array.isArray(data.conversations) ? data.conversations : null;
  if (!list) throw new Error('没有认出这个文件的格式：需要 ChatGPT 或 Claude.ai 导出的 conversations.json。');
  const sample = list.find(Boolean) || {};
  let kind;
  if (sample.mapping) kind = 'chatgpt';
  else if (sample.chat_messages) kind = 'claude-web';
  else throw new Error('没有认出这个文件的格式：需要 ChatGPT 或 Claude.ai 导出的 conversations.json。');
  const convs = [];
  for (const raw of list) {
    try {
      const c = kind === 'chatgpt' ? chatgptConversation(raw) : claudeAiConversation(raw);
      if (c.turns.some((t) => t.role !== 'note') && c.start && !isNaN(c.start)) convs.push(c);
    } catch { /* skip a broken conversation, keep the rest */ }
  }
  return { kind, convs: convs.sort((a, b) => b.start - a.start) };
}

// ---------------------------------------------------------------- output
const q = (s) => JSON.stringify(String(s ?? ''));
export function transcriptPath(agent, c) {
  const d = c.start;
  const day = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  const id = (c.id || hashId(c.title + day)).replace(/[^A-Za-z0-9-]/g, '');
  return `transcripts/${agent}/${day.slice(0, 7)}/${day}-${id.slice(0, 8)}-${id.replace(/-/g, '').slice(-4)}.md`;
}

export function toMarkdown(c, { agent, project = '' }) {
  const redact = redactor();
  const body = [];
  let lastDay = '';
  for (const t of c.turns) {
    const lt = localStamp(t.ts);
    const day = lt.slice(0, 10);
    const st = lt ? (day !== lastDay ? lt : lt.slice(11)) : '';
    if (day) lastDay = day;
    if (t.role === 'note') { body.push(`> _${redact(t.text)}${st ? ' · ' + st : ''}_`, ''); continue; }
    body.push(`### ${t.role === 'user' ? '我' : 'AI'}${st ? ' · ' + st : ''}`, '');
    if (t.text) body.push(redact(t.text), '');
    if (t.thinking.length) body.push('<details><summary>AI 的思考</summary>', '', redact(t.thinking.join('\n\n')), '', '</details>', '');
    if (t.actions.length) body.push(`<details><summary>AI 的操作（${t.actions.length} 步）</summary>`, '', ...t.actions.map((a) => '- ' + redact(a).replace(/([<>])/g, '\\$1')), '', '</details>', '');
  }
  const title = redact(String(c.title || '未命名对话').replace(/[`*#\n]/g, ' ').trim().slice(0, 60));
  const turns = c.turns.filter((t) => t.role !== 'note').length;
  const actions = c.turns.reduce((n, t) => n + t.actions.length, 0);
  const head = ['---', 'type: transcript', `agent: ${agent}`, `source: ${c.source}`, `date: ${localStamp(c.start).replace(' ', 'T')}`, `title: ${q(title)}`,
    `project: ${project}`, `model: ${c.model || ''}`, `session_id: ${c.id}`, 'cwd: ""', `turns: ${turns}`, `actions: ${actions}`, `redactions: ${redact.count()}`, '---', ''];
  return { text: head.join('\n') + body.join('\n'), redactions: redact.count(), turns };
}
