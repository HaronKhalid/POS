import { useState, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useSession, ShopProvider, useShop } from './auth/session';
import { Shell } from './components/Shell';
import { Empty, Loading } from './components/ui';
import { NAV, visibleNav, type Permission } from './lib/permissions';
import { DashboardPage } from './pages/Dashboard';
import { EmployeesPage } from './pages/Employees';
import { ProductsPage } from './pages/Products';
import { ReceiptsPage } from './pages/Receipts';
import { SalesPage } from './pages/Sales';
import { SalesAnalysisPage } from './pages/SalesAnalysis';
import { SettingsPage } from './pages/Settings';
import { RegisterPage, SignInPage } from './pages/SignIn';
import { SubscriptionPage } from './pages/Subscription';

export function App() {
  const { status, me } = useSession();
  const [orgIndex] = useState(0);

  if (status === 'loading') return <Loading label="Opening your shop…" />;

  if (status === 'signedOut' || !me) {
    return (
      <Routes>
        <Route path="/signin" element={<SignInPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<Navigate to="/signin" replace />} />
      </Routes>
    );
  }

  const membership = me.memberships[orgIndex];
  if (!membership) {
    return (
      <Empty>
        This account is not a member of any active shop. Ask the shop owner to add you, or create a shop from the mobile app.
      </Empty>
    );
  }

  return (
    <ShopProvider membership={membership}>
      <SignedInRoutes />
    </ShopProvider>
  );
}

function SignedInRoutes() {
  const { perms } = useShop();
  const home = visibleNav(perms)[0]?.path ?? '/sales';
  const guard = (path: string, el: ReactNode) => {
    const item = NAV.find((n) => n.path === path);
    return <Guard anyOf={item?.anyOf ?? []}>{el}</Guard>;
  };
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/dashboard" element={guard('/dashboard', <DashboardPage />)} />
        <Route path="/sales" element={guard('/sales', <SalesPage />)} />
        <Route path="/analysis" element={guard('/analysis', <SalesAnalysisPage />)} />
        <Route path="/products" element={guard('/products', <ProductsPage />)} />
        <Route path="/employees" element={guard('/employees', <EmployeesPage />)} />
        <Route path="/receipts" element={guard('/receipts', <ReceiptsPage />)} />
        <Route path="/settings" element={guard('/settings', <SettingsPage />)} />
        <Route path="/subscription" element={guard('/subscription', <SubscriptionPage />)} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
  );
}

function Guard({ anyOf, children }: { anyOf: Permission[]; children: ReactNode }) {
  const { perms } = useShop();
  if (anyOf.length && !anyOf.some((p) => perms.has(p))) {
    return <Empty>You do not have access to this page. Ask the shop owner if you need it.</Empty>;
  }
  return <>{children}</>;
}
