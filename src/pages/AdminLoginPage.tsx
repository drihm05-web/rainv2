import { useEffect, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useRouter } from '../lib/router.tsx';
import { fetchAuthStatus, loginAdmin, setupAdminAccount } from '../services/bookingApi.ts';
import { MonogramIcon } from '../components/MonogramIcon.tsx';

export function AdminLoginPage() {
  const { navigate } = useRouter();
  const [loading, setLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [envManaged, setEnvManaged] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchAuthStatus()
      .then((status) => {
        if (status.authenticated) {
          navigate('/admin', { replace: true });
          return;
        }
        setSetupRequired(status.setupRequired);
        setEnvManaged(status.envManaged);
      })
      .catch(() => {
        setError('Unable to check authentication status.');
      })
      .finally(() => setLoading(false));
  }, [navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (setupRequired) {
        if (password.length < 10) {
          setError('Password must be at least 10 characters long.');
          setSubmitting(false);
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          setSubmitting(false);
          return;
        }
        await setupAdminAccount(email, password);
      } else {
        await loginAdmin(email, password);
      }
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-native-cursor="true"
      className="mx-auto flex min-h-[75vh] max-w-md flex-col justify-center px-4 py-16"
    >
      <div className="border border-[#D4A857]/30 bg-[#0B1F3D] p-7 sm:p-9">
        <div className="flex items-center gap-3">
          <MonogramIcon className="h-9 w-9" />
          <div>
            <p className="font-display text-lg font-semibold tracking-[0.1em] text-[#EED084]">
              {BUSINESS_CONFIG.brandName.toUpperCase()}
            </p>
            <p className="text-[11px] uppercase tracking-[0.14em] text-[#C7B897]">
              Admin Workspace · Midrand
            </p>
          </div>
        </div>

        <h1 className="mt-7 flex items-center gap-2 font-display text-xl font-semibold text-[#F6EFE0]">
          <Lock className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
          {loading
            ? 'Checking Studio Access…'
            : setupRequired
            ? 'Claim Studio Admin Account'
            : 'Studio Admin Sign In'}
        </h1>

        {setupRequired && !loading && (
          <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
            No administrator password is set yet. Create your studio manager login below. Once saved, setup locks permanently.
          </p>
        )}

        {envManaged && !loading && (
          <p className="mt-2 text-xs leading-relaxed text-[#C7B897]">
            Admin access is managed by your hosting environment&apos;s <span className="font-mono text-[#EED084]">ADMIN_PASSWORD</span> variable. To reset the admin password, update that secret in your deployment settings and redeploy.
          </p>
        )}

        {error && (
          <div role="alert" className="mt-4 border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2 text-xs text-[#F6EFE0]">
            {error}
          </div>
        )}

        {!loading && (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-xs text-[#C7B897]">
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@rainsmilesink.co.za"
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2.5 text-sm text-[#F6EFE0]"
              />
            </div>

            <div>
              <label htmlFor="admin-password" className="block text-xs text-[#C7B897]">
                {setupRequired ? 'Create Password (min. 10 characters)' : 'Password'}
              </label>
              <input
                id="admin-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2.5 text-sm text-[#F6EFE0]"
              />
            </div>

            {setupRequired && (
              <div>
                <label htmlFor="admin-confirm" className="block text-xs text-[#C7B897]">
                  Confirm Password
                </label>
                <input
                  id="admin-confirm"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1 w-full rounded-sm border border-[#D4A857]/30 bg-[#06142B] px-3 py-2.5 text-sm text-[#F6EFE0]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-sm bg-[#D4A857] px-4 py-2.5 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084] disabled:opacity-60"
            >
              {submitting
                ? 'AUTHENTICATING…'
                : setupRequired
                ? 'CREATE & ENTER WORKSPACE'
                : 'SIGN IN'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
