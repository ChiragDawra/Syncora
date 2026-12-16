import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE, getStatus } from '../api/system';
import Icon from '../components/common/Icon';
import { timeAgo } from '../utils/format';

const POLL_MS = 5000;

function Tile({ icon, title, value, detail, tone = 'neutral' }) {
  const dot = { good: 'bg-emerald-500', warn: 'bg-amber-400', bad: 'bg-red-500', neutral: 'bg-slate-300' }[tone];
  return (
    <div className="rounded-2xl border border-line bg-white p-4 shadow-card">
      <div className="flex items-center gap-2 text-[13px] font-medium text-slate-500">
        <Icon name={icon} className="h-4 w-4" />
        {title}
        <span className={`ml-auto h-2 w-2 rounded-full ${dot}`} />
      </div>
      <p className="mt-2 text-xl font-semibold tabular-nums tracking-tight text-ink">{value}</p>
      {detail && <p className="mt-0.5 text-xs text-slate-500">{detail}</p>}
    </div>
  );
}

const uptime = (s) => {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
};

// Public /status: how the deployed API is doing right now (polls GET /api/status every 5 s)
export default function StatusPage() {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      getStatus()
        .then((res) => {
          if (!alive) return;
          setData(res.data);
          setFailed(false);
        })
        .catch(() => alive && setFailed(true));
    load();
    const id = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const overall = failed ? 'unreachable' : data?.status || 'checking';
  const banner = {
    operational: ['bg-emerald-50 text-emerald-800 ring-emerald-200', 'All systems operational'],
    degraded: ['bg-amber-50 text-amber-800 ring-amber-200', 'Degraded: the database is not answering'],
    unreachable: ['bg-red-50 text-red-800 ring-red-200', 'The API is not reachable'],
    checking: ['bg-sunken text-slate-600 ring-line', 'Checking…'],
  }[overall];

  const r = data?.requests;
  const errors = r ? r.byClass['5xx'] : 0;
  const errorRate = r?.total ? ((errors / r.total) * 100).toFixed(2) : '0.00';

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-ink">
            <img src="/favicon.svg" alt="" className="h-7 w-7" />
            Syncora status
          </Link>
          <a href={`${API_BASE}/docs`} className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline">
            <Icon name="file" className="h-4 w-4" /> API docs
          </a>
        </header>

        <div className={`mt-6 rounded-2xl px-5 py-4 text-[15px] font-semibold ring-1 ${banner[0]}`} role="status" aria-live="polite">
          {banner[1]}
          {data && <span className="ml-2 text-xs font-normal opacity-80">checked {timeAgo(data.checkedAt)}, refreshes every 5 s</span>}
        </div>

        {data && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile
              icon="pulse"
              title="API"
              value={`v${data.version}`}
              detail={`${data.environment}${data.commit ? ` · ${data.commit}` : ''} · up ${uptime(data.uptimeSeconds)}`}
              tone={failed ? 'bad' : 'good'}
            />
            <Tile
              icon="folder"
              title="Database (MongoDB)"
              value={data.db.state === 'connected' ? `${data.db.pingMs} ms` : data.db.state}
              detail={data.db.state === 'connected' ? 'ping round trip' : 'queries will fail until it reconnects'}
              tone={data.db.state === 'connected' ? 'good' : 'bad'}
            />
            <Tile
              icon="refresh"
              title="Cache (Redis)"
              value={data.cache.enabled ? data.cache.state : 'off'}
              detail={data.cache.enabled ? 'dashboard cache and live fan-out' : 'optional: the API works without it'}
              tone={!data.cache.enabled ? 'neutral' : data.cache.state === 'connected' ? 'good' : 'warn'}
            />
            <Tile
              icon="users"
              title="Live connections"
              value={data.realtime.connections}
              detail={`${data.realtime.users} people · ${data.realtime.mode === 'redis' ? 'shared across servers via Redis' : 'this server only'}`}
              tone="good"
            />
            <Tile icon="activity" title="Requests" value={r.total} detail={`${r.lastMinute} in the last minute · ${errorRate}% server errors`} tone={errors ? 'warn' : 'good'} />
            <Tile icon="clock" title="Latency" value={`${r.latencyMs.p50} ms`} detail={`median · p95 ${r.latencyMs.p95} ms over ${r.latencyMs.sample} requests`} tone={r.latencyMs.p95 > 1000 ? 'warn' : 'good'} />
          </div>
        )}

        <p className="mt-6 text-xs text-slate-500">
          {data ? `Node ${data.node} · ${data.memoryMb} MB memory · ` : ''}
          {data?.demoMode ? 'Demo mode is on · ' : ''}
          <Link to="/" className="text-indigo-600 hover:underline">
            Back to Syncora
          </Link>
        </p>
      </div>
    </div>
  );
}
