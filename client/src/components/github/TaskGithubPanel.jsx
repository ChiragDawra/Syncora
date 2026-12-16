import { useState } from 'react';
import toast from 'react-hot-toast';
import { verifyOnGithub } from '../../api/github';
import { timeAgo } from '../../utils/format';
import Button from '../common/Button';
import Icon from '../common/Icon';
import VerificationBadge from './VerificationBadge';

// Task drawer section: the PRs and commits that mention this task, and GitHub's verdict on it
export default function TaskGithubPanel({ task, team, onVerified }) {
  const [busy, setBusy] = useState(false);
  const links = task.github?.links || [];
  const verification = task.github?.verification;
  const connected = Boolean(team?.github?.repo);
  if (!connected && links.length === 0) return null;

  const verify = async () => {
    setBusy(true);
    try {
      const res = await verifyOnGithub(task._id);
      const v = res.data.verification;
      if (v.state === 'verified') toast.success(`${task.key} verified on GitHub`);
      else toast(v.reason, { duration: 6000 });
      onVerified?.(res.data.task);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <Icon name="gitMerge" className="h-4 w-4" /> GitHub
          {task.key && <span className="font-mono text-xs font-medium text-slate-500">{task.key}</span>}
        </h3>
        {connected && (
          <Button size="sm" variant="secondary" loading={busy} onClick={verify}>
            Verify on GitHub
          </Button>
        )}
      </div>

      {verification?.state && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <VerificationBadge verification={verification} />
          <span className="text-slate-600">{verification.reason}</span>
          {verification.checkedAt && <span className="text-xs text-slate-400">{timeAgo(verification.checkedAt)}</span>}
        </div>
      )}

      {links.length === 0 ? (
        <p className="text-sm text-slate-500">
          Nothing on GitHub mentions this task yet. Put <span className="font-mono">closes {task.key}</span> in a pull request to link it.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {links.map((l) => (
            <li key={l.type === 'pr' ? `pr-${l.number}` : `c-${l.sha}`} className="flex items-center gap-2 text-sm">
              <Icon name={l.type === 'pr' ? 'gitMerge' : 'gitCommit'} className="h-4 w-4 shrink-0 text-slate-400" />
              <a href={l.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-indigo-700 hover:underline">
                {l.type === 'pr' ? `#${l.number} ${l.title || ''}` : `${l.sha.slice(0, 7)} ${l.title || ''}`}
              </a>
              <span className="shrink-0 text-xs text-slate-500">
                {l.author && `@${l.author}`}
                {l.type === 'pr' && ` · ${l.merged ? 'merged' : l.state || 'open'}`}
                {l.closes && ' · closes'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
