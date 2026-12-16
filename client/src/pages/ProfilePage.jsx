import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import useAuth from '../hooks/useAuth';
import useUpload from '../hooks/useUpload';
import { changePassword, getGithubConfig, getGithubLinkUrl, getMe, githubErrorText, githubStartUrl, unlinkGithub, updateMe, uploadAvatar } from '../api/auth';
import { GithubMark } from '../components/auth/GithubButton';
import Avatar from '../components/common/Avatar';
import Input from '../components/common/Input';
import Button from '../components/common/Button';
import ProgressBar from '../components/common/ProgressBar';
import ConfirmDialog from '../components/common/ConfirmDialog';
import useFetch from '../hooks/useFetch';
import { getDemoConfig, resetDemo } from '../api/system';
import { fieldErrors } from '../utils/format';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,64}$/;

function Card({ title, children }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="mb-4 text-sm font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

// Demo mode only, platform admins only: wipe the database and load the seed data again
function DemoResetCard() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { data: demo } = useFetch((cfg) => getDemoConfig(cfg), []);
  const [confirming, setConfirming] = useState(false);
  if (!demo?.enabled) return null;

  const onReset = async () => {
    const id = toast.loading('Resetting demo data…');
    try {
      await resetDemo();
      toast.success('Demo data reset. Log in again.', { id });
      logout(); // the seed creates fresh accounts, so the old token no longer matches a user
      navigate('/login', { replace: true });
    } catch (err) {
      toast.error(err.message, { id });
    }
  };

  return (
    <Card title="Demo mode">
      <p className="text-sm text-slate-600">Put every team, board, task and account back to the seeded demo state. Anything created since is deleted.</p>
      <div className="mt-4 flex justify-end">
        <Button variant="danger" icon="refresh" onClick={() => setConfirming(true)}>
          Reset demo data
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Reset all demo data?"
        message="Everyone is logged out and the database goes back to the seed data."
        confirmLabel="Reset"
        onConfirm={onReset}
        onClose={() => setConfirming(false)}
      />
    </Card>
  );
}

