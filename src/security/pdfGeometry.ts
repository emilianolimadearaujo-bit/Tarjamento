/** Caixa do texto no espaço do viewport (A4): respeita rotação, CropBox e origem da página. */
type Matrix = number[];
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

export function textItemRect(
  viewportTransform: Matrix,
  item: { transform: Matrix; width: number; height: number }
) {
  const [a, b, c, d, e, f] = item.transform;
  const h = item.height || Math.hypot(c, d);
  const ux = a / (Math.hypot(a, b) || 1), uy = b / (Math.hypot(a, b) || 1);
  const vx = c / (Math.hypot(c, d) || 1), vy = d / (Math.hypot(c, d) || 1);
  const corners = [[0, -0.25 * h], [item.width, -0.25 * h], [0, h], [item.width, h]].map(([w, t]) => {
    const p = mul(viewportTransform, [1, 0, 0, 1, e + ux * w + vx * t, f + uy * w + vy * t]);
    return [p[4], p[5]];
  });
  const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
