import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { CheckCircle2, CircleAlert, IndianRupee, LoaderCircle, Send, Ticket } from 'lucide-react'
import { picnicUniversities } from '../data/content'
import { payAndConfirm } from '../payment'
import { bookPicnic, payForBooking, saveBooking, savedBookings } from '../picnicApi'

const errorText = {
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'Online booking is not set up yet. Please call one of the numbers below.',
  bookings_closed: 'Online booking is closed. Please call one of the numbers below.',
  already_booked:
    'This mobile number already has a booking. Open the ticket link you got when you booked, or call one of the numbers below.',
  invalid_phone: 'Please enter a valid 10-digit mobile number.',
  name_required: 'Please enter your name.',
  email_required: 'Please enter your email address.',
  invalid_email: 'Please check your email address.',
  address_required: 'Please enter your address.',
  university_required: 'Please choose your university.',
  course_required: 'Please choose UG or PG.',
  busy: 'Too many bookings are coming in right now. Please try again in a few minutes.',
  payment_unavailable: 'Online payment is not working right now. Please try again in a few minutes.',
}

// '₹499 per person' → '₹499'
const feeLabel = (contribution) => {
  const match = /\d[\d,]*/.exec(contribution || '')
  return match ? `₹${match[0]}` : ''
}


const OTHER = 'Other'
const emptyForm = {
  name: '', phone: '', email: '', university: '', otherUniversity: '', department: '',
  course: '', session: '', address: '', website: '',
}

const inputClass =
  'min-h-12 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-4 py-2.5 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

