import React, { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './components/AppShell';
import { CustomersOrdersView } from './components/CustomersOrdersView';
import { DashboardView } from './components/DashboardView';
import { EmployeesView } from './components/EmployeesView';
import { FittingBillingView } from './components/FittingBillingView';
import { LoginScreen } from './components/LoginScreen';
import { MaterialsProcurementView } from './components/MaterialsProcurementView';
import { MeasurementsView } from './components/MeasurementsView';
import { PricingProfitView } from './components/PricingProfitView';
import { ProductionView } from './components/ProductionView';
import { ConnectivityIndicator } from './components/PWAControls';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { TasksView } from './components/TasksView';
import type { ModuleKey } from './shared/rbac';

const WorkspaceRouter: React.FC = () => {
  const { employee, loading, canAccess } = useAuth();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [focusedOrderId, setFocusedOrderId] = useState<number | null>(null);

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

  const handleSelectModule = (moduleKey: ModuleKey) => {
    if (canAccess(moduleKey, 'canView')) {
      setActiveModule(moduleKey);
    }
  };

  const handleOpenMeasurements = (orderId: number) => {
    setFocusedOrderId(orderId);
    if (canAccess('measurements', 'canView')) {
      setActiveModule('measurements');
    }
  };

  return (
    <AppShell activeModule={activeModule} onSelectModule={handleSelectModule}>
      {activeModule === 'dashboard' && <DashboardView onNavigate={handleSelectModule} />}
      {(activeModule === 'customers' || activeModule === 'orders') && (
        <CustomersOrdersView
          onOpenMeasurements={handleOpenMeasurements}
          onNavigateModule={handleSelectModule}
        />
      )}
      {activeModule === 'tasks' && <TasksView />}
      {(activeModule === 'measurements' || activeModule === 'calculations') && (
        <MeasurementsView initialOrderId={focusedOrderId} />
      )}
      {activeModule === 'settings' && <SettingsView />}
      {(activeModule === 'materials' || activeModule === 'procurement') && (
        <MaterialsProcurementView mode={activeModule} />
      )}
      {(activeModule === 'cutting' || activeModule === 'stitching_packing') && (
        <ProductionView mode={activeModule} />
      )}
      {(activeModule === 'fitting' || activeModule === 'billing') && (
        <FittingBillingView mode={activeModule} />
      )}
      {(activeModule === 'pricing' || activeModule === 'profit_finance') && (
        <PricingProfitView mode={activeModule} />
      )}
      {activeModule === 'reports' && <ReportsView />}
      {activeModule === 'employees' && <EmployeesView />}
    </AppShell>
  );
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
