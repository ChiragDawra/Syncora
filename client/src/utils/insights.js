// Turn the dashboard numbers into a few plain-language observations, most urgent first.
// Pure function (no React), so the rules are easy to read and to change.
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function weekPace(completedPerDay = []) {
  const thisWeek = completedPerDay.slice(-7).reduce((s, d) => s + d.done, 0);
  const lastWeek = completedPerDay.slice(-14, -7).reduce((s, d) => s + d.done, 0);
  const change = lastWeek ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null; // null: nothing to compare with
  return { thisWeek, lastWeek, change };
}

export function buildInsights({ totals, workload = [], dueSoon = [], completedPerDay = [] }, now = new Date()) {
  const out = [];
  const people = workload.filter((w) => w.user);
  const unassigned = workload.find((w) => !w.user);

  if (totals.overdue > 0) {
    const worst = [...people].sort((a, b) => b.overdue - a.overdue)[0];
    const who = worst && worst.overdue ? `, ${worst.overdue} of them with ${worst.user.name.split(' ')[0]}` : '';
    out.push({ id: 'overdue', tone: 'red', icon: 'alarm', title: `${plural(totals.overdue, 'task')} overdue`, text: `${pct(totals.overdue, totals.open)}% of open work is past its due date${who}.` });
  }

  const in48h = dueSoon.filter((t) => new Date(t.dueDate) - now <= 48 * 36e5).length;
  if (in48h > 0) out.push({ id: 'due', tone: 'amber', icon: 'clock', title: `${plural(in48h, 'task')} due in 48 hours`, text: 'Worth a check that each one has an owner and is moving.' });

  if (unassigned && unassigned.open > 0) {
    out.push({ id: 'unassigned', tone: 'amber', icon: 'user', title: `${plural(unassigned.open, 'open task')} with no owner`, text: 'Unowned work tends to stall. Assign it from the board.' });
  }

  const openTotal = workload.reduce((s, w) => s + w.open, 0);
  const top = [...people].sort((a, b) => b.open - a.open)[0];
  if (top && people.length > 1 && openTotal >= 4 && pct(top.open, openTotal) >= 45) {
    out.push({ id: 'load', tone: 'indigo', icon: 'users', title: `${top.user.name.split(' ')[0]} holds ${pct(top.open, openTotal)}% of open work`, text: `${plural(top.open, 'task')} of ${openTotal}. Spreading it out lowers the risk of a slip.` });
  }

  const { thisWeek, lastWeek, change } = weekPace(completedPerDay);
  if (change !== null && change !== 0) {
    const up = change > 0;
    out.push({ id: 'pace', tone: up ? 'green' : 'slate', icon: up ? 'arrowUp' : 'arrowDown', title: `Pace ${up ? 'up' : 'down'} ${Math.abs(change)}% this week`, text: `${thisWeek} done in the last 7 days, ${lastWeek} the week before.` });
  } else if (thisWeek > 0) {
    out.push({ id: 'pace', tone: 'green', icon: 'checkCircle', title: `${plural(thisWeek, 'task')} done this week`, text: lastWeek ? 'The same as last week.' : 'Nothing finished the week before, so this is a fresh start.' });
  }

  if (!out.some((i) => i.tone === 'red' || i.tone === 'amber')) {
    out.push({ id: 'healthy', tone: 'green', icon: 'shieldCheck', title: 'Nothing overdue or at risk', text: totals.total ? `${pct(totals.done, totals.total)}% of all tasks are done.` : 'Create a board and a few tasks to see insights here.' });
  }
  return out.slice(0, 4);
}
