import { formsEndpoint } from './data/content'

// Talks to the admin actions of the Google Apps Script (see google-apps-script/Code.gs).
// The session token only ever travels in the POST body, never in a URL.

const TOKEN_KEY = 'acs-admin-token'

// Error with a short code: not_configured, network, wrong_password, locked, password_not_set, unauthorized, ...
export class AdminError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export function getToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function setToken(token) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token)
  } catch {
    // Storage blocked (private mode etc.) — the session simply won't survive a reload
  }
}

export function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    // ignore
  }
}

async function call(action, fields) {
  if (!formsEndpoint) throw new AdminError('not_configured')
  const body = new URLSearchParams({ ...fields, action })
  let data
  try {
    const res = await fetch(formsEndpoint, { method: 'POST', body })
    data = await res.json()
  } catch {
    throw new AdminError('network')
  }
  if (!data.ok) {
    if (data.error === 'unauthorized') clearToken()
    throw new AdminError(data.error || 'failed')
  }
  return data
}

export async function login(password) {
  const { token } = await call('login', { password })
  setToken(token)
}

export async function listSubmissions() {
  const { forms } = await call('list', { token: getToken() || '' })
  return forms
}

export function updateStatus(form, row, status, submittedAt) {
  return call('update', { token: getToken() || '', form, row: String(row), status, submittedAt })
}

// ---------- Gallery ----------

// Every uploaded photo, hidden ones included, newest first
export async function listGallery() {
  const { photos } = await call('galleryList', { token: getToken() || '' })
  return photos
}

// photo: JPEG data URL from compressPhoto; w/h: its size in pixels; event and date (yyyy-mm-dd) may be ''
export async function uploadGalleryPhoto({ photo, w, h, caption, event, date }) {
  const result = await call('galleryUpload', {
    token: getToken() || '',
    photo,
    w: String(w),
    h: String(h),
    caption,
    event,
    date,
  })
  return result.photo
}

export function setGalleryPhotoVisible(id, visible) {
  return call('galleryUpdate', { token: getToken() || '', id, visible: visible ? 'Yes' : 'No' })
}

export function deleteGalleryPhoto(id) {
  return call('galleryDelete', { token: getToken() || '', id })
}

// ---------- Picnic page ----------

// { saved, picnic }: saved is false until the admin saves the page for the first time
export async function getPicnic() {
  const { saved, picnic } = await call('picnicGet', { token: getToken() || '' })
  return { saved, picnic }
}

// { picnicDate, defaultFee, bookings }: booking requests for the current picnic, newest first
export async function listBookings() {
  const { picnicDate, defaultFee, bookings } = await call('picnicBookings', { token: getToken() || '' })
  return { picnicDate, defaultFee, bookings }
}

// changes: { status: 'Paid' | 'Pending' | 'Cancelled', clearCheckIn: true, clearUtr: true }.
// Returns the updated booking. The fee recorded for Paid is always the picnic's contribution amount.
export async function updateBooking(code, { status = '', clearCheckIn = false, clearUtr = false } = {}) {
  const fields = { token: getToken() || '', code, status }
  if (clearCheckIn) fields.clearCheckIn = 'Yes'
  if (clearUtr) fields.clearUtr = 'Yes'
  const { booking } = await call('picnicBookingUpdate', fields)
  return booking
}

// { key, expires }: the volunteers' gate key. renew cancels every key given out before.
export async function createGateKey(renew = false) {
  const fields = { token: getToken() || '' }
  if (renew) fields.renew = 'Yes'
  const { key, expires } = await call('picnicGateLink', fields)
  return { key, expires }
}

// data.banners, in display order: { id } or { src, w, h } to keep a banner, { upload: n } for uploads[n].
// uploads: [{ photo (base64 JPEG from compressPhoto), w, h }]. Returns the settings as saved.
export async function savePicnic(data, uploads = []) {
  const fields = { token: getToken() || '', data: JSON.stringify(data) }
  uploads.forEach(({ photo, w, h }, n) => {
    Object.assign(fields, { [`upload${n}`]: photo, [`uploadW${n}`]: String(w), [`uploadH${n}`]: String(h) })
  })
  const result = await call('picnicSave', fields)
  return result.picnic
}
