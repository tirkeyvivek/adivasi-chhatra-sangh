import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, CircleAlert, Copy, Download, Hourglass, IndianRupee, LoaderCircle, Send } from 'lucide-react'
import QrCode from './QrCode'
import { submitPayment, upiLink } from '../picnicApi'

// Each message in Hindi first, then English
const errorText = {
  invalid_utr: [
    'UTR 12 अंकों का होता है। अपने UPI ऐप में भुगतान की जानकारी में नंबर देखें।',
    'The UTR is 12 digits. Check the number in your UPI app’s payment details.',
  ],
  utr_used: [
    'यह UTR किसी दूसरी बुकिंग में दिया जा चुका है। जाँच लें कि सही नंबर कॉपी किया है।',
    'This UTR is already given for another booking. Check that you copied the right number.',
  ],
  already_paid: [
    'इस बुकिंग का भुगतान पहले ही हो चुका है। टिकट देखने के लिए ऊपर Refresh दबाएँ।',
    'This booking is already marked paid. Tap Refresh at the top to see your ticket.',
  ],
  cancelled: ['यह बुकिंग रद्द हो चुकी है। कृपया आयोजकों को फ़ोन करें।', 'This booking was cancelled. Please call the organisers.'],
  other_picnic: ['यह बुकिंग पिछली पिकनिक की है।', 'This booking is for an earlier picnic.'],
  not_found: ['यह टिकट लिंक सही नहीं है।', 'This ticket link is not valid.'],
  network: [
    'सर्वर से जुड़ नहीं पाए। इंटरनेट जाँचें और फिर से कोशिश करें।',
    'Could not reach the server. Check your internet connection and try again.',
  ],
  not_configured: ['इस वेबसाइट पर अभी भुगतान चालू नहीं है।', 'Payments are not set up on this website yet.'],
}
const sendFailed = ['UTR नहीं भेज पाए। फिर से कोशिश करें।', 'Could not send the UTR. Please try again.']

// Phones and tablets: the QR on the same screen can't be scanned, so it is saved to the gallery instead
const isPhone =
  typeof navigator !== 'undefined' &&
  (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))

// A Hindi line with its English under it, smaller
function Bi({ hi, en }) {
  return (
    <>
      <span className="block">{hi}</span>
      <span className="mt-0.5 block text-[0.9em] font-normal opacity-75">{en}</span>
    </>
  )
}

// The QR as a PNG with the payee and amount under it, to save to the phone's gallery.
// UPI apps can scan a QR from a gallery photo.
function qrPng(link, caption) {
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  const count = qr.getModuleCount()
  const cell = 10
  const margin = 4 * cell
  const width = count * cell + margin * 2
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = width + 70
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#000'
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) if (qr.isDark(r, c)) ctx.fillRect(margin + c * cell, margin + r * cell, cell, cell)
  }
  ctx.font = 'bold 26px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(caption, width / 2, width + 30, width - 20)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

