import Icon from '../common/Icon';

// "+40%" / "-20%" next to a number. goodWhenUp=false flips the colours (fewer overdue is good).
export default function DeltaBadge({ change, goodWhenUp = true, suffix = 'vs last week' }) {
  if (change === null || change === undefined) return <span className="text-xs text-slate-400">No earlier week to compare</span>;
  const up = change > 0;
  const good = change === 0 ? null : up === goodWhenUp;
  const tone = good === null ? 'bg-slate-100 text-slate-600' : good ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
      <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold tabular-nums ${tone}`}>
        {change !== 0 && <Icon name={up ? 'arrowUp' : 'arrowDown'} className="h-3 w-3" />}
        {change > 0 ? '+' : ''}
        {change}%
      </span>
      {suffix}
    </span>
  );
}
