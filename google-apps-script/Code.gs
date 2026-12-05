// Receives the website's Contact and Join forms and adds each submission as a row in this spreadsheet.
// Also serves the website's /admin page: login, listing submissions and changing their status.
// Paste into Extensions → Apps Script of the Google Sheet, then deploy as a Web app (see setup steps).

// Each website form writes to its own tab; the tab and its header row are created on first use
const FORMS = {
  contact: {
    tab: 'Contact',
    fields: ['name', 'phone', 'email', 'subject', 'message', 'photos'],
    headers: ['Name', 'Mobile', 'Email', 'Subject', 'Message', 'Photos'],
    statuses: ['New', 'In progress', 'Resolved'],
    acceptsPhotos: true,
  },
  join: {
    tab: 'Membership',
    fields: ['name', 'phone', 'email', 'district', 'address', 'college', 'course', 'message'],
    headers: ['Name', 'Mobile', 'Email', 'District', 'Address', 'College / Institution / Common', 'Course / Class', 'Why join'],
    statuses: ['New', 'Contacted', 'Approved', 'Rejected'],
  },
}

// An email goes here for every new submission. Set to '' to turn notifications off.
const NOTIFY_EMAIL = 'adivasichhatrasanghjh@gmail.com'

const STATUS_HEADER = 'Status'
const SESSION_HOURS = 8
const MAX_FAILED_LOGINS = 5
const LOCKOUT_SECONDS = 15 * 60
const ADMIN_ACTIONS = ['login', 'list', 'update', 'galleryList', 'galleryUpload', 'galleryUpdate', 'galleryDelete']

// Photos attached to Contact messages (sent as photo1..photo3, base64 JPEG) go to a private Drive folder
const UPLOAD_FOLDER_NAME = 'ACS Website Uploads'
const MAX_PHOTOS = 3
const MAX_PHOTO_BYTES = 3 * 1024 * 1024

function doPost(e) {
  const params = e.parameter
  if (ADMIN_ACTIONS.indexOf(params.action) >= 0) return reply(handleAdmin(params))

  const form = getForm(params.form)
  if (!form) return reply({ ok: false, error: 'Unknown form' })

  // Hidden "website" field is invisible to people; bots that fill it are dropped silently
  if (params.website) return reply({ ok: true })

  // Photo links are always produced here, never taken from the request
  const input = Object.assign({}, params, { photos: form.acceptsPhotos ? savePhotos(params) : '' })
  const values = form.fields.map((field) => clean(input[field]))
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = getSheet(form, true)
    // Place each value under its header, so tabs whose columns were added later still line up
    const row = [new Date()]
    form.headers.forEach((header, i) => {
      row[columnFor(sheet, header) - 1] = values[i]
    })
    row[statusColumn(sheet) - 1] = form.statuses[0]
    sheet.appendRow(Array.from(row, (cell) => (cell === undefined ? '' : cell)))
  } finally {
    lock.releaseLock()
  }

  // The row is already saved, so a failed email (e.g. daily quota reached) must not report failure,
  // otherwise the visitor retries and the submission is stored twice
  if (NOTIFY_EMAIL) {
    try {
      const lines = form.headers.map((header, i) => `${header}: ${values[i]}`)
      MailApp.sendEmail(NOTIFY_EMAIL, `New website ${form.tab} submission: ${values[0]}`, lines.join('\n'))
    } catch (err) {
      console.error(err)
    }
  }

  return reply({ ok: true })
}

// ?action=gallery serves the photos the admin uploaded for the home page gallery.
// Opening the web app URL without it just confirms it is running.
function doGet(e) {
  if (e && e.parameter && e.parameter.action === 'gallery') return reply({ ok: true, photos: publicGallery() })
  return reply({ ok: true, service: 'Adivasi Chhatra Sangh website forms' })
}

// ---------- Admin ----------

