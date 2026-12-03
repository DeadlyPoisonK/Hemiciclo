// Dibujo del hemiciclo: n asientos en filas semicirculares, ordenados de izquierda a derecha.
const cache = new Map();

function seats(n) {
  if (cache.has(n)) return cache.get(n);
  const rows = n > 120 ? 8 : n > 60 ? 6 : 4;
  const r0 = 0.36;
  const radii = Array.from({ length: rows }, (_, i) => r0 + ((1 - r0) * i) / (rows - 1));
  const sum = radii.reduce((a, b) => a + b, 0);
  const per = radii.map((r) => Math.floor((n * r) / sum));
  let rest = n - per.reduce((a, b) => a + b, 0);
  for (let i = rows - 1; rest > 0; i = (i - 1 + rows) % rows, rest--) per[i]++;
  const pts = [];
  radii.forEach((r, i) => {
    const k = per[i];
    for (let j = 0; j < k; j++) {
      const a = k === 1 ? Math.PI / 2 : Math.PI * (1 - j / (k - 1));
      pts.push({ x: 1 + r * Math.cos(a), y: 1 - r * Math.sin(a), a, r });
    }
  });
  pts.sort((p, q) => q.a - p.a || p.r - q.r);
  const out = { pts, dot: ((1 - r0) / (rows - 1)) * 0.4 };
  cache.set(n, out);
  return out;
}

/**
 * items: [{ id, color, label, href }] en el orden en que se sientan (izquierda → derecha)
 */
export function hemicycle(items, { center = '', sub = '' } = {}) {
  const { pts, dot } = seats(items.length || 1);
  const circles = items.map((it, i) => {
    const p = pts[i];
    return `<a href="${it.href || '#'}" class="seat" aria-label="${it.label}"><circle cx="${p.x.toFixed(4)}" cy="${p.y.toFixed(4)}" r="${dot.toFixed(4)}" fill="${it.color}"><title>${it.label}</title></circle></a>`;
  }).join('');
  return `<svg class="hemi" viewBox="-0.05 -0.05 2.1 1.08" role="img" aria-label="Hemiciclo de la Cámara">
    ${circles}
    ${center ? `<text x="1" y="0.93" text-anchor="middle" class="hemi-num">${center}</text>` : ''}
    ${sub ? `<text x="1" y="1.01" text-anchor="middle" class="hemi-sub">${sub}</text>` : ''}
  </svg>`;
}
