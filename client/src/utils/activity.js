import { STATUS_LABELS } from './constants';

// Turn an activity entry into a short sentence for the feed
export function describeActivity(a) {
  const m = a.meta || {};
  const title = m.title ? `"${m.title}"` : 'a task';
  switch (a.action) {
    case 'team.created':
      return `created the team ${m.name || ''}`;
    case 'team.updated':
      return 'updated the team details';
    case 'member.added':
      return `added ${m.name} as ${m.role}`;
    case 'member.removed':
      return m.left ? 'left the team' : `removed ${m.name}`;
    case 'member.role_changed':
      return `changed ${m.name}'s role from ${m.from} to ${m.to}`;
    case 'board.created':
      return `created the board "${m.name}"`;
    case 'board.updated':
      if (m.archived === true) return `archived the board "${m.name}"`;
      if (m.archived === false) return `restored the board "${m.name}"`;
      return m.renamedFrom ? `renamed the board "${m.renamedFrom}" to "${m.name}"` : `updated the board "${m.name}"`;
    case 'board.deleted':
      return `deleted the board "${m.name}"`;
    case 'task.created':
      return `created ${title}`;
    case 'task.updated':
      return `updated ${title}${m.fields?.length ? ` (${m.fields.join(', ')})` : ''}`;
    case 'task.moved': {
      const via = m.via === 'github' ? ` via GitHub${m.pr ? ` (PR #${m.pr})` : m.sha ? ` (commit ${m.sha})` : ''}` : '';
      return `moved ${m.key ? `${m.key} ` : ''}${title} from ${STATUS_LABELS[m.from] || m.from} to ${STATUS_LABELS[m.to] || m.to}${via}`;
    }
    case 'task.deleted':
      return `deleted ${title}`;
    case 'comment.added':
      return `commented on ${title}${m.excerpt ? `: "${m.excerpt}"` : ''}`;
    case 'attachment.added':
      return `attached ${(m.files || []).join(', ')} to ${title}`;
    case 'attachment.removed':
      return `removed ${m.file} from ${title}`;
    case 'github.connected':
      return `connected the GitHub repository ${m.repo}`;
    case 'github.disconnected':
      return `disconnected the GitHub repository ${m.repo}`;
    case 'github.linked':
      return m.kind === 'pr'
        ? `${m.closes ? 'opened a PR that closes' : 'linked a PR to'} ${m.key} ${title} (PR #${m.pr})`
        : `pushed a commit for ${m.key} ${title} (${m.sha})`;
    case 'github.verification_failed':
      return `could not verify ${m.key} ${title}: ${m.reason}`;
    case 'task.verification':
      return `checked ${m.key} ${title} on GitHub: ${m.reason}`;
    default:
      return a.action;
  }
}

// live event types that are also saved as activity entries (others are live-only, like presence)
export const LOGGED_EVENTS = new Set([
  'team.created', 'team.updated', 'member.added', 'member.removed', 'member.role_changed',
  'board.created', 'board.updated', 'board.deleted',
  'task.created', 'task.updated', 'task.moved', 'task.deleted',
  'comment.added', 'attachment.added', 'attachment.removed',
  'github.connected', 'github.disconnected', 'github.linked', 'github.verification_failed',
]);

// Who did it. GitHub changes with no matching member have no actor: show the GitHub username.
export function actorName(a) {
  if (a.actor?.name) return a.actor.name;
  if (a.meta?.via === 'github' || a.action?.startsWith('github.')) return a.meta?.githubLogin ? `${a.meta.githubLogin} (GitHub)` : 'GitHub';
  return 'Someone';
}

// icon names for components/common/Icon
export const ACTIVITY_ICONS = {
  team: 'users',
  member: 'user',
  board: 'kanban',
  task: 'checkCircle',
  comment: 'message',
  attachment: 'paperclip',
  github: 'gitMerge',
};

// Events GitHub caused (a webhook or a verify): shown even to the person who pushed the code
export const isFromGithub = (event) => event.meta?.via === 'github' || event.type?.startsWith('github.') || event.type === 'task.verification';
