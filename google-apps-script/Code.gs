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
// Picnic booking requests are not emailed to NOTIFY_EMAIL: they show under Tickets in the website admin,
// and a free Gmail account can only send about 100 emails a day. Set to true to get an email for each one.
const NOTIFY_PICNIC_BOOKINGS = false

const STATUS_HEADER = 'Status'
const SESSION_HOURS = 8
const MAX_FAILED_LOGINS = 5
const LOCKOUT_SECONDS = 15 * 60
const ADMIN_ACTIONS = [
  'login', 'list', 'update',
  'galleryList', 'galleryUpload', 'galleryUpdate', 'galleryDelete',
  'picnicGet', 'picnicSave',
  'picnicBookings', 'picnicBookingUpdate', 'picnicGateLink',
]
// Picnic actions anyone can call: request a booking, send the UPI payment's UTR for it, find a ticket by its
// Booking ID and mobile number, and (with a volunteer key) check a ticket in at the gate
const PICNIC_PUBLIC_ACTIONS = ['picnicBook', 'picnicPayment', 'picnicFind', 'picnicCheckIn', 'picnicGateVerify']

// Photos attached to Contact messages (sent as photo1..photo3, base64 JPEG) go to a private Drive folder
const UPLOAD_FOLDER_NAME = 'ACS Website Uploads'
const MAX_PHOTOS = 3
const MAX_PHOTO_BYTES = 3 * 1024 * 1024

