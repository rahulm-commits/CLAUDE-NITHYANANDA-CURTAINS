import React, { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { CustomersOrdersView } from './components/CustomersOrdersView';
import { DashboardView } from './components/DashboardView';
import { EmployeesView } from './components/EmployeesView';
import { FittingBillingView } from './components/FittingBillingView';
import { LoginScreen } from './components/LoginScreen';
import { MaterialsCatalogueView } from './components/MaterialsCatalogueView';
import { MaterialsProcurementView } from './components/MaterialsProcurementView';
import { MeasurementsView } from './components/MeasurementsView';
import { PricingProfitView } from './components/PricingProfitView';
import { ProductionView } from './components/ProductionView';
import { ConnectivityIndicator } from './components/PWAControls';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import { canViewAppModule, type AppViewKey } from './shared/navigation';
import type { ModuleKey } from './shared/rbac';

const AuthenticatedWorkspace: React.FC = () => {
  const { canAccess } = useAuth();
  const [activeModule, setActiveModule] = useState<AppViewKey>('dashboard');
  const [focusedOrderId, setFocusedOrderId] = useState<number | null>(null);

  // Enforce the exact same rule as the navigation menu on every render
  const effectiveModule: AppViewKey = canViewAppModule(activeModule, canAccess)
    ? activeModule
    : 'dashboard';

  useEffect(() => {
    if (effectiveModule !== activeModule) {
      setActiveModule('dashboard');
      setFocusedOrderId(null);
    }
  }, [effectiveModule, activeModule]);

  const handleSelectModule = (moduleKey: AppViewKey) => {
    if (canViewAppModule(moduleKey, canAccess)) {
      setActiveModule(moduleKey);
    } else {
      setActiveModule('dashboard');
    }
  };

  const handleOpenMeasurements = (orderId: number) => {
    setFocusedOrderId(orderId);
    if (canViewAppModule('measurements', canAccess)) {
      setActiveModule('measurements');
    }
  };

  return (
    <AppShell activeModule={effectiveModule} onSelectModule={handleSelectModule}>
      {effectiveModule === 'dashboard' && <DashboardView onNavigate={handleSelectModule} />}
      {(effectiveModule === 'customers' || effectiveModule === 'orders') && (
        <CustomersOrdersView
          onOpenMeasurements={handleOpenMeasurements}
          onNavigateModule={handleSelectModule}
        />
      )}
      {effectiveModule === 'tasks' && <TasksView />}
      {(effectiveModule === 'measurements' || effectiveModule === 'calculations') && (
        <MeasurementsView
          initialOrderId={focusedOrderId}
          onNavigateModule={handleSelectModule}
        />
      )}
      {effectiveModule === 'settings' && <SettingsView />}
      {effectiveModule === 'materials_catalogue' && <MaterialsCatalogueView />}
      {(effectiveModule === 'materials' || effectiveModule === 'procurement') && (
        <MaterialsProcurementView mode={effectiveModule} />
      )}
      {(effectiveModule === 'cutting' || effectiveModule === 'stitching_packing') && (
        <ProductionView mode={effectiveModule} />
      )}
      {(effectiveModule === 'fitting' || effectiveModule === 'billing') && (
        <FittingBillingView mode={effectiveModule} />
      )}
      {(effectiveModule === 'pricing' || effectiveModule === 'profit_finance') && (
        <PricingProfitView mode={effectiveModule} />
      )}
      {effectiveModule === 'reports' && <ReportsView />}
      {effectiveModule === 'employees' && <EmployeesView />}
    </AppShell>
  );
};

const WorkspaceRouter: React.FC = () => {
  const { employee, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F4] px-4">
        <div className="space-y-3 text-center">
          <img
            src="/icon.svg"
            alt="Nithyananda Curtains"
            className="mx-auto h-12 w-12 rounded-xl border border-[#E4DFD5]"
          />
          <p className="font-display text-sm font-medium text-[#57534E]">
            Loading Nithyananda Curtains workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!employee) {
    return <LoginScreen />;
  }

  // Remounting on user/role change clears all in-memory order, pricing & catalogue state
  return <AuthenticatedWorkspace key={`${employee.id}:${employee.designation}`} />;
};

export default function App() {
  useEffect(() => {
    registerSW({ immediate: true });
  }, []);

  return (
    <AuthProvider>
      <WorkspaceRouter />
      <ConnectivityIndicator />
    </AuthProvider>
  );
}
