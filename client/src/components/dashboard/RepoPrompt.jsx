import { useEffect, useState } from 'react';
import useFetch from '../../hooks/useFetch';
import { getGithub } from '../../api/github';
import GithubCard from '../github/GithubCard';
import Button from '../common/Button';

const key = (teamId) => `syncora:repo-prompt-dismissed:${teamId}`;

// Dashboard: a team with no repository is asked which one it works on, so GitHub can keep the
// board honest. Admins connect it right here; members are told who can.
export default function RepoPrompt({ teamId, canManage, onChanged }) {
  const { data } = useFetch((cfg) => getGithub(teamId, cfg), [teamId]);
  const [open, setOpen] = useState(false);

  // open once we know there is no repo; stay open after connecting so the webhook secret,
  // shown only once, can be copied
  useEffect(() => {
    if (data?.github && !data.github.connected && !localStorage.getItem(key(teamId))) setOpen(true);
  }, [data, teamId]);

  if (!open) return null;
  const dismiss = () => {
    localStorage.setItem(key(teamId), '1');
    setOpen(false);
  };

  if (!canManage) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <span>This team hasn't picked its GitHub repository yet. An owner or admin can connect it from the dashboard or Settings.</span>
        <Button variant="ghost" size="sm" onClick={dismiss}>
          Dismiss
        </Button>
      </div>
    );
  }
  return (
    <div>
      <GithubCard
        teamId={teamId}
        canManage
        onChanged={onChanged}
        title="Which repository is this team working on?"
        intro={<p className="text-sm text-slate-600">Connect it so merged pull requests close tasks, checks verify work before Done, and contributions show below.</p>}
      />
      <div className="mt-1 text-right">
        <button type="button" onClick={dismiss} className="text-xs text-slate-500 hover:text-slate-800">
          Hide
        </button>
      </div>
    </div>
  );
}
