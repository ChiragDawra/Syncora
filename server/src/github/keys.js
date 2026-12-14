// Find task keys in PR titles, PR bodies, branch names and commit messages.
// "closes SYN-12" / "fixes SYN-12" / "resolves SYN-12" closes the task when the work merges;
// any other "SYN-12" only links the PR or commit to the task as evidence.
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#?([a-z][a-z0-9]{1,5}-\d{1,6})\b/gi;
const ANY_KEY = /\b([a-z][a-z0-9]{1,5}-\d{1,6})\b/gi;

function findKeys(texts, teamKey) {
  const prefix = `${String(teamKey || '').toUpperCase()}-`;
  const closes = new Set();
  const mentions = new Set();
  for (const text of texts.filter(Boolean).map(String)) {
    for (const m of text.matchAll(CLOSING)) closes.add(m[1].toUpperCase());
    for (const m of text.matchAll(ANY_KEY)) mentions.add(m[1].toUpperCase());
  }
  const mine = (k) => k.startsWith(prefix);
  return {
    closes: [...closes].filter(mine),
    mentions: [...mentions].filter((k) => mine(k) && !closes.has(k)),
  };
}

module.exports = { findKeys };
