import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Check, Copy, LoaderCircle, Search } from 'lucide-react'
import { findTicket } from '../picnicApi'

// The booking's short ID with a copy button, and why to keep it
export function BookingIdNote({ bookingId, className = 'mt-4' }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(bookingId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Booking ID:', bookingId)
    }
  }

  return (
    <div className={`rounded-xl bg-forest-50 p-4 text-left ring-1 ring-forest-200 ${className}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-forest-800">Booking ID</span>
        <span className="font-mono text-xl font-extrabold tracking-wider text-forest-900">{bookingId}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 text-sm font-bold text-forest-700 hover:underline"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="mt-1 text-sm text-forest-900/75">इसे लिख लें — इससे और मोबाइल नंबर से टिकट फिर खोल सकते हैं।</p>
    </div>
  )
}

const findErrors = {
  not_found: [
    'इस Booking ID और मोबाइल नंबर से कोई बुकिंग नहीं मिली। दोनों जाँच कर फिर से कोशिश करें।',
    'No booking found with this Booking ID and mobile number. Check both and try again.',
  ],
  busy: [
    'अभी बहुत लोग टिकट खोज रहे हैं। कुछ मिनट बाद फिर कोशिश करें।',
    'Too many searches right now. Please try again in a few minutes.',
  ],
  network: [
    'सर्वर से जुड़ नहीं पाए। इंटरनेट जाँचें और फिर से कोशिश करें।',
    'Could not reach the server. Check your internet connection and try again.',
  ],
}
const findFailed = ['टिकट नहीं खोज पाए। फिर से कोशिश करें।', 'Could not search for the ticket. Please try again.']

const inputClass =
  'min-h-12 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-4 py-2.5 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

// "Already booked? Find your ticket": opens the ticket for a Booking ID and the mobile number it was booked with
export function FindTicket() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [bookingId, setBookingId] = useState('')
  const [phone, setPhone] = useState('')
  const [status, setStatus] = useState('idle') // idle | searching
  const [error, setError] = useState(null) // [hindi, english]

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('searching')
    setError(null)
    try {
      const code = await findTicket(bookingId, phone)
      navigate(`/picnic/ticket/${code}`)
      window.scrollTo(0, 0)
    } catch (err) {
      setError(findErrors[err.code] || findFailed)
      setStatus('idle')
    }
  }

  if (!open) {
    return (
      <p className="mt-4 text-center">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-forest-700 bg-white px-6 py-3 font-bold text-forest-800 shadow-lg shadow-forest-900/10 hover:bg-forest-50"
        >
          <Search size={18} /> Already booked? Find your ticket
        </button>
      </p>
    )
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto mt-6 max-w-2xl rounded-2xl bg-white p-5 text-left shadow-sm ring-1 ring-forest-200 sm:p-6"
    >
      <h3 className="flex items-center gap-2 text-xl font-bold text-forest-900">
        <Search className="text-earth-500" /> Find your ticket
      </h3>
      <p className="mt-1 text-sm text-forest-900/75">
        Enter the Booking ID you got when booking (like ACS-7K3P9Q) and the mobile number you booked with.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-forest-900">Booking ID</span>
          <input
            value={bookingId}
            onChange={(e) => setBookingId(e.target.value.toUpperCase())}
            required
            maxLength={14}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="ACS-XXXXXX"
            className={`${inputClass} font-mono tracking-wider`}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-forest-900">Mobile number</span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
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
      </div>
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          <span className="block font-semibold">{error[0]}</span>
          <span className="mt-0.5 block opacity-80">{error[1]}</span>
        </p>
      )}
      <button
        type="submit"
        disabled={status === 'searching'}
        className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-forest-700 px-6 py-3 font-bold text-white hover:bg-forest-800 disabled:opacity-60 sm:w-auto"
      >
        {status === 'searching' ? <LoaderCircle size={18} className="animate-spin" /> : <Search size={18} />}
        {status === 'searching' ? 'Searching…' : 'Find ticket'}
      </button>
    </form>
  )
}
