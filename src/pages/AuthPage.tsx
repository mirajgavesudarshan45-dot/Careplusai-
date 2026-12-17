import { useState } from 'react';
import type { FormEvent } from 'react';
import { SUPPORTED_LANGUAGES } from '../shared/types.ts';
import type { UserPublic } from '../shared/types.ts';
import { ApiError, apiRequest } from '../lib/api.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { PublicHeader } from '../components/PublicHeader.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface AuthPageProps {
  onNavigate: (route: AppRoute) => void;
}

type AuthTab = 'citizen_login' | 'citizen_register' | 'staff_login' | 'admin';

export function AuthPage({ onNavigate }: AuthPageProps) {
  const { bootstrap, setSession } = useAuth();
  const [tab, setTab] = useState<AuthTab>('citizen_login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const routeForRole = (user: UserPublic): AppRoute => {
    if (user.role === 'admin') return 'admin';
    if (user.role === 'field_officer') return 'field';
    return 'dashboard';
  };

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setError(null);
    setPassword('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'citizen_register') {
        const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/register', {
          method: 'POST',
          body: { fullName, email, password, phone, preferredLanguage },
        });
        setSession(res.token, res.user);
        onNavigate(routeForRole(res.user));
        return;
      }

      if (tab === 'admin' && bootstrap?.canClaimAdmin) {
        const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/claim-admin', {
          method: 'POST',
          body: { fullName, email, password },
        });
        setSession(res.token, res.user);
        onNavigate('admin');
        return;
      }

      if (tab === 'admin' && bootstrap?.passcodeConfigured && !bootstrap.hasAdmin) {
        const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/login', {
          method: 'POST',
          body: { email, password, fullName, mode: 'admin_passcode' },
        });
        setSession(res.token, res.user);
        onNavigate('admin');
        return;
      }

      const res = await apiRequest<{ token: string; user: UserPublic }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setSession(res.token, res.user);
      onNavigate(routeForRole(res.user));
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isAdminClaim = tab === 'admin' && Boolean(bootstrap?.canClaimAdmin);
  const isAdminPasscodeSetup =
    tab === 'admin' && Boolean(bootstrap?.passcodeConfigured) && !bootstrap?.hasAdmin;

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
      <PublicHeader currentRoute="auth" onNavigate={onNavigate} />

      <main className="flex-1 max-w-[1040px] w-full mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-5 space-y-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0B192C] text-balance">
              Access your CivicPulse AI workspace
            </h1>
            <p className="mt-3 text-sm text-[#475569] leading-relaxed">
              Accounts are role-scoped on the server. Public registration always creates a citizen
              account; administrators configure departments and provision field officer accounts.
            </p>
          </div>

          <dl className="divide-y divide-[#E2E8F0] border-t border-b border-[#E2E8F0] text-sm">
            <div className="py-3.5">
              <dt className="font-semibold text-[#0B192C]">Citizen</dt>
              <dd className="mt-0.5 text-xs text-[#475569]">
                Submit reports with photos and GPS pins, review AI triage, track updates, and verify
                completed repairs.
              </dd>
            </div>
            <div className="py-3.5">
              <dt className="font-semibold text-[#0B192C]">Field Officer</dt>
              <dd className="mt-0.5 text-xs text-[#475569]">
                View assigned work, inspect pins, upload before-and-after photos, and submit
                completed work for verification.
              </dd>
            </div>
            <div className="py-3.5">
              <dt className="font-semibold text-[#0B192C]">Administrator</dt>
              <dd className="mt-0.5 text-xs text-[#475569]">
                Verify AI classifications and priority, merge duplicates, assign teams, manage
                departments, and export pilot analytics.
              </dd>
            </div>
          </dl>

          <p className="text-xs text-[#64748B] leading-relaxed">
            Want to browse first? Explore the{' '}
            <button
              type="button"
              onClick={() => onNavigate('map')}
              className="text-[#1D4ED8] hover:underline font-medium"
            >
              public issue map
            </button>{' '}
            or{' '}
            <button
              type="button"
              onClick={() => onNavigate('track')}
              className="text-[#1D4ED8] hover:underline font-medium"
            >
              track a sample reference
            </button>{' '}
            such as <span className="font-mono text-[#0B192C]">CP-DEMO-2026-1001</span>.
          </p>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-6 sm:p-8">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#F1F5F9] rounded-md mb-6" role="tablist">
            {[
              { id: 'citizen_login', label: 'Sign In' },
              { id: 'citizen_register', label: 'Create Account' },
              { id: 'staff_login', label: 'Field Officer' },
              { id: 'admin', label: 'Administrator' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => switchTab(item.id as AuthTab)}
                className={`px-2.5 py-2 text-xs font-medium rounded-sm transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white text-[#0B192C] shadow-xs'
                    : 'text-[#475569] hover:text-[#0B192C]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mb-6">
            <h2 className="text-lg font-semibold text-[#0B192C]">
              {tab === 'citizen_login' && 'Citizen sign in'}
              {tab === 'citizen_register' && 'Create a citizen account'}
              {tab === 'staff_login' && 'Field officer sign in'}
              {isAdminClaim && 'First-run administrator setup'}
              {isAdminPasscodeSetup && 'Administrator passcode sign in'}
              {tab === 'admin' && !isAdminClaim && !isAdminPasscodeSetup && 'Administrator sign in'}
            </h2>
            <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
              {tab === 'citizen_login' && 'Sign in with your registered email and password.'}
              {tab === 'citizen_register' &&
                'Register to submit civic reports and receive real-time resolution updates.'}
              {tab === 'staff_login' &&
                'Use the email and password provisioned by your pilot administrator.'}
              {isAdminClaim &&
                'No administrator exists yet. Choose a strong password (minimum 10 characters) to claim the initial administrator account. This setup locks immediately after submission.'}
              {isAdminPasscodeSetup &&
                'Enter your administrator email and the server-configured ADMIN_PASSCODE to initialize access.'}
              {tab === 'admin' &&
                !isAdminClaim &&
                !isAdminPasscodeSetup &&
                'Sign in with your administrator email and password (or configured server passcode).'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(tab === 'citizen_register' || isAdminClaim || isAdminPasscodeSetup) && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required={!isAdminPasscodeSetup}
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g., Ananya Kulkarni"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.org"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                {isAdminPasscodeSetup ? 'Administrator passcode' : 'Password'}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={isAdminClaim ? 10 : tab === 'citizen_register' ? 8 : 1}
                autoComplete={tab === 'citizen_register' || isAdminClaim ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  isAdminClaim
                    ? 'Minimum 10 characters'
                    : tab === 'citizen_register'
                      ? 'Minimum 8 characters'
                      : 'Enter password'
                }
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
              />
            </div>

            {tab === 'citizen_register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="auth-phone" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                    Phone number (optional)
                  </label>
                  <input
                    id="auth-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
                  />
                </div>
                <div>
                  <label htmlFor="auth-lang" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                    Preferred reporting language
                  </label>
                  <select
                    id="auth-lang"
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors"
            >
              {submitting
                ? 'Please wait...'
                : tab === 'citizen_register'
                  ? 'Create Citizen Account'
                  : isAdminClaim
                    ? 'Claim Administrator Account'
                    : 'Sign In'}
            </button>
          </form>

          <p className="mt-5 text-xs text-[#64748B]">
            Passwords are salted and hashed on the server. Session tokens stay strictly in browser
            memory and are cleared when you sign out or close the tab.
          </p>
        </div>
      </main>
    </div>
  );
}
