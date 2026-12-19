import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ApiClient } from '../api/client';
import { endpoints, type Endpoints, type ShopApi } from '../api/endpoints';
import type { MeResponse, Membership, RegisterInput } from '../api/types';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface SessionValue {
  status: Status;
  me: MeResponse | null;
  api: ApiClient;
  ep: Endpoints;
  signIn(email: string, password: string): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ api, children }: { api: ApiClient; children: ReactNode }) {
  const qc = useQueryClient();
  const ep = useMemo(() => endpoints(api), [api]);
  const [status, setStatus] = useState<Status>('loading');
  const [me, setMe] = useState<MeResponse | null>(null);
  const started = useRef(false);

  const loadMe = useCallback(async () => {
    const m = await ep.me();
    setMe(m);
    setStatus('signedIn');
  }, [ep]);

  useEffect(() => {
    const off = api.onSignedOut(() => {
      setMe(null);
      setStatus('signedOut');
      qc.clear();
    });
    return off;
  }, [api, qc]);

  // On app load: try a silent refresh with the httpOnly cookie.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        if (await api.refresh()) await loadMe();
        else setStatus('signedOut');
      } catch {
        setStatus('signedOut');
      }
    })();
  }, [api, loadMe]);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      me,
      api,
      ep,
      async signIn(email, password) {
        await api.login(email, password);
        await loadMe();
      },
      async register(input) {
        // /auth/register returns tokens in JSON. They are dropped here (never stored); the web
        // session is the cookie-based one from /auth/web/login.
        await ep.register(input);
        await api.login(input.email, input.password);
        await loadMe();
      },
      async signOut() {
        await api.logout();
        setMe(null);
        setStatus('signedOut');
        qc.clear();
      },
    }),
    [status, me, api, ep, loadMe, qc],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

// ---------------------------------------------------------------- the active shop

export const ALL_BRANCHES = 'all';

interface ShopValue {
  membership: Membership;
  orgId: string;
  shop: ShopApi;
  perms: ReadonlySet<string>;
  /** A branch id or ALL_BRANCHES. */
  branchId: string;
  setBranchId(id: string): void;
  /** branchId as an API query value (undefined for all branches). */
  branchQuery: string | undefined;
}

const ShopContext = createContext<ShopValue | null>(null);

export function ShopProvider({
  membership,
  initialBranchId,
  children,
}: {
  membership: Membership;
  initialBranchId?: string;
  children: ReactNode;
}) {
  const { ep } = useSession();
  const [branchId, setBranchId] = useState<string>(
    initialBranchId ?? (membership.allBranches ? ALL_BRANCHES : (membership.branchIds[0] ?? ALL_BRANCHES)),
  );
  const value = useMemo<ShopValue>(
    () => ({
      membership,
      orgId: membership.organization.id,
      shop: ep.shop(membership.organization.id),
      perms: new Set(membership.permissions),
      branchId,
      setBranchId,
      branchQuery: branchId === ALL_BRANCHES ? undefined : branchId,
    }),
    [membership, ep, branchId],
  );
  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function useShop(): ShopValue {
  const v = useContext(ShopContext);
  if (!v) throw new Error('useShop outside ShopProvider');
  return v;
}