// Login is open; list and update need a valid session token
function handleAdmin(params) {
  try {
    if (params.action === 'login') return login(params.password)
    if (!verifyToken(params.token)) return { ok: false, error: 'unauthorized' }
    if (params.action === 'galleryList') return { ok: true, photos: listGallery(true) }
    if (params.action === 'galleryUpload') return uploadGalleryPhoto(params)
    if (params.action === 'galleryUpdate') return updateGalleryPhoto(params)
    if (params.action === 'galleryDelete') return deleteGalleryPhoto(params)
    return params.action === 'list' ? listSubmissions() : updateStatus(params)
  } catch (err) {
    console.error(err)
    return { ok: false, error: 'server_error' }
  }
}

function login(password) {
  const props = PropertiesService.getScriptProperties()
  const hash = props.getProperty('ADMIN_HASH')
  const salt = props.getProperty('ADMIN_SALT')
  const secret = props.getProperty('TOKEN_SECRET')
  if (!hash || !salt || !secret) return { ok: false, error: 'password_not_set' }

  // Apps Script can't see the caller's IP, so failed attempts are counted globally.
  // The lock stops parallel guesses from slipping past the counter.
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const cache = CacheService.getScriptCache()
    const failures = Number(cache.get('failed_logins') || 0)
    if (failures >= MAX_FAILED_LOGINS) return { ok: false, error: 'locked' }

    if (!safeEqual(hashPassword(String(password || ''), salt), hash)) {
      cache.put('failed_logins', String(failures + 1), LOCKOUT_SECONDS)
      return { ok: false, error: failures + 1 >= MAX_FAILED_LOGINS ? 'locked' : 'wrong_password' }
    }
    cache.remove('failed_logins')
  } finally {
    lock.releaseLock()
  }
  return { ok: true, token: makeToken(secret) }
}

// Both tabs with every row; the sheet row number is the id used by update
function listSubmissions() {
  const forms = {}
  Object.keys(FORMS).forEach((key) => {
    const form = FORMS[key]
    const result = { tab: form.tab, fields: form.fields, headers: form.headers, statuses: form.statuses, rows: [] }
    forms[key] = result

    const sheet = getSheet(form, false)
    if (!sheet || sheet.getLastRow() < 2) return
    const width = sheet.getLastColumn()
    const data = sheet.getRange(1, 1, sheet.getLastRow(), width).getValues()
    const sheetHeaders = data[0].map((h) => String(h).trim())
    // Find columns by header name; a column the tab doesn't have yet reads as empty
    const cols = form.headers.map((header) => sheetHeaders.indexOf(header))
    const statusIndex = sheetHeaders.indexOf(STATUS_HEADER)

    for (let r = 1; r < data.length; r++) {
      const cells = data[r]
      if (cells.every((cell) => cell === '' || cell === null)) continue
      const values = {}
      form.fields.forEach((field, i) => {
        values[field] = cols[i] >= 0 ? cellText(cells[cols[i]]) : ''
      })
      result.rows.push({
        id: r + 1,
        submittedAt: cellText(cells[0]),
        status: (statusIndex >= 0 && cellText(cells[statusIndex])) || form.statuses[0],
        values,
      })
    }
  })
  return { ok: true, forms }
}

function updateStatus(params) {
  const form = getForm(params.form)
  if (!form) return { ok: false, error: 'Unknown form' }
  if (form.statuses.indexOf(params.status) < 0) return { ok: false, error: 'Invalid status' }
  if (!/^\d+$/.test(String(params.row || ''))) return { ok: false, error: 'Invalid row' }
  const row = Number(params.row)

  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = getSheet(form, false)
    if (!sheet || row < 2 || row > sheet.getLastRow()) return { ok: false, error: 'Invalid row' }
    // If rows were deleted/sorted in the sheet since the page loaded, the row number may point elsewhere
    if (params.submittedAt && cellText(sheet.getRange(row, 1).getValue()) !== params.submittedAt) {
      return { ok: false, error: 'row_changed' }
    }
    sheet.getRange(row, statusColumn(sheet)).setValue(params.status)
  } finally {
    lock.releaseLock()
  }
  return { ok: true }
}

// ---------- Admin password (set from the Sheet menu, never stored in code) ----------

