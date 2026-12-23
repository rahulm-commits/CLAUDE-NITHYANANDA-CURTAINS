import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  CheckSquare,
  ClipboardList,
  Compass,
  CreditCard,
  FileSpreadsheet,
  FolderKanban,
  Hammer,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  Ruler,
  Scissors,
  Settings,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ModuleKey } from '../shared/rbac';
import {
  canViewAppModule,
  MODULE_GROUPS,
  NAV_MODULES,
  type AppViewKey,
  type NavModuleItem,
} from '../shared/navigation';
import { PWAInstallButton } from './PWAControls';

const MODULE_ICONS: Record<ModuleKey, React.FC<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  tasks: CheckSquare,
  customers: Users,
  orders: FolderKanban,
  measurements: Ruler,
  calculations: Calculator,
  materials: ClipboardList,
  procurement: ShoppingCart,
  cutting: Scissors,
  stitching_packing: PackageCheck,
  fitting: Hammer,
  billing: CreditCard,
  pricing: Briefcase,
  profit_finance: BarChart3,
  reports: FileSpreadsheet,
  employees: Compass,
  settings: Settings,
};

export type { AppViewKey };

interface AppShellProps {
  activeModule: AppViewKey;
  onSelectModule: (moduleKey: AppViewKey) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeModule,
  onSelectModule,
  children,
}) => {
  const { employee, isTestSession, canAccess, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleModules = NAV_MODULES.filter((item) => canViewAppModule(item.key, canAccess));
  const canViewCatalogue = canViewAppModule('materials_catalogue', canAccess);

  const currentLabel =
    activeModule === 'materials_catalogue'
      ? 'Materials Catalogue'
      : (NAV_MODULES.find((item) => item.key === activeModule) ?? NAV_MODULES[0]).label;

  // Up to 4 primary tabs for mobile bottom navigation
  const mobilePrimaryTabs = visibleModules.slice(0, 4);

  const handleSelect = (key: AppViewKey) => {
    onSelectModule(key);
    setMobileMenuOpen(false);
  };

  const renderNavGroups = () => (
    <div className="space-y-6">
      {MODULE_GROUPS.map((group) => {
        const items = visibleModules.filter((m) => m.group === group);
        const showCatalogueHere = group === 'Production & Fitting' && canViewCatalogue;
        if (items.length === 0 && !showCatalogueHere) return null;

        return (
          <div key={group}>
            <p className="px-3 text-[11px] font-semibold tracking-wide text-[#57534E]">
              {group}
            </p>
            <div className="mt-1.5 space-y-0.5">
              {showCatalogueHere && (
                <button
                  type="button"
                  onClick={() => handleSelect('materials_catalogue')}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors min-h-[40px] ${
                    activeModule === 'materials_catalogue'
                      ? 'bg-[#065F46] font-medium text-white'
                      : 'text-[#1C1917] hover:bg-[#E4DFD5]/60'
                  }`}
                >
                  <BookOpen
                    className={`h-4 w-4 shrink-0 ${
                      activeModule === 'materials_catalogue' ? 'text-white' : 'text-[#57534E]'
                    }`}
                  />
                  <span className="truncate">Materials Catalogue</span>
                </button>
              )}
              {items.map((item: NavModuleItem) => {
                const Icon = MODULE_ICONS[item.key];
                const isActive = activeModule === item.key;

                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelect(item.key)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors min-h-[40px] ${
                      isActive
                        ? 'bg-[#065F46] font-medium text-white'
                        : 'text-[#1C1917] hover:bg-[#E4DFD5]/60'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-white' : 'text-[#57534E]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1C1917] flex">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:w-[264px] lg:shrink-0 lg:flex-col lg:border-r lg:border-[#E4DFD5] lg:bg-[#F2EFE9]">
        <div className="flex h-16 items-center gap-3 border-b border-[#E4DFD5] px-5">
          <img
            src="/icon.svg"
            alt="Nithyananda Curtains"
            className="h-8 w-8 rounded-md border border-[#E4DFD5]"
          />
          <span className="font-display text-base font-bold tracking-tight text-[#1C1917] whitespace-nowrap">
            Nithyananda Curtains
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-5" aria-label="Primary Navigation">
          {renderNavGroups()}
        </nav>

        {employee && (
          <div className="border-t border-[#E4DFD5] p-4">
            <div className="flex items-center gap-3">
              {employee.avatarUrl ? (
                <img
                  src={employee.avatarUrl}
                  alt={employee.name}
                  referrerPolicy="no-referrer"
                  className="h-9 w-9 rounded-lg border border-[#E4DFD5] object-cover"
                />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#065F46] font-display text-sm font-semibold text-white">
                  {employee.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[#1C1917]">{employee.name}</p>
                <p className="truncate text-xs text-[#57534E]">{employee.designation}</p>
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (3-zone contract) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E4DFD5] bg-[#FAF8F4]/95 px-4 backdrop-blur-sm sm:px-6 lg:h-16">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4DFD5] bg-white text-[#1C1917] lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate font-display text-base font-semibold text-[#1C1917] sm:text-lg">
                {currentLabel}
              </h1>
            </div>
          </div>

          {employee && (
            <div className="hidden md:flex items-center gap-2 text-xs text-[#57534E] whitespace-nowrap">
              <span className="font-mono">{employee.employeeCode}</span>
              <span aria-hidden="true">·</span>
              <span>{employee.designation}</span>
              <span aria-hidden="true">·</span>
              <span>{isTestSession ? 'Test Session' : 'Live ERP'}</span>
            </div>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:bg-[#F2EFE9] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <LogOut className="h-3.5 w-3.5 text-[#57534E]" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-10">
          <div className="mx-auto max-w-7xl">{children}</div>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (under 15% sticky height cap) */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E4DFD5] bg-[#FAF8F4]/95 backdrop-blur-md lg:hidden"
      >
        <div
          className="grid h-14 items-center"
          style={{ gridTemplateColumns: `repeat(${mobilePrimaryTabs.length + 1}, minmax(0, 1fr))` }}
        >
          {mobilePrimaryTabs.map((item) => {
            const Icon = MODULE_ICONS[item.key];
            const isActive = activeModule === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleSelect(item.key)}
                className={`flex h-full flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium ${
                  isActive ? 'text-[#065F46]' : 'text-[#57534E]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="truncate max-w-full">{item.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex h-full flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium text-[#57534E]"
          >
            <Menu className="h-5 w-5" />
            <span>Modules</span>
          </button>
        </div>
      </nav>

      {/* Mobile Full Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-80 max-w-[85vw] flex-col bg-[#F2EFE9] border-r border-[#E4DFD5]">
            <div className="flex h-14 items-center justify-between border-b border-[#E4DFD5] px-4">
              <div className="flex items-center gap-2.5">
                <img src="/icon.svg" alt="" className="h-7 w-7 rounded-md" />
                <span className="font-display text-sm font-bold text-[#1C1917]">
                  Nithyananda Curtains
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#E4DFD5]"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-4">{renderNavGroups()}</div>
            {employee && (
              <div className="border-t border-[#E4DFD5] p-4 text-xs">
                <p className="font-semibold text-[#1C1917]">{employee.name}</p>
                <p className="mt-0.5 text-[#57534E]">
                  {employee.designation} · <span className="font-mono">{employee.employeeCode}</span>
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
