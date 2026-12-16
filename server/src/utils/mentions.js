// Find @mentions of team members in a comment. Names can contain spaces ("Chirag Bansal"),
// so we look for "@" + each member's full name. "@Firstname" also works when exactly one
// member has that first name. Returns the matching user ids (as strings), no duplicates.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "@Name" not glued to letters on either side, so "x@Chahat.com" or "@Chahatx" don't count
const mentionRegex = (name) => new RegExp(`(?<![\\p{L}\\p{N}_])@${escape(name)}(?![\\p{L}\\p{N}_])`, 'iu');

function findMentions(text, members) {
  const source = String(text || '');
  if (!source.includes('@')) return [];
  const people = members
    .map((m) => (m.user && m.user.name ? m.user : m)) // accepts team.members (populated) or plain users
    .filter((u) => u && u.name && u._id);

  const firstNameCount = new Map();
  people.forEach((u) => {
    const first = u.name.trim().split(/\s+/)[0].toLowerCase();
    firstNameCount.set(first, (firstNameCount.get(first) || 0) + 1);
  });

  const found = new Set();
  people.forEach((u) => {
    const full = u.name.trim();
    const first = full.split(/\s+/)[0];
    if (mentionRegex(full).test(source)) found.add(String(u._id));
    else if (firstNameCount.get(first.toLowerCase()) === 1 && mentionRegex(first).test(source)) found.add(String(u._id));
  });
  return [...found];
}

module.exports = { findMentions };
