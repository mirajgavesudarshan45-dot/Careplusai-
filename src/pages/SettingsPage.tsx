import { useState } from 'react';
import type { FormEvent } from 'react';
import { ROLE_LABELS, SUPPORTED_LANGUAGES } from '../shared/types.ts';
import type { UserPublic } from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import { formatDate } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface SettingsPageProps {
  onNotify: (message: string) => void;
}

export function SettingsPage({ onNotify }: SettingsPageProps) {
  const { user, token, setSession, apiFetch } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [preferredLanguage, setPreferredLanguage] = useState(user?.preferredLanguage || 'en');
  const [zone, setZone] = useState(user?.zone || '');
  const [defaultShareExact, setDefaultShareExact] = useState(Boolean(user?.defaultShareExactPublicly));
  const [emailNotifications, setEmailNotifications] = useState(Boolean(user?.emailNotifications));
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const handleProfileSave = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileError(null);
    try {
      const res = await apiFetch<{ user: UserPublic }>('/api/auth/profile', {
        method: 'PATCH',
        body: {
          fullName,
          phone,
          preferredLanguage,
          zone,
          defaultShareExactPublicly: defaultShareExact,
          emailNotifications,
        },
      });
      if (token) setSession(token, res.user);
      onNotify('Profile and preferences saved.');
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Unable to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    setPasswordError(null);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Password updated. Other active sessions were signed out.');
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : 'Unable to update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-[#0B192C]">Profile &amp; settings</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Manage your contact details, reporting language, public pin privacy default, and password.
        </p>
      </div>

      <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-1 text-xs text-[#475569]">
        <p className="text-sm font-semibold text-[#0B192C]">{user.email}</p>
        <p>
          Role: <strong className="text-[#0F172A]">{ROLE_LABELS[user.role]}</strong>
          {user.departmentName ? ` · Department: ${user.departmentName}` : ''} · Member since{' '}
          {formatDate(user.createdAt)}
        </p>
      </section>

      <form onSubmit={handleProfileSave} className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
        <h2 className="text-base font-semibold text-[#0B192C]">Personal details &amp; preferences</h2>
        {profileError && (
          <p className="p-3 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
            {profileError}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-name" className="block text-xs font-medium text-[#0F172A] mb-1">
              Full name
            </label>
            <input
              id="set-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
            />
          </div>
          <div>
            <label htmlFor="set-phone" className="block text-xs font-medium text-[#0F172A] mb-1">
              Phone (optional)
            </label>
            <input
              id="set-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
            />
          </div>
          <div>
            <label htmlFor="set-lang" className="block text-xs font-medium text-[#0F172A] mb-1">
              Preferred language
            </label>
            <select
              id="set-lang"
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md bg-white"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="set-zone" className="block text-xs font-medium text-[#0F172A] mb-1">
              Primary ward / zone
            </label>
            <input
              id="set-zone"
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder="e.g., Zone B — North Hostels"
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-3 border-t border-[#E2E8F0]">
          <label className="flex items-start gap-2.5 text-xs text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={!defaultShareExact}
              onChange={(e) => setDefaultShareExact(!e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1]"
            />
            <span>
              Mask exact pin (~110 m) on the public map by default. Dispatch staff still receive exact
              coordinates.
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-xs text-[#334155] cursor-pointer">
            <input
              type="checkbox"
              checked={emailNotifications}
              onChange={(e) => setEmailNotifications(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1]"
            />
            <span>Enable in-app &amp; email update preference when report status changes.</span>
          </label>
        </div>

        <button
          type="submit"
          disabled={savingProfile}
          className="px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md"
        >
          {savingProfile ? 'Saving...' : 'Save Changes'}
        </button>
      </form>

      <form onSubmit={handlePasswordChange} className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
        <h2 className="text-base font-semibold text-[#0B192C]">Change password</h2>
        {passwordError && (
          <p className="p-3 text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
            {passwordError}
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-cur-pw" className="block text-xs font-medium text-[#0F172A] mb-1">
              Current password
            </label>
            <input
              id="set-cur-pw"
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
            />
          </div>
          <div>
            <label htmlFor="set-new-pw" className="block text-xs font-medium text-[#0F172A] mb-1">
              New password (min 8 chars)
            </label>
            <input
              id="set-new-pw"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#CBD5E1] rounded-md"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={savingPassword}
          className="px-4 py-2 text-xs font-medium text-white bg-[#0B192C] hover:bg-[#10243E] disabled:opacity-60 rounded-md"
        >
          {savingPassword ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
