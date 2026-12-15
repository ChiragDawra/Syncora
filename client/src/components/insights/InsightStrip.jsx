import Icon from '../common/Icon';

const TONES = {
  red: 'border-l-red-500 [&_.ic]:bg-red-50 [&_.ic]:text-red-600',
  amber: 'border-l-amber-500 [&_.ic]:bg-amber-50 [&_.ic]:text-amber-600',
  indigo: 'border-l-indigo-500 [&_.ic]:bg-indigo-50 [&_.ic]:text-indigo-600',
  green: 'border-l-emerald-500 [&_.ic]:bg-emerald-50 [&_.ic]:text-emerald-600',
  slate: 'border-l-slate-400 [&_.ic]:bg-slate-100 [&_.ic]:text-slate-600',
};

// Plain-language observations built from the dashboard aggregation (utils/insights.js)
export default function InsightStrip({ insights }) {
  if (!insights.length) return null;
  return (
    <section aria-label="Insights">
      <div className="mb-2 flex items-center gap-1.5">
        <Icon name="sparkles" className="h-3.5 w-3.5 text-indigo-500" />
        <h2 className="micro-caps text-slate-500">What stands out</h2>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {insights.map((i) => (
          <li key={i.id} className={`flex gap-3 rounded-xl border border-l-4 border-line bg-white p-3.5 shadow-card ${TONES[i.tone] || TONES.slate}`}>
            <span className="ic flex h-8 w-8 shrink-0 items-center justify-center rounded-lg">
              <Icon name={i.icon} className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-5 text-ink">{i.title}</p>
              <p className="mt-0.5 text-xs leading-4 text-slate-500">{i.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
