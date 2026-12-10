import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useTranslation, Trans } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { useGetExpertPublicQuery } from '../../api/expertApi';
import {
  useGetAvailableSlotsQuery,
  useGetAvailableDatesInMonthQuery,
  useCreateBookingMutation,
  useLockSlotMutation,
  useReleaseLockMutation,
  useGetMyBookingsQuery,
} from '../../api/bookingApi';
import { useGetLegalVersionsQuery } from '../../api/userApi';
import { loginUser, registerUser, verifyOtpApi } from '../../api/authApi';
import { getProfileImageUrl } from '../../utils/imageUrl';
import { resolveDocUrl } from '../../utils/legalDocs';
import { normalizeFiscalCode, isValidItalianFiscalCode } from '../../utils/fiscalCode';
import { formatPracticeAddress } from '../../utils/countries';
import { formatEventVenue } from '../../utils/formatEventVenue';
import { validateLoginForm, validateRegisterForm, checkPasswordStrength } from '../../utils/validation';
import PasswordInput from '../../components/auth/PasswordInput';
import useResendVerification from '../../hooks/useResendVerification';
import BookingCalendar from '../../components/booking/BookingCalendar';
import CancellationPolicy from '../../components/booking/CancellationPolicy';
import BillingDetailsBlock from '../../components/booking/BillingDetailsBlock';
import HealthConsentBlock from '../../components/booking/HealthConsentBlock';
import WithdrawalBlock from '../../components/booking/WithdrawalBlock';
import {
  CheckIcon, EnvelopeIcon,
  CheckCircleFilledIcon, InfoCircleFilledIcon, ChevronLeftIcon,
} from '../../assets/icons';

const WEBFLOW_DIRECTORY_URL   = process.env.REACT_APP_WEBFLOW_DIRECTORY_URL   || 'https://www.sagenest.org/experts';
const WEBFLOW_EXPERT_BASE_URL = process.env.REACT_APP_WEBFLOW_EXPERT_BASE_URL || 'https://www.sagenest.org/experts';
const WITHDRAWAL_WINDOW_MS    = 14 * 24 * 60 * 60 * 1000;

// Webflow serves the Italian site under a /it path prefix; English has no
// prefix (see the referrer-detection comment in src/i18n/index.js). Links
// built back out to Webflow need the same prefix or Webflow 404s them to
// the homepage instead of the intended page.
const withWebflowLocale = (url, lng) => {
  if (lng !== 'it') return url;
  try {
    const u = new URL(url);
    if (!/^\/it(\/|$)/.test(u.pathname)) u.pathname = `/it${u.pathname}`;
    return u.toString();
  } catch {
    return url;
  }
};

// ─── Steps ───────────────────────────────────────────────────────────────────
// Service selection happens on Webflow now, so the in-app flow starts at Slot:
// four steps signed out, three signed in — Account is skipped entirely (and
// never counted) once the parent is authenticated. SERVICE is retained only so
// existing links/returnTo URLs that still carry it don't break.
const STEPS = { SERVICE: 'service', SLOT: 'slot', ACCOUNT: 'account', DETAILS: 'details', CONFIRM: 'confirm' };

// Every delivery format the parent can book. Kept as one list so the selector,
// the badges and the summary all stay in step with each other.
const BOOKABLE_FORMATS = ['ONLINE', 'IN_PERSON', 'HOME_VISIT'];

// Maps a format onto the translation-key suffix shared by the confirmStep /
// slotStep / detailSheet / checkout namespaces. A lookup rather than a
// two-way ternary, so a new mode cannot fall through to "in-person".
const FORMAT_LABEL_SUFFIX = {
  ONLINE:     'formatOnline',
  IN_PERSON:  'formatInPerson',
  HOME_VISIT: 'formatHomeVisit',
};
const formatLabelKey = (prefix, format) =>
  `${prefix}.${FORMAT_LABEL_SUFFIX[format] || FORMAT_LABEL_SUFFIX.IN_PERSON}`;

const EMPTY_BILLING = {
  invoiceHolder: '', address: '', postcode: '', town: '', province: '', country: '',
  fiscalCode: '', noFiscalCode: false,
};

