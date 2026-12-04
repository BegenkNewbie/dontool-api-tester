import { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, LogIn, MailCheck, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import { useAuthStore } from '../../stores/useAuthStore.js';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

interface AuthFormProps {
  onSuccess?: () => void;
  onCancel?: () => void;
}

type AuthMode = 'signin' | 'signup' | 'signup_otp' | 'forgot' | 'forgot_otp';

export function AuthForm({ onSuccess, onCancel }: AuthFormProps) {
  const {
    signIn,
    requestSignUpOtp,
    verifySignUpOtp,
    requestPasswordResetOtp,
    confirmPasswordReset,
    pendingInviteToken,
  } = useAuthStore();
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((c) => (c <= 1 ? 0 : c - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setResetDone(false);
    setOtp('');
  };

  const handleResendOtp = async () => {
    if (cooldown > 0 || resending) return;
    setError(null);
    setResending(true);
    try {
      if (mode === 'signup_otp') {
        const res = await requestSignUpOtp(email, password, displayName);
        setCooldown(res.resendCooldownSeconds || 60);
        showToast('success', 'Verification code resent to your email');
      } else if (mode === 'forgot_otp') {
        const res = await requestPasswordResetOtp(email);
        setCooldown(res.resendCooldownSeconds || 60);
        showToast('success', 'Password reset code resent to your email');
      }
    } catch (err) {
      const e = err as Error & { retryAfterSeconds?: number };
      if (e.retryAfterSeconds && e.retryAfterSeconds > 0) {
        setCooldown(Math.min(e.retryAfterSeconds, 3600));
      }
      setError(e.message || 'Failed to resend code');
    } finally {
      setResending(false);
    }
  };

  if (resetDone) {
    return (
      <div className="space-y-4 text-xs as-fade-up">
        <div className="p-4 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 flex items-start gap-3">
          <MailCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-emerald-900 dark:text-emerald-200">
              Password updated successfully
            </div>
            <p className="text-emerald-800 dark:text-emerald-300">
              Your password for <strong>{email}</strong> has been reset. You can now sign in with your new password.
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              setPassword('');
              setNewPassword('');
              switchMode('signin');
            }}
            className="px-4 py-1.5 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-500"
          >
            Go to Sign In
          </button>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'signin') {
        await signIn(email, password);
        showToast('success', 'Signed in to Dontool - API');
        onSuccess?.();
      } else if (mode === 'signup') {
        const res = await requestSignUpOtp(email, password, displayName);
        setCooldown(res.resendCooldownSeconds || 60);
        setOtp('');
        setMode('signup_otp');
        showToast('success', 'Verification code sent to your email');
      } else if (mode === 'signup_otp') {
        await verifySignUpOtp(email, otp);
        showToast('success', 'Account verified and signed in');
        onSuccess?.();
      } else if (mode === 'forgot') {
        const res = await requestPasswordResetOtp(email);
        setCooldown(res.resendCooldownSeconds || 60);
        setOtp('');
        setNewPassword('');
        setMode('forgot_otp');
        showToast('success', 'Reset code sent to your email');
      } else if (mode === 'forgot_otp') {
        await confirmPasswordReset(email, otp, newPassword);
        setResetDone(true);
      }
    } catch (err) {
      const e = err as Error & { retryAfterSeconds?: number };
      if (e.retryAfterSeconds && e.retryAfterSeconds > 0) {
        setCooldown(Math.min(e.retryAfterSeconds, 3600));
      }
      setError(e.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const isOtpStep = mode === 'signup_otp' || mode === 'forgot_otp';

  return (
    <div className="space-y-4 text-xs">
      {pendingInviteToken && (
        <div className="px-3 py-2 rounded-md border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-200">
          Invitation detected — sign in or register with your invited email to join the Organization.
        </div>
      )}

      {!isOtpStep && mode !== 'forgot' && (
        <div className="flex border-b border-slate-200 dark:border-zinc-800 font-medium">
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className={`flex-1 py-2 border-b-2 transition-colors ${
              mode === 'signin'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`flex-1 py-2 border-b-2 transition-colors ${
              mode === 'signup'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200'
            }`}
          >
            Register
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        {isOtpStep ? (
          <>
            <div className="p-3 rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/30 space-y-1">
              <div className="font-semibold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                {mode === 'signup_otp' ? 'Verify your work email' : 'Enter reset verification code'}
              </div>
              <p className="text-indigo-800/90 dark:text-indigo-300">
                We sent a 6-digit OTP to <strong>{email}</strong>. Code expires in 5 minutes.
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block font-medium text-slate-700 dark:text-zinc-300">
                  6-Digit Verification Code
                </label>
                <button
                  type="button"
                  onClick={handleResendOtp}
                  disabled={cooldown > 0 || resending}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50 disabled:no-underline"
                >
                  <RefreshCw className={`w-3 h-3 ${resending ? 'animate-spin' : ''}`} />
                  {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend OTP'}
                </button>
              </div>
              <input
                autoFocus
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-center text-base tracking-[0.4em] focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            {mode === 'forgot_otp' && (
              <div className="space-y-1">
                <label className="block font-medium text-slate-700 dark:text-zinc-300">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={9}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 9 characters"
                    className="w-full pl-2.5 pr-8 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            {mode === 'signup' && (
              <div className="space-y-1">
                <label className="block font-medium text-slate-700 dark:text-zinc-300">
                  Developer Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Budi Santoso"
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="block font-medium text-slate-700 dark:text-zinc-300">
                Work Email
              </label>
              <input
                autoFocus
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@dataon.com"
                className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
              {mode === 'signup' && (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Use your company email (e.g. <code>@dataon.com</code>). An OTP will be sent to verify your account.
                </p>
              )}
              {mode === 'forgot' && (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Enter your registered company email to receive a 6-digit password reset OTP.
                </p>
              )}
            </div>

            {mode !== 'forgot' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="block font-medium text-slate-700 dark:text-zinc-300">
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={9}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 9 characters"
                    className="w-full pl-2.5 pr-8 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {error && (
          <div className="p-2.5 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          {(mode === 'forgot' || isOtpStep) && (
            <button
              type="button"
              onClick={() =>
                switchMode(mode === 'signup_otp' ? 'signup' : mode === 'forgot_otp' ? 'forgot' : 'signin')
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          )}
          {onCancel && mode !== 'forgot' && !isOtpStep && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={loading || (isOtpStep && otp.length !== 6)}
            className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50 active:scale-98 transition-transform"
          >
            {mode === 'signin' ? (
              <LogIn className="w-3.5 h-3.5" />
            ) : mode === 'forgot' || mode === 'forgot_otp' ? (
              <KeyRound className="w-3.5 h-3.5" />
            ) : mode === 'signup_otp' ? (
              <ShieldCheck className="w-3.5 h-3.5" />
            ) : (
              <UserPlus className="w-3.5 h-3.5" />
            )}
            {loading
              ? 'Please wait...'
              : mode === 'signin'
                ? 'Sign In'
                : mode === 'signup'
                  ? 'Send Verification OTP'
                  : mode === 'signup_otp'
                    ? 'Verify & Create Account'
                    : mode === 'forgot'
                      ? 'Send Reset OTP'
                      : 'Reset Password'}
          </button>
        </div>
      </form>
    </div>
  );
}
