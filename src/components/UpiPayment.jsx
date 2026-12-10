import { useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, CircleAlert, Copy, Download, Hourglass, IndianRupee, LoaderCircle, Send, Smartphone } from 'lucide-react'
import QrCode from './QrCode'
import { submitPayment, upiLink } from '../picnicApi'

const errorText = {
  invalid_utr: 'The UTR is 12 digits. Check the number in your UPI app’s payment details.',
  utr_used: 'This UTR is already given for another booking. Check that you copied the right number.',
  already_paid: 'This booking is already marked paid. Tap Refresh at the top to see your ticket.',
  cancelled: 'This booking was cancelled. Please call the organisers.',
  other_picnic: 'This booking is for an earlier picnic.',
  not_found: 'This ticket link is not valid.',
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'Payments are not set up on this website yet.',
}

// Phones and tablets: a upi:// link opens the UPI apps there, and a QR on the same screen can't be scanned
const isPhone =
  typeof navigator !== 'undefined' &&
  (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))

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
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)

  const amount = picnic.amount
  const amountText = amount ? `₹${amount}` : picnic.contribution
  const payee = picnic.upiName || picnic.upiId
  const link = upiLink({ upiId: picnic.upiId, upiName: picnic.upiName, amount, note: `ACS Picnic ${name}` })

  async function copyId() {
    try {
      await navigator.clipboard.writeText(picnic.upiId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy the UPI ID:', picnic.upiId)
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
    setError('')
    try {
      const sent = await submitPayment(code, value.replace(/\s/g, ''))
      onSent(sent)
      setEditing(false)
      setValue('')
    } catch (err) {
      setError(errorText[err.code] || 'Could not send the UTR. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  if (utr && !editing) {
    return (
      <div className="mt-5 rounded-2xl bg-white p-5 sm:p-6">
        <p className="flex items-center gap-2 text-lg font-bold text-forest-800">
          <Hourglass className="shrink-0 text-earth-500" /> Payment sent — being checked
        </p>
        <p className="mt-2 text-forest-900/80">
          The organisers will match your UTR <span className="font-mono font-bold">{utr}</span> with the payment.
          When it is confirmed, this page shows your ticket number and QR code. Keep this link and check again later.
        </p>
        <button type="button" onClick={() => setEditing(true)} className="mt-3 font-bold text-forest-700 underline">
          Entered a wrong UTR? Change it
        </button>
      </div>
    )
  }

  const button =
    'inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 py-3 font-bold disabled:opacity-60'
  const outline = `${button} bg-forest-50 text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100`

  return (
    <div className="mt-5 rounded-2xl bg-white p-5 sm:p-6">
      <p className="flex items-center gap-2 text-lg font-bold text-earth-600">
        <CircleAlert className="shrink-0" /> Booking received — pay the fee to get your ticket
      </p>

      <h2 className="mt-5 text-sm font-extrabold tracking-wide text-forest-700 uppercase">Step 1 · Pay by UPI</h2>
      <div className="mt-3 grid items-center gap-5 sm:grid-cols-[auto_1fr]">
        <QrCode
          value={link}
          label={`UPI QR code to pay ${amountText || ''} to ${payee}`}
          className={`mx-auto rounded-lg ring-1 ring-forest-200 ${isPhone ? 'w-40' : 'w-52'}`}
        />
        <div className="min-w-0">
          {amountText && (
            <p className="flex items-center text-3xl font-extrabold text-forest-900">
              <IndianRupee size={26} className="shrink-0" />
              {amount || amountText}
            </p>
          )}
          <p className="mt-1 text-forest-900/80">
            to <span className="font-bold text-forest-900">{payee}</span>
          </p>
          <p className="mt-1 font-mono text-lg font-bold [overflow-wrap:anywhere] text-forest-800">{picnic.upiId}</p>
          {!isPhone && (
            <p className="mt-2 text-sm text-forest-800/75">
              Scan the QR code with GPay, PhonePe, Paytm or any UPI app on your phone.
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap">
        <button type="button" onClick={copyId} className={outline}>
          {copied ? <Check size={18} /> : <Copy size={18} />} {copied ? 'UPI ID copied' : 'Copy UPI ID'}
        </button>
        {isPhone && (
          <button type="button" onClick={saveQr} className={outline}>
            {saved ? <Check size={18} /> : <Download size={18} />} {saved ? 'QR saved' : 'Save QR'}
          </button>
        )}
        {isPhone && (
          <a href={link} className={`${button} bg-forest-700 text-white hover:bg-forest-800`}>
            <Smartphone size={18} /> Pay {amountText} with UPI app
          </a>
        )}
      </div>
      {isPhone && (
        <p className="mt-3 text-sm text-forest-800/75">
          Copy the UPI ID and pay in GPay, PhonePe or Paytm — or save the QR and in your UPI app tap “Scan QR” → choose
          it from the gallery. If saving doesn’t work, take a screenshot of the QR instead.
        </p>
      )}
      <p className="mt-3 rounded-xl bg-sun-300/30 p-3 text-sm font-semibold text-earth-600 ring-1 ring-sun-400/60">
        Before you pay, check that the amount is {amountText || 'the fee'} and the name shown is {payee}.
      </p>

      <h2 className="mt-6 text-sm font-extrabold tracking-wide text-forest-700 uppercase">
        Step 2 · Send the UTR number
      </h2>
      <form onSubmit={handleSubmit} className="mt-3">
        <label className="block">
          <span className="mb-1.5 block text-sm text-forest-900/80">
            After paying, open the payment in your UPI app and copy its 12-digit number: “UTR” in PhonePe, “UPI
            transaction ID” in Google Pay, “UPI Ref. No.” in Paytm.
          </span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/[^\d\s]/g, ''))}
              required
              inputMode="numeric"
              autoComplete="off"
              maxLength={16}
              pattern="\s*(\d\s*){12}"
              title="12-digit UTR number"
              placeholder="12-digit UTR"
              className="min-h-12 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-4 py-2.5 font-mono text-lg tracking-wider text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200 sm:max-w-xs"
            />
            <button
              type="submit"
              disabled={status === 'sending'}
              className={`${button} bg-sun-400 text-forest-950 hover:bg-sun-300`}
            >
              {status === 'sending' ? <LoaderCircle size={18} className="animate-spin" /> : <Send size={18} />}
              {status === 'sending' ? 'Sending…' : 'Send UTR'}
            </button>
          </div>
        </label>
        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
            {error}
          </p>
        )}
        {utr && (
          <button type="button" onClick={() => setEditing(false)} className="mt-3 text-sm font-bold text-forest-700 underline">
            Keep the UTR sent before ({utr})
          </button>
        )}
      </form>
    </div>
  )
}