// ─── Step indicator ───────────────────────────────────────────────────────────
const StepIndicator = ({ step, signedIn }) => {
  const { t } = useTranslation('parentBookings');
  const steps = [
    { key: STEPS.SLOT,    label: t('steps.time') },
    ...(signedIn ? [] : [{ key: STEPS.ACCOUNT, label: t('steps.account') }]),
    { key: STEPS.DETAILS, label: t('steps.details') },
    { key: STEPS.CONFIRM, label: t('steps.confirm') },
  ];
  const currentIndex = steps.findIndex((s) => s.key === step);

  return (
    <div className="flex items-start w-full mb-8">
      {steps.flatMap((s, i) => {
        const done   = i < currentIndex;
        const active = i === currentIndex;
        const els = [
          <div key={s.key} className="flex flex-col items-center flex-shrink-0">
            <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors ${
              done   ? 'bg-[#445446] text-white'
              : active ? 'bg-[#445446] text-white ring-4 ring-[#445446]/20'
              : 'bg-[#E4E7E4] text-gray-400'
            }`}>
              {done ? (
                <CheckIcon className="w-3.5 h-3.5" />
              ) : i + 1}
            </div>
            <span className={`text-xs mt-1 font-medium ${active ? 'text-[#445446]' : done ? 'text-[#445446]' : 'text-gray-400'}`}>
              {s.label}
            </span>
          </div>,
        ];
        if (i < steps.length - 1) {
          els.push(
            <div key={`line-${i}`}
              className={`flex-1 h-px mt-3.5 mx-2 transition-colors ${done ? 'bg-[#445446]' : 'bg-[#E4E7E4]'}`} />
          );
        }
        return els;
      })}
    </div>
  );
};

// ─── Booking summary strip — read-only, used on Account + Details steps ──────
const BookingSummaryStrip = ({ detail, service, slot, format, lng }) => {
  const { t } = useTranslation('parentBookings');
  return (
    <div className="flex items-center justify-between gap-3 bg-[#F5F7F5] border border-[#E4E7E4] rounded-lg px-4 py-3 mb-5">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[#1F2933] truncate">{service?.title}</p>
        <p className="text-xs text-gray-500 truncate">
          {detail?.user?.name} · {slot?.start ? `${formatSlotDate(slot.start, lng)}, ${formatSlotTime(slot.start, lng)}` : ''} ·{' '}
          {t(formatLabelKey('confirmStep', format))}
        </p>
      </div>
      <p className="text-sm font-bold text-[#1F2933] flex-shrink-0">
        {Number(service?.price) === 0 ? t('detailsStep.freePrice') : formatPrice(service?.price, service?.currency || 'EUR', lng)}
      </p>
    </div>
  );
};

// ─── Event venue + live spots-left — events have no slot-picking step, so ────
// this is the only place the parent sees the venue and how many spots remain
// before committing. The venue is the expert's own entry for this event, not
// their practice address.
// Remaining spots are only mentioned when 5 or fewer are left (total seats are never
// shown); at 0 the event reads as fully booked and booking is blocked.
const EVENT_SPOTS_VISIBLE_MAX = 5;
// `ownHold`: the viewer has an unpaid hold on this event. It counts toward spots_left, but
// booking again replaces it (see createBooking), so it's added back for display and gating.
const EventSpotsNotice = ({ service, t, ownHold = false }) => {
  if (!service) return null;
  const spotsLeft = typeof service.spots_left === 'number' ? service.spots_left + (ownHold ? 1 : 0) : service.spots_left;
  const isFull = typeof spotsLeft === 'number' && spotsLeft <= 0;
  const showCount = typeof spotsLeft === 'number' && spotsLeft > 0 && spotsLeft <= EVENT_SPOTS_VISIBLE_MAX;
  const venue = formatEventVenue(service);
  return (
    <div className="mb-5 -mt-2 space-y-2">
      {service.format === 'IN_PERSON' && venue && (
        <p className="text-xs text-gray-500">
          <span className="font-medium text-[#1F2933]">{t('detailsStep.eventLocationLabel')}</span> {venue}
        </p>
      )}
      {(isFull || showCount) && (
        <p className={`text-xs font-medium ${isFull ? 'text-red-600' : 'text-amber-600'}`}>
          {isFull ? t('detailsStep.eventFull') : t('detailsStep.spotsLeft', { count: spotsLeft })}
        </p>
      )}
    </div>
  );
};

// ─── Confirm-and-pay consent block ────────────────────────────────────────────
// Trimmed to just the mandatory Terms+Cancellation checkbox and the plain-text
// privacy notice (booking flow spec v1.7 §6) — withdrawal moved to Details,
// marketing moved to Account-only (InlineRegister).
const ConsentBlock = ({ legalVersions, tcAccepted, setTcAccepted, isEvent = false }) => {
  const { i18n } = useTranslation('parentBookings');

  const termsHref        = resolveDocUrl(legalVersions?.terms_conditions, i18n.language, '/terms-conditions');
  const cancellationHref = resolveDocUrl(legalVersions?.cancellation_policy, i18n.language, '/cancellation-policy');
  const privacyHref      = resolveDocUrl(legalVersions?.privacy_policy, i18n.language, '/privacy-policy');
  // Events use their own terms, which replace the Cancellation Policy.
  const eventTermsHref   = resolveDocUrl(legalVersions?.event_terms, i18n.language, '/event-terms');

  const checkboxCls = "mt-px h-3.5 w-3.5 shrink-0 accent-[#445446] focus:outline-none focus:ring-2 focus:ring-[#445446]/30 rounded-sm";

  return (
    <div className="space-y-2.5">
      <label className="flex items-start gap-2 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={tcAccepted}
          onChange={(e) => setTcAccepted(e.target.checked)}
          className={checkboxCls}
        />
        <span className="text-xs text-[#1F2933] leading-relaxed">
          {isEvent ? (
            <Trans
              i18nKey="consentBlock.eventTermsLabel"
              ns="parentBookings"
              components={[
                // eslint-disable-next-line jsx-a11y/anchor-has-content
                <a href={eventTermsHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] font-medium underline" />,
                // eslint-disable-next-line jsx-a11y/anchor-has-content
                <a href={termsHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] font-medium underline" />,
              ]}
            />
          ) : (
            <Trans
              i18nKey="consentBlock.termsLabel"
              ns="parentBookings"
              components={[
                // eslint-disable-next-line jsx-a11y/anchor-has-content
                <a href={termsHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] font-medium underline" />,
                // eslint-disable-next-line jsx-a11y/anchor-has-content
                <a href={cancellationHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] font-medium underline" />,
              ]}
            />
          )}
        </span>
      </label>

      <p className="text-xs text-gray-400 leading-relaxed">
        <Trans
          i18nKey={isEvent ? 'consentBlock.eventPrivacyNotice' : 'consentBlock.privacyNotice'}
          ns="parentBookings"
          components={[
            // eslint-disable-next-line jsx-a11y/anchor-has-content
            <a href={privacyHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] underline" />,
          ]}
        />
      </p>
    </div>
  );
};

// ─── Verification pending panel ───────────────────────────────────────────────
const VerificationPendingPanel = ({ email, returnTo, onSwitchToLogin, existingAccount }) => {
  const { t } = useTranslation('parentBookings');
  const { resend, status, countdown } = useResendVerification();
  return (
    <div className="text-center py-2">
      <div className="w-12 h-12 rounded-full bg-blue-50 flex items-center justify-center mx-auto mb-4">
        <EnvelopeIcon className="w-6 h-6 text-blue-500" />
      </div>
      <h3 className="text-base font-semibold text-[#1F2933] mb-2">
        {t(existingAccount ? 'accountStep.verifyPending.titleExisting' : 'accountStep.verifyPending.titleSent')}
      </h3>
      <p className="text-sm text-gray-500 mb-1">
        {t(existingAccount ? 'accountStep.verifyPending.existingLead' : 'accountStep.verifyPending.sentTo')}
      </p>
      <p className="text-sm font-medium text-[#1F2933] mb-5 break-all">{email}</p>
      <p className="text-xs text-gray-400 leading-relaxed mb-5">
        {t(existingAccount ? 'accountStep.verifyPending.bodyExisting' : 'accountStep.verifyPending.bodySent')}
      </p>
      {status === 'sent' && countdown > 0 ? (
        <div className="w-full mb-3 py-2.5 px-4 rounded-lg bg-green-50 border border-green-200 text-sm text-green-700 text-center">
          {t('accountStep.verifyPending.resentCountdown', { count: countdown })}
        </div>
      ) : (
        <button
          onClick={() => resend(email, returnTo)}
          disabled={status === 'sending' || countdown > 0}
          className="w-full mb-3 py-2.5 px-4 rounded-lg border border-[#E4E7E4] text-sm font-medium text-gray-600 hover:border-[#445446] hover:text-[#445446] transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {status === 'sending' ? t('accountStep.verifyPending.sending') : status === 'error' ? t('accountStep.verifyPending.error') : t('accountStep.verifyPending.resend')}
        </button>
      )}
      <button
        onClick={onSwitchToLogin}
        className="w-full py-2 text-sm text-[#445446] font-medium hover:underline"
      >
        {t('accountStep.verifyPending.alreadyVerified')}
      </button>
    </div>
  );
};

// ─── Helpers ─────────────────────────────────────────────────────────────────
function formatPrice(price, currency = 'EUR', lng = 'en') {
  return new Intl.NumberFormat(lng === 'it' ? 'it' : 'en', { style: 'currency', currency }).format(Number(price));
}

function formatDuration(mins, t = null) {
  if (!t) {
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60), m = mins % 60;
    return m ? `${h}h ${m}min` : `${h}h`;
  }
  if (mins < 60) return t('slotStep.duration.minutes', { count: mins });
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? t('slotStep.duration.hoursMinutes', { h, m }) : t('slotStep.duration.hours', { h });
}

function formatSlotTime(isoString, lng = 'en') {
  return new Date(isoString).toLocaleTimeString(lng === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}

function formatSlotDate(isoString, lng = 'en') {
  return new Date(isoString).toLocaleDateString(lng === 'it' ? 'it-IT' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

function todayISO() { return new Date().toISOString().slice(0, 10); }
function maxDate(days) {
  if (!days) return undefined;
  const d = new Date(); d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// ─── Inline Login form (Account step) ────────────────────────────────────────
// Plain credentials form — no consent UI. Consent capture happens later in
// Details/Confirm regardless of whether the parent logged in or registered
// (booking flow spec v1.7 §4: signing in here returns to the same point in
// the flow, not the dashboard).
const InlineLogin = ({ onSuccess, onVerificationNeeded }) => {
  const { t } = useTranslation('parentBookings');
  const { t: tAuth } = useTranslation('auth');
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);
  const [otpToken, setOtpToken] = useState(null);
  const [otp, setOtp]           = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const { login } = useAuth();

  const handleLogin = async (e) => {
    e.preventDefault();
    const errs = validateLoginForm({ email, password });
    if (Object.keys(errs).length) { setError(tAuth(errs.email || errs.password) || 'Invalid credentials'); return; }
    setLoading(true); setError('');
    try {
      const data = await loginUser({ email, password });
      if (data.otp_token) { setOtpToken(data.otp_token); }
      else { login(data); onSuccess(); }
    } catch (err) {
      if (err?.response?.data?.email_not_verified && onVerificationNeeded) {
        onVerificationNeeded(email);
      } else {
        setError(err?.response?.data?.error || tAuth('login.defaultError'));
      }
    } finally { setLoading(false); }
  };

  const handleOtp = async (e) => {
    e.preventDefault();
    if (otp.length !== 6) { setOtpError('Enter your 6-digit code'); return; }
    setOtpLoading(true); setOtpError('');
    try {
      const data = await verifyOtpApi({ otp_token: otpToken, code: otp });
      login(data); onSuccess();
    } catch (err) {
      setOtpError(err?.response?.data?.error || 'Incorrect code. Please try again.');
    } finally { setOtpLoading(false); }
  };

  if (otpToken) {
    return (
      <form onSubmit={handleOtp} className="space-y-3">
        <p className="text-sm text-gray-600">Enter the 6-digit code sent to your email.</p>
        <input value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000" maxLength={6}
          className="w-full px-4 py-3 rounded-lg border border-[#E4E7E4] text-sm text-center tracking-widest focus:outline-none focus:ring-2 focus:ring-[#445446]/30 focus:border-[#445446]" />
        {otpError && <p className="text-xs text-red-600">{otpError}</p>}
        <button type="submit" disabled={otpLoading}
          className="w-full py-3 bg-[#445446] hover:bg-[#3a4a3b] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
          {otpLoading ? 'Verifying…' : 'Verify'}
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={handleLogin} className="space-y-3">
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">{t('accountStep.email')}</label>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('accountStep.emailPlaceholder')}
          className="w-full px-4 py-3 rounded-lg border border-[#E4E7E4] text-sm focus:outline-none focus:ring-2 focus:ring-[#445446]/30 focus:border-[#445446]" />
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">{t('accountStep.password')}</label>
        <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('accountStep.password')} />
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}

      <button type="submit" disabled={loading}
        className="w-full py-3 bg-[#445446] hover:bg-[#3a4a3b] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
        {loading ? t('accountStep.signingInBtn') : t('accountStep.signInBtn')}
      </button>
    </form>
  );
};

// ─── Inline Register form (Account step) ─────────────────────────────────────
// Marketing checkbox's only place in the flow (booking flow spec v1.7 §4).
const InlineRegister = ({ onVerificationSent, onExistingUnverified, onSwitchToLogin, returnTo, legalVersions }) => {
  const { t, i18n } = useTranslation('parentBookings');
  const { t: tAuth } = useTranslation('auth');
  const termsHref = resolveDocUrl(legalVersions?.terms_conditions, i18n.language, '/terms-conditions');
  const [form, setForm] = useState({ name: '', email: '', password: '', confirmPassword: '', phone: '' });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [loading, setLoading] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [marketing, setMarketing] = useState(false);

  const clearError = (key) => setErrors((prev) => {
    if (!prev[key]) return prev;
    const { [key]: _, ...rest } = prev;
    return rest;
  });

  const handleChange = (e) => {
    setForm((p) => ({ ...p, [e.target.name]: e.target.value }));
    clearError(e.target.name);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const rawErrs = validateRegisterForm({ ...form, role: 'PARENT' });
    const errs = Object.fromEntries(Object.entries(rawErrs).map(([field, key]) => [field, tAuth(key)]));
    if (!termsAccepted)   errs.termsConditions = t('consentLabels.termsRequired');
    if (Object.keys(errs).length) { setErrors(errs); return; }

    setLoading(true); setServerError(''); setAlreadyRegistered(false);
    try {
      const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return null; } })();
      await registerUser({
        name: form.name, email: form.email, password: form.password,
        role: 'PARENT', phone: form.phone.trim(),
        termsAccepted: true,
        marketingConsent: marketing, timezone: tz,
        language: i18n.language,
        returnTo,
      });
      onVerificationSent(form.email);
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === 'EMAIL_EXISTS_UNVERIFIED') {
        onExistingUnverified(form.email);
      } else if (err?.response?.status === 409) {
        setServerError(t('accountStep.alreadyRegistered'));
        setAlreadyRegistered(true);
      } else {
        setServerError(err?.response?.data?.error || t('accountStep.registerFailed'));
      }
    } finally { setLoading(false); }
  };

  const field = (id, label, type = 'text', placeholder = '') => (
    <div key={id}>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <input type={type} name={id} value={form[id]} onChange={handleChange} placeholder={placeholder}
        className={`w-full px-4 py-3 rounded-lg border text-sm focus:outline-none focus:ring-2 focus:ring-[#445446]/30 focus:border-[#445446] ${errors[id] ? 'border-red-400' : 'border-[#E4E7E4]'}`} />
      {errors[id] && <p className="text-xs text-red-500 mt-0.5">{errors[id]}</p>}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {field('name', t('accountStep.fullName'), 'text', t('accountStep.fullNamePlaceholder'))}
      {field('email', t('accountStep.email'), 'email', t('accountStep.emailPlaceholder'))}
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">{t('accountStep.password')}</label>
        <PasswordInput name="password" value={form.password}
          onChange={(e) => { setForm((p) => ({ ...p, password: e.target.value })); clearError('password'); }} placeholder={t('accountStep.passwordPlaceholder')} hasError={!!errors.password} />
        {errors.password && <p className="text-xs text-red-500 mt-0.5">{errors.password}</p>}
        {form.password && (
          <ul className="mt-2 space-y-1">
            {checkPasswordStrength(form.password).map(({ key, ok }) => (
              <li key={key} className={`flex items-center gap-1.5 text-xs ${ok ? 'text-green-600' : 'text-gray-400'}`}>
                {ok ? (
                  <CheckCircleFilledIcon className="w-3.5 h-3.5 flex-shrink-0" />
                ) : (
                  <InfoCircleFilledIcon className="w-3.5 h-3.5 flex-shrink-0" />
                )}
                {tAuth(key)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <label className="block text-xs font-medium text-gray-600 mb-1">{t('accountStep.confirmPassword')}</label>
        <PasswordInput name="confirmPassword" value={form.confirmPassword}
          onChange={(e) => { setForm((p) => ({ ...p, confirmPassword: e.target.value })); clearError('confirmPassword'); }} placeholder={t('accountStep.confirmPasswordPlaceholder')} hasError={!!errors.confirmPassword} />
        {errors.confirmPassword && <p className="text-xs text-red-500 mt-0.5">{errors.confirmPassword}</p>}
      </div>
      {field('phone', t('accountStep.phone'), 'tel', t('accountStep.phonePlaceholder'))}

      <div className="space-y-2 pt-1">
        {[
          { id: 'terms',   checked: termsAccepted,   onChange: (e) => { setTermsAccepted(e.target.checked); if (e.target.checked) clearError('termsConditions'); },   label: <>{t('consentLabels.termsPrefix')} <a href={termsHref} target="_blank" rel="noopener noreferrer" className="text-[#445446] underline">{t('consentLabels.termsLink')}</a></>, err: errors.termsConditions },
          { id: 'mkt',     checked: marketing,       onChange: () => setMarketing((v) => !v),       label: t('consentLabels.marketingOptInShort') },
        ].map(({ id, checked, onChange, label, err }) => (
          <div key={id}>
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 accent-[#445446] flex-shrink-0" />
              <span className="text-xs text-gray-600 leading-relaxed">{label}</span>
            </label>
            {err && <p className="text-xs text-red-500 ml-5">{err}</p>}
          </div>
        ))}
      </div>

      {serverError && (
        <p className="text-xs text-red-600">
          {serverError}
          {alreadyRegistered && (
            <>
              {' '}
              <button type="button" onClick={onSwitchToLogin} className="font-semibold underline">{t('accountStep.signIn')}</button>
            </>
          )}
        </p>
      )}
      <button type="submit" disabled={loading}
        className="w-full py-3 bg-[#445446] hover:bg-[#3a4a3b] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60">
        {loading ? t('accountStep.creatingAccountBtn') : t('accountStep.createAccountBtn')}
      </button>
    </form>
  );
};

// ─── Main component ───────────────────────────────────────────────────────────
const BookPage = () => {
  const navigate               = useNavigate();
  const { state: locationState } = useLocation();
  const [searchParams]         = useSearchParams();
  const { t, i18n }            = useTranslation('parentBookings');
  const { user }               = useAuth();
  const lng                    = i18n.language;

  const expertIdParam  = searchParams.get('expertId');
  const serviceIdParam = searchParams.get('serviceId');
  const returnUrlParam = searchParams.get('return_url');
  const slotStartParam = searchParams.get('slotStart');
  const formatParam    = searchParams.get('format');

  const [effectiveReturnUrl, setEffectiveReturnUrl] = useState(
    returnUrlParam || locationState?.restore?.returnUrl || withWebflowLocale(WEBFLOW_DIRECTORY_URL, i18n.language)
  );
  const fromPastBookings = !!locationState?.restore?.fromPastBookings;

  // Service selection screen removed — the parent arrives from Webflow with the
  // service already chosen (serviceId in the URL), so the flow starts on SLOT.
  const [step,            setStep]           = useState(STEPS.SLOT);
  const [error,           setError]          = useState('');

  const [selectedExpert,  setSelectedExpert]  = useState(() => locationState?.restore?.expert || null);
  const [expertDetail,    setExpertDetail]    = useState(() => locationState?.restore?.expert || null);
  const [selectedService, setSelectedService] = useState(() => locationState?.restore?.service || null);
  const [selectedDate,    setSelectedDate]    = useState(todayISO());
  const [selectedSlot,    setSelectedSlot]    = useState(null);
  const [selectedFormat,  setSelectedFormat]  = useState(() => locationState?.restore?.format || 'ONLINE');
  const [monthArgs,       setMonthArgs]       = useState(null);

  // Account step
  const [authTab,              setAuthTab]              = useState('register');
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState(null);
  const [pendingIsExisting, setPendingIsExisting] = useState(false); // true when the account pre-dates this visit (no email was just sent)

  // Details step — billing, health consent, withdrawal. All start unset/unticked
  // on every visit — no prior entry/acceptance is reused (spec §1: every
  // booking collects billing afresh; consent never carries over).
  const [billing,             setBilling]             = useState(EMPTY_BILLING);
  const [fiscalCodeError,     setFiscalCodeError]     = useState('');
  const [healthConsentGiven,  setHealthConsentGiven]  = useState(false);
  const [showDetailsErrors,   setShowDetailsErrors]   = useState(false);
  const [withdrawalAccepted,  setWithdrawalAccepted]  = useState(false);

  // Confirm step
  const [tcAccepted,          setTcAccepted]          = useState(false);

  // Slot lock
  const [lockId,        setLockId]        = useState(null);
  const [lockExpiresAt, setLockExpiresAt] = useState(null);
  const lockIdRef    = useRef(null);
  const continueRef  = useRef(null);
  // Tracks first-time data population from expert query
  const expertInitialized = useRef(false);

  // ── RTK mutations ─────────────────────────────────────────────────────────
  const [lockSlotFn, { isLoading: locking }] = useLockSlotMutation();
  const [releaseLock]                        = useReleaseLockMutation();
  const [createBooking, { isLoading: creating }] = useCreateBookingMutation();

  // ── RTK queries ───────────────────────────────────────────────────────────
  // Expert public profile — skip when restore path or no expertId
  const {
    data: fetchedExpert,
    isLoading: expertLoading,
    isError: expertIsError,
  } = useGetExpertPublicQuery(
    Number(expertIdParam),
    { skip: !expertIdParam || !!locationState?.restore }
  );

  // Available slots — only fetch when on SLOT step
  const {
    data: slots = [],
    isFetching: slotsLoading,
    refetch: refetchSlots,
  } = useGetAvailableSlotsQuery(
    { expertId: selectedExpert?.id, date: selectedDate, serviceId: selectedService?.id },
    { skip: step !== STEPS.SLOT || !selectedExpert || !selectedService }
  );

  // Available dates for calendar month navigation
  const { data: availableDatesRaw, isFetching: loadingDates } = useGetAvailableDatesInMonthQuery(
    monthArgs,
    { skip: !monthArgs }
  );
  const availableDates = useMemo(
    () => (availableDatesRaw ? new Set(availableDatesRaw) : undefined),
    [availableDatesRaw]
  );

  // Live legal document versions/links for the checkout consent block
  const { data: legalVersions } = useGetLegalVersionsQuery();

  // 14-day cooling-off period, measured from now (the moment of booking creation) —
  // mirrors the server-side check in createBooking(). Never applies to events
  // (no withdrawal right; a paid event uses an acknowledgement instead).
  const withdrawalApplicable = !!(
    selectedSlot &&
    selectedService?.cluster !== 'EVENT' &&
    new Date(selectedSlot.start).getTime() - Date.now() <= WITHDRAWAL_WINDOW_MS
  );

  // ── Derive loading/error from query state ─────────────────────────────────
  // Keep the spinner up until the URL's service has resolved against the expert
  // (no service selection screen to fall back on) — unless it failed, in which
  // case the error view below takes over.
  const loading = !locationState?.restore && !!expertIdParam && (
    expertLoading || (!!serviceIdParam && !selectedService && !error)
  );

  // ── Init effects ──────────────────────────────────────────────────────────

  // Handle restore path and missing expertId on mount
  useEffect(() => {
    sessionStorage.removeItem('sage_booking_ctx');
    if (locationState?.restore) {
      const { expert, service, format: fmt } = locationState.restore;
      if (expert && service) {
        if (service.cluster === 'EVENT') {
          // An event has one fixed date/time — coming back from checkout must
          // never land on the time picker. Re-enter at Details with the slot set.
          setSelectedSlot({ start: service.event_starts_at });
          setStep(user ? STEPS.DETAILS : STEPS.ACCOUNT);
        } else {
          setStep(STEPS.SLOT);
        }
      }
      if (fmt) setSelectedFormat(fmt);
      return;
    }
    if (!expertIdParam) {
      setError('No expert specified. Please start from the expert directory.');
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Populate state from fetched expert (runs once on first successful fetch)
  useEffect(() => {
    if (!fetchedExpert || expertInitialized.current) return;
    expertInitialized.current = true;

    setSelectedExpert(fetchedExpert);
    setExpertDetail(fetchedExpert);

    if (!returnUrlParam && fetchedExpert.webflow_slug) {
      setEffectiveReturnUrl(withWebflowLocale(`${WEBFLOW_EXPERT_BASE_URL}/${fetchedExpert.webflow_slug}`, lng));
    }
    // Service selection screen removed — the service must arrive in the URL and
    // resolve against this expert, otherwise there is nothing to book.
    if (!serviceIdParam) {
      setError('No service specified. Please start from the expert’s page.');
      return;
    }
    const svc = (fetchedExpert.services || []).find(
      (s) => String(s.id) === String(serviceIdParam),
    );
    if (!svc) {
      setError('That service is no longer available. Please start from the expert’s page.');
      return;
    }
    setSelectedService(svc);
    // An event's format is fixed by the expert — a ?format= link can't override it.
    const fmt = svc.cluster === 'EVENT' ? (svc.format || formatParam) : (formatParam || svc.format);
    if (fmt) setSelectedFormat(fmt);
    if (svc.cluster === 'EVENT') {
      // An event has one fixed date/time set by the expert — there's nothing
      // to pick, so skip the SLOT step entirely.
      setSelectedSlot({ start: svc.event_starts_at });
      setStep(user ? STEPS.DETAILS : STEPS.ACCOUNT);
    } else if (slotStartParam) {
      setSelectedSlot({ start: slotStartParam });
      // Signed in already (e.g. returning from email verification while
      // logged in) skips Account entirely, straight to Details.
      setStep(user ? STEPS.DETAILS : STEPS.ACCOUNT);
    }
  }, [fetchedExpert]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync error from expert query failure
  useEffect(() => {
    if (expertIsError) setError('Could not load expert. Please try again.');
  }, [expertIsError]);

  // Reset withdrawal/T&C acceptance whenever the selected slot changes — never
  // carry acceptance across a different session date/time.
  useEffect(() => {
    setTcAccepted(false);
    setWithdrawalAccepted(false);
    setShowDetailsErrors(false);
  }, [selectedSlot?.start]);

  // If the service changes, clear the health consent and let it re-evaluate
  // against the new service's recipient (booking flow spec v1.7 §6, back-nav rules).
  useEffect(() => {
    setHealthConsentGiven(false);
    setShowDetailsErrors(false);
  }, [selectedService?.id]);

  // If the language changes while a consent is ticked, clear it and require
  // it again (spec §10) — consent wording is language-specific.
  useEffect(() => {
    setTcAccepted(false);
    setWithdrawalAccepted(false);
    setHealthConsentGiven(false);
  }, [i18n.language]);

  // Default the invoice holder to the account name once known — editable,
  // never re-derived after the parent edits it (spec §5.1: non-Italian
  // branch defaults to account name and is editable).
  useEffect(() => {
    if (user?.name && !billing.invoiceHolder) {
      setBilling((b) => ({ ...b, invoiceHolder: user.name }));
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  // Release lock on unmount
  useEffect(() => {
    return () => {
      if (lockIdRef.current) {
        releaseLock(lockIdRef.current).catch(() => {});
        lockIdRef.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Release any held lock and reset selected slot when date/service changes on SLOT step
  useEffect(() => {
    if (step !== STEPS.SLOT) return;
    setSelectedSlot(null);
    if (lockIdRef.current) {
      releaseLock(lockIdRef.current).catch(() => {});
      lockIdRef.current = null;
      setLockId(null); setLockExpiresAt(null);
    }
  }, [step, selectedDate, selectedService?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lock countdown
  useEffect(() => {
    if (!lockExpiresAt) return;
    const tick = () => {
      const secs = Math.max(0, Math.round((lockExpiresAt.getTime() - Date.now()) / 1000));
      if (secs === 0) {
        lockIdRef.current = null;
        setLockId(null); setLockExpiresAt(null); toast.error(t('slotStep.lockExpired'));
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [lockExpiresAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to top on every step change
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [step]);

  // Unauthenticated: scroll to Continue as soon as a slot is selected
  useEffect(() => {
    if (selectedSlot && !user && continueRef.current) {
      continueRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedSlot]); // eslint-disable-line react-hooks/exhaustive-deps

  // Authenticated: scroll only after the lock confirms the slot is available
  useEffect(() => {
    if (lockId && step === STEPS.SLOT && continueRef.current) {
      continueRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [lockId, step]);

  // ── Callbacks ─────────────────────────────────────────────────────────────

  const fetchAvailableDates = useCallback((year, month) => {
    if (!selectedExpert) return;
    setMonthArgs({ expertId: selectedExpert.id, year, month, serviceId: selectedService?.id });
  }, [selectedExpert, selectedService?.id]);

  // ── Slot lock ─────────────────────────────────────────────────────────────
  // slotArg: pass slot directly from click handler to avoid reading stale state.
  const lockSlot = async (slotArg = null) => {
    const slot = slotArg || selectedSlot;
    if (!slot) return null;
    try {
      const { lockId: id, expiresAt } = await lockSlotFn({
        expertId: selectedExpert.id, slotStart: slot.start, serviceId: selectedService?.id,
      }).unwrap();
      lockIdRef.current = id;
      setLockId(id); setLockExpiresAt(new Date(expiresAt));
      return id;
    } catch (err) {
      if (err?.status === 409) {
        toast.error(err?.data?.error || t('slotStep.slotUnavailable'));
        // An event's date is fixed — there's no other slot to fall back to,
        // so leave it selected (the summary stays informative) and let the
        // parent retry or give up, rather than blanking the booking out.
        if (!isEventBooking) setSelectedSlot(null);
      } else {
        toast.error(t('slotStep.lockError'));
      }
      return null;
    }
  };

  // ── Proceed to payment (lock → createBooking → checkout) ─────────────────
  const detail = expertDetail || selectedExpert;
  const isItalianExpert = detail?.business_info?.address_country === 'it';
  const healthConsentRequired = detail?.is_health_professional === true;
  const healthFlow = selectedService?.cluster === 'FOR_BABY' ? 'B' : 'A';
  const isEventBooking = selectedService?.cluster === 'EVENT';
  // No spots left → booking is disabled (the server also rejects it with 409).
  // The viewer's own unpaid hold doesn't count against them — booking again replaces it.
  const { data: myBookings } = useGetMyBookingsQuery(undefined, { skip: !user || !isEventBooking });
  const hasOwnHold = isEventBooking && !!myBookings?.some(
    (b) => b.service_id === selectedService?.id && b.status === 'PENDING_PAYMENT',
  );
  const eventFull = isEventBooking && typeof selectedService?.spots_left === 'number'
    && selectedService.spots_left + (hasOwnHold ? 1 : 0) <= 0;
  // A free event has nothing to invoice and nothing to withdraw from — the
  // backend skips both entirely for a $0 booking, so the UI does too.
  const isFreeEvent = isEventBooking && Number(selectedService?.price) === 0;
  // Events never have the 14-day withdrawal right (Art. 16(l)); a paid event
  // instead asks the parent to acknowledge that, whatever the event date.
  const withdrawalAckRequired = isEventBooking && !isFreeEvent;
  const withdrawalNeeded = withdrawalApplicable || withdrawalAckRequired;

  const billingValid = isFreeEvent || (billing.invoiceHolder.trim().length > 0 && (
    !isItalianExpert || (
      billing.address.trim() && billing.postcode.trim() && billing.town.trim() && billing.province.trim() &&
      (billing.noFiscalCode || (
        billing.fiscalCode.trim() && isValidItalianFiscalCode(normalizeFiscalCode(billing.fiscalCode))
      ))
    )
  ));
  const detailsValid = billingValid
    && (!healthConsentRequired || healthConsentGiven)
    && (!withdrawalNeeded || withdrawalAccepted);

  const doCheckout = async (existingLockId) => {
    try {
      const lid = existingLockId || (await lockSlot());
      if (!lid) return;

      const result = await createBooking({
        expertId: selectedExpert.id, serviceId: selectedService.id,
        scheduledAt: selectedSlot.start, format: selectedFormat, lockId: lid,
        tcAccepted,
        withdrawalAccepted: withdrawalNeeded ? withdrawalAccepted : undefined,
        language: i18n.language,
        billingInvoiceHolder: isFreeEvent ? undefined : billing.invoiceHolder.trim(),
        billingAddress:   !isFreeEvent && isItalianExpert ? billing.address.trim()   : undefined,
        billingPostcode:  !isFreeEvent && isItalianExpert ? billing.postcode.trim()  : undefined,
        billingTown:      !isFreeEvent && isItalianExpert ? billing.town.trim()      : undefined,
        billingProvince:  !isFreeEvent && isItalianExpert ? billing.province.trim()  : undefined,
        billingCountry:   !isFreeEvent && isItalianExpert ? billing.country          : undefined,
        billingFiscalCode: !isFreeEvent && isItalianExpert ? billing.fiscalCode.trim() : undefined,
        billingNoFiscalCode: !isFreeEvent && isItalianExpert ? billing.noFiscalCode  : undefined,
        healthConsentGiven: healthConsentRequired ? healthConsentGiven : undefined,
      }).unwrap();
      lockIdRef.current = null;
      setLockId(null); setLockExpiresAt(null);

      // Free booking: the backend confirms it synchronously and returns no
      // clientSecret — there's no payment step, so go straight to the same
      // success page Stripe would otherwise redirect to.
      if (!result.clientSecret) {
        navigate(`/booking-confirmed?bookingId=${result.bookingId}`);
        return;
      }

      const sessionLocation = selectedFormat === 'IN_PERSON'
        ? (isEventBooking
            ? formatEventVenue(selectedService)
            : formatPracticeAddress(detail, lng)) || null
        : null;

      navigate('/checkout', {
        state: {
          bookingId: result.bookingId, clientSecret: result.clientSecret,
          expertName: selectedExpert.user?.name, serviceTitle: selectedService.title,
          amount: selectedService.price, currency: result.currency || selectedService.currency || 'EUR',
          scheduledAt: selectedSlot.start, format: selectedFormat, sessionLocation,
          paymentExpiresAt: result.paymentExpiresAt,
          billingCountry: isItalianExpert ? billing.country : undefined,
          restore: { expert: selectedExpert, service: selectedService, format: selectedFormat, returnUrl: effectiveReturnUrl },
        },
      });
    } catch (err) {
      toast.error(err?.data?.error || t('slotStep.bookError'));
    }
  };

  const handleProceed = () => {
    if (eventFull || !tcAccepted || !detailsValid) return;
    doCheckout(lockId || null);
  };

  // ── Loading / error ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-sm text-red-600 mb-4">{error}</p>
        <a href={withWebflowLocale(WEBFLOW_DIRECTORY_URL, lng)} className="text-sm text-[#445446] underline">Browse experts</a>
      </div>
    );
  }

  // ── Step: SLOT ────────────────────────────────────────────────────────────
  if (step === STEPS.SLOT) {
    return (
      <div>
        <button
          onClick={() => fromPastBookings ? navigate('/dashboard/parent/past') : window.location.assign(effectiveReturnUrl)}
          className="flex items-center gap-1 text-sm text-[#5e6d5b] hover:text-[#445446] mb-4 transition-colors font-medium">
          <ChevronLeftIcon className="w-4 h-4" />
          {fromPastBookings ? t('slotStep.backToBookings') : t('serviceStep.back')}
        </button>

        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] p-6">
        <StepIndicator step={STEPS.SLOT} signedIn={!!user} />

        <div className="mb-6">
          <h2 className="text-xl font-semibold text-[#445446]">{t('slotStep.title')}</h2>
          <p className="text-sm text-[#5e6d5b] font-medium mt-1">
            {selectedService?.title} · {formatDuration(selectedService?.duration_minutes)} ·{' '}
            <span className="font-semibold text-[#445446]">{formatPrice(selectedService?.price, selectedService?.currency || 'EUR', lng)}</span>
          </p>
        </div>

        {/* Format selector — only if service supports both */}
        {!selectedService?.format && (
          <div className="mb-5 flex gap-3">
            {BOOKABLE_FORMATS.map((f) => (
              <button key={f} onClick={() => setSelectedFormat(f)}
                className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors ${
                  selectedFormat === f ? 'bg-[#445446] text-white border-[#445446]' : 'bg-[#dfe2d7]/20 text-[#5e6d5b] border-[#c5ceba] hover:border-[#445446] hover:text-[#445446]'
                }`}>
                {t(formatLabelKey('slotStep', f))}
              </button>
            ))}
          </div>
        )}

        {/* Calendar — centered */}
        <div className="mb-6">
          <label className="block text-sm font-medium text-[#1F2933] mb-3 text-center">{t('slotStep.selectDate')}</label>
          <div className="flex justify-center">
            <BookingCalendar
              selectedDate={selectedDate}
              onSelect={setSelectedDate}
              minDateISO={todayISO()}
              maxDateISO={maxDate(expertDetail?.advance_booking_days)}
              availableDates={availableDates}
              loadingDates={loadingDates}
              onMonthChange={fetchAvailableDates}
            />
          </div>
        </div>

        {/* Slots */}
        {slotsLoading ? (
          <div className="flex items-center gap-2 py-4 justify-center">
            <div className="w-5 h-5 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
            <span className="text-sm text-gray-500">{t('slotStep.loadingSlots')}</span>
          </div>
        ) : slots.length === 0 ? (
          <div className="py-6 text-center bg-[#dfe2d7]/20 rounded-xl border border-[#c5ceba]">
            <p className="text-sm font-medium text-gray-500">{t('slotStep.noSlots')}</p>
            <p className="text-xs text-gray-400 mt-1">{t('slotStep.noSlotsHint')}</p>
          </div>
        ) : (
          <>
            <p className="text-xs text-gray-400 mb-2 text-center">{t('slotStep.timezone')}</p>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 mb-6">
              {slots.map((slot) => (
                <button key={slot.start} onClick={() => {
                    setSelectedSlot(slot);
                    if (user) lockSlot(slot); // start 10-min lock immediately if authenticated
                  }}
                  className={`py-2 px-3 rounded-lg border text-sm font-medium transition-all duration-150 ${
                    selectedSlot?.start === slot.start
                      ? 'bg-[#445446] text-white border-[#445446]'
                      : 'bg-white text-[#5e6d5b] border-[#c5ceba] hover:border-[#445446] hover:text-[#445446]'
                  }`}>
                  {formatSlotTime(slot.start, lng)}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="mt-4">
          <CancellationPolicy small />
        </div>

        {/* Continue button — only when slot selected */}
        {selectedSlot && !locking && (
          <button ref={continueRef} onClick={async () => {
              // Authenticated: lock is already active — no re-fetch needed
              if (user && lockId) {
                setStep(STEPS.DETAILS);
                return;
              }
              // Not authenticated: do a quick freshness check before proceeding
              const fresh = await refetchSlots().unwrap().catch(() => null);
              if (fresh !== null) {
                const stillAvailable = (fresh || []).some((s) => s.start === selectedSlot.start);
                if (!stillAvailable) {
                  setSelectedSlot(null);
                  toast.error(t('slotStep.lockConflict'));
                  return;
                }
              }
              setStep(user ? STEPS.DETAILS : STEPS.ACCOUNT);
            }}
            className="w-full mt-4 py-3.5 px-4 bg-[#445446] hover:bg-[#3a4a3b] text-white text-sm font-semibold rounded-xl transition-colors">
            {t('slotStep.continueBtn')} →
          </button>
        )}
        </div>
      </div>
    );
  }

  // ── Step: ACCOUNT (signed-out only) ───────────────────────────────────────
  if (step === STEPS.ACCOUNT) {
    const returnTo =
      `/book?expertId=${expertIdParam || ''}` +
      ((serviceIdParam || selectedService?.id) ? `&serviceId=${serviceIdParam || selectedService?.id}` : '') +
      (selectedSlot?.start ? `&slotStart=${selectedSlot.start}` : '') +
      (selectedFormat ? `&format=${selectedFormat}` : '');

    return (
      <div>
        <button onClick={() => (isEventBooking ? window.location.assign(effectiveReturnUrl) : setStep(STEPS.SLOT))}
          className="flex items-center gap-1 text-sm text-[#5e6d5b] hover:text-[#445446] mb-4 transition-colors font-medium">
          <ChevronLeftIcon className="w-4 h-4" />
          {t('accountStep.back')}
        </button>

        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] overflow-hidden">
          <div className="px-6 pt-6 pb-4 border-b border-[#c5ceba]">
            <StepIndicator step={STEPS.ACCOUNT} signedIn={false} />
            <BookingSummaryStrip detail={detail} service={selectedService} slot={selectedSlot} format={selectedFormat} lng={lng} />
            {isEventBooking && <EventSpotsNotice service={selectedService} t={t} ownHold={hasOwnHold} />}
          </div>

          <div className="p-5">
            {pendingVerificationEmail ? (
              <VerificationPendingPanel
                email={pendingVerificationEmail}
                returnTo={returnTo}
                existingAccount={pendingIsExisting}
                onSwitchToLogin={() => { setPendingVerificationEmail(null); setPendingIsExisting(false); setAuthTab('login'); }}
              />
            ) : authTab === 'login' ? (
              <>
                <p className="text-base font-semibold text-[#1F2933] mb-4">{t('accountStep.signInTitle')}</p>
                <InlineLogin
                  onSuccess={() => setStep(STEPS.DETAILS)}
                  onVerificationNeeded={(e) => { setPendingIsExisting(true); setPendingVerificationEmail(e); }}
                />
                <p className="text-sm text-gray-500 text-center mt-4">
                  {t('accountStep.noAccount')}{' '}
                  <button onClick={() => setAuthTab('register')} className="text-[#445446] font-medium hover:underline">
                    {t('accountStep.createOne')}
                  </button>
                </p>
              </>
            ) : (
              <>
                <p className="text-base font-semibold text-[#1F2933] mb-1">{t('accountStep.heading')}</p>
                <p className="text-sm text-gray-500 mb-4">
                  {t('accountStep.haveAccount')}{' '}
                  <button onClick={() => setAuthTab('login')} className="text-[#445446] font-medium hover:underline">
                    {t('accountStep.signIn')}
                  </button>
                </p>
                <InlineRegister
                  onVerificationSent={(e) => { setPendingIsExisting(false); setPendingVerificationEmail(e); }}
                  onExistingUnverified={(e) => { setPendingIsExisting(true); setPendingVerificationEmail(e); }}
                  onSwitchToLogin={() => setAuthTab('login')}
                  legalVersions={legalVersions}
                  returnTo={returnTo}
                />
              </>
            )}
          </div>

          <div className="px-5 pb-5 space-y-3">
            <p className="text-xs text-gray-400 text-center">{t('accountStep.noChargeYet')}</p>
            <div className="p-3 bg-[#dfe2d7]/30 border border-[#c5ceba] rounded-lg text-xs text-[#5e6d5b] leading-relaxed">
              {t('accountStep.currencyNotice', { currency: selectedService?.currency || 'EUR' })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Step: DETAILS ─────────────────────────────────────────────────────────
  if (step === STEPS.DETAILS) {
    return (
      <div>
        {!(isEventBooking && user) && (
          <button onClick={() => setStep(user ? STEPS.SLOT : STEPS.ACCOUNT)}
            className="flex items-center gap-1 text-sm text-[#5e6d5b] hover:text-[#445446] mb-4 transition-colors font-medium">
            <ChevronLeftIcon className="w-4 h-4" />
            {t('detailsStep.back')}
          </button>
        )}

        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] overflow-hidden">
          <div className="px-6 pt-6 pb-4 border-b border-[#c5ceba]">
            <StepIndicator step={STEPS.DETAILS} signedIn={!!user} />
            <h2 className="text-xl font-semibold text-[#445446] mb-1">{t('detailsStep.title')}</h2>
            <p className="text-sm text-[#5e6d5b] font-medium">{t('detailsStep.subtitle')}</p>
          </div>

          <div className="p-5 border-b border-[#c5ceba]">
            <BookingSummaryStrip detail={detail} service={selectedService} slot={selectedSlot} format={selectedFormat} lng={lng} />
            {isEventBooking && (
              <EventSpotsNotice service={selectedService} t={t} ownHold={hasOwnHold} />
            )}

            {!isFreeEvent && (
              <>
                <p className="text-sm font-semibold text-[#1F2933] mb-1">{t('detailsStep.billingTitle')}</p>
                <p className="text-xs text-gray-500 mb-3">{t('detailsStep.billingSubtitle')}</p>
                <BillingDetailsBlock
                  isItalianExpert={isItalianExpert}
                  billing={billing}
                  setBilling={setBilling}
                  fiscalCodeError={fiscalCodeError}
                  setFiscalCodeError={setFiscalCodeError}
                  showErrors={showDetailsErrors}
                />

                <div className="mt-3 p-3 bg-[#dfe2d7]/30 border border-[#c5ceba] rounded-lg text-xs text-[#5e6d5b] leading-relaxed">
                  {t('detailsStep.invoiceNote')}
                </div>
              </>
            )}
          </div>

          <div className="p-5 space-y-4">
            {healthConsentRequired && (
              <HealthConsentBlock flow={healthFlow} given={healthConsentGiven} setGiven={setHealthConsentGiven} showError={showDetailsErrors} isEvent={isEventBooking} />
            )}

            {withdrawalNeeded && (
              <WithdrawalBlock accepted={withdrawalAccepted} setAccepted={setWithdrawalAccepted} showError={showDetailsErrors} isEvent={isEventBooking} />
            )}

            <button
              onClick={() => detailsValid ? setStep(STEPS.CONFIRM) : setShowDetailsErrors(true)}
              disabled={eventFull}
              className={`w-full py-3.5 px-4 text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                detailsValid ? 'bg-[#445446] hover:bg-[#3a4a3b]' : 'bg-[#445446]/60 hover:bg-[#445446]/70'
              }`}>
              {t('detailsStep.continueBtn')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Step: CONFIRM ─────────────────────────────────────────────────────────
  return (
    <div>
      <button onClick={() => setStep(STEPS.DETAILS)}
        className="flex items-center gap-1 text-sm text-[#5e6d5b] hover:text-[#445446] mb-4 transition-colors font-medium">
        <ChevronLeftIcon className="w-4 h-4" />
        {t('confirmStep.back')}
      </button>

      {/* Single card: step indicator + summary + consent/proceed */}
      <div className="bg-white rounded-2xl border-2 border-[#c5ceba] overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-[#c5ceba]">
          <StepIndicator step={STEPS.CONFIRM} signedIn={!!user} />
          <h2 className="text-xl font-semibold text-[#445446] mb-1">{t('confirmStep.title')}</h2>
          <p className="text-sm text-[#5e6d5b] font-medium">{t('confirmStep.subtitle')}</p>
        </div>

        {/* Booking summary */}
        <div className="p-5 border-b border-[#c5ceba]">
          <div className="flex items-center gap-3 pb-4 mb-4 border-b border-[#c5ceba]">
            {(() => {
              const imgSrc = getProfileImageUrl(detail?.profile_image);
              const initials = detail?.user?.name
                ? detail.user.name.trim().split(/\s+/).map((n) => n[0]).join('').slice(0, 2).toUpperCase()
                : '?';
              return imgSrc ? (
                <img src={imgSrc} alt={detail?.user?.name} className="w-10 h-10 rounded-full object-cover border border-[#c5ceba] flex-shrink-0" />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[#445446] text-white flex items-center justify-center text-sm font-bold flex-shrink-0">{initials}</div>
              );
            })()}
            <div>
              <p className="font-semibold text-[#1F2933] text-sm">{detail?.user?.name}</p>
              <p className="text-xs text-gray-500">{selectedService?.title}</p>
            </div>
          </div>

          <div className="space-y-2 text-sm">
            {[
              ...(isEventBooking ? [
                { label: t('confirmStep.labelEvent'), value: selectedService?.title },
                { label: t('confirmStep.labelType'),  value: t('confirmStep.eventTypeValue') },
              ] : []),
              { label: t('confirmStep.labelFormat'),   value: t(formatLabelKey('confirmStep', selectedFormat)) },
              { label: t('confirmStep.labelWhen'),     value: `${formatSlotDate(selectedSlot?.start, lng)}, ${formatSlotTime(selectedSlot?.start, lng)}` },
              { label: t('confirmStep.labelDuration'), value: formatDuration(selectedService?.duration_minutes, t) },
              ...(isEventBooking ? [
                { label: t('confirmStep.labelOrganizer'), value: detail?.user?.name },
              ] : []),
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-4">
                <span className="text-gray-500">{label}</span>
                <span className="text-[#1F2933] font-medium text-right">{value}</span>
              </div>
            ))}
            {selectedFormat === 'IN_PERSON' && (() => {
              const loc = isEventBooking
                ? formatEventVenue(selectedService)
                : formatPracticeAddress(detail, lng);
              return loc ? (
                <div className="flex justify-between gap-4">
                  <span className="text-gray-500">{t('confirmStep.labelLocation')}</span>
                  <span className="text-[#1F2933] font-medium text-right">{loc}</span>
                </div>
              ) : null;
            })()}
            {!isFreeEvent && (
              <div className="flex justify-between gap-4">
                <span className="text-gray-500">{t('confirmStep.invoiceTo')}</span>
                <span className="text-[#1F2933] font-medium text-right">
                  {billing.invoiceHolder}
                  {isItalianExpert && billing.address ? `, ${[billing.address, billing.postcode, billing.town, billing.province].filter(Boolean).join(', ')}` : ''}
                  {' '}
                  <button type="button" onClick={() => setStep(STEPS.DETAILS)} className="text-[#445446] underline text-xs">
                    {t('confirmStep.edit')}
                  </button>
                </span>
              </div>
            )}
            <div className="flex justify-between gap-4 pt-3 border-t border-[#c5ceba] mt-3">
              <span className="font-semibold text-[#1F2933]">{t('confirmStep.labelTotal')}</span>
              <span className="font-bold text-lg text-[#1F2933]">
                {isFreeEvent ? t('detailsStep.freePrice') : formatPrice(selectedService?.price, selectedService?.currency || 'EUR', lng)}
              </span>
            </div>
          </div>

        </div>

        {/* Healthcare notice — shortened, no "not medical advice" language
            (booking flow spec v1.7 §6: contradicts the health consent just given) */}
        <div className="px-5 pt-4 pb-4">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 leading-relaxed">
            {isEventBooking ? t('confirmStep.eventHealthcareNotice') : t('confirmStep.healthcareNotice')}
          </div>
        </div>

        {/* Event cancellation rule (paid events) — Event Checkout spec, Copy #5 */}
        {withdrawalAckRequired && (
          <div className="px-5 pb-4">
            <div className="p-3 bg-[#f0f2ed] border border-[#c5ceba] rounded-lg text-xs text-[#1F2933] leading-relaxed">
              <p className="font-semibold text-[#445446] uppercase tracking-wide mb-1">{t('confirmStep.eventCancellationTitle')}</p>
              <p><Trans i18nKey="confirmStep.eventCancellationBody" ns="parentBookings" components={[<strong />, <strong />, <strong />]} /></p>
            </div>
          </div>
        )}

        {/* Terms + Cancellation Policy checkbox, privacy line, Proceed */}
        <div className="p-5 pt-0">
          <ConsentBlock
            legalVersions={legalVersions}
            tcAccepted={tcAccepted} setTcAccepted={setTcAccepted}
            isEvent={isEventBooking}
          />
          <button onClick={handleProceed}
            disabled={eventFull || creating || locking || !tcAccepted || !detailsValid}
            className="w-full mt-4 py-3.5 px-4 bg-[#445446] hover:bg-[#3a4a3b] text-white text-sm font-semibold rounded-xl transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
            {creating || locking
              ? t('confirmStep.preparingBtn')
              : isEventBooking
                ? (isFreeEvent
                    ? t('confirmStep.bookSeatBtn')
                    : t('confirmStep.payBtn', { amount: formatPrice(selectedService?.price, selectedService?.currency || 'EUR', lng) }))
                : t('confirmStep.proceedBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default BookPage;
