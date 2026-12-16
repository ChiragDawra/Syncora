import { format, parseISO } from 'date-fns';

// One block per day for the last 14 days, darker = more tasks finished (a GitHub-style streak)
const shade = (n, max) => {
  if (!n) return 'bg-slate-100';
  const r = n / max;
  if (r > 0.75) return 'bg-emerald-600';
  if (r > 0.5) return 'bg-emerald-500';
  if (r > 0.25) return 'bg-emerald-400';
  return 'bg-emerald-300';
};

export default function Tracker({ days }) {
  const max = Math.max(1, ...days.map((d) => d.done));
  const active = days.filter((d) => d.done).length;
  return (
    <div>
      <div className="flex gap-1" role="img" aria-label={`Tasks finished on ${active} of the last ${days.length} days`}>
        {days.map((d) => (
          <div key={d.date} title={`${format(parseISO(d.date), 'EEE d MMM')}: ${d.done} done`} className={`h-7 flex-1 rounded-[4px] ${shade(d.done, max)}`} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-slate-400">
        <span>{days.length ? format(parseISO(days[0].date), 'd MMM') : ''}</span>
        <span>
          Work finished on <strong className="font-semibold text-slate-600">{active}</strong> of {days.length} days
        </span>
        <span>Today</span>
      </div>
    </div>
  );
}
