import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { DEMO_MODE } from '../api/instance';
import { ALL_BRANCHES, useSession, useShop } from '../auth/session';
import { useBranches } from '../lib/hooks';
import { visibleNav } from '../lib/permissions';
import { Icon } from './Icon';

export function Shell() {
  const { me, signOut } = useSession();
  const { membership, perms, branchId, setBranchId } = useShop();
  const branches = useBranches().data ?? [];
  const [open, setOpen] = useState(false);
  const nav = visibleNav(perms);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const activeBranches = branches.filter((b) => b.status === 'active');

  return (
    <div className="shell">
      <div className="topbar">
        <button type="button" aria-label="Open menu" aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen(true)}>
          <Icon name="menu" size={22} />
        </button>
        <div className="logo-tile" aria-hidden="true">
          T
        </div>
        <strong className="brand-title">{membership.organization.name}</strong>
      </div>
      {open ? <div className="scrim" aria-hidden="true" onClick={() => setOpen(false)} /> : null}

      <aside id="sidebar" className={`sidebar ${open ? 'open' : ''}`} aria-label="Main">
        <div className="brand">
          <div className="logo-tile" aria-hidden="true">
            T
          </div>
          <div>
            <div className="brand-title">Digital Takhleeq</div>
            <div className="brand-sub">POS · {membership.role.name}</div>
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="branch-select">
            Branch
          </label>
          <select id="branch-select" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {membership.allBranches ? <option value={ALL_BRANCHES}>All branches</option> : null}
            {activeBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <nav className="nav" aria-label="Sections">
          {nav.map((n) => (
            <NavLink
              key={n.path}
              to={n.path}
              className={({ isActive }) => (isActive ? 'active' : '')}
              onClick={() => setOpen(false)}
            >
              <Icon name={n.icon} />
              {n.label}
            </NavLink>
          ))}
        </nav>

        <div className="plan-card">
          {DEMO_MODE ? (
            <div>
              <strong>Demo mode</strong> · sample data only
            </div>
          ) : null}
          <div>Plan: coming soon</div>
          {perms.has('subscription.manage') ? <NavLink to="/subscription">About plans</NavLink> : null}
        </div>
        <div className="sidebar-user">
          <span>{me?.user.fullName}</span>
          <button type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="main" id="main">
        <Outlet />
      </main>
    </div>
  );
}
