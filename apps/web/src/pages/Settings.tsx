import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import type { Branch, BranchInput, Organization } from '../api/types';
import { useShop } from '../auth/session';
import { Badge, Card, Dialog, Empty, ErrorBanner, Loading, PageHead, useToast } from '../components/ui';
import { useBranches, useOrganization } from '../lib/hooks';

export function SettingsPage() {
  const { perms } = useShop();
  const org = useOrganization();
  const [toast, showToast] = useToast();
  return (
    <>
      <PageHead title="Shop settings" />
      {org.isPending ? (
        <Loading />
      ) : org.isError ? (
        <ErrorBanner error={org.error} onRetry={() => void org.refetch()} />
      ) : (
        <ShopCard org={org.data} canEdit={perms.has('organization.settings.manage')} onSaved={showToast} />
      )}
      <BranchesCard canEdit={perms.has('branches.manage')} onSaved={showToast} />
      {toast}
    </>
  );
}

function ShopCard({ org, canEdit, onSaved }: { org: Organization; canEdit: boolean; onSaved: (m: string) => void }) {
  const { shop, orgId } = useShop();
  const qc = useQueryClient();
  const [name, setName] = useState(org.name);
  const m = useMutation({
    mutationFn: () => shop.updateOrganization({ name: name.trim() }),
    onSuccess: (updated) => {
      qc.setQueryData([orgId, 'organization'], updated);
      onSaved('Shop name saved.');
    },
  });
  return (
    <Card title="Shop" className="mb">
      <form
        className="stack narrow"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (name.trim() && name.trim() !== org.name) m.mutate();
        }}
      >
        <label className="field">
          <span>Shop name</span>
          <input className="input" maxLength={100} disabled={!canEdit} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="row2">
          <label className="field">
            <span>Currency</span>
            <input className="input" value={org.currencyCode} disabled />
          </label>
          <label className="field">
            <span>Timezone</span>
            <input className="input" value={org.timezone} disabled />
          </label>
        </div>
        {m.isError ? (
          <div className="banner error" role="alert">
            {errorMessage(m.error)}
          </div>
        ) : null}
        {canEdit ? (
          <div>
            <button type="submit" className="btn primary" disabled={!name.trim() || name.trim() === org.name || m.isPending}>
              Save
            </button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

function BranchesCard({ canEdit, onSaved }: { canEdit: boolean; onSaved: (m: string) => void }) {
  const q = useBranches();
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  return (
    <Card
      title="Branches"
      sub="Each branch has its own stock, phones and receipt prefix (B01, B02, …)."
      action={
        canEdit ? (
          <button type="button" className="btn primary" onClick={() => setEditing('new')}>
            + Add branch
          </button>
        ) : undefined
      }
      bodyless
    >
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty>No branches.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Code</th>
                <th scope="col">Name</th>
                <th scope="col">Address</th>
                <th scope="col">Phone</th>
                <th scope="col">Status</th>
                {canEdit ? <th scope="col"><span className="sr-only">Actions</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {q.data.map((b) => (
                <tr key={b.id}>
                  <td className="mono">B{String(b.code).padStart(2, '0')}</td>
                  <td className="strong">{b.name}</td>
                  <td>{b.address ?? '—'}</td>
                  <td>{b.phone ?? '—'}</td>
                  <td>{b.status === 'active' ? <Badge tone="ok">Active</Badge> : <Badge tone="neutral">Archived</Badge>}</td>
                  {canEdit ? (
                    <td className="right">
                      <button type="button" className="linkbtn" onClick={() => setEditing(b)}>
                        Edit
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing ? (
        <BranchDialog branch={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={onSaved} />
      ) : null}
    </Card>
  );
}

function BranchDialog({ branch, onClose, onSaved }: { branch?: Branch; onClose: () => void; onSaved: (m: string) => void }) {
  const { shop, orgId } = useShop();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: branch?.name ?? '',
    address: branch?.address ?? '',
    phone: branch?.phone ?? '',
    archived: branch?.status === 'archived',
  });
  const phoneOk = !f.phone.trim() || /^\+?[0-9][0-9 -]{6,19}$/.test(f.phone.trim());
  const m = useMutation({
    mutationFn: () => {
      const input: BranchInput = { name: f.name.trim(), address: f.address.trim() || null, phone: f.phone.trim() || null };
      if (branch) return shop.updateBranch(branch.id, { ...input, status: f.archived ? 'archived' : 'active' });
      return shop.createBranch(input);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [orgId, 'branches'] });
      onSaved(branch ? 'Branch saved.' : 'Branch added.');
      onClose();
    },
  });
  return (
    <Dialog open title={branch ? `Edit ${branch.name}` : 'Add branch'} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim() && phoneOk && !m.isPending) m.mutate();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input className="input" maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Model Town" />
        </label>
        <label className="field">
          <span>Address</span>
          <input className="input" maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </label>
        <label className="field">
          <span>Phone</span>
          <input className="input" type="tel" maxLength={20} aria-invalid={!phoneOk} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          {!phoneOk ? <span className="field-error">Enter a phone number</span> : null}
        </label>
        {branch ? (
          <label className="checkbox">
            <input type="checkbox" checked={f.archived} onChange={(e) => setF({ ...f, archived: e.target.checked })} />
            Archived (closed branch)
          </label>
        ) : null}
        {m.isError ? (
          <div className="banner error" role="alert">
            {errorMessage(m.error)}
          </div>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!f.name.trim() || !phoneOk || m.isPending}>
            {m.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