function doPost(e) {
  const params = e.parameter
  if (ADMIN_ACTIONS.indexOf(params.action) >= 0) return reply(handleAdmin(params))
  if (PICNIC_PUBLIC_ACTIONS.indexOf(params.action) >= 0) return reply(handlePicnicPublic(params))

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

// ?action=gallery serves the photos the admin uploaded for the home page gallery,
// ?action=picnic the picnic page. Opening the web app URL without either just confirms it is running.
function doGet(e) {
  const action = e && e.parameter && e.parameter.action
  if (action === 'gallery') return reply({ ok: true, photos: publicGallery() })
  if (action === 'picnic') return reply(Object.assign({ ok: true }, publicPicnic()))
  if (action === 'picnicTicket') return reply(handlePicnicPublic({ action, code: e.parameter.code }))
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
    if (params.action === 'picnicGet') {
      const picnic = readPicnic()
      return { ok: true, saved: picnic !== null, picnic }
    }
    if (params.action === 'picnicSave') return savePicnic(params)
    if (params.action === 'picnicBookings') return listBookings()
    if (params.action === 'picnicBookingUpdate') return updateBooking(params)
    if (params.action === 'picnicGateLink') return gateLink(params.renew === 'Yes')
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
  console.log(`Picnic banners go to: ${picnicFolder().getUrl()}`)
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

// ---------- Picnic page ----------

// The whole page is one JSON object in cell A2 of the Picnic tab, edited from /admin.
// Banner files are in a Drive folder that anyone with the link can view, like the gallery.
const PICNIC_TAB = 'Picnic'
const PICNIC_FOLDER_NAME = 'ACS Website Picnic'
const MAX_BANNER_BYTES = 5 * 1024 * 1024
const PICNIC_CACHE_KEY = 'picnic_public'
const PICNIC_CACHE_SECONDS = 10 * 60
const PICNIC_MAX_ITEMS = 20
const PICNIC_MAX_BANNERS = 4
// Photos cycling under the ticket at the top of the Picnic page
const PICNIC_MAX_PHOTOS = 8
// Banners that ship with the website (public/photos/...) may be kept without uploading them again
const STATIC_BANNER = /^\/photos\/[\w\/-]+$/

function picnicFolder() {
  return savedFolder('PICNIC_FOLDER_ID', PICNIC_FOLDER_NAME)
}

function picnicCell(create) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
  let sheet = spreadsheet.getSheetByName(PICNIC_TAB)
  if (!sheet) {
    if (!create) return null
    sheet = spreadsheet.insertSheet(PICNIC_TAB)
    sheet.getRange('A1').setValue('Picnic page settings. Edit them from the website admin page, not here.').setFontWeight('bold')
    sheet.getRange('A2').setNumberFormat('@')
  }
  return sheet.getRange('A2')
}

// The saved settings, or null if the admin has never saved them
function readPicnic() {
  const cell = picnicCell(false)
  const text = cell ? String(cell.getValue()) : ''
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch (err) {
    console.error(err)
    return null
  }
}

// saved: false tells the website to use its built-in copy; picnic is null while the page is switched off
function publicPicnic() {
  const cache = CacheService.getScriptCache()
  const cached = cache.get(PICNIC_CACHE_KEY)
  if (cached) return JSON.parse(cached)
  const picnic = readPicnic()
  const result = { saved: picnic !== null, picnic: picnic && picnic.published ? picnic : null }
  try {
    cache.put(PICNIC_CACHE_KEY, JSON.stringify(result), PICNIC_CACHE_SECONDS)
  } catch (err) {
    // Over the 100 KB cache limit: still served, just not cached
  }
  return result
}

// params.data: the settings as JSON. Its banners and photos lists, in display order, hold for each image either
// { id } to keep an uploaded image, { src, w, h } to keep one bundled with the website, or { upload: n }
// for a new image sent as params.upload<n> (base64 JPEG) with uploadW<n>/uploadH<n>; n counts across both lists.
// Uploaded images left out of the lists are moved to the Drive trash.
function savePicnic(params) {
  let input
  try {
    input = JSON.parse(String(params.data || ''))
  } catch (err) {
    return { ok: false, error: 'invalid_data' }
  }
  if (!input || typeof input !== 'object') return { ok: false, error: 'invalid_data' }
  const picnic = cleanPicnic(input)
  if (picnic.date && !/^\d{4}-\d{2}-\d{2}$/.test(picnic.date)) return { ok: false, error: 'invalid_date' }
  const entries = (Array.isArray(input.banners) ? input.banners : []).slice(0, PICNIC_MAX_BANNERS)
  const photoEntries = (Array.isArray(input.photos) ? input.photos : []).slice(0, PICNIC_MAX_PHOTOS)
  const size = (value) => Math.min(Math.max(Math.round(Number(value)) || 0, 1), 10000)

  // New images are uploaded before anything is saved; if one fails, the others are trashed and nothing changes
  const uploaded = {}
  for (const entry of entries.concat(photoEntries)) {
    const slot = entry && String(entry.upload)
    if (!/^\d{1,2}$/.test(slot || '') || uploaded[slot] || !params[`upload${slot}`]) continue
    const result = uploadBanner(params[`upload${slot}`], photoEntries.indexOf(entry) >= 0 ? 'photo' : 'banner')
    if (!result.ok) {
      Object.keys(uploaded).forEach((key) => trashFile(uploaded[key].id))
      return result
    }
    uploaded[slot] = { id: result.id, w: size(params[`uploadW${slot}`]), h: size(params[`uploadH${slot}`]) }
  }

  let oldIds = []
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const saved = readPicnic()
    const savedImages = ((saved && saved.banners) || []).concat((saved && saved.photos) || [])
    const used = {}
    // The images of one list as saved: uploaded now, kept from before, or bundled with the website,
    // each with the description (alt text) the admin gave it
    const resolve = (list) =>
      list
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null
          let image = null
          if (entry.upload !== undefined) image = uploaded[String(entry.upload)] || null
          // Only images this script stored can be kept by id, never a file id sent by the browser
          else if (entry.id) image = savedImages.find((b) => b.id && b.id === String(entry.id)) || null
          else if (STATIC_BANNER.test(String(entry.src || ''))) {
            image = { src: String(entry.src), w: size(entry.w), h: size(entry.h) }
          }
          if (!image) return null
          const copy = Object.assign({}, image)
          delete copy.alt
          const alt = String(entry.alt || '').trim().slice(0, 200)
          if (alt) copy.alt = alt
          return copy
        })
        .filter((image) => {
          const key = image && (image.id || image.src)
          if (!key || used[key]) return false
          used[key] = true
          return true
        })
    picnic.banners = resolve(entries)
    picnic.photos = resolve(photoEntries)
    oldIds = savedImages.filter((b) => b.id && !used[b.id]).map((b) => b.id)
    // A postponed picnic keeps its bookings. A date change after the old date has passed is a new picnic,
    // so the old bookings stay with the old date.
    if (saved && saved.date && picnic.date && saved.date !== picnic.date && saved.date >= todayText()) {
      moveBookings(saved.date, picnic.date)
    }
    picnicCell(true).setValue(JSON.stringify(picnic))
    SpreadsheetApp.flush()
  } catch (err) {
    Object.keys(uploaded).forEach((key) => trashFile(uploaded[key].id))
    throw err
  } finally {
    lock.releaseLock()
  }

  oldIds.forEach(trashFile)
  CacheService.getScriptCache().remove(PICNIC_CACHE_KEY)
  return { ok: true, picnic }
}

