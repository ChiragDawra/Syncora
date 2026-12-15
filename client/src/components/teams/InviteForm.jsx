import { useState } from 'react';
import toast from 'react-hot-toast';
import { addMember } from '../../api/teams';
import useTeam from '../../hooks/useTeam';
import Input from '../common/Input';
import Select from '../common/Select';
import Button from '../common/Button';

const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i;

export default function InviteForm() {
  const { team, can, refetchTeam } = useTeam();
  const [value, setValue] = useState('');
  const [role, setRole] = useState('member');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // one box: an email adds a Syncora user now; a GitHub username adds them now if they have
  // signed in with GitHub, or leaves an invite they claim the first time they do
  const onSubmit = async (e) => {
    e.preventDefault();
    const text = value.trim();
    const isEmail = /^[^@\s]+@\S+\.\S+$/.test(text);
    const login = text.replace(/^@/, '');
    if (!isEmail && !GITHUB_LOGIN.test(login)) return setError('Enter an email or a GitHub username');
    setSaving(true);
    setError('');
    try {
      const res = await addMember(team._id, isEmail ? { email: text, role } : { githubLogin: login, role });
      if (res.data.invited) toast.success(`Invited @${res.data.invited.login}. They join when they sign in with GitHub.`);
      else toast.success(`${isEmail ? text : `@${login}`} added`);
      setValue('');
      setRole('member');
      refetchTeam({ silent: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <Input
          className="flex-1"
          name="invite-email"
          type="text"
          autoComplete="off"
          aria-label="Teammate email or GitHub username"
          placeholder="teammate@example.com or @github-user"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          error={error}
        />
        {can('member:addAdmin') && (
          <Select
            name="invite-role"
            aria-label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            options={[
              { value: 'member', label: 'Member' },
              { value: 'admin', label: 'Admin' },
            ]}
          />
        )}
        <Button type="submit" loading={saving}>
          Add
        </Button>
      </div>
      <p className="text-xs text-slate-500">An email needs a Syncora account. A GitHub username works even before they sign up: they join the first time they sign in with GitHub.</p>
    </form>
  );
}
