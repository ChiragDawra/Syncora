import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import useAuth from '../../hooks/useAuth';
import useTeam from '../../hooks/useTeam';
import useWorkspace from '../../hooks/useWorkspace';
import { cancelInvite, changeRole, removeMember } from '../../api/teams';
import ConfirmDialog from '../common/ConfirmDialog';
import MemberRow from './MemberRow';
import InviteForm from './InviteForm';
import RoleBadge from './RoleBadge';
import Button from '../common/Button';

const ROLE_ORDER = { owner: 0, admin: 1, member: 2 };

// manage = settings page (role select, remove buttons); otherwise a read-only list + invite form
export default function MembersPanel({ manage = false }) {
  const { user } = useAuth();
  const { team, can, refetchTeam } = useTeam();
  const { setTeamId } = useWorkspace();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState(null);

  const members = [...team.members].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.user.name.localeCompare(b.user.name));

  const onRoleChange = async (member, role) => {
    try {
      await changeRole(team._id, member.user._id, role);
      toast.success(`${member.user.name} is now ${role === 'admin' ? 'an admin' : 'a member'}`);
      refetchTeam({ silent: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const invites = team.githubInvites || [];
  const onCancelInvite = async (login) => {
    try {
      await cancelInvite(team._id, login);
      toast.success(`Invite for @${login} cancelled`);
      refetchTeam({ silent: true });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const confirmRemove = async () => {
    const leaving = removing.user._id === user._id;
    try {
      await removeMember(team._id, removing.user._id);
      setRemoving(null);
      if (leaving) {
        toast.success(`You left ${team.name}`);
        setTeamId(null);
        navigate('/teams');
      } else {
        toast.success(`${removing.user.name} removed`);
        refetchTeam({ silent: true });
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <section className="min-w-0 rounded-2xl border border-line bg-white">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">Members</h2>
        <span className="rounded-full bg-sunken px-2 text-xs font-medium tabular-nums text-slate-500">{members.length}</span>
      </div>
      <ul className="divide-y divide-slate-100 px-4">
        {members.map((m) => (
          <MemberRow key={m.user._id} member={m} manage={manage} onRoleChange={onRoleChange} onRemove={setRemoving} />
        ))}
      </ul>
      {invites.length > 0 && (
        <div className="border-t border-line px-4 py-3">
          <h3 className="micro-caps mb-2 text-slate-400">Waiting to sign in with GitHub</h3>
          <ul className="space-y-2">
            {invites.map((i) => (
              <li key={i.login} className="flex items-center gap-3 text-sm">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sunken text-xs font-semibold text-slate-500">@</span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink">@{i.login}</span>
                <RoleBadge role={i.role} />
                {can('member:add') && (
                  <Button variant="ghost" size="sm" onClick={() => onCancelInvite(i.login)}>
                    Cancel
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {can('member:add') && (
        <div className="border-t border-line px-4 py-4">
          <h3 className="micro-caps mb-2 text-slate-400">Add a teammate</h3>
          <InviteForm />
        </div>
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        title={removing?.user._id === user._id ? 'Leave team?' : 'Remove member?'}
        message={
          removing?.user._id === user._id
            ? `You will lose access to ${team.name} and its boards.`
            : `${removing?.user.name} will lose access to this team. Their tasks become unassigned.`
        }
        confirmLabel={removing?.user._id === user._id ? 'Leave' : 'Remove'}
        onConfirm={confirmRemove}
        onClose={() => setRemoving(null)}
      />
    </section>
  );
}