// Saves one banner or photo (kind) to the link-shared picnic folder: { ok, id } or { ok: false, error }
function uploadBanner(data, kind) {
  let bytes
  try {
    bytes = Utilities.base64Decode(String(data).replace(/^data:image\/jpeg;base64,/, ''))
  } catch (err) {
    return { ok: false, error: 'invalid_photo' }
  }
  // Apps Script bytes are signed, so mask before checking the JPEG start marker FF D8
  const isJpeg = bytes.length > 2 && (bytes[0] & 0xff) === 0xff && (bytes[1] & 0xff) === 0xd8
  if (!isJpeg || bytes.length > MAX_BANNER_BYTES) return { ok: false, error: 'invalid_photo' }
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH.mm.ss')
  const file = picnicFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', `${stamp} picnic ${kind || 'banner'}.jpg`))
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW)
  } catch (err) {
    // The account doesn't allow link sharing, so the website couldn't show the banner
    console.error(err)
    file.setTrashed(true)
    return { ok: false, error: 'sharing_blocked' }
  }
  return { ok: true, id: file.getId() }
}

function trashFile(id) {
  try {
    DriveApp.getFileById(id).setTrashed(true)
  } catch (err) {
    console.error(err) // Already gone from Drive
  }
}

// Keeps only the known fields, as trimmed text of limited length; the banners and photos are set by savePicnic
function cleanPicnic(input) {
  const text = (value, max) => String(value === null || value === undefined ? '' : value).trim().slice(0, max)
  const list = (value, toItem) =>
    (Array.isArray(value) ? value : [])
      .slice(0, PICNIC_MAX_ITEMS)
      .map((item) => toItem(item && typeof item === 'object' ? item : { text: item }))
      .filter((item) => Object.keys(item).some((key) => item[key]))
  const mapUrl = text(input.mapUrl, 500)
  const whatsappUrl = text(input.whatsappUrl, 300)
  const upiId = text(input.upiId, 100).replace(/\s/g, '')

  return {
    published: input.published === true,
    titleHi: text(input.titleHi, 100),
    title: text(input.title, 100),
    subtitle: text(input.subtitle, 300),
    date: text(input.date, 10),
    time: text(input.time, 100),
    venue: text(input.venue, 200),
    mapUrl: /^https:\/\//.test(mapUrl) ? mapUrl : '',
    contribution: text(input.contribution, 100),
    // UPI ID the fee is paid to (e.g. 98xxxxxxxx@ybl) and the name its UPI app shows; '' = pay the contacts instead
    upiId: UPI_ID.test(upiId) ? upiId : '',
    upiName: text(input.upiName, 60),
    seatsNote: text(input.seatsNote, 150),
    bookingOpen: input.bookingOpen === true,
    bookingNote: text(input.bookingNote, 500),
    ticketStart: /^\d{1,6}$/.test(text(input.ticketStart, 6)) ? text(input.ticketStart, 6) : '1',
    seatsLeft: /^\d{1,5}$/.test(text(input.seatsLeft, 5)) ? text(input.seatsLeft, 5) : '',
    whatsappUrl: /^https:\/\/(chat\.whatsapp\.com|wa\.me)\//.test(whatsappUrl) ? whatsappUrl : '',
    about: text(input.about, 2000),
    contacts: list(input.contacts, (item) => ({
      name: text(item.name, 100),
      phone: text(item.phone, 20).replace(/[^\d+\s-]/g, ''),
    })),
    activities: list(input.activities, (item) => ({ title: text(item.title, 100), text: text(item.text, 300) })),
    schedule: list(input.schedule, (item) => ({ time: text(item.time, 50), text: text(item.text, 300) })),
    bring: list(input.bring, (item) => text(item.text, 200)).filter(Boolean),
    rules: list(input.rules, (item) => text(item.text, 200)).filter(Boolean),
    banners: [],
    photos: [],
  }
}

// ---------- Picnic bookings and tickets ----------

