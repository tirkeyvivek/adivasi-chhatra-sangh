import { useEffect, useMemo, useState } from 'react'
import {
  BadgeCheck,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Mail,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Ticket,
} from 'lucide-react'
import { createGateKey, listBookings, updateBooking } from '../adminApi'
import { formatPicnicDate, ticketUrl } from '../picnicApi'

const errorText = {
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'The forms endpoint is not configured yet (formsEndpoint in src/data/content.js).',
  not_found: 'This booking is no longer in the Google Sheet. Refresh the list.',
}

const statusStyles = {
  Pending: 'bg-sun-300/40 text-earth-600 ring-sun-400/70',
  Verify: 'bg-sky-50 text-sky-800 ring-sky-300',
  Paid: 'bg-forest-50 text-forest-700 ring-forest-200',
  Cancelled: 'bg-red-50 text-red-700 ring-red-200',
}
const statusLabels = { Pending: 'Fee pending', Verify: 'Payment to verify', Paid: 'Paid', Cancelled: 'Cancelled' }

// A pending booking whose student has sent a UPI payment's UTR is waiting for the admin to check it
const shownStatus = (b) => (b.status === 'Pending' && b.utr ? 'Verify' : b.status)

const inputClass =
  'min-h-11 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-3 py-2 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

const timeText = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''

function csvCell(value) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    window.prompt('Copy this:', text)
    return false
  }
}

