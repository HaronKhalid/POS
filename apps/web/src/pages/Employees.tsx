import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import type { CreateMemberInput, Member, Role, UpdateMemberInput } from '../api/types';
import { useSession, useShop } from '../auth/session';
import { Icon } from '../components/Icon';
import { Badge, Card, Empty, ErrorBanner, Loading, PageHead, maskPhone, useToast } from '../components/ui';
import { useBranches, useMembers } from '../lib/hooks';
import { ROLE_CAPABILITIES, roleCan } from '../lib/permissions';

const ROLE_BLURB: Record<string, string> = {
  cashier: 'Cashier · sells and prints receipts',
  manager: 'Manager · runs a branch day to day',
};

export function EmployeesPage() {
  const { shop, orgId, perms } = useShop();
  const members = useMembers();
  const roles = useQuery({
    queryKey: [orgId, 'roles'],
    queryFn: () => shop.roles(),
    enabled: perms.has('employees.invite'),
    staleTime: 5 * 60_000,
  });
  const branches = useBranches().data ?? [];
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const [panel, setPanel] = useState<{ mode: 'add' } | { mode: 'edit'; member: Member } | null>(null);
  const [toast, showToast] = useToast();
  const { me } = useSession();
  const assignable = (roles.data ?? []).filter((r) => r.assignable);
  const canManage = perms.has('employees.manage');

  const branchLabel = (m: Member) =>
    m.allBranches ? 'All branches' : m.branchIds.map((id) => branchName.get(id) ?? '—').join(', ') || '—';
  const active = (members.data ?? []).filter((m) => m.status === 'active').length;

  return (
    <>
      <PageHead
        eyebrow={members.data ? `${active} active ${active === 1 ? 'employee' : 'employees'}` : undefined}
        title="Employees and roles"
        actions={
          perms.has('employees.invite') && assignable.length ? (
            <button type="button" className="btn primary" onClick={() => setPanel({ mode: 'add' })}>
              + Add employee
            </button>
          ) : null
        }
      />
      {canManage ? (
        <Card bodyless className="mb">
          {members.isPending ? (
            <Loading />
          ) : members.isError ? (
            <ErrorBanner error={members.error} onRetry={() => void members.refetch()} />
          ) : members.data.length === 0 ? (
            <Empty>No employees yet.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Role</th>
                    <th scope="col">Branch</th>
                    <th scope="col">Phone</th>
                    <th scope="col">PIN</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {members.data.map((m) => {
                    const isMe = m.userId === me?.user.id;
                    const editable = !isMe && assignable.some((r) => r.key === m.roleKey);
                    return (
                      <tr key={m.membershipId}>
                        <td className="strong">
                          {m.fullName}
                          {isMe ? <span className="small muted"> (you)</span> : null}
                        </td>
                        <td>{roles.data?.find((r) => r.key === m.roleKey)?.name ?? capitalise(m.roleKey)}</td>
                        <td>{branchLabel(m)}</td>
                        <td className="nowrap">{maskPhone(m.phone)}</td>
                        <td>{m.pinLocked ? <Badge tone="bad">Locked</Badge> : m.hasPin ? 'Set' : <Badge tone="info">Not set</Badge>}</td>
                        <td>{m.status === 'active' ? <Badge tone="ok">Active</Badge> : <Badge tone="neutral">Disabled</Badge>}</td>
                        <td className="right">
                          {editable ? (
                            <button type="button" className="linkbtn" onClick={() => setPanel({ mode: 'edit', member: m })}>
                              Edit
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      <div className={panel ? 'cols-main-side' : undefined}>
        {roles.data ? (
          <RoleMatrix roles={roles.data} />
        ) : roles.isError ? (
          <ErrorBanner error={roles.error} />
        ) : perms.has('employees.invite') ? (
          <Loading />
        ) : null}
        {panel ? (
          <MemberForm
            key={panel.mode === 'edit' ? panel.member.membershipId : 'add'}
            member={panel.mode === 'edit' ? panel.member : undefined}
            roles={assignable}
            onClose={() => setPanel(null)}
            onSaved={(msg) => {
              showToast(msg);
              setPanel(null);
            }}
          />
        ) : null}
      </div>
      {toast}
    </>
  );
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function RoleMatrix({ roles }: { roles: Role[] }) {
  return (
    <Card title="What each role can do" sub="Checked on the server too, not only hidden in the app. Nobody can raise their own access." bodyless>
      <div className="table-wrap">
        <table className="table matrix">
          <thead>
            <tr>
              <th scope="col">Permission</th>
              {roles.map((r) => (
                <th scope="col" key={r.key}>
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="row-head">See sales</th>
              {roles.map((r) => (
                <td key={r.key}>
                  {roleCan(r.permissions, ['sales.view_all', 'sales.view_branch']) ? (
                    <Yes />
                  ) : roleCan(r.permissions, ['sales.view_own']) ? (
                    <span className="small muted">Own only</span>
                  ) : (
                    <No />
                  )}
                </td>
              ))}
            </tr>
            {ROLE_CAPABILITIES.map((cap) => (
              <tr key={cap.label}>
                <th scope="row" className="row-head">{cap.label}</th>
                {roles.map((r) => (
                  <td key={r.key}>{roleCan(r.permissions, cap.keys) ? <Yes /> : <No />}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Yes() {
  return (
    <span className="check-yes">
      <Icon name="check" label="Yes" />
    </span>
  );
}
function No() {
  return (
    <span className="muted" aria-label="No" role="img">
      —
    </span>
  );
}

function MemberForm({
  member,
  roles,
  onClose,
  onSaved,
}: {
  member?: Member;
  roles: Role[];
  onClose: () => void;
  onSaved: (m: string) => void;
}) {
  const { shop, orgId, membership } = useShop();
  const qc = useQueryClient();
  const branches = (useBranches().data ?? []).filter((b) => b.status === 'active');
  const [f, setF] = useState({
    fullName: member?.fullName ?? '',
    phone: member?.phone ?? '',
    roleKey: (member?.roleKey ?? roles.find((r) => r.key === 'cashier')?.key ?? roles[0]?.key ?? 'cashier') as 'manager' | 'cashier',
    allBranches: member?.allBranches ?? false,
    branchIds: member?.branchIds ?? (branches.length === 1 && branches[0] ? [branches[0].id] : []),
    pin: '',
    status: member?.status ?? 'active',
  });
  const [error, setError] = useState<string | null>(null);

  const pinOk = /^\d{4,6}$/.test(f.pin);
  const phoneOk = !f.phone.trim() || /^\+?[0-9][0-9 -]{6,19}$/.test(f.phone.trim());
  const scopeOk = f.allBranches || f.branchIds.length > 0;
  const valid = f.fullName.trim().length > 0 && phoneOk && scopeOk && (member ? !f.pin || pinOk : pinOk);

  const m = useMutation({
    mutationFn: async () => {
      if (!member) {
        const input: CreateMemberInput = {
          fullName: f.fullName.trim(),
          roleKey: f.roleKey,
          pin: f.pin,
          ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
          ...(f.allBranches ? { allBranches: true } : { branchIds: f.branchIds }),
        };
        await shop.createMember(input);
        return `${input.fullName} added. Give them their PIN in person.`;
      }
      const patch: UpdateMemberInput = {};
      if (f.fullName.trim() !== member.fullName) patch.fullName = f.fullName.trim();
      if ((f.phone.trim() || null) !== member.phone) patch.phone = f.phone.trim() || null;
      if (f.roleKey !== member.roleKey) patch.roleKey = f.roleKey;
      if (f.status !== member.status) patch.status = f.status;
      if (f.pin) patch.pin = f.pin;
      if (f.allBranches !== member.allBranches) patch.allBranches = f.allBranches;
      if (!f.allBranches && [...f.branchIds].sort().join() !== [...member.branchIds].sort().join()) patch.branchIds = f.branchIds;
      if (Object.keys(patch).length === 0) return 'Nothing changed.';
      await shop.updateMember(member.membershipId, patch);
      return 'Employee saved.';
    },
    onSuccess: (msg) => {
      void qc.invalidateQueries({ queryKey: [orgId, 'members'] });
      onSaved(msg);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (valid && !m.isPending) m.mutate();
  }

  return (
    <section className="card panel side-panel" aria-label={member ? 'Edit employee' : 'Add employee'}>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="panel-head">
          <h2>{member ? 'Edit employee' : 'Add employee'}</h2>
          <button type="button" className="linkbtn small" onClick={onClose}>
            Close
          </button>
        </div>
        {error ? (
          <div className="banner error" role="alert">
            {error}
          </div>
        ) : null}
        <label className="field">
          <span>Full name</span>
          <input className="input" maxLength={100} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
        </label>
        <label className="field">
          <span>Phone number</span>
          <input
            className="input"
            type="tel"
            maxLength={20}
            placeholder="0301 2345876"
            aria-invalid={!phoneOk}
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
          {!phoneOk ? <span className="field-error">Enter a phone number like 0301 2345876</span> : null}
        </label>
        <fieldset className="stack plain-fieldset">
          <legend className="field-label">Role</legend>
          {roles.map((r) => (
            <label className="radio-card" key={r.key}>
              <input
                type="radio"
                name="role"
                checked={f.roleKey === r.key}
                onChange={() => setF({ ...f, roleKey: r.key as 'manager' | 'cashier' })}
              />
              {ROLE_BLURB[r.key] ?? r.name}
            </label>
          ))}
        </fieldset>
        <fieldset className="stack plain-fieldset">
          <legend className="field-label">Branch</legend>
          {membership.allBranches ? (
            <label className="checkbox">
              <input type="checkbox" checked={f.allBranches} onChange={(e) => setF({ ...f, allBranches: e.target.checked })} />
              All branches (including new ones)
            </label>
          ) : null}
          {!f.allBranches
            ? branches.map((b) => (
                <label className="checkbox" key={b.id}>
                  <input
                    type="checkbox"
                    checked={f.branchIds.includes(b.id)}
                    onChange={(e) =>
                      setF({
                        ...f,
                        branchIds: e.target.checked ? [...f.branchIds, b.id] : f.branchIds.filter((x) => x !== b.id),
                      })
                    }
                  />
                  {b.name}
                </label>
              ))
            : null}
          {!scopeOk ? <span className="field-error">Choose at least one branch.</span> : null}
        </fieldset>
        <label className="field">
          <span>
            {member ? 'New PIN' : 'First PIN'} <span className="hint">(4 to 6 digits{member ? '; leave empty to keep' : ''})</span>
          </span>
          <input
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={6}
            aria-invalid={!!f.pin && !pinOk}
            value={f.pin}
            onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })}
          />
        </label>
        {member ? (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={f.status === 'disabled'}
              onChange={(e) => setF({ ...f, status: e.target.checked ? 'disabled' : 'active' })}
            />
            Disable this employee (they are signed out everywhere)
          </label>
        ) : null}
        <button type="submit" className="btn primary lg block" disabled={!valid || m.isPending}>
          {m.isPending ? 'Saving…' : member ? 'Save changes' : 'Add employee'}
        </button>
        <p className="small muted">
          There is no SMS invite yet: you set the first PIN and tell them in person; they can change it on the phone.
          Role changes are logged.
        </p>
      </form>
    </section>
  );
}
