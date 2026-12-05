import { formsEndpoint, picnicDefaults } from './data/content'
import { driveImage } from './galleryApi'

// The picnic page's settings are saved by the Google Apps Script (see google-apps-script/Code.gs)
// and edited from /admin. picnicDefaults is used until the admin saves them for the first time.

// The picnic to show, or null when the admin has switched the page off.
// Falls back to picnicDefaults when nothing is saved yet or the server can't be reached.
export async function fetchPicnic() {
  if (!formsEndpoint) return picnicDefaults
  try {
    const res = await fetch(`${formsEndpoint}?action=picnic`)
    const data = await res.json()
    if (!data.ok || !data.saved) return picnicDefaults
    return data.picnic
  } catch {
    return picnicDefaults
  }
}

// ---------- Bookings and tickets ----------

// Error with a short code from the Apps Script: bookings_closed, already_booked, invalid_phone, not_found, ...
export class PicnicError extends Error {
  constructor(code, data = {}) {
    super(code)
    this.code = code
    this.data = data
  }
}

async function post(action, fields) {
  if (!formsEndpoint) throw new PicnicError('not_configured')
  let data
  try {
    const res = await fetch(formsEndpoint, { method: 'POST', body: new URLSearchParams({ ...fields, action }) })
    data = await res.json()
  } catch {
    throw new PicnicError('network')
  }
  if (!data.ok) throw new PicnicError(data.error || 'failed', data)
  return data
}

// Sends a booking request (name, phone, email, university, department, course, session, address, website).
// Resolves to { code, payment }: code opens the ticket; payment ({ orderId, sessionId, mode }) is set when the
// fee is paid online, to open Cashfree's payment window with.
export async function bookPicnic(fields) {
  const { code, payment = null } = await post('picnicBook', { ...fields, returnUrl: window.location.origin })
  return { code, payment }
}

// For a booking still unpaid: { paid: true } or { payment } to open the payment window again
export async function payForBooking(code) {
  const { paid = false, payment = null } = await post('picnicPay', { code, returnUrl: window.location.origin })
  return { paid, payment }
}

export async function fetchTicket(code) {
  if (!formsEndpoint) throw new PicnicError('not_configured')
  let data
  try {
    const res = await fetch(`${formsEndpoint}?action=picnicTicket&code=${encodeURIComponent(code)}`)
    data = await res.json()
  } catch {
    throw new PicnicError('network')
  }
  if (!data.ok) throw new PicnicError(data.error || 'failed')
  return data.ticket
}

export function ticketUrl(code) {
  return `${window.location.origin}/picnic/ticket/${code}`
}

// Bookings made on this device, so the Picnic page can show "your booking" again: [{ code, date, name }]
const BOOKINGS_KEY = 'acs-picnic-bookings'

export function savedBookings() {
  try {
    const list = JSON.parse(localStorage.getItem(BOOKINGS_KEY) || '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function saveBooking(booking) {
  try {
    const list = savedBookings().filter((b) => b.code !== booking.code)
    localStorage.setItem(BOOKINGS_KEY, JSON.stringify([booking, ...list].slice(0, 10)))
  } catch {
    // Storage blocked: the booking still exists, the link just isn't remembered
  }
}

// ---------- Gate check-in (volunteers) ----------

// The volunteer key is kept on the phone that opened the gate link; it only allows checking tickets in
const GATE_KEY = 'acs-picnic-gate-key'

export function gateKey() {
  try {
    return localStorage.getItem(GATE_KEY)
  } catch {
    return null
  }
}

export function setGateKey(key) {
  try {
    if (key) localStorage.setItem(GATE_KEY, key)
    else localStorage.removeItem(GATE_KEY)
  } catch {
    // ignore
  }
}

export async function verifyGateKey(key) {
  try {
    await post('picnicGateVerify', { key })
    return true
  } catch (err) {
    if (err.code === 'network' || err.code === 'not_configured') throw err
    return false
  }
}

// Resolves with the check-in time; rejects with not_paid, already_checked_in (data.checkedInAt), invalid_key, ...
export async function checkInTicket(key, code) {
  const { checkedInAt } = await post('picnicCheckIn', { key, code })
  return checkedInAt
}

// '2026-12-20' → '20/12/2026', as written on the paper tickets
export function shortDate(date) {
  const day = parseDate(date)
  if (!day) return date || ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(day.getDate())}/${pad(day.getMonth() + 1)}/${day.getFullYear()}`
}

// Small and large URLs of a banner: an uploaded Drive file ({ id }) or one bundled with the site ({ src })
export function bannerUrls(banner) {
  if (banner.id) return { sm: driveImage(banner.id, 1200), lg: driveImage(banner.id, Math.min(banner.w, 2400)) }
  return { sm: `${banner.src}-sm.webp`, lg: `${banner.src}-lg.webp` }
}

function parseDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '')
  if (!match) return null
  const [, y, m, d] = match.map(Number)
  return new Date(y, m - 1, d)
}

// '2026-12-20' → 'Sunday, 20 December 2026'
export function formatPicnicDate(date) {
  const day = parseDate(date)
  if (!day) return date || ''
  return day.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

// Whole days from today to the date: 0 is today, negative is past, null if there is no valid date
export function daysUntil(date) {
  const day = parseDate(date)
  if (!day) return null
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((day - today) / (24 * 60 * 60 * 1000))
}