function onOpen() {
  SpreadsheetApp.getUi().createMenu('ACS Admin').addItem('Set admin password', 'setAdminPassword').addToUi()
}

function setAdminPassword() {
  const ui = SpreadsheetApp.getUi()
  const response = ui.prompt(
    'Set admin password',
    'New password for the website admin page (at least 10 characters).\nSaving it logs out everyone who is currently logged in.',
    ui.ButtonSet.OK_CANCEL
  )
  if (response.getSelectedButton() !== ui.Button.OK) return
  const password = response.getResponseText()
  if (password.length < 10) {
    ui.alert('The password must be at least 10 characters. Nothing was changed.')
    return
  }

  const salt = Utilities.getUuid() + Utilities.getUuid()
  PropertiesService.getScriptProperties().setProperties({
    ADMIN_SALT: salt,
    ADMIN_HASH: hashPassword(password, salt),
    // A fresh signing secret invalidates every token issued before
    TOKEN_SECRET: [Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid()].join(''),
  })
  CacheService.getScriptCache().remove('failed_logins')
  ui.alert('Admin password saved. Use it to log in at /admin on the website.')
}

// ---------- Photo uploads ----------

// Saves photo1..photoN as JPEG files and returns their Drive links, one per line.
// Files stay private to the Drive owner; anything that isn't a JPEG or is too large is skipped.
function savePhotos(params) {
  const links = []
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH.mm.ss')
  const who = String(params.name || 'unknown').replace(/[\\/:*?"<>|\r\n]/g, '').trim().slice(0, 40)
  for (let i = 1; i <= MAX_PHOTOS; i++) {
    const data = params[`photo${i}`]
    if (!data) continue
    let bytes
    try {
      bytes = Utilities.base64Decode(data)
    } catch (err) {
      continue
    }
    // Apps Script bytes are signed, so mask before checking the JPEG start marker FF D8
    const isJpeg = bytes.length > 2 && (bytes[0] & 0xff) === 0xff && (bytes[1] & 0xff) === 0xd8
    if (!isJpeg || bytes.length > MAX_PHOTO_BYTES) continue
    const file = uploadFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', `${stamp} ${who} ${i}.jpg`))
    links.push(file.getUrl())
  }
  return links.join('\n')
}

function uploadFolder() {
  return savedFolder('UPLOAD_FOLDER_ID', UPLOAD_FOLDER_NAME)
}

// A folder created on first use and remembered by id in Script properties, so renaming or moving it is fine
function savedFolder(propKey, name) {
  const props = PropertiesService.getScriptProperties()
  const id = props.getProperty(propKey)
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id)
      if (!folder.isTrashed()) return folder
    } catch (err) {
      // Folder was deleted; make a new one below
    }
  }
  const folder = DriveApp.createFolder(name)
  props.setProperty(propKey, folder.getId())
  return folder
}

// Run once from the Apps Script editor after pasting this code: grants the Drive permission and creates the folders
function authorize() {
  console.log(`Contact photo uploads go to: ${uploadFolder().getUrl()}`)
  console.log(`Gallery photos go to: ${galleryFolder().getUrl()}`)
}

// ---------- Gallery (photos the admin uploads for the home page) ----------

// One row per photo in the Gallery tab; the file itself is in a Drive folder that anyone with the link can view,
// since the website shows it straight from Drive. Hiding a photo only takes it off the website.
const GALLERY_TAB = 'Gallery'
const GALLERY_HEADERS = ['Uploaded at', 'File ID', 'Caption', 'Event', 'Event date', 'Width', 'Height', 'Visible']
const GALLERY_FOLDER_NAME = 'ACS Website Gallery'
const MAX_GALLERY_BYTES = 4 * 1024 * 1024
// The public list is cached; admin changes clear it, edits typed into the sheet show within this time
const GALLERY_CACHE_KEY = 'gallery_public'
const GALLERY_CACHE_SECONDS = 10 * 60

function galleryFolder() {
  return savedFolder('GALLERY_FOLDER_ID', GALLERY_FOLDER_NAME)
}

function gallerySheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
  let sheet = spreadsheet.getSheetByName(GALLERY_TAB)
  if (!sheet) {
    sheet = spreadsheet.insertSheet(GALLERY_TAB)
    sheet.appendRow(GALLERY_HEADERS)
    sheet.getRange(1, 1, 1, GALLERY_HEADERS.length).setFontWeight('bold')
    sheet.setFrozenRows(1)
    // Plain text, so Sheets keeps the event date as typed instead of turning it into a date-time
    sheet.getRange(1, GALLERY_HEADERS.indexOf('Event date') + 1, sheet.getMaxRows(), 1).setNumberFormat('@')
  }
  return sheet
}

// Newest first; hidden photos are left out unless includeHidden
function listGallery(includeHidden) {
  const sheet = gallerySheet()
  if (sheet.getLastRow() < 2) return []
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, GALLERY_HEADERS.length).getValues()
  const tz = Session.getScriptTimeZone()
  return data
    .filter((cells) => cells[1])
    .map((cells) => ({
      id: String(cells[1]),
      uploadedAt: cellText(cells[0]),
      caption: String(cells[2]),
      event: String(cells[3]),
      date: cells[4] instanceof Date ? Utilities.formatDate(cells[4], tz, 'yyyy-MM-dd') : String(cells[4]),
      w: Number(cells[5]) || 1280,
      h: Number(cells[6]) || 960,
      visible: String(cells[7]).trim() !== 'No',
    }))
    .filter((photo) => includeHidden || photo.visible)
    .reverse()
}

function publicGallery() {
  const cache = CacheService.getScriptCache()
  const cached = cache.get(GALLERY_CACHE_KEY)
  if (cached) return JSON.parse(cached)
  const photos = listGallery(false).map(({ id, caption, event, date, w, h }) => ({ id, caption, event, date, w, h }))
  try {
    cache.put(GALLERY_CACHE_KEY, JSON.stringify(photos), GALLERY_CACHE_SECONDS)
  } catch (err) {
    // Over the 100 KB cache limit: still served, just not cached
  }
  return photos
}

// photo: base64 JPEG (data URL prefix allowed); caption required; event and date (yyyy-mm-dd) optional
function uploadGalleryPhoto(params) {
  const caption = clean(params.caption).slice(0, 300)
  if (!caption) return { ok: false, error: 'caption_required' }
  const date = String(params.date || '')
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'invalid_date' }

  let bytes
  try {
    bytes = Utilities.base64Decode(String(params.photo || '').replace(/^data:image\/jpeg;base64,/, ''))
  } catch (err) {
    return { ok: false, error: 'invalid_photo' }
  }
  // Apps Script bytes are signed, so mask before checking the JPEG start marker FF D8
  const isJpeg = bytes.length > 2 && (bytes[0] & 0xff) === 0xff && (bytes[1] & 0xff) === 0xd8
  if (!isJpeg || bytes.length > MAX_GALLERY_BYTES) return { ok: false, error: 'invalid_photo' }

  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH.mm.ss')
  const title = caption.replace(/[\\/:*?"<>|\r\n']/g, '').trim().slice(0, 40)
  const file = galleryFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', `${stamp} ${title}.jpg`))
  file.setDescription(caption)
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW)
  } catch (err) {
    // The account doesn't allow link sharing, so the website couldn't show the photo
    console.error(err)
    file.setTrashed(true)
    return { ok: false, error: 'sharing_blocked' }
  }

  const size = (value) => Math.min(Math.max(Math.round(Number(value)) || 0, 1), 10000)
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    gallerySheet().appendRow([new Date(), file.getId(), caption, clean(params.event).slice(0, 150), date, size(params.w), size(params.h), 'Yes'])
  } finally {
    lock.releaseLock()
  }
  CacheService.getScriptCache().remove(GALLERY_CACHE_KEY)
  return { ok: true, photo: listGallery(true)[0] }
}

