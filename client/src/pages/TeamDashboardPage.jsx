import useTeam from '../hooks/useTeam';
import useFetch from '../hooks/useFetch';
import useLiveRefetch from '../hooks/useLiveRefetch';
import { getDashboard } from '../api/teams';
import { getContributors } from '../api/github';
import LiveFeed from '../components/dashboard/LiveFeed';
import ContributorsTable from '../components/dashboard/ContributorsTable';
import RepoPrompt from '../components/dashboard/RepoPrompt';
import WorkloadTable from '../components/dashboard/WorkloadTable';
import DueSoonList from '../components/dashboard/DueSoonList';
import CompletedChart from '../components/dashboard/CompletedChart';
import InsightStrip from '../components/insights/InsightStrip';
import KpiCard from '../components/insights/KpiCard';
import DeltaBadge from '../components/insights/DeltaBadge';
import Sparkline from '../components/insights/Sparkline';
import ProgressRing from '../components/insights/ProgressRing';
import Tracker from '../components/insights/Tracker';
import { buildInsights, weekPace } from '../utils/insights';
import ErrorState from '../components/common/ErrorState';
import Skeleton from '../components/common/Skeleton';
import Badge from '../components/common/Badge';
import Button from '../components/common/Button';

function Panel({ title, children, className = '' }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-line bg-white p-4 sm:p-5 ${className}`}>
      <h2 className="mb-3 text-sm font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

// GitHub stats load on their own, so a GitHub problem never hides the rest of the dashboard
function Contributors({ teamId }) {
  const { data, meta, loading, error, refetch } = useFetch((cfg) => getContributors(teamId, cfg), [teamId]);
  useLiveRefetch((e) => e.team === teamId && (e.type.startsWith('github.') || e.meta?.via === 'github' || e.type === 'task.moved'), () => refetch({ silent: true }), {
    delay: 1200,
    includeMine: true,
  });
  if (loading) return <Skeleton className="h-32 rounded-xl" />;
  if (error) return <ErrorState title="Could not load contributions" message={error.message} onRetry={refetch} />;
  return <ContributorsTable rows={data} repo={meta?.repo} />;
}

export default function TeamDashboardPage() {
  const { team, can, refetchTeam } = useTeam();
  const { data, loading, error, refetch } = useFetch((cfg) => getDashboard(team._id, cfg), [team._id]);
  // numbers update live when anyone in the team changes a task
  useLiveRefetch((e) => e.team === team._id && e.type.startsWith('task.'), () => refetch({ silent: true }), { delay: 1200, includeMine: true });

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (error) return <ErrorState title="Could not load the dashboard" message={error.message} onRetry={refetch} />;

  const { totals, workload, dueSoon, completedPerDay, cached } = data;
  const rate = totals.total ? Math.round((totals.done / totals.total) * 100) : 0;
  const insights = buildInsights(data);
  const pace = weekPace(completedPerDay);
  const overdueShare = totals.open ? Math.round((totals.overdue / totals.open) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight text-ink">Dashboard</h2>
        <div className="flex items-center gap-2">
          <Badge tone={cached ? 'green' : 'slate'} pill>
            {cached ? 'Served from Redis cache' : 'Fresh from MongoDB'}
          </Badge>
          <Button variant="ghost" size="sm" icon="refresh" onClick={() => refetch({ silent: true })}>
            Refresh
          </Button>
        </div>
      </div>
      <RepoPrompt teamId={team._id} canManage={can('team:update')} onChanged={() => refetchTeam({ silent: true })} />
      <InsightStrip insights={insights} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="col-span-2 flex items-center gap-4 rounded-2xl border border-line bg-white p-4 shadow-card lg:col-span-1">
          <ProgressRing value={rate} label={`${rate}% of tasks done`}>
            <span className="text-xl font-semibold tabular-nums text-ink">{rate}%</span>
          </ProgressRing>
          <div className="min-w-0">
            <p className="micro-caps text-slate-500">Completion</p>
            <p className="mt-1 text-sm text-ink">
              <strong className="font-semibold tabular-nums">{totals.done}</strong> of <span className="tabular-nums">{totals.total}</span> tasks done
            </p>
          </div>
        </div>
        <KpiCard
          label="Done this week"
          value={pace.thisWeek}
          tone="text-emerald-700"
          spark={<Sparkline values={completedPerDay.map((d) => d.done)} label="Tasks finished per day, last 14 days" />}
          badge={<DeltaBadge change={pace.change} />}
        />
        <KpiCard label="Open" value={totals.open} tone="text-indigo-700" hint={`${dueSoon.length} due in the next 7 days`} />
        <KpiCard
          label="Overdue"
          value={totals.overdue}
          tone={totals.overdue ? 'text-red-600' : 'text-ink'}
          hint={totals.overdue ? `${overdueShare}% of open work` : 'Nothing past its due date'}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Workload · open tasks per member">
          <WorkloadTable workload={workload} />
        </Panel>
        <Panel title="Due in the next 7 days">
          <DueSoonList tasks={dueSoon} />
        </Panel>
      </div>
      <Panel title="Momentum · last 14 days">
        <Tracker days={completedPerDay} />
        <div className="mt-5">
          <CompletedChart data={completedPerDay} />
        </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Contributions on GitHub">
          <Contributors teamId={team._id} />
        </Panel>
        <Panel title="Live activity">
          <LiveFeed teamId={team._id} />
        </Panel>
      </div>
    </div>
  );
}
