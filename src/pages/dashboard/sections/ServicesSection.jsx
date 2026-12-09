import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  useListServicesQuery,
  useCreateServiceMutation,
  useUpdateServiceMutation,
  useDeleteServiceMutation,
  useReorderServicesMutation,
  useGetMyProfileQuery,
} from '../../../api/expertApi';
import ConfirmModal from '../../../components/ConfirmModal';
import {
  EditIcon, TrashIcon, PowerIcon, ChevronUpIcon, ChevronDownIcon, CopyIcon,
  NavUsersIcon, XCircleFilledIcon,
} from '../../../assets/icons';
import { useGetEventAttendeesQuery, useCancelEventMutation } from '../../../api/bookingApi';
import CenteredDateInput from '../../../components/CenteredDateInput';
import TimeSelect from '../../../components/calendar/TimeSelect';
import {
  countryKeyFromIso, isHomeVisitCountrySupported,
  getRegions, getSubregions, getSubLevel, formatArea, isValidArea,
} from '../../../data/homeVisitAreas';
import { formatEventVenue } from '../../../utils/formatEventVenue';

const FORMAT_OPTIONS  = [
  { value: 'ONLINE' },
  { value: 'IN_PERSON' },
  { value: 'HOME_VISIT' },
];
// Display labels only — which currency actually applies to an expert is
// locked server-side to their account currency (see profile.currency), not
// chosen here.
const CURRENCY_LABELS = {
  EUR: 'EUR (€)',
  GBP: 'GBP (£)',
  DKK: 'DKK (kr)',
  SEK: 'SEK (kr)',
  NOK: 'NOK (kr)',
  CHF: 'CHF (Fr)',
};
const PRICE_LIMITS = {
  EUR: { min: 5,   max: 2000  },
  GBP: { min: 5,   max: 2000  },
  DKK: { min: 50,  max: 10000 },
  SEK: { min: 50,  max: 20000 },
  NOK: { min: 50,  max: 20000 },
  CHF: { min: 5,   max: 2000  },
};

function formatPrice(price, currency = 'EUR', lng = 'en') {
  return new Intl.NumberFormat(lng === 'it' ? 'it' : 'en', { style: 'currency', currency }).format(Number(price));
}

// An event's date/time is stored and interpreted in the expert's registered
// profile timezone (not the browser's — an expert travelling with their
// laptop set to a different zone must still see and set the event in the
// same timezone parents and emails will see it in). This renders a stored
// UTC instant back into a "YYYY-MM-DDTHH:mm" wall-clock string as it reads
// in `timezone`, for the date/time picker's own controlled value.
// Mirrors the backend's zonedToUTC (service.controller.js / utils/timezone.js)
// — converts a "YYYY-MM-DDTHH:mm" wall-clock string, read in the given IANA
// timezone, into the UTC instant it represents. Used so the frontend's own
// lead-time check agrees with the backend's, even when the browser's own
// timezone differs from the expert's registered one.
function zonedToUTC(year, month, day, hours, minutes, timezone) {
  const guess = new Date(Date.UTC(year, month - 1, day, hours, minutes, 0, 0));
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hour12: false,
  }).formatToParts(guess).forEach(({ type, value }) => { parts[type] = parseInt(value, 10); });
  const zonedHour = parts.hour === 24 ? 0 : (parts.hour || 0);
  const diffMinutes = (hours * 60 + minutes) - (zonedHour * 60 + (parts.minute || 0));
  return new Date(guess.getTime() + diffMinutes * 60 * 1000);
}
function wallClockToUTC(value, timezone) {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  return zonedToUTC(y, mo, d, h, mi, timezone);
}

function toDatetimeLocalValue(value, timezone = 'UTC') {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).forEach(({ type, value: v }) => { parts[type] = v; });
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}`;
}
const CLUSTER_OPTIONS = [
  { value: 'FOR_PARENTS' },
  { value: 'FOR_BABY' },
  { value: 'FOR_FAMILY' },
  { value: 'PACKAGE' },
  { value: 'EVENT' },
];

// Events are always a single scheduled occurrence, delivered online or
// in-person — "home visit" has no meaning for a one-off group gathering.
const EVENT_FORMAT_OPTIONS = FORMAT_OPTIONS.filter((o) => o.value !== 'HOME_VISIT');

const DURATION_OPTIONS = [30, 45, 60, 90, 120];
// Workshops and courses routinely run longer than a 1:1 session — extend
// the options for events rather than capping them at the same 120 min.
const EVENT_DURATION_OPTIONS = [...DURATION_OPTIONS, 180, 240];

// Matches the backend's minimum lead time (service.controller.js) — an event
// must start at least this far in the future, so there's always real time
// for parents to see and book it.
const EVENT_MIN_LEAD_TIME_MS = 24 * 60 * 60 * 1000;

const FORMAT_BADGE_CLS = {
  ONLINE:     'bg-blue-100 text-blue-700',
  IN_PERSON:  'bg-purple-100 text-purple-700',
  HOME_VISIT: 'bg-amber-100 text-amber-700',
};
const CLUSTER_BADGE_CLS = {
  FOR_PARENTS: 'bg-pink-100 text-pink-700',
  FOR_BABY:    'bg-cyan-100 text-cyan-700',
  FOR_FAMILY:  'bg-teal-100 text-teal-700',
  PACKAGE:     'bg-amber-100 text-amber-700',
  GIFT:        'bg-green-100 text-green-700',
  EVENT:       'bg-violet-100 text-violet-700',
};

// "What attendees will learn" on an event: up to 6 heading + description pairs, the first 2
// required. Mirrors utils/eventLearningPoints.js on the backend.
const LEARNING_SLOTS = 6;
const LEARNING_REQUIRED = 2;
const LEARNING_HEADING_MAX = 80;
const LEARNING_DESCRIPTION_MAX = 250;
const blankPoints = () => Array.from({ length: LEARNING_SLOTS }, () => ({ heading: '', description: '' }));
const toFormPoints = (points) => {
  const rows = blankPoints();
  (Array.isArray(points) ? points : []).slice(0, LEARNING_SLOTS).forEach((p, i) => {
    rows[i] = { heading: p?.heading || '', description: p?.description || '' };
  });
  return rows;
};

const EMPTY_FORM = {
  title: '', description: '',
  duration_minutes: '', price: '', currency: 'EUR',
  format: '', cluster: '', home_visit_areas: [],
  event_starts_at: '', capacity: '',
  event_venue_name: '', event_address: '', event_postcode: '', event_city: '',
  video_link: '',
  learning_points: blankPoints(), baby_welcome: false, stroller_access: false,
};

// On/off switch — same look as the notification settings.
const Toggle = ({ checked, onChange, label, hint }) => (
  <div className="flex items-start justify-between gap-4 rounded-lg border border-[#E4E7E4] bg-white px-4 py-3">
    <div>
      <p className="text-sm font-medium text-[#1F2933]">{label}</p>
      {hint && <p className="mt-0.5 text-xs text-gray-400">{hint}</p>}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#445446] focus:ring-offset-2 ${checked ? 'bg-[#445446]' : 'bg-gray-200'}`}
    >
      <span className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform duration-200 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
    </button>
  </div>
);

const Spinner = ({ className = 'w-4 h-4' }) => (
  <div className={`${className} rounded-full border-2 border-current border-t-transparent animate-spin`} />
);

