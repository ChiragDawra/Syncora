// A tiny trend line (no axes) drawn as inline SVG: an area plus a line, the last point marked.
export default function Sparkline({ values, className = 'h-8 w-24', stroke = 'stroke-emerald-500', fill = 'fill-emerald-500/10', label }) {
  if (!values || values.length < 2) return null;
  const w = 100;
  const h = 32;
  const max = Math.max(1, ...values);
  const x = (i) => (i / (values.length - 1)) * w;
  const y = (v) => h - 2 - (v / max) * (h - 4);
  const line = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className} role="img" aria-label={label}>
      <polygon points={`0,${h} ${line} ${w},${h}`} className={fill} />
      <polyline points={line} fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={stroke} />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="2.5" className={stroke.replace('stroke-', 'fill-')} />
    </svg>
  );
}