// Payment step for a booking whose fee is not paid yet: pay by UPI, then send the payment's UTR.
// picnic: { amount, contribution, upiId, upiName }. utr: the UTR already sent, if any.
export default function UpiPayment({ code, name, picnic, utr, onSent }) {
  const [editing, setEditing] = useState(!utr)
  const [value, setValue] = useState('')
  const [status, setStatus] = useState('idle') // idle | sending
  const [error, setError] = useState(null) // [hindi, english]
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)

  // VITE_TEST_UPI_AMOUNT (e.g. 1 in .env.local) asks for a small real payment while testing with npm run dev.
  // It is ignored in the built website, so the live site always asks for the Contribution amount.
  const testAmount = import.meta.env.DEV ? Number(import.meta.env.VITE_TEST_UPI_AMOUNT) : 0
  const amount = testAmount > 0 ? testAmount : picnic.amount
  const amountText = amount ? `₹${amount}` : picnic.contribution
  const payee = picnic.upiName || picnic.upiId
  const link = upiLink({ upiId: picnic.upiId, upiName: picnic.upiName, amount, note: `ACS Picnic ${name}` })

  async function copyId() {
    try {
      await navigator.clipboard.writeText(picnic.upiId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('UPI ID कॉपी करें / Copy the UPI ID:', picnic.upiId)
    }
  }

  async function saveQr() {
    const blob = await qrPng(link, `Pay ${amountText || ''} to ${payee}`.replace(/\s+/g, ' '))
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'acs-picnic-upi-qr.png'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setSaved(true)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('sending')
    setError(null)
    try {
      const sent = await submitPayment(code, value.replace(/\s/g, ''))
      onSent(sent)
      setEditing(false)
      setValue('')
    } catch (err) {
      setError(errorText[err.code] || sendFailed)
    } finally {
      setStatus('idle')
    }
  }

  if (utr && !editing) {
    return (
      <div className="mt-5 rounded-2xl bg-white p-5 sm:p-6">
        <p className="flex items-center gap-2 text-lg font-bold text-forest-800">
          <Hourglass className="shrink-0 text-earth-500" /> भुगतान की जाँच हो रही है
        </p>
        <p className="mt-2 text-forest-900/80">पुष्टि होते ही इसी पेज पर आपका टिकट दिखेगा।</p>
        <p className="mt-2 text-sm text-forest-800/75">
          UTR <span className="font-mono font-bold">{utr}</span> ·{' '}
          <button type="button" onClick={() => setEditing(true)} className="font-bold text-forest-700 underline">
            बदलें
          </button>
        </p>
      </div>
    )
  }

  const button =
    'inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 py-3 font-bold disabled:opacity-60'
  const outline = `${button} bg-white text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100`
  const panel = 'flex flex-col rounded-2xl bg-forest-50 p-4 ring-1 ring-forest-100 sm:p-5'
  const stepHeading = 'flex items-center gap-2 text-sm font-extrabold tracking-wide text-forest-700 uppercase'
  const stepNumber =
    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-forest-700 text-xs font-extrabold text-white'

  return (
    <div className="mt-5 rounded-2xl bg-white p-4 sm:p-6">
      <p className="flex items-center gap-2 text-lg font-bold text-earth-600">
        <CircleAlert className="shrink-0" /> टिकट के लिए शुल्क जमा करें
      </p>

      {/* Side by side from tablet width up; stacked on phones */}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section className={panel} aria-labelledby="pay-step-1">
          <h2 id="pay-step-1" className={stepHeading}>
            <span className={stepNumber}>1</span> Pay by UPI
          </h2>
          <div className="mt-3 flex items-center gap-4">
            <QrCode
              value={link}
              label={`UPI QR code to pay ${amountText || ''} to ${payee}`}
              className="w-32 shrink-0 rounded-lg bg-white ring-1 ring-forest-200 sm:w-40"
            />
            <div className="min-w-0">
              {amountText && (
                <p className="flex items-center text-3xl font-extrabold text-forest-900">
                  <IndianRupee size={26} className="shrink-0" />
                  {amount || amountText}
                </p>
              )}
              <p className="mt-1 font-bold text-forest-900">{payee}</p>
              <p className="font-mono text-sm font-bold [overflow-wrap:anywhere] text-forest-800">{picnic.upiId}</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-forest-800/80">
            {/* No upi:// "pay with app" button: banks decline those payments to a personal UPI ID, while scanning a
                QR (also from the gallery) or paying to a typed UPI ID works. */}
            {isPhone
              ? 'QR सेव करें और UPI ऐप में गैलरी से स्कैन करें, या UPI ID कॉपी करके भुगतान करें।'
              : 'फ़ोन के किसी भी UPI ऐप से QR स्कैन करें।'}
          </p>
          <div className="mt-auto grid gap-2 pt-3 sm:flex sm:flex-wrap">
            {isPhone && (
              <button type="button" onClick={saveQr} className={`${button} bg-forest-700 text-white hover:bg-forest-800`}>
                {saved ? <Check size={18} /> : <Download size={18} />}{' '}
                {saved ? 'QR saved' : 'Save QR'}
              </button>
            )}
            <button type="button" onClick={copyId} className={outline}>
              {copied ? <Check size={18} /> : <Copy size={18} />}{' '}
              {copied ? 'UPI ID copied' : 'Copy UPI ID'}
            </button>
          </div>
        </section>

        <section className={panel} aria-labelledby="pay-step-2">
          <h2 id="pay-step-2" className={stepHeading}>
            <span className={stepNumber}>2</span> Send the UTR number
          </h2>
          <p className="mt-3 text-sm text-forest-800/80">भुगतान के बाद UPI ऐप में भुगतान खोलें और 12 अंकों का नंबर यहाँ डालें:</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl bg-white p-3 text-sm ring-1 ring-forest-100">
            <dt className="font-semibold text-forest-900">PhonePe</dt>
            <dd className="text-forest-800">UTR</dd>
            <dt className="font-semibold text-forest-900">Google Pay</dt>
            <dd className="text-forest-800">UPI transaction ID</dd>
            <dt className="font-semibold text-forest-900">Paytm</dt>
            <dd className="text-forest-800">UPI Ref. No.</dd>
          </dl>
          <form onSubmit={handleSubmit} className="mt-auto pt-3">
            <label className="block">
              <span className="sr-only">12-digit UTR</span>
              <input
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/[^\d\s]/g, ''))}
                required
                inputMode="numeric"
                autoComplete="off"
                maxLength={16}
                pattern="\s*(\d\s*){12}"
                title="12 अंकों का UTR नंबर / 12-digit UTR number"
                placeholder="12-digit UTR"
                className="min-h-12 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-4 py-2.5 font-mono text-lg tracking-wider text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200"
              />
            </label>
            <button
              type="submit"
              disabled={status === 'sending'}
              className={`${button} mt-2 w-full bg-sun-400 text-forest-950 hover:bg-sun-300`}
            >
              {status === 'sending' ? <LoaderCircle size={18} className="animate-spin" /> : <Send size={18} />}
              {status === 'sending' ? 'Sending…' : 'Send UTR'}
            </button>
            {error && (
              <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
                <Bi hi={error[0]} en={error[1]} />
              </p>
            )}
            {utr && (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="mt-3 text-left text-sm font-bold text-forest-700 underline"
              >
                पहले भेजा UTR ({utr}) ही रखें
              </button>
            )}
          </form>
        </section>
      </div>
    </div>
  )
}
