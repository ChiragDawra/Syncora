import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import useAuth from '../hooks/useAuth';
import AuthShell from '../components/auth/AuthShell';
import GithubButton from '../components/auth/GithubButton';
import { githubErrorText } from '../api/auth';
import Input from '../components/common/Input';
import Button from '../components/common/Button';
import { fieldErrors } from '../utils/format';
import useFetch from '../hooks/useFetch';
import { getDemoConfig } from '../api/system';

const EMAIL_RE = /^\S+@\S+\.\S+$/;

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  // controlled form
  const [form, setForm] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoAs, setDemoAs] = useState('');
  const { data: demo } = useFetch((cfg) => getDemoConfig(cfg), []);

  const onChange = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  const validateForm = () => {
    const errs = {};
    if (!EMAIL_RE.test(form.email.trim())) errs.email = 'Enter a valid email';
    if (!form.password) errs.password = 'Password is required';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!validateForm()) return;
    setSubmitting(true);
    try {
      const user = await login(form.email.trim(), form.password);
      toast.success(`Welcome back, ${user.name.split(' ')[0]}`);
      navigate(location.state?.from?.pathname || '/teams', { replace: true });
    } catch (err) {
      setErrors(fieldErrors(err));
      setFormError(err.status === 401 ? 'Email or password is incorrect' : err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // demo mode: one click logs in as a seeded account (each shows a different role)
  const loginAs = async (account) => {
    setFormError('');
    setDemoAs(account.key);
    try {
      await login(account.email, demo.password);
      toast.success(`Logged in as ${account.name} (${account.label})`);
      navigate('/teams', { replace: true });
    } catch (err) {
      setFormError(err.status === 401 ? 'Demo accounts are missing. Run npm run seed on the server.' : err.message);
    } finally {
      setDemoAs('');
    }
  };

  return (
    <AuthShell
      title="Log in to Syncora"
      subtitle="Every task with an owner, a status and a deadline."
      footer={
        <>
          New here?{' '}
          <Link to="/register" className="font-medium text-indigo-600 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {params.get('github_error') && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {githubErrorText(params.get('github_error'))}
        </p>
      )}
      {params.get('expired') && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Session expired, please log in again.</p>}
      {formError && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {formError}
        </p>
      )}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Input label="Email" name="email" type="email" autoComplete="email" value={form.email} onChange={onChange} error={errors.email} />
        <Input label="Password" name="password" type="password" autoComplete="current-password" value={form.password} onChange={onChange} error={errors.password} />
        <Button type="submit" loading={submitting} className="w-full">
          Log in
        </Button>
      </form>
      <GithubButton />
      {demo?.enabled ? (
        <div className="mt-6 border-t border-line pt-5">
          <p className="mb-3 text-center text-xs font-medium text-slate-500">Try the demo: log in as</p>
          <div className="grid grid-cols-2 gap-2">
            {demo.accounts.map((a) => (
              <Button key={a.key} variant="secondary" size="sm" loading={demoAs === a.key} disabled={Boolean(demoAs)} onClick={() => loginAs(a)} title={a.note}>
                {a.label}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <p className="mt-4 text-center text-xs text-slate-500">Demo: owner@syncora.dev / Password123</p>
      )}
      <p className="mt-3 text-center text-xs text-slate-400">
        <Link to="/status" className="hover:text-indigo-600 hover:underline">
          System status
        </Link>
      </p>
    </AuthShell>
  );
}