// Admin section for picnic bookings: mark fees paid (which issues the ticket), send tickets, and the gate link
export default function AdminTickets({ onExpired }) {
  const [data, setData] = useState(null) // { picnicDate, defaultFee, bookings }
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState({})
  const [rowErrors, setRowErrors] = useState({})
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  async function load() {
    setLoading(true)
    setLoadError('')
    try {
      setData(await listBookings())
      setRowErrors({})
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setLoadError(errorText[err.code] || 'Could not load the bookings. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function change(booking, changes) {
    const { code } = booking
    setBusy((b) => ({ ...b, [code]: true }))
    setRowErrors((e) => ({ ...e, [code]: '' }))
    try {
      const updated = await updateBooking(code, changes)
      setData((d) => ({ ...d, bookings: d.bookings.map((b) => (b.code === code ? updated : b)) }))
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setRowErrors((e) => ({ ...e, [code]: errorText[err.code] || 'Could not save. Please try again.' }))
    } finally {
      setBusy((b) => ({ ...b, [code]: false }))
    }
  }

  const bookings = data?.bookings || []
  const stats = useMemo(() => {
    const active = bookings.filter((b) => b.status !== 'Cancelled')
    const paid = bookings.filter((b) => b.status === 'Paid')
    return {
      requests: active.length,
      verify: active.filter((b) => shownStatus(b) === 'Verify').length,
      pending: active.filter((b) => shownStatus(b) === 'Pending').length,
      paid: paid.length,
      arrived: paid.filter((b) => b.checkedInAt).length,
      collected: paid.reduce((sum, b) => sum + (Number(b.fee) || 0), 0),
    }
  }, [bookings])

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase()
    const digits = query.replace(/\D/g, '')
    return bookings.filter(
      (b) =>
        (!statusFilter || shownStatus(b) === statusFilter) &&
        (!query ||
          b.name.toLowerCase().includes(query) ||
          b.department.toLowerCase().includes(query) ||
          (b.college || '').toLowerCase().includes(query) ||
          (b.university || '').toLowerCase().includes(query) ||
          (b.email || '').toLowerCase().includes(query) ||
          (digits.length > 2 && b.phone.includes(digits)) ||
          (digits.length > 3 && (b.utr || '').includes(digits)) ||
          (query.length > 3 && (b.bookingId || '').toLowerCase().includes(query.replace(/^acs[\s-]*/, ''))) ||
          String(b.ticketNo) === query)
    )
  }, [bookings, search, statusFilter])

  function exportCsv() {
    const header = [
      'Booked at', 'Booking ID', 'Ticket no.', 'Name', 'Gender', 'Food', 'Mobile', 'Email', 'University', 'College', 'Department', 'Course', 'Session',
      'Address', 'Status', 'UTR', 'Fee paid', 'Paid at', 'Checked in at',
    ]
    const lines = visible.map((b) => [
      timeText(b.bookedAt), b.bookingId, b.ticketNo, b.name, b.gender, b.food, b.phone, b.email, b.university, b.college, b.department, b.course, b.session,
      b.address, statusLabels[shownStatus(b)], b.utr, b.fee, timeText(b.paidAt), timeText(b.checkedInAt),
    ])
    const csv = '﻿' + [header, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `acs-picnic-tickets-${data.picnicDate || 'list'}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section aria-labelledby="tickets-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="tickets-heading" className="text-2xl font-extrabold text-forest-900 sm:text-3xl">
            Tickets
          </h1>
          <p className="text-sm text-forest-800/70">
            Booking requests for the picnic{data?.picnicDate ? ` on ${formatPicnicDate(data.picnicDate)}` : ''}. When a
            student sends a UTR, find that UTR in your UPI or bank app, check the amount, then mark the booking paid:
            that issues the ticket.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2 font-bold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-50 disabled:opacity-60"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
          <button
            onClick={exportCsv}
            disabled={visible.length === 0}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-forest-700 px-4 py-2 font-bold text-white hover:bg-forest-800 disabled:opacity-50"
          >
            <Download size={16} /> Export CSV
          </button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">
          <p className="min-w-0 flex-1">{loadError}</p>
          <button onClick={load} className="font-bold underline">
            Try again
          </button>
        </div>
      )}

      {!data && loading && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Loading bookings">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-white ring-1 ring-forest-100" />
          ))}
        </div>
      )}

      {data && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
            <Tile label="Requests" value={stats.requests} />
            <Tile label="To verify" value={stats.verify} alert={stats.verify > 0} />
            <Tile label="Not paid yet" value={stats.pending} />
            <Tile label="Tickets issued" value={stats.paid} />
            <Tile label="Arrived" value={stats.arrived} />
            <Tile label="Fee collected" value={`₹${stats.collected.toLocaleString('en-IN')}`} />
          </div>

          <GateLink onExpired={onExpired} />

          <div className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto]">
            <label className="relative block">
              <span className="sr-only">Search</span>
              <Search size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-forest-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, mobile, Booking ID, UTR or ticket no."
                className={`${inputClass} pl-10`}
              />
            </label>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`${inputClass} sm:w-48`}
            >
              <option value="">All bookings</option>
              <option value="Verify">Payment to verify</option>
              <option value="Pending">Fee pending</option>
              <option value="Paid">Paid</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>

          <p className="mt-4 text-sm text-forest-800/70">
            Showing {visible.length} of {bookings.length}
          </p>

          {visible.length === 0 ? (
            <div className="mt-3 rounded-2xl bg-white px-6 py-14 text-center ring-1 ring-forest-100">
              <Ticket className="mx-auto text-forest-300" size={44} />
              <p className="mt-3 font-semibold text-forest-900">
                {bookings.length === 0 ? 'No booking requests yet.' : 'No bookings match.'}
              </p>
              {bookings.length === 0 && (
                <p className="mt-1 text-sm text-forest-800/70">Turn on online booking under Picnic to start taking them.</p>
              )}
            </div>
          ) : (
            <div className="mt-3 space-y-4">
              {visible.map((booking) => (
                <BookingCard
                  key={booking.code}
                  booking={booking}
                  defaultFee={data.defaultFee}
                  busy={busy[booking.code]}
                  error={rowErrors[booking.code]}
                  onChange={(changes) => change(booking, changes)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Tile({ label, value, alert = false }) {
  return (
    <div className={`rounded-2xl p-4 ring-1 sm:p-5 ${alert ? 'bg-sun-300/30 ring-sun-400/60' : 'bg-white ring-forest-100'}`}>
      <p className={`text-sm font-semibold ${alert ? 'text-earth-600' : 'text-forest-800/70'}`}>{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-forest-900 sm:text-3xl">{value}</p>
    </div>
  )
}

function BookingCard({ booking, defaultFee, busy, error, onChange }) {
  const [copied, setCopied] = useState(false)
  const [utrCopied, setUtrCopied] = useState(false)
  const url = ticketUrl(booking.code)
  const message =
    `जय जोहार ${booking.name}! आपका पिकनिक टिकट (क्रम सं0 ${booking.ticketNo}) तैयार है: ${url}\nगेट पर QR कोड दिखाएँ।` +
    (booking.bookingId ? `\nBooking ID: ${booking.bookingId}` : '')
  const waPhone = `91${booking.phone}`

  async function copy() {
    if (await copyText(url)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  async function copyUtr() {
    if (await copyText(booking.utr)) {
      setUtrCopied(true)
      setTimeout(() => setUtrCopied(false), 2000)
    }
  }

  const smallButton =
    'inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold disabled:opacity-60'

  return (
    <article className={`rounded-2xl bg-white p-4 ring-1 ring-forest-100 sm:p-5 ${busy ? 'opacity-70' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-forest-800/70">
            {booking.bookingId && <span className="mr-2 font-mono font-bold text-forest-800">{booking.bookingId}</span>}
            Booked {timeText(booking.bookedAt)}
          </p>
          <h3 className="text-lg font-bold text-forest-900 [overflow-wrap:anywhere]">
            {booking.ticketNo !== '' && <span className="mr-2 font-mono text-earth-600">#{booking.ticketNo}</span>}
            {booking.name}
          </h3>
          {[booking.university, booking.college, booking.department].some(Boolean) && (
            <p className="text-forest-800/80 [overflow-wrap:anywhere]">
              {[booking.department, booking.college, booking.university].filter(Boolean).join(' · ')}
            </p>
          )}
          {[booking.gender, booking.food, booking.course, booking.session].some(Boolean) && (
            <p className="text-sm font-semibold text-earth-600">
              {[booking.gender, booking.food, booking.course, booking.session && `Session ${booking.session}`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {booking.address && <p className="text-sm text-forest-800/70 [overflow-wrap:anywhere]">{booking.address}</p>}
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <a href={`tel:+${waPhone}`} className="inline-flex items-center gap-1.5 font-semibold text-forest-700 hover:underline">
              <Phone size={15} /> {booking.phone}
            </a>
            <a
              href={`https://wa.me/${waPhone}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-forest-700 hover:underline"
            >
              <MessageCircle size={15} /> WhatsApp
            </a>
            {booking.email && (
              <a
                href={`mailto:${booking.email}`}
                className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-forest-700 [overflow-wrap:anywhere] hover:underline"
              >
                <Mail size={15} className="shrink-0" /> {booking.email}
              </a>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {busy && <LoaderCircle size={16} className="animate-spin text-forest-500" aria-label="Saving" />}
          <span className={`rounded-full px-3 py-1 text-sm font-bold ring-1 ${statusStyles[shownStatus(booking)]}`}>
            {statusLabels[shownStatus(booking)]}
          </span>
        </div>
      </div>

      {booking.status === 'Pending' && booking.utr && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-sky-50 px-3 py-2 ring-1 ring-sky-200">
          <span className="text-sm font-semibold text-sky-900">UTR</span>
          <span className="font-mono text-lg font-bold tracking-wider text-sky-950">{booking.utr}</span>
          <button
            onClick={copyUtr}
            className="inline-flex items-center gap-1 text-sm font-bold text-sky-800 hover:underline"
          >
            {utrCopied ? <Check size={14} /> : <Copy size={14} />} {utrCopied ? 'Copied' : 'Copy'}
          </button>
          {booking.utrAt && <span className="text-sm text-sky-900/70">sent {timeText(booking.utrAt)}</span>}
          <span className="w-full text-sm text-sky-900/80">
            Find this UTR in your UPI or bank app and check that {defaultFee ? `₹${defaultFee}` : 'the fee'} came in.
          </span>
        </div>
      )}

      {booking.status === 'Paid' && (
        <p className="mt-2 text-sm text-forest-800/80">
          ₹{booking.fee || 0} received {timeText(booking.paidAt)}
          {booking.utr && <span className="ml-1 font-mono">· UTR {booking.utr}</span>}
          {booking.checkedInAt && (
            <span className="ml-2 inline-flex items-center gap-1 font-bold text-forest-700">
              <BadgeCheck size={15} /> Arrived {timeText(booking.checkedInAt)}
            </span>
          )}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {booking.status === 'Pending' && (
          <>
            <button
              onClick={() => onChange({ status: 'Paid' })}
              disabled={busy}
              className={`${smallButton} bg-forest-700 text-white hover:bg-forest-800`}
            >
              <Check size={15} /> {defaultFee ? `₹${defaultFee} received` : 'Fee received'} — issue ticket
            </button>
            {booking.utr && (
              <button
                onClick={() =>
                  window.confirm(
                    `No payment with UTR ${booking.utr}? The UTR is removed and ${booking.name}'s ticket page asks for it again. Tell them on WhatsApp.`
                  ) && onChange({ clearUtr: true })
                }
                disabled={busy}
                className={`${smallButton} text-earth-600 hover:bg-sun-300/30`}
              >
                Wrong UTR
              </button>
            )}
            <button
              onClick={() => window.confirm(`Cancel the booking of ${booking.name}?`) && onChange({ status: 'Cancelled' })}
              disabled={busy}
              className={`${smallButton} text-red-700 hover:bg-red-50`}
            >
              Cancel
            </button>
          </>
        )}

        {booking.status === 'Paid' && (
          <>
            <a
              href={`https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noreferrer"
              className={`${smallButton} bg-forest-700 text-white hover:bg-forest-800`}
            >
              <MessageCircle size={15} /> Send ticket on WhatsApp
            </a>
            <button onClick={copy} className={`${smallButton} bg-forest-50 text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100`}>
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy link'}
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={`${smallButton} bg-forest-50 text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100`}
            >
              <ExternalLink size={15} /> Open ticket
            </a>
            {booking.checkedInAt ? (
              <button
                onClick={() => window.confirm('Let this ticket in again?') && onChange({ clearCheckIn: true })}
                disabled={busy}
                className={`${smallButton} text-forest-700 hover:bg-forest-50`}
              >
                Allow entry again
              </button>
            ) : (
              <button
                onClick={() =>
                  window.confirm(`Mark the fee of ${booking.name} as not paid? The ticket stops working at the gate.`) &&
                  onChange({ status: 'Pending' })
                }
                disabled={busy}
                className={`${smallButton} text-red-700 hover:bg-red-50`}
              >
                Mark unpaid
              </button>
            )}
          </>
        )}

        {booking.status === 'Cancelled' && (
          <button
            onClick={() => onChange({ status: 'Pending' })}
            disabled={busy}
            className={`${smallButton} bg-forest-50 text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100`}
          >
            Restore booking
          </button>
        )}
      </div>
    </article>
  )
}

// Creates the link volunteers open once on their phone to check tickets in at the gate
function GateLink({ onExpired }) {
  const [link, setLink] = useState(null) // { url, expires }
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  async function create(renew = false) {
    if (renew && !window.confirm('Cancel every volunteer link given out so far? Volunteers will need the new link.')) return
    setStatus('working')
    setError('')
    try {
      const { key, expires } = await createGateKey(renew)
      setLink({ url: `${window.location.origin}/picnic/gate#key=${encodeURIComponent(key)}`, expires })
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setError(errorText[err.code] || 'Could not create the link. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  async function copy() {
    if (await copyText(link.url)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="mt-6 rounded-2xl bg-forest-900 p-4 text-white sm:p-5">
      <p className="flex items-center gap-2 font-bold">
        <KeyRound size={18} className="text-sun-300" /> Gate check-in for volunteers
      </p>
      <p className="mt-1 text-sm text-forest-100">
        Volunteers open this link once on their phone. After that, scanning a ticket’s QR code with the phone camera
        shows whether it may enter, with a button to mark the person as arrived. Share it only with your volunteers:
        anyone with it can check tickets in.
      </p>
      <p className="mt-2 text-sm font-semibold text-sun-300">
        Volunteers must open it in Chrome (Android) or Safari (iPhone), the browser the camera opens links in, not
        inside WhatsApp. In WhatsApp: tap the link, then ⋮ → “Open in Chrome”.
      </p>
      {error && <p className="mt-3 rounded-lg bg-red-600/90 p-2 text-sm font-semibold">{error}</p>}
      {link ? (
        <div className="mt-3 space-y-2">
          <p className="rounded-lg bg-white/10 p-2 font-mono text-xs break-all">{link.url}</p>
          <p className="text-xs text-forest-200">Works until {timeText(link.expires)}.</p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={copy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-sm font-bold text-forest-900"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy link'}
            </button>
            <button
              onClick={() => create(true)}
              disabled={status === 'working'}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold text-red-200 ring-1 ring-red-300/50 hover:bg-white/10 disabled:opacity-60"
            >
              Cancel old links &amp; make new
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Picnic gate check-in link (volunteers only). Open it in Chrome/Safari, not inside WhatsApp: ${link.url}`)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-sun-400 px-4 py-1.5 text-sm font-bold text-forest-950"
            >
              <MessageCircle size={15} /> Share on WhatsApp
            </a>
          </div>
        </div>
      ) : (
        <button
          onClick={() => create(false)}
          disabled={status === 'working'}
          className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-sun-400 px-4 py-1.5 text-sm font-bold text-forest-950 disabled:opacity-60"
        >
          {status === 'working' ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />} Create volunteer
          link
        </button>
      )}
    </div>
  )
}
