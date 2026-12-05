import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  BadgeCheck,
  Check,
  CircleAlert,
  Copy,
  IndianRupee,
  LoaderCircle,
  MessageCircle,
  Phone,
  Printer,
  RefreshCw,
  ShieldX,
  TicketX,
} from 'lucide-react'
import PaperTicket from '../components/PaperTicket'
import QrCode from '../components/QrCode'
import { checkPayment, payAndConfirm } from '../payment'
import {
  checkInTicket,
  fetchTicket,
  gateKey,
  payForBooking,
  setGateKey,
  ticketUrl,
  verifyGateKey,
} from '../picnicApi'

const loadErrors = {
  not_found: 'This ticket link is not valid. Check that the whole link was copied.',
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'Tickets are not set up on this website yet.',
}

const timeText = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''

// A student's picnic ticket at /picnic/ticket/<code>. On a volunteer's phone (holding the gate key)
// it also shows whether the ticket may enter, with a button to mark the person as arrived.
export default function PicnicTicket() {
  const { code } = useParams()
  const [ticket, setTicket] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const isGate = Boolean(gateKey())

  async function load() {
    setLoading(true)
    setError('')
    try {
      // Back from Cashfree's payment page: have the server confirm the payment before showing the ticket
      const orderId = new URLSearchParams(window.location.search).get('order_id')
      if (orderId) {
        window.history.replaceState(null, '', window.location.pathname)
        await checkPayment(orderId).catch(() => {})
      }
      setTicket(await fetchTicket(code))
    } catch (err) {
      setError(loadErrors[err.code] || 'Could not load the ticket. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [code])

  return (
    <section className="leaf-pattern min-h-[70vh] bg-gradient-to-b from-forest-900 to-forest-700 px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl">
        {isGate && ticket && <GatePanel ticket={ticket} code={code} onChange={setTicket} />}

        <div className="mb-5 flex items-center justify-between gap-3 text-white">
          <h1 className="font-display text-2xl sm:text-3xl">पिकनिक टिकट</h1>
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-bold ring-1 ring-white/20 hover:bg-white/20 disabled:opacity-60"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {loading && !ticket && (
          <div className="flex h-64 items-center justify-center rounded-md bg-ticket-paper/90" aria-label="Loading ticket">
            <LoaderCircle className="animate-spin text-ticket-ink" size={36} />
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-2xl bg-white p-6 text-center">
            <TicketX className="mx-auto text-red-600" size={40} />
            <p className="mt-3 font-semibold text-forest-900">{error}</p>
            <button onClick={load} className="mt-3 font-bold text-forest-700 underline">
              Try again
            </button>
          </div>
        )}

        {ticket && <TicketView ticket={ticket} code={code} onPaid={load} />}
      </div>
    </section>
  )
}

function TicketView({ ticket, code, onPaid }) {
  const [copied, setCopied] = useState(false)
  const [paying, setPaying] = useState(false)
  const [payError, setPayError] = useState('')
  const feeMatch = /\d[\d,]*/.exec(ticket.picnic?.contribution || '')
  const fee = feeMatch ? `₹${feeMatch[0]}` : 'the fee'

  async function pay() {
    setPaying(true)
    setPayError('')
    try {
      const { paid, payment } = await payForBooking(code)
      if (paid || (payment && (await payAndConfirm(payment)))) onPaid()
      else setPayError('Payment not completed. You can try again.')
    } catch {
      setPayError('Could not open the payment. Check your internet connection and try again.')
    } finally {
      setPaying(false)
    }
  }
  const url = ticketUrl(code)
  const picnic = { ...(ticket.picnic || {}), date: ticket.picnicDate }
  const paid = ticket.status === 'Paid'
  const holder = { ticketNo: ticket.ticketNo, name: ticket.name, department: ticket.department, fee: ticket.fee }
  const stamp = ticket.status === 'Cancelled' ? 'रद्द' : paid ? '' : 'शुल्क बाकी'

  const stub = paid ? (
    <>
      <QrCode value={url} label="Ticket QR code" className="w-36 rounded-sm @lg:w-full @lg:max-w-40" />
      <span className="text-sm font-bold">क्रम सं0: {ticket.ticketNo}</span>
      <span className="text-xs font-bold">गेट पर यह QR दिखाएँ</span>
    </>
  ) : null

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy your ticket link:', url)
    }
  }

  return (
    <>
      <PaperTicket picnic={picnic} holder={holder} stub={stub} stamp={stamp} />

      {ticket.status === 'Pending' && (
        <div className="mt-5 rounded-2xl bg-white p-5 sm:p-6">
          <p className="flex items-center gap-2 text-lg font-bold text-earth-600">
            <CircleAlert className="shrink-0" /> Booking received — fee not paid yet
          </p>
          {ticket.payOnline ? (
            <>
              <p className="mt-2 text-forest-900/80">
                Pay {fee} online to confirm your seat. Your ticket number and QR code appear here as soon as the payment
                goes through. If money was already taken, press Refresh in a minute.
              </p>
              {payError && (
                <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
                  {payError}
                </p>
              )}
              <button
                onClick={pay}
                disabled={paying}
                className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 hover:bg-sun-300 disabled:opacity-60"
              >
                {paying ? <LoaderCircle size={18} className="animate-spin" /> : <IndianRupee size={18} />}
                {paying ? 'Waiting for payment…' : `Pay ${fee} now`}
              </button>
              <p className="mt-4 text-sm font-semibold text-forest-900">Questions? Call:</p>
            </>
          ) : (
            <p className="mt-2 text-forest-900/80">
              Pay the fee{picnic.contribution ? ` (${picnic.contribution})` : ''} to any of the contacts below. When the
              organisers mark it paid, this page shows your ticket number and QR code. Keep this link.
            </p>
          )}
          <Contacts contacts={picnic.contacts} />
        </div>
      )}

      {ticket.status === 'Cancelled' && (
        <div className="mt-5 rounded-2xl bg-white p-5 sm:p-6">
          <p className="flex items-center gap-2 text-lg font-bold text-red-700">
            <ShieldX className="shrink-0" /> This booking was cancelled
          </p>
          <p className="mt-2 text-forest-900/80">If you think this is a mistake, please call the organisers.</p>
          <Contacts contacts={picnic.contacts} />
        </div>
      )}

      {paid && ticket.checkedInAt && (
        <p className="mt-5 rounded-2xl bg-white/95 p-4 text-center font-semibold text-forest-800">
          <BadgeCheck className="mr-1 inline text-forest-600" size={20} /> Entered the picnic on {timeText(ticket.checkedInAt)}
        </p>
      )}

      {!ticket.picnic && (
        <p className="mt-5 rounded-2xl bg-white/95 p-4 text-center font-semibold text-forest-800">
          This ticket is for an earlier picnic.
        </p>
      )}

      <div className="mt-5 grid gap-3 print:hidden sm:flex sm:flex-wrap sm:justify-center">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(`My picnic ticket: ${url}`)}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 hover:bg-sun-300"
        >
          <MessageCircle size={18} /> Save on WhatsApp
        </a>
        <button
          onClick={copy}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-white/70 px-6 py-3 font-bold text-white hover:bg-white/10"
        >
          {copied ? <Check size={18} /> : <Copy size={18} />} {copied ? 'Link copied' : 'Copy ticket link'}
        </button>
        {paid && (
          <button
            onClick={() => window.print()}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-white/70 px-6 py-3 font-bold text-white hover:bg-white/10"
          >
            <Printer size={18} /> Print
          </button>
        )}
      </div>
      <p className="mt-4 text-center text-sm text-forest-100 print:hidden">
        Tip: take a screenshot of your ticket so you can show it at the gate even without internet.
      </p>
    </>
  )
}