// Connect GitHub (real sign-in proves the username) or unlink it
function GithubAccountCard() {
  const { user, updateUser } = useAuth();
  const [params, setParams] = useSearchParams();
  const { data: cfg } = useFetch((c) => getGithubConfig(c), []);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // back from GitHub: show the result once, then tidy the address bar
  useEffect(() => {
    const linked = params.get('github') === 'linked';
    const error = params.get('github_error');
    if (!linked && !error) return;
    if (linked) {
      const joined = Number(params.get('joined')) || 0; // teams that had invited this GitHub username
      getMe().then((res) => {
        updateUser(res.data.user);
        toast.success(`GitHub linked as @${res.data.user.githubLogin}`);
        if (joined) toast.success(`You joined ${joined === 1 ? 'a team that' : `${joined} teams that`} invited you on GitHub`);
      });
    } else {
      toast.error(githubErrorText(error));
    }
    setParams({}, { replace: true });
  }, [params, setParams, updateUser]);

  if (!cfg?.enabled && !user.githubId) return null;

  const connect = async () => {
    setBusy(true);
    try {
      const res = await getGithubLinkUrl();
      window.location.assign(githubStartUrl(res.data.url)); // full page: off to GitHub and back
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  const unlink = async () => {
    try {
      const res = await unlinkGithub();
      updateUser(res.data.user);
      toast.success('GitHub unlinked');
    } catch (err) {
      toast.error(err.code === 'PASSWORD_NOT_SET' ? 'This account only signs in with GitHub, so it has to stay linked.' : err.message);
    }
  };

  return (
    <Card title="GitHub account">
      {user.githubId ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-slate-700">
            <GithubMark className="h-4 w-4 text-slate-900" />
            Linked to <b>@{user.githubLogin}</b>. You can sign in with GitHub, and your pull requests count on team stats.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setConfirming(true)}>
            Unlink
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Connect GitHub to sign in with it and prove which pull requests are yours.</p>
          <Button size="sm" loading={busy} onClick={connect}>
            Connect GitHub
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title="Unlink GitHub?"
        message="You'll sign in with your email and password only, and your GitHub username is cleared."
        confirmLabel="Unlink"
        onConfirm={unlink}
        onClose={() => setConfirming(false)}
      />
    </Card>
  );
}

export default function ProfilePage() {
  const { user, updateUser, saveSession } = useAuth();
  const fileInput = useRef(null);
  const { upload, progress, uploading } = useUpload();

  const [name, setName] = useState(user.name);
  const [nameError, setNameError] = useState('');
  const [githubLogin, setGithubLogin] = useState(user.githubLogin || '');
  const [loginError, setLoginError] = useState('');
  const [savingName, setSavingName] = useState(false);

  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [pwErrors, setPwErrors] = useState({});
  const [savingPw, setSavingPw] = useState(false);

  const saveName = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setNameError('Name must be 2 to 60 characters');
      return;
    }
    const login = githubLogin.trim().replace(/^@/, '');
    if (login && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(login)) {
      setLoginError('Letters, numbers and hyphens only, as on GitHub');
      return;
    }
    setSavingName(true);
    try {
      const res = await updateMe({ name: name.trim(), githubLogin: login });
      updateUser(res.data.user);
      setGithubLogin(res.data.user.githubLogin || '');
      setNameError('');
      setLoginError('');
      toast.success('Profile updated');
    } catch (err) {
      const byField = Object.fromEntries((err.details || []).map((d) => [d.field, d.message]));
      setNameError(byField.name || (byField.githubLogin ? '' : err.message));
      setLoginError(byField.githubLogin || '');
    } finally {
      setSavingName(false);
    }
  };

  const onAvatar = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Pick a PNG, JPG or WEBP image');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Image must be 2 MB or less');
      return;
    }
    try {
      const res = await upload((onProgress) => uploadAvatar(file, onProgress));
      updateUser(res.data.user);
      toast.success('Avatar updated');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!pw.currentPassword) errs.currentPassword = 'Enter your current password';
    if (!PASSWORD_RULE.test(pw.newPassword)) errs.newPassword = '8 to 64 characters, with a letter and a number';
    if (pw.confirm !== pw.newPassword) errs.confirm = 'Passwords do not match';
    setPwErrors(errs);
    if (Object.keys(errs).length) return;
    setSavingPw(true);
    try {
      const res = await changePassword({ currentPassword: pw.currentPassword, newPassword: pw.newPassword });
      saveSession(res.data.user, res.data.token); // server returns a fresh token
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
      toast.success('Password changed');
    } catch (err) {
      setPwErrors(err.status === 401 ? { currentPassword: 'Current password is incorrect' } : fieldErrors(err));
    } finally {
      setSavingPw(false);
    }
  };

  const onPwChange = (e) => setPw((p) => ({ ...p, [e.target.name]: e.target.value }));

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Profile</h1>

      <Card title="Your details">
        <div className="mb-5 flex items-center gap-4">
          <Avatar user={user} size="lg" />
          <div className="space-y-2">
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onAvatar} aria-label="Choose avatar" />
            <Button variant="secondary" size="sm" onClick={() => fileInput.current.click()} loading={uploading}>
              Change avatar
            </Button>
            <p className="text-xs text-slate-500">PNG, JPG or WEBP, up to 2 MB</p>
            {uploading && <ProgressBar value={progress} />}
          </div>
        </div>
        <form onSubmit={saveName} noValidate className="space-y-4">
          <Input label="Name" name="name" value={name} onChange={(e) => setName(e.target.value)} error={nameError} maxLength={60} />
          <Input label="Email" name="email" value={user.email} disabled hint="Email can't be changed" />
          <Input
            label="GitHub username"
            name="githubLogin"
            placeholder="octocat"
            value={githubLogin}
            onChange={(e) => setGithubLogin(e.target.value)}
            error={loginError}
            disabled={Boolean(user.githubId)}
            hint={user.githubId ? 'Set by your linked GitHub account' : "Your pull requests and commits are credited to you on the team's stats"}
            maxLength={40}
          />
          <div className="flex justify-end">
            <Button type="submit" loading={savingName} disabled={name.trim() === user.name && githubLogin.trim().replace(/^@/, '').toLowerCase() === (user.githubLogin || '')}>
              Save
            </Button>
          </div>
        </form>
      </Card>

      <GithubAccountCard />

      <Card title="Change password">
        <form onSubmit={savePassword} noValidate className="space-y-4">
          <Input
            label="Current password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            value={pw.currentPassword}
            onChange={onPwChange}
            error={pwErrors.currentPassword}
          />
          <Input label="New password" name="newPassword" type="password" autoComplete="new-password" value={pw.newPassword} onChange={onPwChange} error={pwErrors.newPassword} />
          <Input label="Confirm new password" name="confirm" type="password" autoComplete="new-password" value={pw.confirm} onChange={onPwChange} error={pwErrors.confirm} />
          <div className="flex justify-end">
            <Button type="submit" loading={savingPw}>
              Change password
            </Button>
          </div>
        </form>
      </Card>
      {user.role === 'admin' && <DemoResetCard />}
    </div>
  );
}
