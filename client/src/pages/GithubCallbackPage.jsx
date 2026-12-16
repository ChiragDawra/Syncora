import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import useAuth from '../hooks/useAuth';
import { getMe } from '../api/auth';
import { FullPageSpinner } from '../components/common/Spinner';

// GitHub sign-in lands here with the JWT in the #fragment (never sent to any server, so it
// stays out of logs). Read it, wipe it from the address bar, then load the user.
export default function GithubCallbackPage() {
  const { saveSession } = useAuth();
  const navigate = useNavigate();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return; // React StrictMode runs effects twice in development
    done.current = true;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const token = hash.get('token');
    const joined = Number(hash.get('joined')) || 0; // teams that had invited this GitHub username
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      navigate('/login?github_error=GITHUB_OAUTH_FAILED', { replace: true });
      return;
    }
    localStorage.setItem('token', token); // the Axios interceptor sends it with /auth/me
    getMe()
      .then((res) => {
        saveSession(res.data.user, token);
        toast.success(`Signed in with GitHub as @${res.data.user.githubLogin}`);
        if (joined) toast.success(`You joined ${joined === 1 ? 'a team that' : `${joined} teams that`} invited @${res.data.user.githubLogin}`);
        navigate('/teams', { replace: true });
      })
      .catch(() => {
        localStorage.removeItem('token');
        navigate('/login?github_error=GITHUB_OAUTH_FAILED', { replace: true });
      });
  }, [navigate, saveSession]);

  return <FullPageSpinner label="Signing you in with GitHub" />;
}