function Contacts({ contacts = [] }) {
  if (contacts.length === 0) return null
  return (
    <ul className="mt-4 grid gap-2 sm:grid-cols-2">
      {contacts.map(({ name, phone }, i) => (
        <li key={i}>
          <a
            href={phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : undefined}
            className="flex items-center gap-3 rounded-xl bg-forest-50 px-3 py-2.5 ring-1 ring-forest-200 hover:ring-forest-400"
          >
            <Phone size={18} className="shrink-0 text-forest-700" />
            <span className="min-w-0">
              <span className="block font-bold text-forest-900">{name}</span>
              <span className="block text-sm font-semibold text-forest-700">{phone}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

const gateErrors = {
  not_paid: 'Fee not paid — do not let in',
  already_checked_in: 'Already used — this ticket has entered',
  other_picnic: 'This ticket is for a different picnic',
  not_found: 'Ticket not found',
  invalid_key: 'This phone’s check-in key has expired. Ask the admin for a new volunteer link.',
  network: 'No internet — could not check. Try again.',
}

// Volunteer view: a big verdict and the check-in button
function GatePanel({ ticket, code, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = Boolean(ticket.picnic)
  const canEnter = ticket.status === 'Paid' && !ticket.checkedInAt && current

  async function checkIn() {
    setBusy(true)
    setError('')
    try {
      const checkedInAt = await checkInTicket(gateKey(), code)
      onChange({ ...ticket, checkedInAt })
    } catch (err) {
      if (err.code === 'already_checked_in') onChange({ ...ticket, checkedInAt: err.data.checkedInAt })
      setError(gateErrors[err.code] || 'Could not check in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  let tone = 'bg-red-600'
  let verdict = ticket.status === 'Cancelled' ? 'Cancelled ticket — do not let in' : gateErrors.not_paid
  if (!current) verdict = gateErrors.other_picnic
  else if (ticket.status === 'Paid' && ticket.checkedInAt) verdict = `Already used — entered ${timeText(ticket.checkedInAt)}`
  else if (canEnter) {
    tone = 'bg-forest-600'
    verdict = 'Valid ticket'
  }

  return (
    <div className={`mb-6 rounded-2xl p-5 text-white shadow-xl ${tone}`}>
      <p className="text-xs font-bold tracking-widest uppercase opacity-80">Gate check-in</p>
      <p className="mt-1 text-2xl font-extrabold sm:text-3xl">{verdict}</p>
      <p className="mt-1 text-lg font-semibold">
        {ticket.ticketNo ? `No. ${ticket.ticketNo} · ` : ''}
        {ticket.name}
        {ticket.department ? ` · ${ticket.department}` : ''} · mobile ending {ticket.phoneEnd}
      </p>
      {error && <p className="mt-2 rounded-lg bg-black/20 p-2 font-semibold">{error}</p>}
      {canEnter && (
        <button
          onClick={checkIn}
          disabled={busy}
          className="mt-4 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-lg font-extrabold text-forest-800 disabled:opacity-60"
        >
          {busy ? <LoaderCircle className="animate-spin" /> : <Check />} Mark as arrived
        </button>
      )}
      <Link
        to="/picnic/gate"
        className="mt-3 inline-block text-sm font-semibold underline opacity-90"
        onClick={() => window.scrollTo(0, 0)}
      >
        Check-in settings
      </Link>
    </div>
  )
}

// Volunteer setup at /picnic/gate#key=<key>: keeps the key on this phone so ticket pages show the check-in panel
export function PicnicGate() {
  const [state, setState] = useState('checking') // checking | ready | invalid | none | error
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get('key')
    const key = fromLink || gateKey()
    // The key is taken out of the address bar so it isn't shared by accident
    if (fromLink) window.history.replaceState(null, '', window.location.pathname)
    if (!key) return setState('none')
    verify(key)
  }, [])

  async function verify(key) {
    try {
      const ok = await verifyGateKey(key)
      if (ok) {
        setGateKey(key)
        setState('ready')
      } else {
        setGateKey(null)
        setState('invalid')
      }
    } catch {
      setState('error')
    }
  }

  const stop = () => {
    setGateKey(null)
    setState('none')
  }
  // Inside an app's built-in browser the key is stored there, but the camera opens tickets in Chrome or Safari
  const inAppBrowser = /WhatsApp|FBAN|FBAV|Instagram|Line\/|; wv\)/.test(navigator.userAgent)

  return (
    <section className="mx-auto max-w-xl px-4 py-12 sm:px-6 sm:py-16">
      <h1 className="font-display text-3xl text-forest-900">गेट चेक-इन</h1>
      <p className="mt-1 font-semibold text-forest-800/70">Picnic gate check-in for volunteers</p>

      <div className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-forest-100 sm:p-6">
        {state === 'checking' && (
          <p className="flex items-center gap-2 font-semibold text-forest-800">
            <LoaderCircle className="animate-spin" /> Checking the volunteer key…
          </p>
        )}
        {state === 'ready' && inAppBrowser && (
          <p className="mb-4 rounded-xl bg-red-50 p-3 font-semibold text-red-800 ring-1 ring-red-200">
            This page is open inside an app (like WhatsApp). Open the volunteer link in Chrome or Safari instead: tap ⋮
            or the share button → “Open in browser”. Otherwise scanned tickets won’t show the check-in button.
          </p>
        )}
        {state === 'ready' && (
          <>
            <p className="flex items-center gap-2 text-lg font-bold text-forest-700">
              <BadgeCheck /> This phone is ready for check-in
            </p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-forest-900/85">
              <li>Open your phone’s camera and point it at the QR code on a student’s ticket.</li>
              <li>Tap the link that appears. The ticket opens with a big green or red box at the top.</li>
              <li>Green “Valid ticket”: tap “Mark as arrived” and let them in. Red: do not let them in.</li>
            </ol>
            <p className="mt-3 text-sm text-forest-800/70">
              A ticket can be marked as arrived only once, so the same ticket can’t be used twice.
            </p>
            <button onClick={stop} className="mt-4 font-bold text-red-700 underline">
              Stop check-in on this phone
            </button>
          </>
        )}
        {state === 'invalid' && (
          <p className="font-semibold text-red-700">
            This volunteer link is not valid or has expired. Ask the admin for a new one.
          </p>
        )}
        {state === 'none' && (
          <p className="font-semibold text-forest-800">
            Check-in is off on this phone. Open the volunteer link the admin shared to turn it on.
          </p>
        )}
        {state === 'error' && (
          <p className="font-semibold text-red-700">Could not reach the server. Check the internet and reload this page.</p>
        )}
      </div>
    </section>
  )
}