// Merges a pending edit draft's proposed content over a service's live
// values — used so editing a service that already has changes awaiting
// review starts from the current proposal rather than the stale live copy.
function withDraft(svc) {
  const d = svc.draft;
  if (!d) return svc;
  return {
    ...svc,
    title:            d.title            ?? svc.title,
    description:      d.description      ?? svc.description,
    duration_minutes: d.duration_minutes ?? svc.duration_minutes,
    price:            d.price            ?? svc.price,
    format:           d.format           ?? svc.format,
    cluster:          d.cluster          ?? svc.cluster,
    home_visit_areas: d.home_visit_areas?.length ? d.home_visit_areas : svc.home_visit_areas,
    event_starts_at:  d.event_starts_at  ?? svc.event_starts_at,
    capacity:         d.capacity         ?? svc.capacity,
    event_venue_name: d.event_venue_name ?? svc.event_venue_name,
    event_address:    d.event_address    ?? svc.event_address,
    event_postcode:   d.event_postcode   ?? svc.event_postcode,
    event_city:       d.event_city       ?? svc.event_city,
    video_link:       d.video_link       ?? svc.video_link,
    learning_points:  d.learning_points  ?? svc.learning_points,
    baby_welcome:     d.baby_welcome     ?? svc.baby_welcome,
    stroller_access:  d.stroller_access  ?? svc.stroller_access,
  };
}

