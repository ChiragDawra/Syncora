// A headline number with an optional change badge and a sparkline underneath
export default function KpiCard({ label, value, tone = 'text-ink', hint, badge, spark }) {
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-white p-4 shadow-card">
      <p className="micro-caps text-slate-500">{label}</p>
      <div className="mt-2 flex items-end justify-between gap-2">
        <p className={`text-3xl font-semibold leading-none tracking-tight tabular-nums ${tone}`}>{value}</p>
        {spark}
      </div>
      <div className="mt-2 min-h-5">{badge || (hint && <p className="text-xs text-slate-500">{hint}</p>)}</div>
    </div>
  );
}