// Booking request form on the Picnic page. A booking made on this device is shown instead, with its ticket link.
export default function PicnicBooking({ picnic }) {
  const mine = savedBookings().filter((b) => b.date === picnic.date)
  const [showForm, setShowForm] = useState(mine.length === 0)
  const navigate = useNavigate()
  const [booked, setBooked] = useState(null) // { code, name, unpaid } just made
  const [form, setForm] = useState(emptyForm)
  const [status, setStatus] = useState('idle') // idle | sending | paying
  const fee = feeLabel(picnic.contribution)
  const online = Boolean(picnic.payOnline)
  const [error, setError] = useState('')

  const field = (key) => ({
    value: form[key],
    onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })),
  })

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('sending')
    setError('')
    try {
      const { otherUniversity, ...fields } = form
      const university = form.university === OTHER ? otherUniversity.trim() : form.university
      const { code, payment } = await bookPicnic({ ...fields, university })
      if (code) saveBooking({ code, date: picnic.date, name: form.name.trim() })
      setForm(emptyForm)
      setShowForm(false)
      if (!payment) {
        setBooked({ code, name: form.name.trim() })
        return
      }
      setStatus('paying')
      let paid = false
      try {
        paid = await payAndConfirm(payment)
      } catch {
        // Couldn't open or confirm the payment; the booking stays, and can be paid from here or its ticket page
      }
      if (paid) navigate(`/picnic/ticket/${code}`)
      else setBooked({ code, name: form.name.trim(), unpaid: true })
    } catch (err) {
      setError(errorText[err.code] || 'Could not send your booking. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  // Try the payment again for the booking just made
  async function payAgain() {
    setStatus('paying')
    setError('')
    try {
      const { paid, payment } = await payForBooking(booked.code)
      if (paid || (payment && (await payAndConfirm(payment)))) navigate(`/picnic/ticket/${booked.code}`)
    } catch (err) {
      setError(errorText[err.code] || 'Could not open the payment. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  return (
    <div className="mx-auto max-w-2xl text-left">
      {booked?.unpaid && (
        <div role="status" className="rounded-2xl bg-white p-5 ring-2 ring-sun-400 sm:p-6">
          <p className="flex items-center gap-2 text-lg font-bold text-earth-600">
            <CircleAlert className="shrink-0" /> Payment not completed
          </p>
          <p className="mt-2 text-forest-900/80">
            Your seat is not booked until the fee is paid. If money was taken from your account, wait a minute and
            open your ticket: it updates by itself.
          </p>
          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
              {error}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={payAgain}
              disabled={status !== 'idle'}
              className="inline-flex min-h-12 items-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 hover:bg-sun-300 disabled:opacity-60"
            >
              {status === 'paying' ? <LoaderCircle size={18} className="animate-spin" /> : <IndianRupee size={18} />}
              {status === 'paying' ? 'Waiting for payment…' : `Pay ${fee} now`}
            </button>
            <Link
              to={`/picnic/ticket/${booked.code}`}
              className="inline-flex min-h-12 items-center gap-2 rounded-full px-6 py-3 font-bold text-forest-700 ring-1 ring-forest-200 hover:bg-forest-50"
            >
              <Ticket size={18} /> Open my booking
            </Link>
          </div>
        </div>
      )}

      {booked && !booked.unpaid && (
        <div role="status" className="rounded-2xl bg-white p-5 ring-2 ring-forest-500 sm:p-6">
          <p className="flex items-center gap-2 text-lg font-bold text-forest-800">
            <CheckCircle2 className="shrink-0 text-forest-600" /> Booking request received!
          </p>
          <p className="mt-2 text-forest-900/80">
            {picnic.contribution ? `Now pay the fee (${picnic.contribution}) ` : 'Now pay the fee '}
            to any of the contacts below. Your ticket is ready as soon as the fee is received. Keep the ticket link:
            it opens your ticket with its QR code.
          </p>
          {booked.code && (
            <Link
              to={`/picnic/ticket/${booked.code}`}
              className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-forest-700 px-6 py-3 font-bold text-white hover:bg-forest-800"
            >
              <Ticket size={18} /> Open my ticket
            </Link>
          )}
        </div>
      )}

      {!booked && mine.length > 0 && (
        <div className="rounded-2xl bg-white p-5 ring-1 ring-forest-200 sm:p-6">
          <p className="font-bold text-forest-900">Booked on this phone</p>
          <ul className="mt-3 space-y-2">
            {mine.map((b) => (
              <li key={b.code}>
                <Link
                  to={`/picnic/ticket/${b.code}`}
                  className="flex items-center justify-between gap-3 rounded-xl bg-forest-50 px-4 py-3 font-semibold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-bold">
                    <Ticket size={16} /> Open ticket
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!showForm && (
        <p className="mt-4 text-center">
          <button type="button" onClick={() => setShowForm(true)} className="font-bold text-forest-700 underline">
            Book a seat for someone else
          </button>
        </p>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="mt-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-forest-200 sm:p-6">
          <h3 className="flex items-center gap-2 text-xl font-bold text-forest-900">
            <Ticket className="text-earth-500" /> Book your seat
          </h3>
          {online ? (
            <p className="mt-1 text-forest-900/75">
              Fill in your details and pay {fee || 'the fee'} online (UPI, card or net banking). Your ticket with its QR
              code is ready as soon as the payment goes through.
            </p>
          ) : (
            picnic.bookingNote && <p className="mt-1 text-forest-900/75">{picnic.bookingNote}</p>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">
                Full name <span className="text-red-700">*</span>
              </span>
              <input {...field('name')} required maxLength={100} autoComplete="name" className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">
                Mobile number <span className="text-red-700">*</span>
              </span>
              <input
                {...field('phone')}
                type="tel"
                required
                inputMode="numeric"
                autoComplete="tel"
                maxLength={14}
                pattern="(\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}"
                title="10-digit mobile number"
                placeholder="10-digit mobile"
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">
                Email <span className="text-red-700">*</span>
              </span>
              <input {...field('email')} type="email" required maxLength={150} autoComplete="email" className={inputClass} />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">University</span>
              <select {...field('university')} className={inputClass}>
                <option value="">Choose your university</option>
                {picnicUniversities.map((u) => (
                  <option key={u}>{u}</option>
                ))}
                <option value={OTHER}>Other university</option>
              </select>
            </label>
            {form.university === OTHER && (
              <label className="block sm:col-span-2">
                <span className="mb-1.5 block text-sm font-semibold text-forest-900">University name</span>
                <input {...field('otherUniversity')} maxLength={150} className={inputClass} />
              </label>
            )}
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">College / Department</span>
              <input {...field('department')} maxLength={150} placeholder="e.g. History, Ranchi College" className={inputClass} />
            </label>
            <fieldset className="block">
              <legend className="mb-1.5 block text-sm font-semibold text-forest-900">Course</legend>
              <div className="grid grid-cols-2 gap-2">
                {['UG', 'PG'].map((c) => (
                  <label
                    key={c}
                    className={`flex min-h-12 cursor-pointer items-center justify-center rounded-xl border font-bold transition ${
                      form.course === c
                        ? 'border-forest-700 bg-forest-700 text-white'
                        : 'border-forest-200 bg-white text-forest-800 hover:border-forest-400'
                    }`}
                  >
                    <input
                      type="radio"
                      name="course"
                      value={c}
                      checked={form.course === c}
                      onChange={field('course').onChange}
                      className="sr-only"
                    />
                    {c}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">Session</span>
              <input {...field('session')} maxLength={20} placeholder="e.g. 2024-27" className={inputClass} />
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1.5 block text-sm font-semibold text-forest-900">
                Address <span className="text-red-700">*</span>
              </span>
              <textarea {...field('address')} required maxLength={300} rows={2} autoComplete="street-address" className={`${inputClass} resize-y`} />
            </label>
            {/* Hidden from people; bots fill it in */}
            <input {...field('website')} type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
          </div>

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={status !== 'idle'}
            className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 shadow-lg shadow-sun-500/20 hover:bg-sun-300 disabled:opacity-60 sm:w-auto"
          >
            {status !== 'idle' ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : online ? (
              <IndianRupee size={18} />
            ) : (
              <Send size={18} />
            )}
            {status === 'sending'
              ? 'Sending…'
              : status === 'paying'
                ? 'Waiting for payment…'
                : online
                  ? `Pay ${fee} & book my seat`
                  : 'Send booking request'}
          </button>
          <p className="mt-3 text-xs text-forest-800/70">
            Your details are seen only by the Sangh’s organisers, to confirm your seat.
            {online && ' Payments are handled securely by Cashfree.'}
          </p>
        </form>
      )}
    </div>
  )
}
