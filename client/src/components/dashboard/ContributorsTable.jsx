import Avatar from '../common/Avatar';

// Per-member GitHub stats: tasks done (and how many GitHub verified), merged PRs, commits, time to merge
export default function ContributorsTable({ rows, repo }) {
  if (!repo) return <p className="py-6 text-center text-sm text-slate-500">Connect a GitHub repository in team settings to see contributions.</p>;
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">No contributions yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-2 pr-3 font-medium">Member</th>
            <th className="py-2 pr-3 text-right font-medium">Tasks done</th>
            <th className="py-2 pr-3 text-right font-medium">Verified</th>
            <th className="py-2 pr-3 text-right font-medium">PRs merged</th>
            <th className="py-2 pr-3 text-right font-medium">Commits</th>
            <th className="py-2 text-right font-medium">Avg hours to merge</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.user?._id || r.githubLogin}>
              <td className="py-2 pr-3">
                <div className="flex items-center gap-2">
                  <Avatar user={r.user || { name: r.githubLogin }} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{r.user?.name || r.githubLogin}</p>
                    <p className="truncate text-xs text-slate-500">{r.githubLogin ? `@${r.githubLogin}` : 'No GitHub username yet'}</p>
                  </div>
                </div>
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">{r.tasksDone}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{r.tasksVerified}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{r.prsMerged}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{r.commits}</td>
              <td className="py-2 text-right tabular-nums">{r.avgHoursToMerge ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