// One row per booking request in the Picnic Bookings tab. The code is the secret in the ticket link;
// the admin marks a booking Paid once the fee is collected, which gives it the next ticket number.
const BOOKING_TAB = 'Picnic Bookings'
const BOOKING_HEADERS = [
  'Booked at', 'Code', 'Picnic date', 'Name', 'Department / College', 'Mobile',
  'Status', 'Ticket no.', 'Fee paid', 'Paid at', 'Checked in at',
  // Added later, so they come after the first columns of tabs made before them
  'Email', 'University', 'Address', 'Course', 'Session',
  // The UPI transaction reference the student sent after paying, for the admin to match in the bank app
  'UTR', 'UTR sent at',
  // Short ID the student can note down (ACS-7K3P9Q); with the mobile number it finds the ticket again
  'Booking ID',
  'Gender', 'Food',
  // Chosen from the form's list or typed; 'Department / College' then holds just the department
  'College',
]
const GENDERS = ['Male', 'Female', 'Other']
const FOODS = ['Veg', 'Non-veg']
const BOOKING_STATUSES = ['Pending', 'Paid', 'Cancelled']
const UPI_ID = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,64}$/
// A UPI payment's UTR (also called UPI reference or transaction ID) is 12 digits
const UTR = /^\d{12}$/
// Booking IDs use letters and digits that can't be mixed up when read out or typed (no 0/O, 1/I/L)
const BOOKING_ID_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const BOOKING_ID = /^ACS-[A-HJKMNP-Z2-9]{6}$/
// At most this many ticket searches per 10 minutes from everyone together
const FIND_RATE_KEY = 'picnic_find_rate'
const FIND_RATE_LIMIT = 300
const MAX_BOOKINGS = 3000
const BOOKING_CODE = /^[0-9a-f]{32}$/
// At most this many booking requests per 10 minutes from everyone together, and emails for the first few
const BOOKING_RATE_KEY = 'picnic_book_rate'
const BOOKING_RATE_SECONDS = 10 * 60
const BOOKING_RATE_LIMIT = 150
const BOOKING_EMAIL_LIMIT = 15

function handlePicnicPublic(params) {
  try {
    if (params.action === 'picnicBook') return bookPicnic(params)
    if (params.action === 'picnicTicket') return ticketView(params.code)
    if (params.action === 'picnicPayment') return submitPayment(params)
    if (params.action === 'picnicFind') return findTicket(params)
    if (params.action === 'picnicGateVerify') return { ok: verifyGateKey(params.key) }
    if (params.action === 'picnicCheckIn') return checkInTicket(params)
    return { ok: false, error: 'unknown_action' }
  } catch (err) {
    console.error(err)
    return { ok: false, error: 'server_error' }
  }
}

function bookingSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet()
  let sheet = spreadsheet.getSheetByName(BOOKING_TAB)
  if (!sheet) {
    sheet = spreadsheet.insertSheet(BOOKING_TAB)
    sheet.appendRow(BOOKING_HEADERS)
    sheet.getRange(1, 1, 1, BOOKING_HEADERS.length).setFontWeight('bold')
    sheet.setFrozenRows(1)
  } else if (sheet.getLastColumn() < BOOKING_HEADERS.length) {
    // A tab made before the newer columns existed gets their headers
    const from = sheet.getLastColumn() + 1
    sheet
      .getRange(1, from, 1, BOOKING_HEADERS.length - from + 1)
      .setValues([BOOKING_HEADERS.slice(from - 1)])
      .setFontWeight('bold')
  }
  return sheet
}

// Every booking with its sheet row number
function readBookings(sheet) {
  if (sheet.getLastRow() < 2) return []
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, BOOKING_HEADERS.length).getValues()
  const asDate = (v) => (v instanceof Date ? Utilities.formatDate(v, PICNIC_TZ, 'yyyy-MM-dd') : String(v))
  const asNumber = (v) => (v === '' || !Number.isFinite(Number(v)) ? '' : Number(v))
  const asText = (v) => (v instanceof Date ? Utilities.formatDate(v, PICNIC_TZ, 'd/M/yyyy') : String(v))
  return data
    .map((cells, i) => ({
      row: i + 2,
      bookedAt: cellText(cells[0]),
      code: String(cells[1]),
      picnicDate: asDate(cells[2]),
      name: asText(cells[3]),
      department: asText(cells[4]),
      phone: String(cells[5]),
      status: BOOKING_STATUSES.indexOf(String(cells[6])) >= 0 ? String(cells[6]) : 'Pending',
      ticketNo: asNumber(cells[7]),
      fee: asNumber(cells[8]),
      paidAt: cellText(cells[9]),
      checkedInAt: cellText(cells[10]),
      email: asText(cells[11]),
      university: asText(cells[12]),
      address: asText(cells[13]),
      course: asText(cells[14]),
      session: asText(cells[15]),
      utr: String(cells[16]),
      utrAt: cellText(cells[17]),
      bookingId: String(cells[18]),
      gender: asText(cells[19]),
      food: asText(cells[20]),
      college: asText(cells[21]),
    }))
    .filter((b) => BOOKING_CODE.test(b.code))
}

