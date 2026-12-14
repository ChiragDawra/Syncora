import Badge from '../common/Badge';
import Icon from '../common/Icon';

// Where GitHub's check of a task stands: verified, failed or still waiting
const LOOK = {
  verified: { tone: 'green', label: 'Verified', icon: 'shieldCheck' },
  failed: { tone: 'red', label: 'Not verified', icon: 'gitMerge' },
  pending: { tone: 'amber', label: 'Checking', icon: 'gitMerge' },
};

export default function VerificationBadge({ verification, compact = false }) {
  const look = verification?.state && LOOK[verification.state];
  if (!look) return null;
  return (
    <span title={verification.reason || look.label}>
      <Badge tone={look.tone}>
        <Icon name={look.icon} className="h-3 w-3" />
        {!compact && look.label}
      </Badge>
    </span>
  );
}
