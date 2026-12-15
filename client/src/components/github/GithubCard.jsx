import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import useFetch from '../../hooks/useFetch';
import { connectGithub, disconnectGithub, getGithub } from '../../api/github';
import Input from '../common/Input';
import Button from '../common/Button';
import Icon from '../common/Icon';
import ConfirmDialog from '../common/ConfirmDialog';
import { fieldErrors } from '../../utils/format';
import useAuth from '../../hooks/useAuth';
import { getMyRepos } from '../../api/auth';

const REPO = /^[\w.-]+\/[\w.-]+$/;

function CopyRow({ label, value, mono = true }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Copy failed. Select the text and copy it yourself.');
    }
  };
  return (
    <div>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code className={`min-w-0 flex-1 truncate rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-700 ${mono ? 'font-mono' : ''}`} title={value}>
          {value}
        </code>
        <button type="button" onClick={copy} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Copy ${label}`}>
          <Icon name="copy" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// Team settings: connect a GitHub repository so merged PRs close tasks and checks verify them
export default function GithubCard({ teamId, canManage, onChanged, title = 'GitHub', intro }) {
  const { data, loading, refetch } = useFetch((cfg) => getGithub(teamId, cfg), [teamId]);
  const { user } = useAuth();
  // repo picker: the admin's own GitHub repositories as suggestions (typing any owner/name still works)
  const { data: myRepos } = useFetch((cfg) => (canManage && user?.githubLogin ? getMyRepos(cfg) : Promise.resolve({ data: [] })), [canManage, user?.githubLogin]);
  const gh = data?.github;
  const [repo, setRepo] = useState('');
  const [requireVerification, setRequireVerification] = useState(false);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  useEffect(() => {
    if (gh) {
      setRepo(gh.repo);
      setRequireVerification(gh.requireVerification);
    }
  }, [gh]);

  const save = async (rotateSecret = false) => {
    const value = repo.trim();
    if (!REPO.test(value)) return setError('Use owner/name, like chiragdawra/syncora');
    setError('');
    setBusy(true);
    try {
      const res = await connectGithub(teamId, { repo: value, requireVerification, rotateSecret });
      if (res.data.secret) setSecret(res.data.secret);
      toast.success(rotateSecret ? 'New webhook secret made' : gh?.connected ? 'GitHub settings saved' : 'GitHub connected');
      refetch({ silent: true });
      onChanged?.();
    } catch (err) {
      setError(fieldErrors(err).repo || err.message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    await disconnectGithub(teamId);
    setSecret('');
    toast.success('GitHub disconnected');
    refetch({ silent: true });
    onChanged?.();
  };

  if (loading && !gh) return <section className="h-40 animate-pulse rounded-2xl border border-line bg-white" />;

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-white p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
          <Icon name="gitMerge" className="h-4 w-4" /> {title}
        </h2>
        {gh?.connected && <span className="text-xs font-medium text-emerald-700">Connected to {gh.repo}</span>}
      </div>
      {intro}
      <p className="text-sm text-slate-600">
        Tasks get keys like <span className="font-mono">{gh?.key || 'SYN'}-12</span>. A merged pull request that says{' '}
        <span className="font-mono">closes {gh?.key || 'SYN'}-12</span> marks that task done once its checks pass.
      </p>

      {canManage ? (
        <>
          <Input
            label="Repository"
            name="repo"
            placeholder="owner/name"
            list={`repos-${teamId}`}
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            error={error}
            hint={myRepos?.length ? `Pick one of @${user.githubLogin}'s repositories or type any owner/name` : undefined}
          />
          <datalist id={`repos-${teamId}`}>
            {(myRepos || []).map((r) => (
              <option key={r.fullName} value={r.fullName}>
                {r.description}
              </option>
            ))}
          </datalist>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={requireVerification} onChange={(e) => setRequireVerification(e.target.checked)} />
            <span>
              Only GitHub can mark a task done
              <span className="block text-xs text-slate-500">Moving a task to Done by hand is refused until a merged PR with passing checks backs it.</span>
            </span>
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            {gh?.connected && (
              <>
                <Button variant="danger-ghost" onClick={() => setConfirmOff(true)}>
                  Disconnect
                </Button>
                <Button variant="secondary" loading={busy} onClick={() => save(true)}>
                  New secret
                </Button>
              </>
            )}
            <Button loading={busy} onClick={() => save(false)}>
              {gh?.connected ? 'Save' : 'Connect'}
            </Button>
          </div>
        </>
      ) : (
        !gh?.connected && <p className="text-sm text-slate-500">An admin can connect a repository here.</p>
      )}

      {gh?.connected && canManage && (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-500">
            In the repository on GitHub, open Settings, then Webhooks, then Add webhook, and paste these. Content type: application/json. Events:{' '}
            {gh.events.join(', ')}.
          </p>
          <CopyRow label="Payload URL" value={gh.webhookUrl} />
          {secret ? (
            <div className="space-y-1">
              <CopyRow label="Secret" value={secret} />
              <p className="text-xs text-amber-700">Copy it now. Syncora shows the secret only once.</p>
            </div>
          ) : (
            <p className="text-xs text-slate-500">The secret was shown when you connected. Press New secret to make another.</p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmOff}
        title="Disconnect GitHub?"
        message="Pull requests stop updating tasks. Links already saved on tasks stay."
        confirmLabel="Disconnect"
        onConfirm={disconnect}
        onClose={() => setConfirmOff(false)}
      />
    </section>
  );
}