// Each column's number format: text columns stay exactly as typed (no dates or numbers made of them)
const BOOKING_FORMATS = [
  'dd mmm yyyy, hh:mm', '@', '@', '@', '@', '@', '@', '0', '0', 'dd mmm yyyy, hh:mm', 'dd mmm yyyy, hh:mm',
  '@', '@', '@', '@', '@', '@', 'dd mmm yyyy, hh:mm', '@', '@', '@', '@',
]

// A Booking ID no other booking has
function newBookingId(bookings) {
  const used = {}
  bookings.forEach((b) => {
    used[b.bookingId] = true
  })
  for (;;) {
    let id = 'ACS-'
    for (let i = 0; i < 6; i++) id += BOOKING_ID_CHARS.charAt(Math.floor(Math.random() * BOOKING_ID_CHARS.length))
    if (!used[id]) return id
  }
}

// Bookings made before Booking IDs existed get one. Call while holding the script lock.
// Returns the bookings with their IDs.
function fillBookingIds(sheet) {
  const all = readBookings(sheet)
  const missing = all.filter((b) => !BOOKING_ID.test(b.bookingId))
  if (missing.length === 0) return all
  const column = BOOKING_HEADERS.indexOf('Booking ID') + 1
  missing.forEach((b) => {
    b.bookingId = newBookingId(all)
    sheet.getRange(b.row, column).setNumberFormat('@').setValue(b.bookingId)
  })
  SpreadsheetApp.flush()
  return all
}

function withLock(work) {
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    return work()
  } finally {
    lock.releaseLock()
  }
}

function appendBooking(sheet, values) {
  const row = sheet.getLastRow() + 1
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100)
  const range = sheet.getRange(row, 1, 1, BOOKING_HEADERS.length)
  range.setNumberFormats([BOOKING_FORMATS])
  range.setValues([values])
}

function setBookingCells(sheet, row, values) {
  Object.keys(values).forEach((header) => {
    sheet.getRange(row, BOOKING_HEADERS.indexOf(header) + 1).setValue(values[header])
  })
}

// Picnic dates are Indian dates, whatever time zone the script project is set to
const PICNIC_TZ = 'Asia/Kolkata'

function todayText() {
  return Utilities.formatDate(new Date(), PICNIC_TZ, 'yyyy-MM-dd')
}

