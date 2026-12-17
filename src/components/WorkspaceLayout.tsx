import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  ClipboardCheck,
  FilePlus2,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ROLE_LABELS } from '../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';

export type AppRoute =
  | 'landing'
  | 'auth'
  | 'dashboard'
  | 'report'
  | 'map'
  | 'track'
  | 'admin'
  | 'field'
  | 'analytics'
  | 'notifications'
  | 'settings';

interface WorkspaceLayoutProps {
  currentRoute: AppRoute;
  breadcrumb: string;
  onNavigate: (route: AppRoute, param?: string) => void;
  primaryAction?: { label: string; onClick: () => void };
  children: ReactNode;
}

interface NavItem {
  route: AppRoute;
  label: string;
  icon: ReactNode;
  badge?: number;
}

export function WorkspaceLayout({
  currentRoute,
  breadcrumb,
  onNavigate,
  primaryAction,
  children,
}: WorkspaceLayoutProps) {
  const { user, unreadCount, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: NavItem[] = [];
  if (user?.role === 'admin') {
    navItems.push({ route: 'admin', label: 'Admin Console', icon: <ShieldCheck className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'map', label: 'Issue Map', icon: <MapPin className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'report', label: 'Log Report', icon: <FilePlus2 className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'track', label: 'Track Report', icon: <Search className="w-4 h-4 shrink-0" /> });
  } else if (user?.role === 'field_officer') {
    navItems.push({ route: 'field', label: 'Assigned Work', icon: <ClipboardCheck className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'map', label: 'Issue Map', icon: <MapPin className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'track', label: 'Track Report', icon: <Search className="w-4 h-4 shrink-0" /> });
  } else {
    navItems.push({ route: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'report', label: 'Report Issue', icon: <FilePlus2 className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'map', label: 'Issue Map', icon: <MapPin className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'track', label: 'Track Report', icon: <Search className="w-4 h-4 shrink-0" /> });
    navItems.push({ route: 'analytics', label: 'Pilot Metrics', icon: <BarChart3 className="w-4 h-4 shrink-0" /> });
  }

  navItems.push({
    route: 'notifications',
    label: 'Notifications',
    icon: <Bell className="w-4 h-4 shrink-0" />,
    badge: unreadCount > 0 ? unreadCount : undefined,
  });
  navItems.push({
    route: 'settings',
    label: 'Settings',
    icon: <Settings className="w-4 h-4 shrink-0" />,
  });

  const handleSelect = (route: AppRoute) => {
    setMobileOpen(false);
    onNavigate(route);
  };

  const handleSignOut = async () => {
    setMobileOpen(false);
    await logout();
    onNavigate('landing');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B192C] text-[#F1F5F9]">
      <div className="h-14 px-5 flex items-center justify-between border-b border-[#1B365D]">
        <button
          type="button"
          onClick={() => handleSelect('landing')}
          className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          CivicPulse AI
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-[#CBD5E1] hover:text-white rounded"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
        {navItems.map((item) => {
          const active = currentRoute === item.route;
          return (
            <button
              key={item.route}
              type="button"
              onClick={() => handleSelect(item.route)}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm rounded-md transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#1D4ED8] text-white font-medium'
                  : 'text-[#CBD5E1] hover:bg-[#10243E] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span className="font-mono text-xs tabular-nums text-[#E2E8F0]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {user && (
        <div className="p-4 border-t border-[#1B365D] space-y-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white truncate">{user.fullName}</p>
            <p className="text-xs text-[#94A3B8] truncate">
              {ROLE_LABELS[user.role]}
              {user.departmentName ? ` · ${user.departmentName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white hover:bg-[#10243E] rounded-md transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F6F8FB]">
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#071222]/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[264px] max-w-[82vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E2E8F0] px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-[#0F172A] hover:bg-[#F1F5F9] rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-[#0B192C] truncate">{breadcrumb}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {primaryAction && (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="px-3.5 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {primaryAction.label}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
