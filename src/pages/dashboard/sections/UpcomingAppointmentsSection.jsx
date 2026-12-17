import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  useGetUpcomingAppointmentsQuery,
  useMarkSessionLinkSentMutation,
  useExpertCancelBookingMutation,
  useMarkBookingCompleteMutation,
  useSaveExpertNoteMutation,
  useGetExpertEventsQuery,
  useCancelEventMutation,
} from '../../../api/bookingApi';
import {
  CalendarCheckIcon, UserIcon, EnvelopeIcon, BriefcaseIcon, LinkIcon,
} from '../../../assets/icons';
import BookingInvoicingInfo from '../../../components/booking/BookingInvoicingInfo';
import BookingDetailSheet from '../../../components/booking/BookingDetailSheet';
import ConfirmModal from '../../../components/ConfirmModal';
import { isEventBooking } from '../../../utils/bookingDisplay';

// ─── Helpers ──────────────────────────────────────────────────────────────────
function formatAppointmentDate(isoString, lng = 'en') {
  const d = new Date(isoString);
  return d.toLocaleDateString(lng === 'it' ? 'it-IT' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatAppointmentTime(isoString, lng = 'en') {
  const d = new Date(isoString);
  return d.toLocaleTimeString(lng === 'it' ? 'it-IT' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}

function formatDuration(minutes, t) {
  if (minutes < 60) return t('upcomingAppointments.duration.minutes', { count: minutes });
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m
    ? t('upcomingAppointments.duration.hoursMinutes', { h, m })
    : t('upcomingAppointments.duration.hours', { h });
}

// ─── Cancel confirmation modal ────────────────────────────────────────────────
const CancelModal = ({ booking, onConfirm, onDismiss, cancelling }) => {
  const { t, i18n } = useTranslation('expertDashboard');
  const lng = i18n.language;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <div className="bg-white rounded-2xl border-2 border-[#c5ceba] shadow-xl w-full max-w-md p-6">
        <h3 className="text-base font-semibold text-[#1F2933] mb-2">
          {isEventBooking(booking)
            ? t('upcomingAppointments.events.cancelAttendeeTitle')
            : t('upcomingAppointments.cancelModal.title')}
        </h3>
        <p className="text-sm text-gray-500 mb-1">
          <span className="font-medium text-[#1F2933]">{booking.parent?.name}</span>
          {' — '}{booking.service?.title}
        </p>
        <p className="text-sm text-gray-500 mb-4">
          {formatAppointmentDate(booking.scheduled_at, lng)} {t('upcomingAppointments.cancelModal.at')} {formatAppointmentTime(booking.scheduled_at, lng)}
        </p>
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mb-5">
          <p className="text-xs text-amber-700 leading-relaxed">
            <strong>{t('upcomingAppointments.cancelModal.warningBold')}</strong>
            {t('upcomingAppointments.cancelModal.warningBody')}
          </p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={onDismiss}
            disabled={cancelling}
            className="flex-1 px-4 py-2.5 text-sm font-medium text-[#5e6d5b] bg-white border border-[#c5ceba] rounded-lg hover:bg-[#dfe2d7]/50 transition-colors disabled:opacity-50"
          >
            {isEventBooking(booking)
              ? t('upcomingAppointments.events.keepAttendeeBtn')
              : t('upcomingAppointments.cancelModal.keepBtn')}
          </button>
          <button
            onClick={onConfirm}
            disabled={cancelling}
            className="flex-1 px-4 py-2.5 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors disabled:opacity-60"
          >
            {cancelling ? t('upcomingAppointments.cancelModal.cancellingBtn') : t('upcomingAppointments.cancelModal.cancelBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};

// ─── Note editor ──────────────────────────────────────────────────────────────
const NoteEditor = ({ bookingId, initialNote, onSaved }) => {
  const { t } = useTranslation('expertDashboard');
  const [note, setNote] = useState(initialNote || '');
  const [showSaved, setShowSaved] = useState(false);
  const timerRef = useRef(null);
  const [saveNote, { isLoading: saving, isError: saveError }] = useSaveExpertNoteMutation();

  const persist = useCallback(async (value) => {
    try {
      const res = await saveNote({ id: bookingId, note: value }).unwrap();
      if (onSaved) onSaved(res.expert_note);
      setShowSaved(true);
      timerRef.current = setTimeout(() => setShowSaved(false), 2000);
    } catch {
      // isError handles display
    }
  }, [bookingId, onSaved, saveNote]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const saveState = saving ? 'saving' : saveError ? 'error' : showSaved ? 'saved' : 'idle';

  return (
    <div className="px-4 pb-4">
      <p className="text-xs font-medium text-gray-400 mb-1.5 uppercase tracking-wide">
        {t('upcomingAppointments.noteEditor.label')}
        <span className="ml-1 normal-case font-normal text-gray-300">
          {t('upcomingAppointments.noteEditor.parentNote')}
        </span>
      </p>
      <textarea
        value={note}
        onChange={(e) => { setNote(e.target.value); }}
        onBlur={() => persist(note)}
        placeholder={t('upcomingAppointments.noteEditor.placeholder')}
        rows={3}
        className="w-full text-sm text-[#1F2933] placeholder-gray-300 border border-[#c5ceba] rounded-lg px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-[#445446] focus:border-[#445446] transition-colors"
      />
      <p className={`text-xs mt-1 transition-opacity ${saveState === 'idle' ? 'opacity-0' : 'opacity-100'} ${
        saveState === 'error' ? 'text-red-500' : 'text-gray-400'
      }`}>
        {saveState === 'saving' && t('upcomingAppointments.noteEditor.saving')}
        {saveState === 'saved'  && t('upcomingAppointments.noteEditor.saved')}
        {saveState === 'error'  && t('upcomingAppointments.noteEditor.error')}
      </p>
    </div>
  );
};

// ─── Appointment card ─────────────────────────────────────────────────────────
const AppointmentCard = ({ booking, onCancelRequest, onViewDetails }) => {
  const { t, i18n } = useTranslation('expertDashboard');
  const lng = i18n.language;
  const [note, setNote] = useState(booking.expert_note || '');
  const [markSent,        { isLoading: marking }]    = useMarkSessionLinkSentMutation();
  const [completeBooking, { isLoading: completing }] = useMarkBookingCompleteMutation();

  const isOnline    = booking.format === 'ONLINE';
  const isHomeVisit = booking.format === 'HOME_VISIT';
  const isPast    = new Date(booking.scheduled_at) < new Date();
  // Link reminder stays online-only — there is no session link to send for an
  // in-person session or a home visit.
  const needsLinkReminder = isOnline && !booking.session_link_sent;
  const formatLabel = isOnline
    ? t('upcomingAppointments.card.online')
    : isHomeVisit
      ? t('upcomingAppointments.card.homeVisit')
      : t('upcomingAppointments.card.inPerson');

  const handleMark = async () => {
    try {
      await markSent(booking.id).unwrap();
    } catch {
      // non-critical — UI stays in reminder state
    }
  };

  const handleComplete = async () => {
    try {
      await completeBooking({ id: booking.id, note }).unwrap();
    } catch {
      // stay visible on failure
    }
  };

  return (
    <div className="bg-white rounded-2xl border-2 border-[#c5ceba] overflow-hidden">
      {/* Date/time header */}
      <div className="flex items-center justify-between px-4 py-3 bg-[#445446] border-b border-[#3a4a3b]">
        <div>
          <p className="text-xs font-semibold text-white">
            {formatAppointmentDate(booking.scheduled_at, lng)}
          </p>
          <p className="text-sm font-bold text-white mt-0.5">
            {formatAppointmentTime(booking.scheduled_at, lng)}
          </p>
        </div>
        <span
          className={`text-xs font-medium px-2.5 py-1 rounded-full ${
            isOnline
              ? 'bg-blue-50 text-blue-600 border border-blue-100'
              : isHomeVisit
                ? 'bg-amber-50 text-amber-700 border border-amber-100'
                : 'bg-[#445446]/10 text-[#445446] border border-[#445446]/20'
          }`}
        >
          {formatLabel}
        </span>
      </div>

      {/* Details — clickable to open the full booking overview */}
      <div
        onClick={() => onViewDetails(booking)}
        className="px-4 py-3 space-y-2 cursor-pointer hover:bg-[#F5F7F5] transition-colors"
      >
        <div className="flex items-center gap-2">
          <UserIcon />
          <span className="text-sm font-medium text-[#1F2933]">
            {booking.parent?.name || '—'}
          </span>
        </div>
        {booking.parent?.email && (
          <div className="flex items-center gap-2">
            <EnvelopeIcon />
            <a
              href={`mailto:${booking.parent.email}`}
              onClick={(e) => e.stopPropagation()}
              className="text-sm text-[#445446] hover:underline truncate"
            >
              {booking.parent.email}
            </a>
          </div>
        )}
        <div className="flex items-center gap-2">
          <BriefcaseIcon />
          <span className="text-sm text-gray-600">
            {booking.service?.title || '—'}
            <span className="ml-2 text-xs text-gray-400">
              · {formatDuration(booking.duration_minutes || booking.service?.duration_minutes || 0, t)}
            </span>
          </span>
        </div>
        <BookingInvoicingInfo booking={booking} />
        <div className="flex items-center justify-end gap-1 text-xs text-gray-400 pt-1">
          <span>{t('upcomingAppointments.card.viewDetailsHint')}</span>
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
          </svg>
        </div>
      </div>

      {/* Amber reminder banner */}
      {needsLinkReminder && (
        <div className="mx-4 mb-3 flex items-center justify-between gap-3 px-3 py-2.5 bg-amber-50 border border-amber-200 rounded-lg">
          <div className="flex items-center gap-2 min-w-0">
            <LinkIcon />
            <p className="text-xs font-medium text-amber-700 truncate">
              {t('upcomingAppointments.card.linkReminder')}
            </p>
          </div>
          <button
            onClick={handleMark}
            disabled={marking}
            className="flex-shrink-0 text-xs font-semibold text-amber-700 border border-amber-300 bg-white hover:bg-amber-50 px-2.5 py-1 rounded-lg transition-colors disabled:opacity-60"
          >
            {marking ? t('upcomingAppointments.card.markSentSaving') : t('upcomingAppointments.card.markSent')}
          </button>
        </div>
      )}

      {/* Notes */}
      <NoteEditor
        bookingId={booking.id}
        initialNote={note}
        onSaved={(v) => setNote(v || '')}
      />

      {/* Actions */}
      <div className="px-4 pb-4 flex flex-col gap-2">
        {isPast && (
          <button
            onClick={handleComplete}
            disabled={completing}
            className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-[#445446] border border-[#445446]/40 bg-[#445446]/5 hover:bg-[#445446]/10 py-2 rounded-lg transition-colors disabled:opacity-60"
          >
            {completing ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
            ) : (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
            )}
            {completing ? t('upcomingAppointments.card.markingComplete') : t('upcomingAppointments.card.markComplete')}
          </button>
        )}
        <button
          onClick={() => onCancelRequest(booking)}
          className="w-full text-xs font-medium text-red-600 border border-red-200 bg-white hover:bg-red-50 py-2 rounded-lg transition-colors"
        >
          {t('upcomingAppointments.card.cancelBtn')}
        </button>
      </div>
    </div>
  );
};

// ─── Events ───────────────────────────────────────────────────────────────────
const LIVE_STATUSES = ['PENDING', 'PENDING_PAYMENT', 'CONFIRMED'];
const STATUS_BADGE_CLS = {
  CONFIRMED: 'bg-green-100 text-green-700',
  PENDING_PAYMENT: 'bg-amber-100 text-amber-700',
  CANCELLED: 'bg-gray-100 text-gray-500',
  REFUNDED: 'bg-gray-100 text-gray-500',
};

const EventCard = ({ event, onCancelAttendee, onCancelEvent, onViewDetails }) => {
  const { t, i18n } = useTranslation('expertDashboard');
  const lng = i18n.language;
  const live = event.bookings.filter((b) => LIVE_STATUSES.includes(b.status));
  const isCancelled = !event.is_active && live.length === 0 && event.bookings.some((b) => b.status === 'REFUNDED');

  return (
    <div className="bg-white rounded-2xl border-2 border-[#c5ceba] overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#445446]">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white">
            {formatAppointmentDate(event.event_starts_at, lng)} · {formatAppointmentTime(event.event_starts_at, lng)}
          </p>
          <p className="text-sm font-bold text-white mt-0.5 truncate">{event.title}</p>
        </div>
        <span className="flex-shrink-0 text-xs font-medium px-2.5 py-1 rounded-full bg-white text-[#445446]">
          {isCancelled
            ? t('upcomingAppointments.events.cancelled')
            : event.format === 'ONLINE' ? t('upcomingAppointments.card.online') : t('upcomingAppointments.card.inPerson')}
        </span>
      </div>

      <div className="px-4 py-3">
        <p className="text-xs text-gray-400 mb-2">
          {t('upcomingAppointments.events.spots', { booked: live.length, capacity: event.capacity ?? '—' })}
        </p>
        {event.bookings.length === 0 ? (
          <p className="text-sm text-gray-400 py-3 text-center">{t('upcomingAppointments.events.noAttendees')}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {event.bookings.map((b) => (
                <li key={b.id} className="flex items-center gap-3 py-2.5">
                  <button type="button" onClick={() => onViewDetails(b)}
                    className="flex-1 min-w-0 text-left rounded-lg px-1 hover:bg-[#F5F7F5] transition-colors">
                    <p className="text-sm font-medium text-[#1F2933] truncate">{b.parent?.name || '—'}</p>
                    <p className="text-xs text-gray-400 truncate">{b.parent?.email}</p>
                  </button>
                  <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_BADGE_CLS[b.status] || 'bg-gray-100 text-gray-500'}`}>
                    {t('upcomingAppointments.events.status.' + b.status, b.status)}
                  </span>
                  {['CONFIRMED', 'PENDING_PAYMENT'].includes(b.status) && (
                    <button type="button" onClick={() => onCancelAttendee(b)}
                      className="flex-shrink-0 text-xs font-medium text-red-600 border border-red-200 hover:bg-red-50 px-2.5 py-1 rounded-lg transition-colors">
                      {t('upcomingAppointments.events.cancelAttendeeBtn')}
                    </button>
                  )}
                </li>
            ))}
          </ul>
        )}
      </div>

      {!isCancelled && (
        <div className="px-4 pb-4">
          <button type="button" onClick={() => onCancelEvent(event)}
            className="w-full text-xs font-medium text-red-600 border border-red-200 bg-white hover:bg-red-50 py-2 rounded-lg transition-colors">
            {t('upcomingAppointments.events.cancelEventBtn')}
          </button>
        </div>
      )}
    </div>
  );
};

const EventsPanel = ({ onCancelAttendee, onViewDetails }) => {
  const { t } = useTranslation('expertDashboard');
  const { data: events = [], isLoading, isError } = useGetExpertEventsQuery(undefined, { refetchOnMountOrArgChange: true });
  const [cancelEvent, { isLoading: cancellingEvent }] = useCancelEventMutation();
  const [target, setTarget] = useState(null);
  const [reason, setReason] = useState('');

  const close = () => { setTarget(null); setReason(''); };
  const confirm = async () => {
    try {
      const res = await cancelEvent({ serviceId: target.id, reason }).unwrap();
      if (res.failed) toast.error(t('upcomingAppointments.events.cancelEventFailed'));
      else toast.success(t('upcomingAppointments.events.cancelEventSuccess'));
    } catch (err) {
      toast.error(err?.data?.error || t('upcomingAppointments.events.cancelEventFailed'));
    }
    close();
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
      </div>
    );
  }
  if (isError) return <p className="text-sm text-red-600">{t('upcomingAppointments.events.loadError')}</p>;

  // The modal sits outside the space-y list: its top margin would otherwise
  // push the fixed overlay down and leave a gap.
  return (
    <>
    <div className="space-y-4">
      {events.length === 0 && (
        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] py-16 text-center">
          <p className="text-sm font-semibold text-[#445446]">{t('upcomingAppointments.events.empty')}</p>
        </div>
      )}
      {events.map((event) => (
        <EventCard key={event.id} event={event} onCancelEvent={setTarget}
          onCancelAttendee={onCancelAttendee} onViewDetails={onViewDetails} />
      ))}
    </div>

      <ConfirmModal
        open={!!target}
        title={t('upcomingAppointments.events.cancelEventConfirm')}
        message={t('upcomingAppointments.events.cancelEventMessage')}
        confirmLabel={t('upcomingAppointments.events.cancelEventBtn')}
        loading={cancellingEvent}
        onClose={close}
        onConfirm={confirm}
      >
        <div className="mb-4 text-left">
          <label className="block text-xs font-medium text-gray-600 mb-1.5">{t('upcomingAppointments.events.reasonLabel')}</label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('upcomingAppointments.events.reasonPlaceholder')}
            rows={3}
            maxLength={500}
            className="w-full px-3 py-2 rounded-lg border border-[#E4E7E4] text-sm focus:outline-none focus:ring-2 focus:ring-[#445446]/30"
          />
        </div>
      </ConfirmModal>
    </>
  );
};

// ─── Main component ───────────────────────────────────────────────────────────
const UpcomingAppointmentsSection = () => {
  const { t } = useTranslation('expertDashboard');
  const { data: appointments = [], isLoading: loading, isError: loadError } =
    useGetUpcomingAppointmentsQuery();
  const [cancelBooking, { isLoading: cancelling, isError: cancelError }] =
    useExpertCancelBookingMutation();
  const [cancelTarget, setCancelTarget] = useState(null);
  const [detailBooking, setDetailBooking] = useState(null);
  const [tab, setTab] = useState('sessions');

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    try {
      await cancelBooking(cancelTarget.id).unwrap();
    } catch {
      // cancelError drives the banner
    }
    setCancelTarget(null);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-8 h-8 rounded-full border-2 border-[#445446] border-t-transparent animate-spin" />
      </div>
    );
  }

  const errorMsg = loadError
    ? t('upcomingAppointments.loadError')
    : cancelError
      ? t('upcomingAppointments.cancelError')
      : null;

  return (
    <div>
      {cancelTarget && (
        <CancelModal
          booking={cancelTarget}
          onConfirm={handleCancelConfirm}
          onDismiss={() => setCancelTarget(null)}
          cancelling={cancelling}
        />
      )}

      {/* Header */}
      <div className="mb-6">
        <h2 className="text-xl font-semibold text-[#445446]">{t('upcomingAppointments.title')}</h2>
        <p className="text-sm text-[#5e6d5b] font-medium mt-1">
          {t('upcomingAppointments.subtitle')}
        </p>
      </div>

      {errorMsg && (
        <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
          {errorMsg}
        </div>
      )}

      <div role="tablist" className="flex gap-1 mb-5 border-b border-[#c5ceba]">
        {['sessions', 'events'].map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-semibold border-b-2 -mb-px transition-colors ${
              tab === key ? 'border-[#445446] text-[#445446]' : 'border-transparent text-gray-400 hover:text-[#445446]'
            }`}>
            {t('upcomingAppointments.tabs.' + key)}
          </button>
        ))}
      </div>

      {tab === 'events' ? (
        <EventsPanel onCancelAttendee={setCancelTarget} onViewDetails={setDetailBooking} />
      ) : appointments.length === 0 ? (
        <div className="bg-white rounded-2xl border-2 border-[#c5ceba] flex flex-col items-center justify-center py-16 text-center">
          <div className="w-12 h-12 rounded-full bg-[#dfe2d7]/50 flex items-center justify-center mb-3">
            <CalendarCheckIcon />
          </div>
          <p className="text-sm font-semibold text-[#445446]">{t('upcomingAppointments.empty.title')}</p>
          <p className="text-xs text-[#5e6d5b]/70 mt-1">{t('upcomingAppointments.empty.subtitle')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {appointments.map((booking) => (
            <AppointmentCard
              key={booking.id}
              booking={booking}
              onCancelRequest={setCancelTarget}
              onViewDetails={setDetailBooking}
            />
          ))}
        </div>
      )}

      {detailBooking && (
        <BookingDetailSheet
          booking={detailBooking}
          onClose={() => setDetailBooking(null)}
          role="expert"
        />
      )}
    </div>
  );
};

export default UpcomingAppointmentsSection;