// Indian mobile number as 10 digits, or '' if it isn't one
function mobileNumber(value) {
  const digits = String(value || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')
  return /^[6-9]\d{9}$/.test(digits) ? digits : ''
}

// The fee as a number taken from the contribution text ("₹499 per person" → 499), or ''
function defaultFee(picnic) {
  const match = /\d[\d,]*/.exec((picnic && picnic.contribution) || '')
  return match ? Number(match[0].replace(/,/g, '')) : ''
}

function bookPicnic(params) {
  // Hidden "website" field is invisible to people; bots that fill it are dropped silently
  if (params.website) return { ok: true, code: '' }
  const picnic = readPicnic()
  if (!picnic || !picnic.published || !picnic.bookingOpen || !picnic.date || picnic.date < todayText()) {
    return { ok: false, error: 'bookings_closed' }
  }
  const name = clean(params.name).slice(0, 100)
  const department = clean(params.department).slice(0, 150)
  const university = clean(params.university).slice(0, 150)
  const college = clean(params.college).slice(0, 150)
  const address = clean(params.address).slice(0, 300)
  const course = ['UG', 'PG'].indexOf(params.course) >= 0 ? params.course : ''
  const session = clean(params.session).slice(0, 20)
  const email = clean(params.email).slice(0, 150)
  const gender = GENDERS.indexOf(params.gender) >= 0 ? params.gender : ''
  const food = FOODS.indexOf(params.food) >= 0 ? params.food : ''
  // Email and address are required; university, college, course and session are optional.
  // Gender and food are required by the booking form; a request without them (a page from before those fields)
  // still books.
  if (!email) return { ok: false, error: 'email_required' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'invalid_email' }
  if (!address) return { ok: false, error: 'address_required' }
  if (params.gender && !gender) return { ok: false, error: 'gender_required' }
  if (params.food && !food) return { ok: false, error: 'food_required' }
  const phone = mobileNumber(params.phone)
  if (!name) return { ok: false, error: 'name_required' }
  if (!phone) return { ok: false, error: 'invalid_phone' }

  // A flood of requests (e.g. a script) is turned away so it can't fill every seat or use up the email quota
  const cache = CacheService.getScriptCache()
  const recent = Number(cache.get(BOOKING_RATE_KEY) || 0)
  if (recent >= BOOKING_RATE_LIMIT) return { ok: false, error: 'busy' }
  cache.put(BOOKING_RATE_KEY, String(recent + 1), BOOKING_RATE_SECONDS)

  const code = Utilities.getUuid().replace(/-/g, '')
  let bookingId
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = bookingSheet()
    const all = readBookings(sheet)
    const forPicnic = all.filter((b) => b.picnicDate === picnic.date)
    if (forPicnic.length >= MAX_BOOKINGS) return { ok: false, error: 'bookings_closed' }
    // One booking per mobile number; the link is not handed out again, so a number can't be used to look someone up
    // (finding a ticket needs its Booking ID as well)
    if (forPicnic.some((b) => b.phone === phone && b.status !== 'Cancelled')) return { ok: false, error: 'already_booked' }
    bookingId = newBookingId(all)
    appendBooking(sheet, [
      new Date(), code, picnic.date, name, department, phone, 'Pending', '', '', '', '',
      email, university, address, course, session, '', '', bookingId, gender, food, college,
    ])
    // Write now, before the lock is released, so a second request sees this booking
    SpreadsheetApp.flush()
  } finally {
    lock.releaseLock()
  }

  // Emails stop when bookings come in very fast; they all show under Tickets anyway
  if (NOTIFY_PICNIC_BOOKINGS && NOTIFY_EMAIL && recent < BOOKING_EMAIL_LIMIT) {
    try {
      MailApp.sendEmail(
        NOTIFY_EMAIL,
        `New picnic booking request: ${name}`,
        [
          `Name: ${name}`,
          `Gender: ${gender}`,
          `Food: ${food}`,
          `Mobile: ${phone}`,
          `Email: ${email}`,
          `University: ${university}`,
          `College: ${college}`,
          `Department: ${department}`,
          `Course: ${course}  Session: ${session}`,
          `Address: ${address}`,
          `Booking ID: ${bookingId}`,
        ].join('\n') + `\n\nMark it Paid in the website admin (Tickets) once the fee is received.`
      )
    } catch (err) {
      console.error(err)
    }
  }
  return { ok: true, code, bookingId }
}