function updateGalleryPhoto(params) {
  if (params.visible !== 'Yes' && params.visible !== 'No') return { ok: false, error: 'invalid_value' }
  return changeGalleryRow(params.id, (sheet, row) => {
    sheet.getRange(row, GALLERY_HEADERS.indexOf('Visible') + 1).setValue(params.visible)
  })
}

// Removes the row and moves the Drive file to the trash (recoverable there for 30 days)
function deleteGalleryPhoto(params) {
  return changeGalleryRow(params.id, (sheet, row) => {
    sheet.deleteRow(row)
    try {
      DriveApp.getFileById(params.id).setTrashed(true)
    } catch (err) {
      console.error(err) // Already gone from Drive
    }
  })
}

// Finds the photo's row by Drive file id, so only files listed in the Gallery tab can be changed
function changeGalleryRow(id, change) {
  const fileId = String(id || '')
  if (!fileId) return { ok: false, error: 'not_found' }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = gallerySheet()
    if (sheet.getLastRow() < 2) return { ok: false, error: 'not_found' }
    const ids = sheet.getRange(2, GALLERY_HEADERS.indexOf('File ID') + 1, sheet.getLastRow() - 1, 1).getValues()
    const index = ids.findIndex(([value]) => String(value) === fileId)
    if (index < 0) return { ok: false, error: 'not_found' }
    change(sheet, index + 2)
  } finally {
    lock.releaseLock()
  }
  CacheService.getScriptCache().remove(GALLERY_CACHE_KEY)
  return { ok: true }
}

// ---------- Helpers ----------

function getForm(key) {
  return Object.prototype.hasOwnProperty.call(FORMS, key) ? FORMS[key] : null
}

function getSheet(form, create) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
  let sheet = spreadsheet.getSheetByName(form.tab)
  if (!sheet && create) {
    const headers = ['Submitted at', ...form.headers, STATUS_HEADER]
    sheet = spreadsheet.insertSheet(form.tab)
    sheet.appendRow(headers)
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold')
    sheet.setFrozenRows(1)
  }
  return sheet
}

// 1-based column of a header; adds the header at the end for tabs created before that column existed
function columnFor(sheet, header) {
  const width = Math.max(sheet.getLastColumn(), 1)
  const headers = sheet.getRange(1, 1, 1, width).getValues()[0].map((h) => String(h).trim())
  const index = headers.indexOf(header)
  if (index >= 0) return index + 1
  const col = sheet.getLastColumn() + 1
  sheet.getRange(1, col).setValue(header).setFontWeight('bold')
  return col
}

function statusColumn(sheet) {
  return columnFor(sheet, STATUS_HEADER)
}

function cellText(value) {
  if (value instanceof Date) return value.toISOString()
  return value === null || value === undefined ? '' : String(value)
}

function hashPassword(password, salt) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + password, Utilities.Charset.UTF_8)
  return Utilities.base64Encode(digest)
}

// Token = base64url({exp}) + '.' + base64url(HMAC-SHA256 of that payload)
function makeToken(secret) {
  const payload = Utilities.base64EncodeWebSafe(
    JSON.stringify({ exp: Date.now() + SESSION_HOURS * 60 * 60 * 1000 }),
    Utilities.Charset.UTF_8
  )
  return `${payload}.${sign(payload, secret)}`
}

function verifyToken(token) {
  const secret = PropertiesService.getScriptProperties().getProperty('TOKEN_SECRET')
  if (!secret || typeof token !== 'string') return false
  const parts = token.split('.')
  if (parts.length !== 2 || !safeEqual(sign(parts[0], secret), parts[1])) return false
  try {
    const json = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()
    const exp = JSON.parse(json).exp
    return typeof exp === 'number' && exp > Date.now()
  } catch (err) {
    return false
  }
}

function sign(payload, secret) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret))
}

// Compares every character so the time taken doesn't reveal how much matched
function safeEqual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Caps length, and stops text starting with = + - @ from being run as a spreadsheet formula
function clean(value) {
  const text = String(value || '').trim().slice(0, 5000)
  return /^[=+\-@]/.test(text) ? `'${text}` : text
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON)
}
