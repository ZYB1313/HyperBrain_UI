// Small force-directed knowledge graph in SVG: drag nodes, drag background to pan, wheel to zoom.
import { esc } from './md.js';

export function forceGraph(host, nodes, edges, { onOpen } = {}) {
  const W = host.clientWidth || 900, H = Math.max(520, Math.round(window.innerHeight * 0.68));
  const NS = 'http://www.w3.org/2000/svg';
  host.innerHTML = '';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'graph');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('height', H);
  const view = document.createElementNS(NS, 'g');
  svg.appendChild(view);
  host.appendChild(svg);

  const byId = new Map();
  nodes.forEach((n, i) => {
    const a = (i / nodes.length) * Math.PI * 2;
    n.x = W / 2 + Math.cos(a) * (120 + Math.random() * 200);
    n.y = H / 2 + Math.sin(a) * (120 + Math.random() * 160);
    n.vx = 0; n.vy = 0; n.deg = 0;
    byId.set(n.id, n);
  });
  const links = edges.map((e) => ({ s: byId.get(e.source), t: byId.get(e.target), kind: e.kind })).filter((l) => l.s && l.t && l.s !== l.t);
  links.forEach((l) => { l.s.deg++; l.t.deg++; });

  const linkEls = links.map((l) => {
    const el = document.createElementNS(NS, 'line');
    el.setAttribute('class', 'g-link g-link-' + l.kind);
    view.appendChild(el);
    return el;
  });
  const nodeEls = nodes.map((n) => {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', `g-node g-${n.kind}`);
    g.innerHTML = `<circle r="${n.r}" fill="${n.color}"/><text dy="${n.r + 13}" text-anchor="middle">${esc(n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label)}</text><title>${esc(n.title || n.label)}</title>`;
    view.appendChild(g);
    return g;
  });

  let scale = 1, tx = 0, ty = 0;
  const applyView = () => {
    view.setAttribute('transform', `translate(${tx},${ty}) scale(${scale})`);
    svg.classList.toggle('zoomed', scale > 1.4);
  };

  let alpha = 1, frame = 0, dragging = null;
  function tick() {
    const k = 0.06 * alpha;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = Math.random(); dy = Math.random(); d2 = 1; }
        if (d2 > 360000) continue;
        const f = (2600 * (a.r + b.r) / 14) / d2;
        const d = Math.sqrt(d2);
        a.vx += (dx / d) * f * alpha; a.vy += (dy / d) * f * alpha;
        b.vx -= (dx / d) * f * alpha; b.vy -= (dy / d) * f * alpha;
      }
    }
    for (const l of links) {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const rest = l.kind === 'agent' ? 220 : l.kind === 'by' ? 160 : l.kind === 'tag' ? 110 : 80;
      const f = (d - rest) * k / Math.sqrt(Math.min(l.s.deg, l.t.deg) || 1);
      const fx = (dx / d) * f, fy = (dy / d) * f;
      l.s.vx += fx; l.s.vy += fy; l.t.vx -= fx; l.t.vy -= fy;
    }
    for (const n of nodes) {
      n.vx += (W / 2 - n.x) * 0.0012 * alpha;
      n.vy += (H / 2 - n.y) * 0.0016 * alpha;
      if (n === dragging) { n.vx = n.vy = 0; continue; }
      n.vx *= 0.82; n.vy *= 0.82;
      n.x += Math.max(-30, Math.min(30, n.vx));
      n.y += Math.max(-30, Math.min(30, n.vy));
    }
    draw();
    alpha *= 0.99;
    if (alpha > 0.02 || dragging) frame = requestAnimationFrame(tick);
    else frame = 0;
  }
  function draw() {
    links.forEach((l, i) => {
      const el = linkEls[i];
      el.setAttribute('x1', l.s.x); el.setAttribute('y1', l.s.y);
      el.setAttribute('x2', l.t.x); el.setAttribute('y2', l.t.y);
    });
    nodes.forEach((n, i) => nodeEls[i].setAttribute('transform', `translate(${n.x},${n.y})`));
  }
  const restart = (a = 0.5) => { alpha = Math.max(alpha, a); if (!frame) frame = requestAnimationFrame(tick); };

  const toLocal = (e) => {
    const r = svg.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W, sy = ((e.clientY - r.top) / r.height) * H;
    return { x: (sx - tx) / scale, y: (sy - ty) / scale, sx, sy };
  };

  let pan = null, moved = false;
  nodeEls.forEach((el, i) => {
    el.addEventListener('pointerdown', (e) => { e.stopPropagation(); dragging = nodes[i]; moved = false; el.setPointerCapture(e.pointerId); restart(0.3); });
    el.addEventListener('pointermove', (e) => { if (dragging !== nodes[i]) return; const p = toLocal(e); dragging.x = p.x; dragging.y = p.y; moved = true; draw(); });
    el.addEventListener('pointerup', () => { const n = dragging; dragging = null; if (!moved && n && n.href && onOpen) onOpen(n); });
    el.addEventListener('mouseenter', () => highlight(nodes[i]));
    el.addEventListener('mouseleave', () => highlight(null));
  });
  svg.addEventListener('pointerdown', (e) => { const p = toLocal(e); pan = { sx: p.sx, sy: p.sy, tx, ty }; svg.setPointerCapture(e.pointerId); });
  svg.addEventListener('pointermove', (e) => { if (!pan) return; const p = toLocal(e); tx = pan.tx + (p.sx - pan.sx); ty = pan.ty + (p.sy - pan.sy); applyView(); });
  svg.addEventListener('pointerup', () => { pan = null; });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toLocal(e);
    const ns = Math.max(0.3, Math.min(4, scale * (e.deltaY < 0 ? 1.12 : 0.89)));
    tx = p.sx - ((p.sx - tx) / scale) * ns; ty = p.sy - ((p.sy - ty) / scale) * ns; scale = ns;
    applyView();
  }, { passive: false });

  const neighbours = new Map(nodes.map((n) => [n, new Set([n])]));
  links.forEach((l) => { neighbours.get(l.s).add(l.t); neighbours.get(l.t).add(l.s); });
  function highlight(n) {
    svg.classList.toggle('focus', !!n);
    nodes.forEach((m, i) => nodeEls[i].classList.toggle('hot', !!n && neighbours.get(n).has(m)));
    links.forEach((l, i) => linkEls[i].classList.toggle('hot', !!n && (l.s === n || l.t === n)));
  }

  applyView();
  restart(1);
  return { destroy() { if (frame) cancelAnimationFrame(frame); } };
}