// ─── Component ────────────────────────────────────────────────────────────────
const ServicesSection = () => {
  const { t, i18n } = useTranslation('expertDashboard');
  const lng = i18n.language;

  const { data: serverServices = [], isLoading: loading, isError: servicesIsError } = useListServicesQuery();
  const { data: profile } = useGetMyProfileQuery();
  const [createService, { isLoading: creating }]    = useCreateServiceMutation();
  const [updateService, { isLoading: updating }]    = useUpdateServiceMutation();
  const [deleteService]    = useDeleteServiceMutation();
  const [reorderServices, { isLoading: reordering }] = useReorderServicesMutation();

  const [localOrder, setLocalOrder] = useState(null); // optimistic reorder override
  const services = localOrder ?? serverServices;

  const sessionFormat = profile?.session_format || null;
  // Currency is anchored to the expert's confirmed Stripe account currency —
  // never a per-service choice. Until Stripe has reported one (right after
  // onboarding, via a webhook), it's null and services can't be added.
  const expertCurrency = profile?.currency || null;
  const currencyConfirmed = !!expertCurrency;
  // Events are set and stored in the expert's own registered timezone (not
  // the browser's) — this is what the date/time field is shown and read
  // against, and what's displayed as the "named local time" in emails.
  const expertTimezone = profile?.timezone || 'UTC';

  // Home-visit coverage areas are picked from a fixed region → province/landsdel/county
  // dataset scoped to the expert's practice-address country. Home visit is only
  // offered where that dataset exists (currently Italy, Denmark, and the UK).
  const practiceCountry   = profile?.address_country || null;
  const homeVisitSupported = isHomeVisitCountrySupported(practiceCountry);
  const countryKey        = countryKeyFromIso(practiceCountry);
  const homeVisitSubLevel = getSubLevel(countryKey); // 'province' | 'landsdel' | 'county' | null
  const regionOptions     = getRegions(countryKey);

  const [showForm, setShowForm]       = useState(false);
  const [editingId, setEditingId]     = useState(null);
  const [form, setForm]               = useState(EMPTY_FORM);
  const [formErrors, setFormErrors]   = useState({});
  // Currency the service was actually saved under, captured when opening
  // edit/duplicate — used to detect and explain a currency mismatch (e.g.
  // after the expert's Stripe account currency changed and this service was
  // unpublished pending reconfirmation).
  const [originalCurrency, setOriginalCurrency] = useState(null);

  const [isDuplicating, setIsDuplicating] = useState(false);
  // Working state for the two-step area picker (not part of `form` — only the
  // committed "Region — Sub" pairs in form.home_visit_areas are).
  const [regionSelect, setRegionSelect]       = useState('');
  const [subregionSelect, setSubregionSelect] = useState('');

  const [deletingId, setDeletingId]     = useState(null);
  const [togglingId, setTogglingId]     = useState(null);
  const [deleteModal, setDeleteModal]   = useState({ open: false, id: null });
  const [attendeesModalId, setAttendeesModalId] = useState(null);
  const [cancelEventModal, setCancelEventModal] = useState({ open: false, id: null });
  const [cancelEventReason, setCancelEventReason] = useState('');
  const [cancelEventMutation, { isLoading: cancellingEvent }] = useCancelEventMutation();

  // "In Review" default: a new expert's first-ever service always starts
  // there, so it's the more useful landing tab.
  const [activeTab, setActiveTab]       = useState('inReview');
  const [savedAsDraft, setSavedAsDraft] = useState(false);

  useEffect(() => {
    if (!savedAsDraft) return;
    const timer = setTimeout(() => setSavedAsDraft(false), 5000);
    return () => clearTimeout(timer);
  }, [savedAsDraft]);

  const formLoading = editingId ? updating : creating;
  const isReordering = reordering;

  // Approved tab: everything currently live/approved (a service here may
  // still carry a pending edit draft — shown as a "Changes pending" chip,
  // not moved out of this list, since it's still the bookable version).
  // In Review tab: services that have never been approved yet (or were
  // rejected), plus a lightweight summary card for each approved service
  // that has a pending edit draft.
  const approvedServices = services.filter((s) => s.review_status === 'APPROVED');
  const needsFirstReview = services.filter((s) => s.review_status === 'PENDING_REVIEW' || s.review_status === 'REJECTED');
  const pendingEditDrafts = services.filter((s) => s.review_status === 'APPROVED' && s.draft?.status === 'PENDING_REVIEW');

  // Derives the locked format value when the expert has a single-mode
  // session_format. Anything other than BOTH locks the dropdown to that mode,
  // so a new mode is covered automatically rather than falling through to null.
  const lockedFormat = sessionFormat && sessionFormat !== 'BOTH' ? sessionFormat : null;

  // ── Helpers ───────────────────────────────────────────────────────────────
  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((f) => {
      const next = { ...f, [name]: value };
      // Home visit has no meaning for an event — if the expert picked it
      // before switching category to Event, the format dropdown's options
      // narrow to Online/In-person, so the stale HOME_VISIT value (and its
      // areas) must be cleared or the home-visit-areas block keeps showing.
      if (name === 'cluster' && value === 'EVENT' && f.format === 'HOME_VISIT') {
        next.format = '';
        next.home_visit_areas = [];
      }
      // Events ignore the profile's delivery-mode lock (the expert picks
      // Online or In-person per event); every other category stays locked to
      // the profile mode, so switching away from Event snaps the format back.
      if (name === 'cluster' && value !== 'EVENT' && f.cluster === 'EVENT' && lockedFormat) {
        next.format = lockedFormat;
        next.home_visit_areas = lockedFormat === 'HOME_VISIT' ? f.home_visit_areas : [];
      }
      // A duration only valid for events (180/240 min) has no home in the
      // normal duration list — clear it so a stale value isn't silently
      // carried into a non-event service.
      if (name === 'cluster' && value !== 'EVENT' && !DURATION_OPTIONS.includes(parseInt(f.duration_minutes))) {
        next.duration_minutes = '';
      }
      return next;
    });
    setFormErrors((fe) => ({ ...fe, [name]: '' }));
  };

  const setLearningPoint = (index, field, value) => {
    setForm((f) => ({
      ...f,
      learning_points: f.learning_points.map((p, i) => (i === index ? { ...p, [field]: value } : p)),
    }));
    setFormErrors((fe) => ({ ...fe, learning_points: '' }));
  };

  // Rows shown: the 2 required ones, plus any the expert added or that already
  // hold content (never hide a filled row).
  const lastFilledLearning = form.learning_points.reduce((acc, p, i) => ((p.heading || p.description) ? i : acc), -1);
  const visibleLearning = Math.min(LEARNING_SLOTS, Math.max(LEARNING_REQUIRED, form.learning_visible ?? 0, lastFilledLearning + 1));
  const removeLastLearningPoint = (index) => {
    setForm((f) => ({
      ...f,
      learning_visible: index,
      learning_points: f.learning_points.map((p, i) => (i === index ? { heading: '', description: '' } : p)),
    }));
  };

  const subregionOptions = getSubregions(countryKey, regionSelect);

  const addAreaPair = () => {
    if (!regionSelect || !subregionSelect) return;
    const value = formatArea(regionSelect, subregionSelect);
    setForm((f) => (
      f.home_visit_areas.includes(value)
        ? f
        : { ...f, home_visit_areas: [...f.home_visit_areas, value] }
    ));
    setSubregionSelect('');
    setFormErrors((fe) => ({ ...fe, home_visit_areas: '' }));
  };

  const removeArea = (area) => {
    setForm((f) => ({ ...f, home_visit_areas: f.home_visit_areas.filter((a) => a !== area) }));
  };

  const isEventForm = form.cluster === 'EVENT';
  // The profile's delivery mode locks Format for 1:1 services only — events pick
  // Online / In-person per event.
  const formatLocked = !!lockedFormat && !isEventForm;
  // Lower bound for the event date picker. With a 24h minimum lead time,
  // "today" can never actually satisfy validate() — a calendar day only
  // holds 24 hours total, and some of today has already elapsed — so the
  // earliest pickable day is tomorrow, not today.
  const minEventDate = new Date(Date.now() + EVENT_MIN_LEAD_TIME_MS);
  minEventDate.setHours(0, 0, 0, 0);
  const minEventDateStr = toDatetimeLocalValue(new Date(Date.now() + EVENT_MIN_LEAD_TIME_MS), expertTimezone).split('T')[0];

  const validate = () => {
    const errs = {};
    if (!form.title.trim())
      errs.title = t('services.validation.titleRequired');
    if (!form.description.trim())
      errs.description = t('services.validation.descriptionRequired');
    if (!(isEventForm ? EVENT_DURATION_OPTIONS : DURATION_OPTIONS).includes(parseInt(form.duration_minutes)))
      errs.duration_minutes = t('services.validation.durationRequired');
    const price  = parseFloat(form.price);
    const limits = PRICE_LIMITS[form.currency] || PRICE_LIMITS.EUR;
    const minPrice = isEventForm ? 0 : limits.min;
    if (!form.currency)
      errs.currency = t('services.validation.currencyRequired');
    if (form.price === '' || isNaN(price) || price < minPrice)
      errs.price = isEventForm
        ? t('services.validation.priceMinEvent')
        : t('services.validation.priceMin', { min: formatPrice(limits.min, form.currency || 'EUR', lng) });
    else if (price > limits.max)
      errs.price = t('services.validation.priceMax', { max: formatPrice(limits.max, form.currency || 'EUR', lng) });
    if (!form.format)
      errs.format = t('services.validation.formatRequired');
    if (form.format === 'HOME_VISIT') {
      if (!homeVisitSupported)
        errs.format = t('services.validation.homeVisitCountryUnsupported');
      else if (form.home_visit_areas.length === 0)
        errs.home_visit_areas = t('services.validation.homeVisitAreasRequired');
    }
    if (!form.cluster)
      errs.cluster = t('services.validation.categoryRequired');
    if (isEventForm) {
      if (form.format === 'HOME_VISIT')
        errs.format = t('services.validation.eventFormatInvalid');
      const eventDateUTC = form.event_starts_at ? wallClockToUTC(form.event_starts_at, expertTimezone) : null;
      if (!eventDateUTC || isNaN(eventDateUTC.getTime()))
        errs.event_starts_at = t('services.validation.eventDateRequired');
      else if (eventDateUTC.getTime() < Date.now() + EVENT_MIN_LEAD_TIME_MS)
        errs.event_starts_at = t('services.validation.eventDateFuture');
      const capacity = parseInt(form.capacity);
      if (isNaN(capacity) || capacity < 1 || capacity > 1000)
        errs.capacity = t('services.validation.capacityRequired');
      if (form.format === 'IN_PERSON') {
        if (!form.event_venue_name.trim())
          errs.event_venue_name = t('services.validation.eventVenueNameRequired');
        if (!form.event_address.trim())
          errs.event_address = t('services.validation.eventAddressRequired');
        if (!form.event_postcode.trim())
          errs.event_postcode = t('services.validation.eventPostcodeRequired');
        if (!form.event_city.trim())
          errs.event_city = t('services.validation.eventCityRequired');
      }
      if (form.format === 'ONLINE' && form.video_link.trim() && !/^https?:\/\/.+/i.test(form.video_link.trim()))
        errs.video_link = t('services.validation.videoLinkInvalid');
      // Points 1–2 are required; 3–6 are optional but must be complete if started.
      const pointErrs = {};
      form.learning_points.forEach((p, i) => {
        const h = p.heading.trim(), d = p.description.trim();
        if (i < LEARNING_REQUIRED ? (!h || !d) : ((h || d) && !(h && d)))
          pointErrs[i] = true;
      });
      if (Object.keys(pointErrs).length > 0) {
        errs.learning_points = form.learning_points.slice(0, LEARNING_REQUIRED).some((p) => !p.heading.trim() && !p.description.trim())
          ? t('services.validation.learningPointsRequired')
          : t('services.validation.learningPointIncomplete');
        errs.learning_point_rows = pointErrs;
      }
    }
    return errs;
  };

  const openAdd = () => {
    if (!currencyConfirmed) return;
    setEditingId(null);
    setIsDuplicating(false);
    setOriginalCurrency(null);
    setForm({ ...EMPTY_FORM, currency: expertCurrency, format: lockedFormat || '' });
    setFormErrors({});
    setRegionSelect('');
    setSubregionSelect('');
    setShowForm(true);
  };

  const openDuplicate = (svc) => {
    if (!currencyConfirmed) return;
    setEditingId(null);
    setIsDuplicating(true);
    setOriginalCurrency(svc.currency || null);
    setForm({
      title:            svc.title,
      description:      svc.description  || '',
      duration_minutes: String(svc.duration_minutes),
      price:            String(svc.price),
      // Always the confirmed account currency, not whatever the source
      // service was saved under — if they differ, the price below needs a
      // deliberate review rather than being silently carried over.
      currency:         expertCurrency,
      format:           (lockedFormat && svc.cluster !== 'EVENT') ? lockedFormat : (svc.format || ''),
      cluster:          svc.cluster      || '',
      home_visit_areas: svc.home_visit_areas || [],
      // An event is one-time — duplicating carries over everything except the
      // date, which the expert sets fresh for the new occurrence.
      event_starts_at:  '',
      capacity:         svc.capacity != null ? String(svc.capacity) : '',
      event_venue_name: svc.event_venue_name || '',
      event_address:    svc.event_address || '',
      event_postcode:   svc.event_postcode || '',
      event_city:       svc.event_city || '',
      video_link:       svc.video_link || '',
      learning_points:  toFormPoints(svc.learning_points),
      baby_welcome:     !!svc.baby_welcome,
      stroller_access:  !!svc.stroller_access,
    });
    setFormErrors({});
    setRegionSelect('');
    setSubregionSelect('');
    setShowForm(true);
  };

  const openEdit = (svc) => {
    if (!currencyConfirmed) return;
    // If this service already has a pending edit awaiting review, start from
    // that proposal rather than the (stale, from the expert's point of view)
    // live values.
    const effective = withDraft(svc);
    setEditingId(svc.id);
    setOriginalCurrency(svc.currency || null);
    setForm({
      title:            effective.title,
      description:      effective.description  || '',
      duration_minutes: String(effective.duration_minutes),
      price:            String(effective.price),
      currency:         expertCurrency,
      format:           (lockedFormat && effective.cluster !== 'EVENT') ? lockedFormat : (effective.format || ''),
      cluster:          effective.cluster      || '',
      home_visit_areas: effective.home_visit_areas || [],
      event_starts_at:  toDatetimeLocalValue(effective.event_starts_at, expertTimezone),
      capacity:         effective.capacity != null ? String(effective.capacity) : '',
      event_venue_name: effective.event_venue_name || '',
      event_address:    effective.event_address || '',
      event_postcode:   effective.event_postcode || '',
      event_city:       effective.event_city || '',
      video_link:       effective.video_link || '',
      learning_points:  toFormPoints(effective.learning_points),
      baby_welcome:     !!effective.baby_welcome,
      stroller_access:  !!effective.stroller_access,
    });
    setFormErrors({});
    setRegionSelect('');
    setSubregionSelect('');
    setShowForm(true);
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingId(null);
    setIsDuplicating(false);
    setOriginalCurrency(null);
    setForm(EMPTY_FORM);
    setFormErrors({});
    setRegionSelect('');
    setSubregionSelect('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length > 0) { setFormErrors(errs); return; }
    try {
      const payload = {
        title:            form.title.trim(),
        description:      form.description.trim() || null,
        duration_minutes: parseInt(form.duration_minutes),
        price:            parseFloat(form.price),
        currency:         form.currency,
        format:           form.format  || null,
        cluster:          form.cluster || null,
        home_visit_areas: form.format === 'HOME_VISIT' ? form.home_visit_areas : [],
        ...(isEventForm && {
          // Sent as a plain wall-clock string ("YYYY-MM-DDTHH:mm"), no
          // timezone conversion here — the backend interprets it against the
          // expert's registered timezone (see services.form.eventTimezoneHint).
          event_starts_at: form.event_starts_at || null,
          capacity:        parseInt(form.capacity),
          event_venue_name: form.format === 'IN_PERSON' ? form.event_venue_name.trim() : null,
          event_address:   form.format === 'IN_PERSON' ? form.event_address.trim() : null,
          event_postcode:  form.format === 'IN_PERSON' ? form.event_postcode.trim() : null,
          event_city:      form.format === 'IN_PERSON' ? form.event_city.trim() : null,
          video_link:      form.format === 'ONLINE' ? (form.video_link.trim() || null) : null,
          learning_points: form.learning_points
            .map((p) => ({ heading: p.heading.trim(), description: p.description.trim() }))
            .filter((p) => p.heading || p.description),
          baby_welcome:    form.baby_welcome,
          stroller_access: form.format === 'IN_PERSON' && form.stroller_access,
        }),
      };
      const result = editingId
        ? await updateService({ id: editingId, ...payload }).unwrap()
        : await createService(payload).unwrap();
      cancelForm();
      if (result?.pending) {
        setSavedAsDraft(true);
      } else {
        toast.success(t('services.form.saveSuccess'));
      }
    } catch (err) {
      toast.error(err?.data?.error || t('services.errors.saveFailed'));
    }
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    try {
      await deleteService(id).unwrap();
    } catch {
      toast.error(t('services.errors.deleteFailed'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleCancelEvent = async (id, reason) => {
    try {
      await cancelEventMutation({ serviceId: id, reason }).unwrap();
      toast.success(t('services.card.cancelEventSuccess'));
    } catch (err) {
      toast.error(err?.data?.error || t('services.errors.cancelEventFailed'));
    }
  };

  const handleReorder = async (index, direction) => {
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= services.length) return;
    const reordered = [...services];
    [reordered[index], reordered[swapIndex]] = [reordered[swapIndex], reordered[index]];
    setLocalOrder(reordered);
    try {
      await reorderServices(reordered.map((s) => s.id)).unwrap();
      setLocalOrder(null);
    } catch {
      toast.error(t('services.errors.reorderFailed'));
      setLocalOrder(null); // revert to server order
    }
  };

  const handleToggle = async (svc) => {
    if (svc.review_status !== 'APPROVED') return;
    setTogglingId(svc.id);
    try {
      await updateService({ id: svc.id, is_active: !svc.is_active }).unwrap();
    } catch (err) {
      toast.error(err?.data?.error || t('services.errors.updateFailed'));
    } finally {
      setTogglingId(null);
    }
  };

  const inputClass = (hasErr) =>
    `w-full px-4 py-3 rounded-lg border text-sm text-[#1F2933] placeholder-gray-400 bg-white transition focus:outline-none focus:ring-2 focus:ring-[#445446]/30 focus:border-[#445446] ${
      hasErr ? 'border-red-400' : 'border-[#E4E7E4]'
    }`;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between mb-6">
        <div>
          <h2 className="text-xl font-semibold text-[#445446]">{t('services.heading')}</h2>
          <p className="text-sm text-[#5e6d5b] font-medium mt-1">{t('services.subheading')}</p>
        </div>
        {!showForm && (
          <button
            onClick={openAdd}
            disabled={!currencyConfirmed}
            title={!currencyConfirmed ? t('services.currencyUnconfirmed.title') : undefined}
            className="self-start flex items-center gap-1.5 bg-[#445446] hover:bg-[#3F4E41] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-[#445446] text-white font-medium py-2 px-4 rounded-lg transition-colors duration-200 text-sm flex-shrink-0 sm:ml-4"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            {t('services.addServiceBtn')}
          </button>
        )}
      </div>

      {servicesIsError && (
        <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
          {t('services.errors.loadFailed')}
        </div>
      )}

      {!currencyConfirmed && (
        <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-700">
          {t('services.currencyUnconfirmed.body')}
        </div>
      )}

      {savedAsDraft && (
        <div className="mb-4 px-4 py-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
          <svg className="w-4 h-4 text-amber-500 flex-shrink-0 mt-px" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
          </svg>
          <div className="flex-1">
            <p className="text-sm font-medium text-amber-800">{t('services.savedAsDraft.title')}</p>
            <p className="text-xs text-amber-600 mt-0.5">{t('services.savedAsDraft.body')}</p>
          </div>
          <button type="button" onClick={() => setSavedAsDraft(false)} className="p-0.5 text-amber-400 hover:text-amber-600 transition-colors flex-shrink-0">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>
      )}

      {/* Review-status tabs */}
      <div className="flex items-center gap-2 mb-4">
        {[
          { key: 'inReview', label: t('services.tabs.inReview'), count: needsFirstReview.length + pendingEditDrafts.length },
          { key: 'approved', label: t('services.tabs.approved'), count: approvedServices.length },
        ].map(({ key, label, count }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={`px-3.5 py-1.5 rounded-full text-sm font-medium transition-colors ${
              activeTab === key
                ? 'bg-[#445446] text-white'
                : 'bg-[#dfe2d7]/50 text-[#5e6d5b] hover:bg-[#dfe2d7]'
            }`}
          >
            {label}{count > 0 ? ` (${count})` : ''}
          </button>
        ))}
      </div>
      {activeTab === 'inReview' && (
        <p className="text-xs text-gray-400 mb-4 -mt-2">{t('services.tabs.inReviewHint')}</p>
      )}

      {/* Add / Edit form */}
      {showForm && (
        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] p-4 sm:p-6 mb-5">
          <h3 className="text-base font-semibold text-[#1F2933] mb-5">
            {editingId
              ? (services.find((s) => s.id === editingId)?.draft?.status === 'PENDING_REVIEW' ? t('services.form.editProposalTitle') : t('services.form.editTitle'))
              : isDuplicating ? t('services.form.duplicateTitle') : t('services.form.addTitle')}
          </h3>
          {originalCurrency && originalCurrency !== form.currency && (
            <div className="mb-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-700">
              {t('services.currencyMismatch.body', { from: originalCurrency, to: form.currency })}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {/* Title */}
            <div>
              <label className="block text-sm font-medium text-[#1F2933] mb-1.5">{t('services.form.titleLabel')}</label>
              <input type="text" name="title" value={form.title} onChange={handleChange}
                placeholder={t(isEventForm ? 'services.form.eventTitlePlaceholder' : 'services.form.titlePlaceholder')} maxLength={80}
                className={inputClass(!!formErrors.title)} />
              <div className="flex items-center justify-between mt-1.5">
                {formErrors.title
                  ? <p className="text-xs text-red-500">{formErrors.title}</p>
                  : <span />}
                <p className={`text-xs tabular-nums ${
                  form.title.length >= 75 ? 'text-red-500' :
                  form.title.length >= 60 ? 'text-amber-500' :
                  'text-gray-400'
                }`}>
                  {form.title.length}/80
                </p>
              </div>
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-[#1F2933] mb-1.5">{t('services.form.descriptionLabel')}</label>
              <textarea name="description" value={form.description} onChange={handleChange} rows={2}
                placeholder={t('services.form.descriptionPlaceholder')}
                maxLength={700}
                className={`${inputClass(!!formErrors.description)} resize-none`} />
              {formErrors.description && <p className="mt-1.5 text-xs text-red-500">{formErrors.description}</p>}
              <div className="flex justify-end mt-1.5">
                <p className={`text-xs tabular-nums ${
                  form.description.length >= 680 ? 'text-red-500' :
                  form.description.length >= 560 ? 'text-amber-500' :
                  'text-gray-400'
                }`}>
                  {form.description.length}/700
                </p>
              </div>
            </div>

            {/* Format + Cluster */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                  {t('services.form.categoryLabel')} <span className="text-red-400">*</span>
                </label>
                <select name="cluster" value={form.cluster} onChange={handleChange} className={inputClass(!!formErrors.cluster)}>
                  <option value="" disabled>{t('services.form.categorySelect')}</option>
                  {CLUSTER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {t('services.clusters.' + o.value)}
                    </option>
                  ))}
                </select>
                {formErrors.cluster && <p className="mt-1.5 text-xs text-red-500">{formErrors.cluster}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                  {t('services.form.formatLabel')} <span className="text-red-400">*</span>
                </label>
                <select
                  name="format"
                  value={form.format}
                  onChange={handleChange}
                  disabled={formatLocked}
                  className={`${inputClass(!!formErrors.format)} ${formatLocked ? 'opacity-60 cursor-not-allowed bg-gray-50' : ''}`}
                >
                  <option value="" disabled>{t('services.form.formatSelect')}</option>
                  {(isEventForm ? EVENT_FORMAT_OPTIONS : FORMAT_OPTIONS).map((o) => (
                    <option
                      key={o.value}
                      value={o.value}
                      disabled={o.value === 'HOME_VISIT' && !homeVisitSupported}
                    >
                      {t('services.formats.' + o.value)}
                    </option>
                  ))}
                </select>
                {formatLocked ? (
                  <p className="mt-1 text-xs text-gray-400">
                    {t('services.form.lockedFormatHint')}
                  </p>
                ) : !homeVisitSupported && (
                  <p className="mt-1 text-xs text-gray-400">
                    {practiceCountry
                      ? t('services.form.homeVisitCountryHint')
                      : t('services.form.homeVisitCountryMissingHint')}
                  </p>
                )}
                {formErrors.format && <p className="mt-1.5 text-xs text-red-500">{formErrors.format}</p>}
              </div>
            </div>

            {/* Event details — one-time date/time, spots, and (for in-person) a venue */}
            {isEventForm && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                    {t('services.form.eventDateLabel')} <span className="text-red-400">*</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2 max-w-sm">
                    <CenteredDateInput
                      value={form.event_starts_at ? form.event_starts_at.split('T')[0] : ''}
                      onChange={(e) => {
                        const timePart = form.event_starts_at ? form.event_starts_at.split('T')[1] : '00:00';
                        handleChange({ target: { name: 'event_starts_at', value: `${e.target.value}T${timePart}` } });
                      }}
                      min={minEventDate}
                      className={inputClass(!!formErrors.event_starts_at)}
                    />
                    <TimeSelect
                      value={form.event_starts_at ? form.event_starts_at.split('T')[1] : ''}
                      onChange={(val) => {
                        const datePart = form.event_starts_at ? form.event_starts_at.split('T')[0] : minEventDateStr;
                        handleChange({ target: { name: 'event_starts_at', value: `${datePart}T${val}` } });
                      }}
                      hasError={!!formErrors.event_starts_at}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-gray-400">
                    {t('services.form.eventTimezoneHint', { timezone: expertTimezone })}
                  </p>
                  {formErrors.event_starts_at && <p className="mt-1.5 text-xs text-red-500">{formErrors.event_starts_at}</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                    {t('services.form.capacityLabel')} <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="number"
                    name="capacity"
                    value={form.capacity}
                    onChange={handleChange}
                    min="1"
                    max="1000"
                    step="1"
                    placeholder={t('services.form.capacityPlaceholder')}
                    className={inputClass(!!formErrors.capacity)}
                  />
                  {formErrors.capacity && <p className="mt-1.5 text-xs text-red-500">{formErrors.capacity}</p>}
                </div>
                {form.format === 'IN_PERSON' && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                        {t('services.form.eventVenueNameLabel')} <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="event_venue_name"
                        value={form.event_venue_name}
                        onChange={handleChange}
                        placeholder={t('services.form.eventVenueNamePlaceholder')}
                        className={inputClass(!!formErrors.event_venue_name)}
                      />
                      {formErrors.event_venue_name && <p className="mt-1.5 text-xs text-red-500">{formErrors.event_venue_name}</p>}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                        {t('services.form.eventAddressLabel')} <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="event_address"
                        value={form.event_address}
                        onChange={handleChange}
                        placeholder={t('services.form.eventAddressPlaceholder')}
                        className={inputClass(!!formErrors.event_address)}
                      />
                      {formErrors.event_address && <p className="mt-1.5 text-xs text-red-500">{formErrors.event_address}</p>}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                        {t('services.form.eventPostcodeLabel')} <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="event_postcode"
                        value={form.event_postcode}
                        onChange={handleChange}
                        placeholder={t('services.form.eventPostcodePlaceholder')}
                        className={inputClass(!!formErrors.event_postcode)}
                      />
                      {formErrors.event_postcode && <p className="mt-1.5 text-xs text-red-500">{formErrors.event_postcode}</p>}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                        {t('services.form.eventCityLabel')} <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="text"
                        name="event_city"
                        value={form.event_city}
                        onChange={handleChange}
                        placeholder={t('services.form.eventCityPlaceholder')}
                        className={inputClass(!!formErrors.event_city)}
                      />
                      {formErrors.event_city && <p className="mt-1.5 text-xs text-red-500">{formErrors.event_city}</p>}
                    </div>
                  </>
                )}
                {form.format === 'ONLINE' && (
                  <div className="sm:col-span-2">
                    <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                      {t('services.form.videoLinkLabel')}
                    </label>
                    <input
                      type="text"
                      name="video_link"
                      value={form.video_link}
                      onChange={handleChange}
                      placeholder={t('services.form.videoLinkPlaceholder')}
                      className={inputClass(!!formErrors.video_link)}
                    />
                    <p className="mt-1.5 text-xs text-gray-400">{t('services.form.videoLinkHint')}</p>
                    {formErrors.video_link && <p className="mt-1.5 text-xs text-red-500">{formErrors.video_link}</p>}
                  </div>
                )}
                <p className="sm:col-span-2 text-xs text-gray-400">{t('services.form.eventHint')}</p>
              </div>
            )}

            {/* What attendees will learn (2–6 points) + family-friendly switches — events only */}
            {isEventForm && (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium text-[#1F2933]">
                    {t('services.form.learningTitle')} <span className="text-red-400">*</span>
                  </p>
                  <p className="mt-0.5 text-xs text-gray-400">{t('services.form.learningHint')}</p>
                </div>
                <div className="space-y-3">
                  {form.learning_points.slice(0, visibleLearning).map((p, i) => {
                    const rowErr = !!formErrors.learning_point_rows?.[i];
                    return (
                      <div key={i} className="rounded-lg border border-[#E4E7E4] bg-[#F5F7F5]/60 p-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-[#445446]">
                          {t('services.form.learningPointLabel', { n: i + 1 })}
                          {i >= LEARNING_REQUIRED && (
                            <span className="ml-1.5 font-normal normal-case tracking-normal text-gray-400">({t('services.form.learningOptional')})</span>
                          )}
                          {i >= LEARNING_REQUIRED && i === visibleLearning - 1 && (
                            <button
                              type="button"
                              onClick={() => removeLastLearningPoint(i)}
                              className="float-right text-xs font-semibold normal-case tracking-normal text-[#445446] hover:underline"
                            >
                              {t('services.form.learningRemove')}
                            </button>
                          )}
                        </p>
                        <input
                          type="text"
                          value={p.heading}
                          onChange={(e) => setLearningPoint(i, 'heading', e.target.value)}
                          maxLength={LEARNING_HEADING_MAX}
                          aria-label={`${t('services.form.learningPointLabel', { n: i + 1 })} – ${t('services.form.learningHeadingLabel')}`}
                          placeholder={t('services.form.learningHeadingPlaceholder')}
                          className={inputClass(rowErr && !p.heading.trim())}
                        />
                        <textarea
                          value={p.description}
                          onChange={(e) => setLearningPoint(i, 'description', e.target.value)}
                          maxLength={LEARNING_DESCRIPTION_MAX}
                          rows={2}
                          aria-label={`${t('services.form.learningPointLabel', { n: i + 1 })} – ${t('services.form.learningDescriptionLabel')}`}
                          placeholder={t('services.form.learningDescriptionPlaceholder')}
                          className={`${inputClass(rowErr && !p.description.trim())} resize-none`}
                        />
                        <p className="text-right text-xs text-gray-400">{p.description.length}/{LEARNING_DESCRIPTION_MAX}</p>
                      </div>
                    );
                  })}
                </div>
                {visibleLearning < LEARNING_SLOTS && (
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, learning_visible: visibleLearning + 1 }))}
                    className="text-sm font-medium text-[#445446] hover:underline"
                  >
                    + {t('services.form.learningAddMore')}
                  </button>
                )}
                {formErrors.learning_points && <p className="text-xs text-red-500">{formErrors.learning_points}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Toggle
                    checked={form.baby_welcome}
                    onChange={(v) => setForm((f) => ({ ...f, baby_welcome: v }))}
                    label={t('services.form.babyWelcomeLabel')}
                    hint={t('services.form.babyWelcomeHint')}
                  />
                  {form.format === 'IN_PERSON' && <Toggle
                    checked={form.stroller_access}
                    onChange={(v) => setForm((f) => ({ ...f, stroller_access: v }))}
                    label={t('services.form.strollerAccessLabel')}
                    hint={t('services.form.strollerAccessHint')}
                  />}
                </div>
              </div>
            )}

            {/* Home visit coverage — region → province/landsdel pairs, required once format is HOME_VISIT */}
            {form.format === 'HOME_VISIT' && (
              <div>
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">
                  {t('services.form.homeVisitAreasLabel')} <span className="text-red-400">*</span>
                </label>

                {!homeVisitSupported ? (
                  <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
                    {t('services.form.homeVisitCountryUnsupported')}
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
                      <select
                        value={regionSelect}
                        onChange={(e) => { setRegionSelect(e.target.value); setSubregionSelect(''); }}
                        className={inputClass(!!formErrors.home_visit_areas)}
                      >
                        <option value="">{t('services.form.homeVisitRegionSelect')}</option>
                        {regionOptions.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>

                      <select
                        value={subregionSelect}
                        onChange={(e) => setSubregionSelect(e.target.value)}
                        disabled={!regionSelect}
                        className={`${inputClass(!!formErrors.home_visit_areas)} ${!regionSelect ? 'opacity-60 cursor-not-allowed bg-gray-50' : ''}`}
                      >
                        <option value="">
                          {homeVisitSubLevel === 'landsdel'
                            ? t('services.form.homeVisitLandsdelSelect')
                            : homeVisitSubLevel === 'county'
                            ? t('services.form.homeVisitCountySelect')
                            : t('services.form.homeVisitProvinceSelect')}
                        </option>
                        {subregionOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>

                      <button
                        type="button"
                        onClick={addAreaPair}
                        disabled={!regionSelect || !subregionSelect}
                        className="flex-shrink-0 px-4 py-2 text-sm font-medium text-[#445446] border border-[#c5ceba] rounded-lg hover:bg-[#445446]/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {t('services.form.homeVisitAreasAddBtn')}
                      </button>
                    </div>

                    {form.home_visit_areas.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {form.home_visit_areas.map((area) => {
                          const invalid = !isValidArea(countryKey, area);
                          return (
                            <span
                              key={area}
                              title={invalid ? t('services.form.homeVisitAreaInvalid') : undefined}
                              className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                                invalid ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                              }`}
                            >
                              {area}
                              <button type="button" onClick={() => removeArea(area)} className={invalid ? 'hover:text-red-900' : 'hover:text-amber-900'} aria-label={`Remove ${area}`}>
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <p className="mt-1.5 text-xs text-gray-400">{t('services.form.homeVisitAreasHint')}</p>
                  </>
                )}
                {formErrors.home_visit_areas && <p className="mt-1.5 text-xs text-red-500">{formErrors.home_visit_areas}</p>}
              </div>
            )}

            {/* Duration + Currency + Price */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">{t('services.form.durationLabel')}</label>
                <select name="duration_minutes" value={form.duration_minutes} onChange={handleChange}
                  className={inputClass(!!formErrors.duration_minutes)}>
                  <option value="">{t('services.form.durationSelect')}</option>
                  {(isEventForm ? EVENT_DURATION_OPTIONS : DURATION_OPTIONS).map(d => (
                    <option key={d} value={String(d)}>{d} min</option>
                  ))}
                </select>
                {formErrors.duration_minutes && <p className="mt-1.5 text-xs text-red-500">{formErrors.duration_minutes}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">{t('services.form.currencyLabel')}</label>
                <div className="w-full px-4 py-3 rounded-lg border border-[#E4E7E4] bg-gray-50 text-sm text-[#1F2933]">
                  {CURRENCY_LABELS[form.currency] || form.currency}
                </div>
                <p className="mt-1 text-xs text-gray-400">
                  {t('services.form.lockedCurrencyHint')}
                </p>
                {formErrors.currency && <p className="mt-1.5 text-xs text-red-500">{formErrors.currency}</p>}
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-sm font-medium text-[#1F2933] mb-1.5">{t('services.form.priceLabel')}</label>
                <input type="number" name="price" value={form.price} onChange={handleChange}
                  placeholder={isEventForm ? '0.00' : '75.00'} min={isEventForm ? '0' : '1.00'} step="0.01" className={inputClass(!!formErrors.price)} />
                {isEventForm && <p className="mt-1 text-xs text-gray-400">{t('services.form.eventFreePriceHint')}</p>}
                {formErrors.price && <p className="mt-1.5 text-xs text-red-500">{formErrors.price}</p>}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button type="button" onClick={cancelForm}
                className="text-sm font-medium text-gray-500 hover:text-[#1F2933] py-2.5 px-4 rounded-lg hover:bg-gray-50 transition-colors">
                {t('services.form.cancelBtn')}
              </button>
              <button type="submit" disabled={formLoading}
                className="bg-[#445446] hover:bg-[#3F4E41] disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium py-2.5 px-6 rounded-lg transition-colors duration-200 text-sm">
                {formLoading
                  ? t('services.form.savingBtn')
                  : editingId
                    ? t('services.form.saveChangesBtn')
                    : isDuplicating
                      ? t('services.form.duplicateBtn')
                      : t('services.form.addBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Service list */}
      {(() => {
        const displayed = activeTab === 'approved' ? approvedServices : needsFirstReview;
        const isEmpty = displayed.length === 0 && (activeTab === 'approved' || pendingEditDrafts.length === 0);
        if (isEmpty) {
          return (
            <div className="bg-white rounded-2xl border-2 border-[#c5ceba] p-14 text-center">
              <svg className="w-12 h-12 mx-auto text-gray-200 mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 0 0 .75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175a48.114 48.114 0 0 0-3.413-.387m4.5 8.006c-.194.165-.42.295-.673.38A23.978 23.978 0 0 1 12 15.75c-2.648 0-5.195-.429-7.577-1.22a2.016 2.016 0 0 1-.673-.38m0 0A2.18 2.18 0 0 1 3 12.489V8.706c0-1.081.768-2.015 1.837-2.175a48.111 48.111 0 0 1 3.413-.387m7.5 0V5.25A2.25 2.25 0 0 0 13.5 3h-3a2.25 2.25 0 0 0-2.25 2.25v.894m7.5 0a48.667 48.667 0 0 0-7.5 0" />
              </svg>
              <p className="text-sm font-medium text-gray-500">
                {activeTab === 'approved' ? t('services.empty.approved') : t('services.empty.inReview')}
              </p>
              {services.length === 0 && <p className="text-xs text-gray-400 mt-1">{t('services.empty.body')}</p>}
            </div>
          );
        }
        return (
          <div className="space-y-3">
            {displayed.map((svc) => {
              const currencyMismatch = !svc.is_active && currencyConfirmed && svc.currency !== expertCurrency && svc.review_status === 'APPROVED';
              return (
                <div key={svc.id} className="bg-white rounded-2xl border-2 border-[#c5ceba] px-5 py-4 hover:border-[#445446]/30 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {/* Badges row */}
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <p className="text-sm font-semibold text-[#1F2933]">{svc.title}</p>

                        {currencyMismatch ? (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-amber-100 text-amber-700"
                            title={t('services.currencyMismatch.badgeHint', { currency: svc.currency })}>
                            {t('services.card.currencyMismatch')}
                          </span>
                        ) : svc.review_status === 'APPROVED' ? (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${svc.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-400'}`}>
                            {svc.is_active ? t('services.card.active') : t('services.card.inactive')}
                          </span>
                        ) : svc.review_status === 'PENDING_REVIEW' ? (
                          <span
                            title={t('services.card.pendingReviewTooltip')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-amber-100 text-amber-700"
                          >
                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z" />
                            </svg>
                            {t('services.card.pendingReview')}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-red-100 text-red-700">
                            {t('services.card.rejected')}
                          </span>
                        )}

                        {svc.review_status === 'APPROVED' && svc.draft?.status === 'PENDING_REVIEW' && (
                          <span
                            title={t('services.card.changesPendingTooltip')}
                            className="px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-amber-100 text-amber-700"
                          >
                            {t('services.card.changesPending')}
                          </span>
                        )}
                        {svc.review_status === 'APPROVED' && svc.draft?.status === 'REJECTED' && (
                          <span className="px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-red-100 text-red-700">
                            {t('services.card.editRejected')}
                          </span>
                        )}

                        {svc.format && FORMAT_BADGE_CLS[svc.format] && (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${FORMAT_BADGE_CLS[svc.format]}`}>
                            {t('services.formats.' + svc.format)}
                          </span>
                        )}
                        {svc.cluster && CLUSTER_BADGE_CLS[svc.cluster] && (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${CLUSTER_BADGE_CLS[svc.cluster]}`}>
                            {t('services.clusters.' + svc.cluster)}
                          </span>
                        )}
                      </div>
                      {svc.description && (
                        <p className="text-xs text-gray-500 mb-1 line-clamp-2">{svc.description}</p>
                      )}
                      <p className="text-xs text-gray-400">
                        {svc.duration_minutes} min &middot; {formatPrice(svc.price, svc.currency || 'EUR', lng)}
                      </p>
                      {svc.format === 'HOME_VISIT' && svc.home_visit_areas?.length > 0 && (
                        <p className="text-xs text-gray-400 mt-1">
                          {t('services.card.homeVisitAreasLabel')} {svc.home_visit_areas.join(', ')}
                        </p>
                      )}
                      {svc.cluster === 'EVENT' && (
                        <p className="text-xs text-gray-400 mt-1">
                          {svc.event_starts_at && new Date(svc.event_starts_at).toLocaleString(lng === 'it' ? 'it-IT' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: expertTimezone })}
                          {svc.capacity ? ` · ${t('services.card.capacityLabel', { count: svc.capacity })}` : ''}
                          {svc.format === 'IN_PERSON' && formatEventVenue(svc) ? ` · ${formatEventVenue(svc)}` : ''}
                          {svc.format === 'ONLINE' ? ` · ${svc.video_link ? t('services.card.videoLinkSet') : t('services.card.videoLinkMissing')}` : ''}
                        </p>
                      )}
                      {(svc.review_status === 'REJECTED' || svc.draft?.status === 'REJECTED') && (
                        <div className="mt-2 px-3 py-2 bg-red-50 border border-red-200 rounded-lg">
                          {(() => {
                            const note = svc.review_status === 'REJECTED' ? svc.rejection_note : svc.draft?.rejection_note;
                            return note && (
                              <p className="text-xs text-red-600">
                                <span className="font-medium">{t('services.card.rejectionNoteLabel')}</span> {note}
                              </p>
                            );
                          })()}
                          <button type="button" onClick={() => openEdit(svc)}
                            className="mt-1 text-xs font-medium text-red-700 hover:text-red-800 underline underline-offset-2">
                            {t('services.card.editToResubmit')}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 flex-shrink-0">
                      {activeTab === 'approved' && (
                        <>
                          <button onClick={() => handleReorder(services.indexOf(svc), -1)}
                            disabled={isReordering || services.indexOf(svc) === 0}
                            title="Move up"
                            className="p-2 text-gray-400 hover:text-[#445446] hover:bg-[#445446]/10 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                            <ChevronUpIcon />
                          </button>
                          <button onClick={() => handleReorder(services.indexOf(svc), 1)}
                            disabled={isReordering || services.indexOf(svc) === services.length - 1}
                            title="Move down"
                            className="p-2 text-gray-400 hover:text-[#445446] hover:bg-[#445446]/10 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                            <ChevronDownIcon />
                          </button>
                        </>
                      )}
                      <button onClick={() => handleToggle(svc)}
                        disabled={togglingId === svc.id || svc.review_status !== 'APPROVED'}
                        title={svc.review_status !== 'APPROVED' ? t('services.card.pendingReviewTooltip') : (svc.is_active ? t('services.card.deactivateHint') : t('services.card.activateHint'))}
                        className="p-2 text-gray-400 hover:text-amber-500 hover:bg-amber-50 rounded-lg transition-colors disabled:opacity-40 disabled:hover:text-gray-400 disabled:hover:bg-transparent">
                        {togglingId === svc.id ? <Spinner /> : <PowerIcon />}
                      </button>
                      {svc.cluster === 'EVENT' && svc.review_status === 'APPROVED' && (
                        <>
                          <button onClick={() => setAttendeesModalId(svc.id)} title={t('services.card.attendeesBtn')}
                            className="p-2 text-gray-400 hover:text-[#445446] hover:bg-[#445446]/10 rounded-lg transition-colors">
                            <NavUsersIcon />
                          </button>
                          <button onClick={() => setCancelEventModal({ open: true, id: svc.id })} title={t('services.card.cancelEventBtn')}
                            className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
                            <XCircleFilledIcon className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button onClick={() => openDuplicate(svc)} title="Duplicate"
                        className="p-2 text-gray-400 hover:text-indigo-500 hover:bg-indigo-50 rounded-lg transition-colors">
                        <CopyIcon />
                      </button>
                      <button onClick={() => openEdit(svc)} title="Edit"
                        className="p-2 text-gray-400 hover:text-[#445446] hover:bg-[#445446]/10 rounded-lg transition-colors">
                        <EditIcon />
                      </button>
                      <button
                        onClick={() => setDeleteModal({ open: true, id: svc.id })}
                        title="Delete"
                        className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Approved services with a pending edit — shown here too as a
                lightweight proposal summary, since the change itself is what
                needs review even though the service stays live/bookable. */}
            {activeTab === 'inReview' && pendingEditDrafts.map((svc) => (
              <div key={`draft-${svc.id}`} className="bg-white/60 rounded-2xl border-2 border-dashed border-amber-300 px-5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <p className="text-sm font-semibold text-[#1F2933]">{svc.draft.title ?? svc.title}</p>
                      <span title={t('services.card.changesPendingTooltip')}
                        className="px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-amber-100 text-amber-700">
                        {t('services.card.changesPending')}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400">
                      {svc.draft.duration_minutes ?? svc.duration_minutes} min &middot; {formatPrice(svc.draft.price ?? svc.price, svc.currency || 'EUR', lng)}
                    </p>
                  </div>
                  <button type="button" onClick={() => openEdit(svc)}
                    className="flex-shrink-0 px-3 py-1.5 text-xs font-medium text-[#445446] border border-[#c5ceba] rounded-lg hover:bg-[#445446]/10 transition-colors">
                    {t('services.card.editProposalBtn')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        );
      })()}

      <ConfirmModal
        open={deleteModal.open}
        title={t('services.card.deleteConfirm')}
        message={t('services.card.deleteMessage', 'This action cannot be undone.')}
        confirmLabel={t('services.card.deleteBtn')}
        loading={deletingId === deleteModal.id}
        onClose={() => setDeleteModal({ open: false, id: null })}
        onConfirm={() => { handleDelete(deleteModal.id); setDeleteModal({ open: false, id: null }); }}
      />

      <ConfirmModal
        open={cancelEventModal.open}
        title={t('services.card.cancelEventConfirm')}
        message={t('services.card.cancelEventMessage')}
        confirmLabel={t('services.card.cancelEventBtn')}
        loading={cancellingEvent}
        onClose={() => { setCancelEventModal({ open: false, id: null }); setCancelEventReason(''); }}
        onConfirm={() => {
          handleCancelEvent(cancelEventModal.id, cancelEventReason);
          setCancelEventModal({ open: false, id: null });
          setCancelEventReason('');
        }}
      >
        <div className="mb-4 text-left">
          <label className="block text-xs font-medium text-gray-600 mb-1.5">{t('services.card.cancelEventReasonLabel')}</label>
          <textarea
            value={cancelEventReason}
            onChange={(e) => setCancelEventReason(e.target.value)}
            placeholder={t('services.card.cancelEventReasonPlaceholder')}
            rows={3}
            maxLength={500}
            className="w-full px-3 py-2 rounded-lg border border-[#E4E7E4] text-sm focus:outline-none focus:ring-2 focus:ring-[#445446]/30"
          />
        </div>
      </ConfirmModal>

      {attendeesModalId && (
        <EventAttendeesModal
          serviceId={attendeesModalId}
          lng={lng}
          t={t}
          onClose={() => setAttendeesModalId(null)}
        />
      )}
    </div>
  );
};

// Expert-only attendee list for one event — attendees never see each other,
// so this is deliberately not reachable from anywhere a parent can view.
const STATUS_BADGE_CLS = {
  CONFIRMED: 'bg-green-100 text-green-700',
  PENDING_PAYMENT: 'bg-amber-100 text-amber-700',
  CANCELLED: 'bg-gray-100 text-gray-500',
  REFUNDED: 'bg-gray-100 text-gray-500',
};
const EventAttendeesModal = ({ serviceId, lng, t, onClose }) => {
  const { data, isLoading, isError } = useGetEventAttendeesQuery(serviceId);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[80vh] flex flex-col">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-base font-semibold text-[#1F2933]">{t('services.card.attendeesTitle')}</h3>
            {data?.service?.title && <p className="text-xs text-gray-400 mt-0.5">{data.service.title}</p>}
          </div>
          <button onClick={onClose} className="p-1 text-gray-400 hover:text-gray-600 rounded-lg transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {isLoading && (
          <div className="flex items-center justify-center py-10">
            <div className="w-6 h-6 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
          </div>
        )}
        {isError && (
          <p className="text-sm text-red-500 py-6 text-center">{t('services.errors.loadFailed')}</p>
        )}
        {data && (
          <>
            <p className="text-xs text-gray-400 mb-3">
              {t('services.card.attendeesCount', {
                count: data.attendees.filter((a) => ['CONFIRMED', 'PENDING_PAYMENT'].includes(a.status)).length,
                capacity: data.service.capacity,
              })}
            </p>
            <div className="overflow-y-auto flex-1 -mx-2">
              {data.attendees.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-8">{t('services.card.attendeesEmpty')}</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {data.attendees.map((a) => (
                      <tr key={a.id} className="border-b border-gray-100 last:border-0">
                        <td className="px-2 py-2.5">
                          <p className="font-medium text-[#1F2933]">{a.parent.name}</p>
                          <p className="text-xs text-gray-400">{a.parent.email}</p>
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_BADGE_CLS[a.status] || 'bg-gray-100 text-gray-500'}`}>
                            {t('services.card.attendeeStatus.' + a.status, a.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ServicesSection;
