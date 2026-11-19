import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import AppLayout from './layouts/AppLayout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Users from './pages/Users';
import Roles from './pages/Roles';
import AuditLogs from './pages/AuditLogs';
import Profile from './pages/Profile';
import Sections from './pages/Sections';
import SectionDetail from './pages/SectionDetail';
import Units, { VacantUnits } from './pages/Units';
import UnitDetail from './pages/UnitDetail';
import Tenants from './pages/Tenants';
import TenantDetail from './pages/TenantDetail';
import Contracts from './pages/Contracts';
import ContractDetail from './pages/ContractDetail';
import Rent from './pages/Rent';
import Payments from './pages/Payments';
import PaymentDetail from './pages/PaymentDetail';
import Reports from './pages/Reports';
import Documents from './pages/Documents';
import Notifications from './pages/Notifications';
import RecycleBin from './pages/RecycleBin';
import Backups from './pages/Backups';
import Settings from './pages/Settings';
import Import from './pages/Import';

import { Spinner, EmptyState } from './components/ui';
import type { ReactNode } from 'react';

function Guard({ perm, any, children }: { perm?: string; any?: string[]; children: ReactNode }) {
  const { can } = useAuth();
  if ((perm && !can(perm)) || (any && !any.some((p) => can(p)))) return <EmptyState title="Access denied" text="Your role does not include permission to view this page." />;
  return <>{children}</>;
}

export default function App() {
  const { status, me } = useAuth();
  if (status === 'loading') return <Spinner label="Starting…" />;
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      {status === 'anon' ? <Route path="*" element={<Navigate to="/login" replace />} /> :
        me?.mustChangePassword ? <Route path="*" element={<Profile forced />} /> :
        <Route element={<AppLayout />}>
          <Route index element={<Guard perm="dashboard.view"><Dashboard /></Guard>} />
          <Route path="profile" element={<Profile />} />
          <Route path="admin/users" element={<Navigate to="/profile" replace />} />
          <Route path="admin/roles" element={<Navigate to="/profile" replace />} />
          <Route path="admin/audit" element={<Guard perm="audit.view"><AuditLogs /></Guard>} />
          <Route path="sections" element={<Guard perm="sections.view"><Sections /></Guard>} />
          <Route path="sections/:id" element={<Guard perm="sections.view"><SectionDetail /></Guard>} />
          <Route path="units" element={<Guard perm="units.view"><Units /></Guard>} />
          <Route path="units/vacant" element={<Guard perm="units.view"><VacantUnits /></Guard>} />
          <Route path="units/:id" element={<Guard perm="units.view"><UnitDetail /></Guard>} />
          <Route path="tenants" element={<Guard perm="tenants.view"><Tenants /></Guard>} />
          <Route path="tenants/:id" element={<Guard perm="tenants.view"><TenantDetail /></Guard>} />
          <Route path="contracts" element={<Guard perm="contracts.view"><Contracts /></Guard>} />
          <Route path="contracts/:id" element={<Guard perm="contracts.view"><ContractDetail /></Guard>} />
          <Route path="rent" element={<Guard perm="rent.view"><Rent mode="monthly" /></Guard>} />
          <Route path="rent/pending" element={<Guard perm="rent.view"><Rent mode="pending" /></Guard>} />
          <Route path="rent/overdue" element={<Guard perm="rent.view"><Rent mode="overdue" /></Guard>} />
          <Route path="payments" element={<Guard perm="payments.view"><Payments /></Guard>} />
          <Route path="payments/:id" element={<Guard perm="payments.view"><PaymentDetail /></Guard>} />
          <Route path="reports" element={<Guard any={['reports.financial', 'reports.operational']}><Reports /></Guard>} />
          <Route path="documents" element={<Guard perm="documents.view"><Documents /></Guard>} />
          <Route path="notifications" element={<Guard perm="notifications.view"><Notifications /></Guard>} />
          <Route path="admin/recycle-bin" element={<Guard perm="recycle.view"><RecycleBin /></Guard>} />
          <Route path="admin/backups" element={<Guard perm="backups.view"><Backups /></Guard>} />
          <Route path="admin/import" element={<Guard perm="data.import"><Import /></Guard>} />
          <Route path="settings" element={<Guard perm="settings.view"><Settings /></Guard>} />
          <Route path="*" element={<EmptyState title="Page not found" text="This page does not exist or has not been built yet." />} />
        </Route>}
    </Routes>
  );
}
