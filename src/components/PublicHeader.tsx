import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { AppRoute } from './WorkspaceLayout.tsx';

interface PublicHeaderProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
}

export function PublicHeader({ currentRoute, onNavigate }: PublicHeaderProps) {
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const workspaceRoute: AppRoute =
    user?.role === 'admin' ? 'admin' : user?.role === 'field_officer' ? 'field' : 'dashboard';

  const navLinks: Array<{ label: string; route: AppRoute; hash?: string }> = [
    { label: 'How It Works', route: 'landing', hash: 'workflow' },
    { label: 'Issue Map', route: 'map' },
    { label: 'Track Report', route: 'track' },
    { label: 'Analytics', route: 'analytics' },
  ];

  const handleLink = (link: { route: AppRoute; hash?: string }) => {
    setMenuOpen(false);
    if (link.hash && currentRoute === 'landing') {
      document.getElementById(link.hash)?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    onNavigate(link.route);
    if (link.hash) {
      setTimeout(() => {
        document.getElementById(link.hash!)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-[#E2E8F0]">
      <div className="max-w-[1200px] mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            onNavigate('landing');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#0B192C] whitespace-nowrap shrink-0"
        >
          CivicPulse AI
        </button>

        {/* Zone 2: 4 clean single-line text links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]" aria-label="Primary">
          {navLinks.map((link) => {
            const active = currentRoute === link.route && !link.hash;
            return (
              <button
                key={link.label}
                type="button"
                onClick={() => handleLink(link)}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#0B192C] ${
                  active ? 'text-[#0B192C] underline underline-offset-4' : ''
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onNavigate(user ? workspaceRoute : 'auth');
            }}
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {user ? 'Open Workspace' : 'Sign In'}
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="md:hidden p-2 text-[#0B192C] hover:bg-[#F1F5F9] rounded-md"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="md:hidden border-t border-[#E2E8F0] bg-white px-4 py-3 space-y-1">
          {navLinks.map((link) => (
            <button
              key={link.label}
              type="button"
              onClick={() => handleLink(link)}
              className="w-full text-left px-3 py-2.5 text-sm font-medium text-[#0F172A] hover:bg-[#F6F8FB] rounded-md"
            >
              {link.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              onNavigate(user ? workspaceRoute : 'auth');
            }}
            className="mt-2 w-full px-4 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
          >
            {user ? 'Open Workspace' : 'Sign In'}
          </button>
        </div>
      )}
    </header>
  );
}