// A student who lost the ticket link finds it again with the Booking ID and the mobile number used to book.
// Both must match, so an ID seen on someone's screenshot is not enough. Returns the ticket link's code.
function findTicket(params) {
  const cache = CacheService.getScriptCache()
  const recent = Number(cache.get(FIND_RATE_KEY) || 0)
  if (recent >= FIND_RATE_LIMIT) return { ok: false, error: 'busy' }
  cache.put(FIND_RATE_KEY, String(recent + 1), BOOKING_RATE_SECONDS)

  // "acs 7k3p9q", "7K3P9Q" and "ACS-7K3P9Q" are all accepted
  let id = String(params.bookingId || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (id.indexOf('ACS') === 0 && id.length === 9) id = id.slice(3)
  id = `ACS-${id}`
  const phone = mobileNumber(params.phone)
  if (!BOOKING_ID.test(id) || !phone) return { ok: false, error: 'not_found' }
  const sheet = bookingSheet()
  const booking = readBookings(sheet).find((b) => b.bookingId === id)
  if (!booking || booking.phone !== phone) return { ok: false, error: 'not_found' }
  return { ok: true, code: booking.code }
}

// What the ticket page shows. The mobile number is never sent back, only its last 4 digits.
function ticketView(code) {
  const key = String(code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  const sheet = bookingSheet()
  let booking = readBookings(sheet).find((b) => b.code === key)
  if (!booking) return { ok: false, error: 'not_found' }
  // A booking made before Booking IDs existed gets one the first time its ticket is opened
  if (!BOOKING_ID.test(booking.bookingId)) {
    booking = withLock(() => fillBookingIds(sheet)).find((b) => b.code === key)
  }
  const picnic = readPicnic()
  const current = picnic && picnic.date === booking.picnicDate
  return {
    ok: true,
    ticket: {
      bookingId: booking.bookingId,
      status: booking.status,
      name: booking.name,
      // As written on the ticket: "History, Marwari College, Ranchi"
      department: [booking.department, booking.college].filter(Boolean).join(', '),
      university: booking.university,
      phoneEnd: booking.phone.slice(-4),
      ticketNo: booking.status === 'Paid' ? booking.ticketNo : '',
      fee: booking.status === 'Paid' ? booking.fee : '',
      checkedInAt: booking.checkedInAt,
      picnicDate: booking.picnicDate,
      // The UTR the student sent, so the page shows "payment to verify" instead of asking again
      utr: booking.utr,
      // Details of the picnic the ticket is for, while it is still the current one
      picnic: current
        ? {
            titleHi: picnic.titleHi,
            title: picnic.title,
            venue: picnic.venue,
            time: picnic.time,
            contribution: picnic.contribution,
            contacts: picnic.contacts || [],
            amount: defaultFee(picnic),
            upiId: picnic.upiId || '',
            upiName: picnic.upiName || '',
          }
        : null,
    },
  }
}

// After paying by UPI the student sends the payment's 12-digit UTR. The booking stays Pending until the admin
// finds that UTR in the bank app and marks it Paid. A UTR can belong to one booking only. While the booking is
// Pending the student can send a corrected UTR.
function submitPayment(params) {
  const key = String(params.code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  const utr = String(params.utr || '').replace(/\s/g, '')
  if (!UTR.test(utr)) return { ok: false, error: 'invalid_utr' }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  let booking
  try {
    const sheet = bookingSheet()
    const all = readBookings(sheet)
    booking = all.find((b) => b.code === key)
    if (!booking) return { ok: false, error: 'not_found' }
    const picnic = readPicnic()
    if (!picnic || picnic.date !== booking.picnicDate) return { ok: false, error: 'other_picnic' }
    if (booking.status === 'Paid') return { ok: false, error: 'already_paid' }
    if (booking.status === 'Cancelled') return { ok: false, error: 'cancelled' }
    if (all.some((b) => b.code !== key && b.utr === utr && b.status !== 'Cancelled')) {
      return { ok: false, error: 'utr_used' }
    }
    // Rows made before the UTR column existed have no text format there, so the UTR would become a number
    sheet.getRange(booking.row, BOOKING_HEADERS.indexOf('UTR') + 1).setNumberFormat('@')
    setBookingCells(sheet, booking.row, { UTR: utr, 'UTR sent at': new Date() })
    SpreadsheetApp.flush()
  } finally {
    lock.releaseLock()
  }

  if (NOTIFY_PICNIC_BOOKINGS && NOTIFY_EMAIL) {
    try {
      MailApp.sendEmail(
        NOTIFY_EMAIL,
        `Picnic payment to verify: ${booking.name}`,
        `${booking.name} (mobile ${booking.phone}) says they paid by UPI.\nUTR: ${utr}\n\n` +
          `Find this UTR in the bank app, then mark the booking Paid in the website admin (Tickets).`
      )
    } catch (err) {
      console.error(err)
    }
  }
  return { ok: true, utr }
}

// At the gate: a volunteer's phone (holding the gate key) marks a paid ticket as used, once
function checkInTicket(params) {
  if (!verifyGateKey(params.key)) return { ok: false, error: 'invalid_key' }
  const key = String(params.code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = bookingSheet()
    const booking = readBookings(sheet).find((b) => b.code === key)
    if (!booking) return { ok: false, error: 'not_found' }
    const picnic = readPicnic()
    if (!picnic || picnic.date !== booking.picnicDate) return { ok: false, error: 'other_picnic' }
    if (booking.status !== 'Paid') return { ok: false, error: 'not_paid' }
    if (booking.checkedInAt) return { ok: false, error: 'already_checked_in', checkedInAt: booking.checkedInAt }
    const now = new Date()
    setBookingCells(sheet, booking.row, { 'Checked in at': now })
    // Write now, before the lock is released, so a second scan of the same ticket sees it
    SpreadsheetApp.flush()
    return { ok: true, checkedInAt: now.toISOString() }
  } finally {
    lock.releaseLock()
  }
}

function moveBookings(fromDate, toDate) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BOOKING_TAB)
  if (!sheet) return
  readBookings(sheet)
    .filter((b) => b.picnicDate === fromDate)
    .forEach((b) => setBookingCells(sheet, b.row, { 'Picnic date': toDate }))
}

// Admin: the bookings for the current picnic, newest first
function listBookings() {
  const picnic = readPicnic()
  const date = picnic ? picnic.date : ''
  const sheet = bookingSheet()
  // Bookings made before Booking IDs existed get one here
  const bookings = withLock(() => fillBookingIds(sheet))
    .filter((b) => b.picnicDate === date)
    .map((b) => {
      const copy = Object.assign({}, b)
      delete copy.row
      return copy
    })
    .reverse()
  return { ok: true, picnicDate: date, defaultFee: defaultFee(picnic), bookings }
}

// Admin: status Paid, Pending or Cancelled; clearCheckIn = 'Yes' lets a ticket in again;
// clearUtr = 'Yes' removes a UTR that matched no payment, so the student is asked for it again
function updateBooking(params) {
  const key = String(params.code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  if (params.status && BOOKING_STATUSES.indexOf(params.status) < 0) return { ok: false, error: 'invalid_value' }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = bookingSheet()
    const all = readBookings(sheet)
    const booking = all.find((b) => b.code === key)
    if (!booking) return { ok: false, error: 'not_found' }
    const changes = {}
    if (params.status) changes['Status'] = params.status
    if (params.status === 'Paid') {
      const picnic = readPicnic()
      if (booking.ticketNo === '') {
        // Next number for this picnic, starting from the admin's start number (so it can follow the paper ticket book)
        const start = Math.max(Number(picnic && picnic.ticketStart) || 1, 1)
        const used = all
          .filter((b) => b.picnicDate === booking.picnicDate && Number.isFinite(b.ticketNo))
          .map((b) => b.ticketNo)
        changes['Ticket no.'] = Math.max(start - 1, ...used) + 1
      }
      // Everyone pays the same fee: the amount in the picnic's contribution (e.g. ₹499)
      changes['Fee paid'] = defaultFee(picnic)
      if (!booking.paidAt) changes['Paid at'] = new Date()
    }
    if (params.clearCheckIn === 'Yes') changes['Checked in at'] = ''
    if (params.clearUtr === 'Yes') {
      changes['UTR'] = ''
      changes['UTR sent at'] = ''
    }
    setBookingCells(sheet, booking.row, changes)
    SpreadsheetApp.flush()
    const updated = readBookings(sheet).find((b) => b.code === key)
    delete updated.row
    return { ok: true, booking: updated }
  } finally {
    lock.releaseLock()
  }
}

// Admin: a key for gate volunteers, valid until the day after the picnic (at least 2 days from now).
// renew: cancel every key given out before and make a new one.
function gateLink(renew) {
  const secret = gateSecret(renew)
  const picnic = readPicnic()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((picnic && picnic.date) || '')
  const afterPicnic = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 2).getTime() : 0
  const exp = Math.max(afterPicnic, Date.now() + 2 * 24 * 60 * 60 * 1000)
  return { ok: true, key: makeToken(secret, exp, 'gate'), expires: new Date(exp).toISOString() }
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

// Token = base64url({exp, scope?}) + '.' + base64url(HMAC-SHA256 of that payload).
// Admin tokens have no scope; a scoped token (e.g. the gate volunteers' key) only works for that scope.
function makeToken(secret, exp, scope) {
  const body = { exp: exp || Date.now() + SESSION_HOURS * 60 * 60 * 1000 }
  if (scope) body.scope = scope
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify(body), Utilities.Charset.UTF_8)
  return `${payload}.${sign(payload, secret)}`
}

// The token's payload if it is genuine and not expired, else null. secret defaults to the admin one.
function readToken(token, secret) {
  secret = secret || PropertiesService.getScriptProperties().getProperty('TOKEN_SECRET')
  if (!secret || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2 || !safeEqual(sign(parts[0], secret), parts[1])) return null
  try {
    const json = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()
    const body = JSON.parse(json)
    return body && typeof body.exp === 'number' && body.exp > Date.now() ? body : null
  } catch (err) {
    return null
  }
}

function verifyToken(token) {
  const body = readToken(token)
  return Boolean(body) && !body.scope
}

// Volunteer keys are signed with their own secret, so the admin can cancel them all without changing the password
function gateSecret(renew) {
  const props = PropertiesService.getScriptProperties()
  let secret = props.getProperty('GATE_SECRET')
  if (!secret || renew) {
    secret = [Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid(), Utilities.getUuid()].join('')
    props.setProperty('GATE_SECRET', secret)
  }
  return secret
}

function verifyGateKey(key) {
  const body = readToken(key, gateSecret(false))
  return Boolean(body) && body.scope === 'gate'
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
