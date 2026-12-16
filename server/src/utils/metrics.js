// In-memory request metrics for the status page (unit 8: monitoring). Per API instance,
// reset on restart; enough to show traffic, error rate and latency during a demo.
const SAMPLE_SIZE = 500; // latency of the last 500 requests
const startedAt = new Date();
const durations = [];
const recent = []; // finish times in the last minute
const byClass = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
let total = 0;
let last5xxAt = null;

function record(status, ms) {
  total += 1;
  const cls = `${Math.floor(status / 100)}xx`;
  if (byClass[cls] !== undefined) byClass[cls] += 1;
  if (status >= 500) last5xxAt = new Date();
  durations.push(ms);
  if (durations.length > SAMPLE_SIZE) durations.shift();
  const now = Date.now();
  recent.push(now);
  while (recent.length && recent[0] < now - 60000) recent.shift();
}

// Middleware: time every request except the long-lived live stream
function middleware(req, res, next) {
  if (req.path.startsWith('/api/realtime/stream')) return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => record(res.statusCode, Number(process.hrtime.bigint() - start) / 1e6));
  return next();
}

const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const round = (n) => Math.round(n * 10) / 10;

function snapshot() {
  const now = Date.now();
  while (recent.length && recent[0] < now - 60000) recent.shift();
  const sorted = [...durations].sort((a, b) => a - b);
  const avg = sorted.length ? sorted.reduce((s, x) => s + x, 0) / sorted.length : 0;
  return {
    total,
    lastMinute: recent.length,
    byClass: { ...byClass },
    latencyMs: { avg: round(avg), p50: round(percentile(sorted, 50)), p95: round(percentile(sorted, 95)), sample: sorted.length },
    last5xxAt,
  };
}

module.exports = { middleware, snapshot, record, startedAt };
