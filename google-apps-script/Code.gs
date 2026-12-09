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
    fields: [
      'name',
      'phone',
      'email',
      'district',
      'address',
      'college',
      'course',
      'message',
      'payment',
      'orderId',
      'receiptNo',
      'paymentRef',
    ],
    headers: [
      'Name',
      'Mobile',
      'Email',
      'District',
      'Address',
      'College / Institution / Common',
      'Course / Class',
      'Why join',
      'Payment',
      'Order ID',
      'Receipt No.',
      'Payment Ref',
    ],
    statuses: ['New', 'Contacted', 'Approved', 'Rejected'],
    takesFee: true,
  },
}

// Membership fee, collected through Cashfree. Payment is off until CASHFREE_APP_ID and CASHFREE_SECRET are set
// in Project Settings → Script properties; CASHFREE_MODE is 'sandbox' (default) or 'production'.
// The amount is fixed here, so nobody can change it from the browser.
const MEMBERSHIP_FEE = 21
// Printed on the receipt; change together with MEMBERSHIP_FEE
const MEMBERSHIP_FEE_WORDS = 'Twenty-one rupees only'
const CASHFREE_API_VERSION = '2026-01-01'
const CASHFREE_HOSTS = { sandbox: 'https://sandbox.cashfree.com', production: 'https://api.cashfree.com' }
// Unpaid orders close after this long; the visitor then has to fill the form again
const ORDER_HOURS = 24
const PAYMENT = { pending: 'Pending', paid: 'Paid', expired: 'Expired' }

// An email goes here for every new submission. Set to '' to turn notifications off.
const NOTIFY_EMAIL = 'adivasichhatrasanghjh@gmail.com'
// Paid memberships, picnic booking requests and picnic tickets paid online are not copied to NOTIFY_EMAIL:
// they show in the website admin, and a free Gmail account can only send about 100 emails a day, which are
// kept for the receipts and tickets students need. Set to true to get those copies again.
const NOTIFY_PAYMENTS = false

// Shown at the top of the fee receipt emailed to members after they pay
const RECEIPT_ORG = {
  name: 'Adivasi Chhatra Sangh, Jharkhand',
  regNo: '24/2015-16',
  address: 'Karamtoli, Ranchi, Jharkhand – 834001',
  phone: '+91 94315 20796',
  email: 'adivasichhatrasanghjh@gmail.com',
}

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
// Picnic actions anyone can call: request a booking, and (with a volunteer key) check a ticket in at the gate
const PICNIC_PUBLIC_ACTIONS = ['picnicBook', 'picnicPay', 'picnicCheckIn', 'picnicGateVerify']

// Photos attached to Contact messages (sent as photo1..photo3, base64 JPEG) go to a private Drive folder
const UPLOAD_FOLDER_NAME = 'ACS Website Uploads'
const MAX_PHOTOS = 3
const MAX_PHOTO_BYTES = 3 * 1024 * 1024

function doPost(e) {
  const params = e.parameter
  if (ADMIN_ACTIONS.indexOf(params.action) >= 0) return reply(handleAdmin(params))
  if (params.action === 'checkPayment') return reply(checkPayment(params.orderId))
  if (PICNIC_PUBLIC_ACTIONS.indexOf(params.action) >= 0) return reply(handlePicnicPublic(params))

  const form = getForm(params.form)
  if (!form) return reply({ ok: false, error: 'Unknown form' })

  // Hidden "website" field is invisible to people; bots that fill it are dropped silently
  if (params.website) return reply({ ok: true })

  // The fee order is created before the row is saved, so if Cashfree fails nothing is stored and the visitor can retry
  let order = null
  if (form.takesFee && cashfreeConfig()) {
    try {
      order = createOrder(params)
    } catch (err) {
      console.error(err)
      return reply({ ok: false, error: err.message === 'invalid_phone' ? 'invalid_phone' : 'payment_unavailable' })
    }
  }

  // Photo links and payment details are always produced here, never taken from the request
  const input = Object.assign({}, params, {
    photos: form.acceptsPhotos ? savePhotos(params) : '',
    payment: order ? PAYMENT.pending : '',
    orderId: order ? order.orderId : '',
    receiptNo: '',
    paymentRef: '',
  })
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

  // Applications that owe the fee are emailed once paid (see settleOrder)
  if (order) return reply({ ok: true, payment: { orderId: order.orderId, sessionId: order.sessionId, mode: order.mode } })
  notify(form, values)
  return reply({ ok: true })
}

// The row is already saved when this runs, so a failed email (e.g. daily quota reached) must not report failure,
// otherwise the visitor retries and the submission is stored twice
function notify(form, values) {
  if (!NOTIFY_EMAIL) return
  try {
    const lines = form.headers.map((header, i) => `${header}: ${values[i]}`)
    MailApp.sendEmail(NOTIFY_EMAIL, `New website ${form.tab} submission: ${values[0]}`, lines.join('\n'))
  } catch (err) {
    console.error(err)
  }
}

// ?action=gallery serves the photos the admin uploaded for the home page gallery,
// ?action=picnic the picnic page. Opening the web app URL without either just confirms it is running.
function doGet(e) {
  const action = e && e.parameter && e.parameter.action
  if (action === 'gallery') return reply({ ok: true, photos: publicGallery() })
  if (action === 'picnic') {
    // payOnline is added after the cache, which every deployment of this script shares
    const result = publicPicnic()
    const picnic = result.picnic && Object.assign({}, result.picnic, { payOnline: Boolean(cashfreeConfig()) })
    return reply(Object.assign({ ok: true }, result, { picnic }))
  }
  if (action === 'picnicTicket') return reply(handlePicnicPublic({ action, code: e.parameter.code }))
  return reply({ ok: true, service: 'Adivasi Chhatra Sangh website forms' })
}

// ---------- Membership fee (Cashfree) ----------

function cashfreeConfig() {
  const props = PropertiesService.getScriptProperties()
  const appId = props.getProperty('CASHFREE_APP_ID')
  const secret = props.getProperty('CASHFREE_SECRET')
  if (!appId || !secret) return null
  return { appId, secret, mode: props.getProperty('CASHFREE_MODE') === 'production' ? 'production' : 'sandbox' }
}

function cashfree(method, path, body) {
  const config = cashfreeConfig()
  const options = {
    method,
    muteHttpExceptions: true,
    headers: { 'x-client-id': config.appId, 'x-client-secret': config.secret, 'x-api-version': CASHFREE_API_VERSION },
  }
  if (body) {
    options.contentType = 'application/json'
    options.payload = JSON.stringify(body)
  }
  const res = UrlFetchApp.fetch(`${CASHFREE_HOSTS[config.mode]}/pg${path}`, options)
  if (res.getResponseCode() !== 200) throw new Error(`Cashfree ${res.getResponseCode()}: ${res.getContentText()}`)
  return JSON.parse(res.getContentText())
}

// Returns the order id plus the session id the website hands to Cashfree's payment popup
function createOrder(params) {
  // Cashfree needs a 10 digit mobile; accept +91 / spaces typed in front of it
  const phone = String(params.phone || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')
  if (!/^\d{10}$/.test(phone)) throw new Error('invalid_phone')

  const orderId = `ACS-${Utilities.getUuid()}`
  const expires = new Date(Date.now() + ORDER_HOURS * 60 * 60 * 1000)
  const customer = { customer_id: `M${phone}`, customer_phone: phone }
  const name = String(params.name || '').trim()
  if (name.length >= 3) customer.customer_name = name.slice(0, 100)
  const email = String(params.email || '').trim()
  if (validEmail(email) && email.length <= 100) customer.customer_email = email

  const body = {
    order_id: orderId,
    order_amount: MEMBERSHIP_FEE,
    order_currency: 'INR',
    customer_details: customer,
    order_note: 'Membership fee',
    order_expiry_time: Utilities.formatDate(expires, 'Asia/Kolkata', "yyyy-MM-dd'T'HH:mm:ssXXX"),
  }
  // Where Cashfree sends people back when it can't use the popup (some in-app browsers)
  const returnUrl = String(params.returnUrl || '')
  if (/^https:\/\/[^\s?#]+$/.test(returnUrl)) body.order_meta = { return_url: `${returnUrl}?order_id=${orderId}` }

  const order = cashfree('post', '/orders', body)
  return { orderId, sessionId: order.payment_session_id, mode: cashfreeConfig().mode }
}

// Called by the website after the payment popup closes, and when Cashfree sends someone back to /join
function checkPayment(orderId) {
  const id = String(orderId || '')
  const picnicOrder = PICNIC_ORDER.test(id)
  if (!picnicOrder && !/^ACS-[0-9a-f-]{36}$/.test(id)) return { ok: false, error: 'invalid_order' }
  if (!cashfreeConfig()) return { ok: false, error: 'payment_unavailable' }
  try {
    return Object.assign({ ok: true }, picnicOrder ? settlePicnicOrder(id) : settleOrder(id))
  } catch (err) {
    console.error(err)
    return { ok: false, error: 'server_error' }
  }
}

// Asks Cashfree for the order's status and records it in the Payment column.
// When the row first turns Paid it gets a receipt number, and the notification and receipt emails go out once.
function settleOrder(orderId) {
  const order = cashfree('get', `/orders/${orderId}`)
  const paid = order.order_status === 'PAID'
  const expired = order.order_status === 'EXPIRED' || order.order_status === 'TERMINATED'
  // Payment details for the receipt; if Cashfree can't give them now, the row is still marked Paid
  let payment = null
  if (paid) {
    try {
      payment = successfulPayment(orderId)
    } catch (err) {
      console.error(err)
    }
  }
  const form = FORMS.join
  const index = (field) => form.fields.indexOf(field)
  let values = null
  let justPaid = false

  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = getSheet(form, false)
    const row = sheet ? findOrderRow(sheet, orderId) : 0
    if (row) {
      values = rowValues(sheet, form, row)
      const next = paid ? PAYMENT.paid : expired ? PAYMENT.expired : values[index('payment')]
      if (next !== values[index('payment')]) {
        const updates = { payment: next }
        if (paid) {
          updates.receiptNo = nextReceiptNo()
          updates.paymentRef = payment ? paymentRef(payment) : ''
        }
        Object.keys(updates).forEach((field) => {
          sheet.getRange(row, columnFor(sheet, form.headers[index(field)])).setValue(updates[field])
          values[index(field)] = updates[field]
        })
        justPaid = paid
      }
    }
  } finally {
    lock.releaseLock()
  }
  if (justPaid) {
    if (NOTIFY_PAYMENTS) notify(form, values)
    // A failed receipt (no email given, quota reached) must not undo the payment; resend it from the Sheet menu
    try {
      sendReceipt(values, payment)
    } catch (err) {
      console.error(err)
    }
  }

  const field = (name) => (values ? values[index(name)] : '')
  return {
    paid,
    expired,
    name: field('name'),
    district: field('district'),
    // Lets the website reopen the popup for an order that is still open
    sessionId: paid || expired ? '' : order.payment_session_id,
    mode: cashfreeConfig().mode,
  }
}

// Runs every 15 minutes once installPaymentCheck has been run. Catches payments whose browser closed before
// the website could confirm them, and marks orders Expired once Cashfree closes them.
function checkPendingPayments() {
  if (!cashfreeConfig()) return
  checkPendingPicnicPayments()
  const form = FORMS.join
  const sheet = getSheet(form, false)
  if (!sheet || sheet.getLastRow() < 2) return
  const paymentCol = columnFor(sheet, 'Payment')
  const orderCol = columnFor(sheet, 'Order ID')
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues()
  data.forEach((cells) => {
    if (cells[paymentCol - 1] !== PAYMENT.pending || !cells[orderCol - 1]) return
    try {
      settleOrder(String(cells[orderCol - 1]))
    } catch (err) {
      console.error(err)
    }
  })
}

// Picnic bookings still waiting for their online payment (same 15-minute schedule)
function checkPendingPicnicPayments() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BOOKING_TAB)
  if (!sheet) return
  // Orders close after ORDER_HOURS, so bookings left unpaid for days aren't asked about again
  const since = Date.now() - 3 * 24 * 60 * 60 * 1000
  readBookings(sheet)
    .filter((b) => b.status === 'Pending' && b.orderId && new Date(b.bookedAt).getTime() >= since)
    .forEach((b) => {
      try {
        settlePicnicOrder(b.orderId)
      } catch (err) {
        console.error(err)
      }
    })
}

// Run once from the Apps Script editor after adding the Cashfree keys: grants the permission to call Cashfree
// and schedules checkPendingPayments. Running it again replaces the schedule rather than adding a second one.
function installPaymentCheck() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === 'checkPendingPayments')
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger))
  ScriptApp.newTrigger('checkPendingPayments').timeBased().everyMinutes(15).create()
  checkPendingPayments()
}

// ---------- Fee receipt ----------

const PAYMENT_MODES = {
  upi: 'UPI',
  credit_card: 'Credit card',
  debit_card: 'Debit card',
  net_banking: 'Net banking',
  wallet: 'Wallet',
  prepaid_card: 'Prepaid card',
}

// The successful payment of an order, or null
function successfulPayment(orderId) {
  const payments = cashfree('get', `/orders/${orderId}/payments`)
  return payments.find((p) => p.payment_status === 'SUCCESS') || null
}

function paymentMode(payment) {
  const group = String(payment.payment_group || '')
  return PAYMENT_MODES[group] || (group.indexOf('upi') === 0 ? 'UPI' : group.replace(/_/g, ' '))
}

// One line for the Payment Ref column, enough to find the payment in the Cashfree dashboard or a bank statement
function paymentRef(payment) {
  return [paymentMode(payment), payment.bank_reference && `Bank ref ${payment.bank_reference}`, `Cashfree ${payment.cf_payment_id}`]
    .filter(Boolean)
    .join(', ')
}

// Receipt numbers run per financial year (April–March): ACS/2026-27/0001. Call while holding the script lock.
function nextReceiptNo() {
  const now = new Date()
  const year = Number(Utilities.formatDate(now, 'Asia/Kolkata', 'yyyy'))
  const month = Number(Utilities.formatDate(now, 'Asia/Kolkata', 'M'))
  const start = month >= 4 ? year : year - 1
  const fy = `${start}-${String(start + 1).slice(-2)}`
  const props = PropertiesService.getScriptProperties()
  const key = `RECEIPT_SEQ_${fy}`
  const seq = Number(props.getProperty(key) || 0) + 1
  props.setProperty(key, String(seq))
  return `ACS/${fy}/${String(seq).padStart(4, '0')}`
}

// Emails the receipt (in the message and as a PDF) to the member. `values` are in form.headers order.
// Throws if it can't be sent; skips quietly when the member gave no email address.
function sendReceipt(values, payment) {
  const form = FORMS.join
  const field = (name) => values[form.fields.indexOf(name)]
  const email = field('email')
  if (!validEmail(email)) return false

  const paidAt = payment && payment.payment_completion_time ? new Date(payment.payment_completion_time) : new Date()
  const receipt = {
    receiptNo: field('receiptNo'),
    date: Utilities.formatDate(paidAt, 'Asia/Kolkata', 'd MMM yyyy, h:mm a'),
    name: field('name'),
    phone: field('phone'),
    email,
    district: field('district'),
    college: field('college'),
    orderId: field('orderId'),
    mode: payment ? paymentMode(payment) : '',
    bankRef: payment ? String(payment.bank_reference || '') : '',
    cashfreeId: payment ? String(payment.cf_payment_id || '') : '',
  }
  const html = receiptHtml(receipt)
  const pdf = Utilities.newBlob(html, MimeType.HTML, 'receipt.html')
    .getAs(MimeType.PDF)
    .setName(`Receipt ${receipt.receiptNo.replace(/\//g, '-')}.pdf`)
  const intro =
    `<p style="font-family:Arial,sans-serif;font-size:15px;color:#14281d">Jai Johar ${escapeHtml(receipt.name)},</p>` +
    `<p style="font-family:Arial,sans-serif;font-size:15px;color:#14281d">Thank you for joining ${escapeHtml(RECEIPT_ORG.name)}. ` +
    'We have received your membership fee. Your receipt is below and attached as a PDF.</p>'

  MailApp.sendEmail({
    to: email,
    subject: `Membership fee receipt ${receipt.receiptNo} – ${RECEIPT_ORG.name}`,
    body: `Jai Johar ${receipt.name},\n\nWe have received your membership fee of Rs. ${MEMBERSHIP_FEE}. Receipt No. ${receipt.receiptNo}. The receipt is attached as a PDF.\n\n${RECEIPT_ORG.name}\n${RECEIPT_ORG.phone}`,
    htmlBody: intro + html,
    attachments: [pdf],
    name: RECEIPT_ORG.name,
    replyTo: RECEIPT_ORG.email,
  })
  return true
}

// Inline styles and tables only, so it looks the same in Gmail, other mail apps and the PDF.
// "Rs." rather than the rupee sign, which the PDF converter's fonts may not have.
function receiptHtml(r) {
  const line = (label, value) =>
    value
      ? `<tr><td style="padding:5px 0;color:#5b6b60;width:42%;vertical-align:top">${label}</td>` +
        `<td style="padding:5px 0;color:#14281d;font-weight:bold">${escapeHtml(value)}</td></tr>`
      : ''
  const table = (rows) => `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`
  const heading = (text) =>
    `<div style="margin:20px 0 6px;font-size:12px;font-weight:bold;letter-spacing:1px;color:#8a5a2b;text-transform:uppercase">${text}</div>`
  const amount = `Rs. ${MEMBERSHIP_FEE.toFixed(2)}`

  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:16px auto;border:1px solid #cfe0d4;border-radius:8px;overflow:hidden">
  <div style="background:#1f5136;color:#ffffff;padding:20px 24px">
    <div style="font-size:20px;font-weight:bold">${escapeHtml(RECEIPT_ORG.name)}</div>
    <div style="font-size:12px;margin-top:4px;color:#d7e8dc">Reg. No. ${escapeHtml(RECEIPT_ORG.regNo)} &nbsp;|&nbsp; ${escapeHtml(RECEIPT_ORG.address)}</div>
    <div style="font-size:12px;color:#d7e8dc">${escapeHtml(RECEIPT_ORG.phone)} &nbsp;|&nbsp; ${escapeHtml(RECEIPT_ORG.email)}</div>
  </div>
  <div style="padding:20px 24px">
    <div style="font-size:18px;font-weight:bold;color:#1f5136">Membership Fee Receipt</div>
    ${table(line('Receipt No.', r.receiptNo) + line('Date', r.date))}
    ${heading('Received from')}
    ${table(line('Name', r.name) + line('Mobile', r.phone) + line('Email', r.email) + line('District', r.district) + line('College / Institution', r.college))}
    ${heading('Details')}
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <tr style="background:#eef5f0"><td style="padding:8px">Description</td><td style="padding:8px;text-align:right">Amount</td></tr>
      <tr><td style="padding:8px;border-bottom:1px solid #e3ece6">Membership fee (one-time)</td><td style="padding:8px;text-align:right;border-bottom:1px solid #e3ece6">${amount}</td></tr>
      <tr><td style="padding:8px;font-weight:bold">Total paid</td><td style="padding:8px;text-align:right;font-weight:bold">${amount}</td></tr>
    </table>
    <div style="font-size:13px;color:#5b6b60;margin-top:4px">Amount in words: ${MEMBERSHIP_FEE_WORDS}</div>
    ${heading('Payment')}
    ${table(line('Paid by', r.mode) + line('Bank reference (UTR)', r.bankRef) + line('Cashfree payment ID', r.cashfreeId) + line('Order ID', r.orderId))}
    <p style="font-size:12px;color:#5b6b60;margin-top:20px;line-height:1.5">The membership fee is non-refundable, as set out in the Refund &amp; Cancellation Policy on our website. This is a computer-generated receipt and does not need a signature.</p>
  </div>
</div>`
}

// Run from the Apps Script editor to see the receipt: emails a sample to NOTIFY_EMAIL (uses no receipt number)
function previewReceipt() {
  const sample = {
    name: 'Sample Member',
    phone: '9999999999',
    email: NOTIFY_EMAIL,
    district: 'Ranchi',
    college: 'Ranchi University',
    orderId: 'ACS-sample-order',
    receiptNo: 'ACS/SAMPLE/0000',
  }
  const payment = {
    payment_group: 'upi',
    bank_reference: '123456789012',
    cf_payment_id: '5114910000000',
    payment_completion_time: new Date().toISOString(),
  }
  sendReceipt(FORMS.join.fields.map((field) => sample[field] || ''), payment)
}

// Run from the Apps Script editor to check the Cashfree keys: creates an order (not saved to the sheet)
// and prints it, or shows Cashfree's error message in the execution log
function testCashfree() {
  if (!cashfreeConfig()) throw new Error('CASHFREE_APP_ID / CASHFREE_SECRET are not set in Script properties')
  console.log(createOrder({ name: 'Test order', phone: '9999999999' }))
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
  SpreadsheetApp.getUi()
    .createMenu('ACS Admin')
    .addItem('Set admin password', 'setAdminPassword')
    .addItem('Resend fee receipt for selected row', 'resendReceipt')
    .addToUi()
}

// For a member who didn't get the receipt (no email given at the time, typo, mail quota reached):
// fix the Email cell if needed, click any cell in their row, then use this menu item
function resendReceipt() {
  const ui = SpreadsheetApp.getUi()
  const form = FORMS.join
  const sheet = SpreadsheetApp.getActiveSheet()
  const row = sheet.getActiveRange().getRow()
  if (sheet.getName() !== form.tab || row < 2) {
    ui.alert(`Click a member's row in the ${form.tab} tab first.`)
    return
  }
  const values = rowValues(sheet, form, row)
  const field = (name) => values[form.fields.indexOf(name)]
  if (field('payment') !== PAYMENT.paid || !field('receiptNo')) {
    ui.alert('This row has no paid membership fee, so there is no receipt to send.')
    return
  }
  if (!validEmail(field('email'))) {
    ui.alert('This row has no valid email address. Type it in the Email column, then try again.')
    return
  }
  sendReceipt(values, cashfreeConfig() ? successfulPayment(field('orderId')) : null)
  ui.alert(`Receipt ${field('receiptNo')} sent to ${field('email')}.`)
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

// params.data: the settings as JSON. Its banners list, in display order, holds for each banner either
// { id } to keep an uploaded banner, { src, w, h } to keep one bundled with the website, or { upload: n }
// for a new image sent as params.upload<n> (base64 JPEG) with uploadW<n>/uploadH<n>.
// Uploaded banners left out of the list are moved to the Drive trash.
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
  const size = (value) => Math.min(Math.max(Math.round(Number(value)) || 0, 1), 10000)

  // New banners are uploaded before anything is saved; if one fails, the others are trashed and nothing changes
  const uploaded = {}
  for (const entry of entries) {
    const slot = entry && String(entry.upload)
    if (!/^\d$/.test(slot || '') || uploaded[slot] || !params[`upload${slot}`]) continue
    const result = uploadBanner(params[`upload${slot}`])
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
    const savedBanners = (saved && saved.banners) || []
    const used = {}
    picnic.banners = entries
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return null
        if (entry.upload !== undefined) return uploaded[String(entry.upload)] || null
        // Only banners this script stored can be kept by id, never a file id sent by the browser
        if (entry.id) return savedBanners.find((b) => b.id && b.id === String(entry.id)) || null
        if (STATIC_BANNER.test(String(entry.src || ''))) return { src: String(entry.src), w: size(entry.w), h: size(entry.h) }
        return null
      })
      .filter((banner) => {
        const key = banner && (banner.id || banner.src)
        if (!key || used[key]) return false
        used[key] = true
        return true
      })
    oldIds = savedBanners.filter((b) => b.id && !used[b.id]).map((b) => b.id)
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

// Saves one banner to the link-shared picnic folder: { ok, id } or { ok: false, error }
function uploadBanner(data) {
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
  const file = picnicFolder().createFile(Utilities.newBlob(bytes, 'image/jpeg', `${stamp} picnic banner.jpg`))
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

// Keeps only the known fields, as trimmed text of limited length; the banners are set by savePicnic
function cleanPicnic(input) {
  const text = (value, max) => String(value === null || value === undefined ? '' : value).trim().slice(0, max)
  const list = (value, toItem) =>
    (Array.isArray(value) ? value : [])
      .slice(0, PICNIC_MAX_ITEMS)
      .map((item) => toItem(item && typeof item === 'object' ? item : { text: item }))
      .filter((item) => Object.keys(item).some((key) => item[key]))
  const mapUrl = text(input.mapUrl, 500)
  const whatsappUrl = text(input.whatsappUrl, 300)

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
  'Order ID', 'Payment Ref',
]
const BOOKING_STATUSES = ['Pending', 'Paid', 'Cancelled']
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
    if (params.action === 'picnicPay') return payForBooking(params)
    if (params.action === 'picnicTicket') return ticketView(params.code)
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
      orderId: String(cells[16]),
      paymentRef: String(cells[17]),
    }))
    .filter((b) => BOOKING_CODE.test(b.code))
}

// Each column's number format: text columns stay exactly as typed (no dates or numbers made of them)
const BOOKING_FORMATS = [
  'dd mmm yyyy, hh:mm', '@', '@', '@', '@', '@', '@', '0', '0', 'dd mmm yyyy, hh:mm', 'dd mmm yyyy, hh:mm',
  '@', '@', '@', '@', '@', '@', '@',
]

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
  const address = clean(params.address).slice(0, 300)
  const course = ['UG', 'PG'].indexOf(params.course) >= 0 ? params.course : ''
  const session = clean(params.session).slice(0, 20)
  const email = clean(params.email).slice(0, 150)
  // Email and address are required; university, college, course and session are optional
  if (!email) return { ok: false, error: 'email_required' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'invalid_email' }
  if (!address) return { ok: false, error: 'address_required' }
  const phone = mobileNumber(params.phone)
  if (!name) return { ok: false, error: 'name_required' }
  if (!phone) return { ok: false, error: 'invalid_phone' }

  // A flood of requests (e.g. a script) is turned away so it can't fill every seat or use up the email quota
  const cache = CacheService.getScriptCache()
  const recent = Number(cache.get(BOOKING_RATE_KEY) || 0)
  if (recent >= BOOKING_RATE_LIMIT) return { ok: false, error: 'busy' }
  cache.put(BOOKING_RATE_KEY, String(recent + 1), BOOKING_RATE_SECONDS)

  const code = Utilities.getUuid().replace(/-/g, '')
  // With Cashfree set up, the fee is paid online right away: the order is made before the row is saved,
  // so if Cashfree fails nothing is stored and the student can try again
  let order = null
  if (cashfreeConfig()) {
    try {
      order = createPicnicOrder(picnic, code, { name, phone, email }, params.returnUrl)
    } catch (err) {
      console.error(err)
      return { ok: false, error: err.message === 'no_fee' ? 'bookings_closed' : 'payment_unavailable' }
    }
  }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = bookingSheet()
    const forPicnic = readBookings(sheet).filter((b) => b.picnicDate === picnic.date)
    if (forPicnic.length >= MAX_BOOKINGS) return { ok: false, error: 'bookings_closed' }
    // One booking per mobile number; the link is not handed out again, so a number can't be used to look someone up
    const same = forPicnic.filter((b) => b.phone === phone && b.status !== 'Cancelled')
    if (same.some((b) => b.status === 'Paid' || !order)) return { ok: false, error: 'already_booked' }
    // Paying online: an earlier booking whose payment was never finished gives way to this one
    same.forEach((b) => setBookingCells(sheet, b.row, { Status: 'Cancelled' }))
    appendBooking(sheet, [
      new Date(), code, picnic.date, name, department, phone, 'Pending', '', '', '', '',
      email, university, address, course, session, order ? order.orderId : '', '',
    ])
    // Write now, before the lock is released, so a second request sees this booking
    SpreadsheetApp.flush()
  } finally {
    lock.releaseLock()
  }

  // Online payers are announced once they have paid (see settlePicnicOrder)
  if (order) return { ok: true, code, payment: { orderId: order.orderId, sessionId: order.sessionId, mode: order.mode } }

  // Emails stop when bookings come in very fast; they all show under Tickets anyway
  if (NOTIFY_PAYMENTS && NOTIFY_EMAIL && recent < BOOKING_EMAIL_LIMIT) {
    try {
      MailApp.sendEmail(
        NOTIFY_EMAIL,
        `New picnic booking request: ${name}`,
        [
          `Name: ${name}`,
          `Mobile: ${phone}`,
          `Email: ${email}`,
          `University: ${university}`,
          `Department / College: ${department}`,
          `Course: ${course}  Session: ${session}`,
          `Address: ${address}`,
        ].join('\n') + `\n\nMark it Paid in the website admin (Tickets) once the fee is received.`
      )
    } catch (err) {
      console.error(err)
    }
  }
  return { ok: true, code }
}

// What the ticket page shows. The mobile number is never sent back, only its last 4 digits.
function ticketView(code) {
  const key = String(code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  const booking = readBookings(bookingSheet()).find((b) => b.code === key)
  if (!booking) return { ok: false, error: 'not_found' }
  const picnic = readPicnic()
  const current = picnic && picnic.date === booking.picnicDate
  return {
    ok: true,
    ticket: {
      status: booking.status,
      name: booking.name,
      department: booking.department,
      university: booking.university,
      phoneEnd: booking.phone.slice(-4),
      ticketNo: booking.status === 'Paid' ? booking.ticketNo : '',
      fee: booking.status === 'Paid' ? booking.fee : '',
      checkedInAt: booking.checkedInAt,
      picnicDate: booking.picnicDate,
      payOnline: booking.status === 'Pending' && Boolean(cashfreeConfig()) && Boolean(current) && booking.picnicDate >= todayText(),
      // Details of the picnic the ticket is for, while it is still the current one
      picnic: current
        ? {
            titleHi: picnic.titleHi,
            title: picnic.title,
            venue: picnic.venue,
            time: picnic.time,
            contribution: picnic.contribution,
            contacts: picnic.contacts || [],
          }
        : null,
    },
  }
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
  const bookings = readBookings(bookingSheet())
    .filter((b) => b.picnicDate === date)
    .map((b) => {
      const copy = Object.assign({}, b)
      delete copy.row
      return copy
    })
    .reverse()
  return { ok: true, picnicDate: date, defaultFee: defaultFee(picnic), bookings }
}

// Admin: status Paid, Pending or Cancelled; clearCheckIn = 'Yes' lets a ticket in again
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
      if (booking.ticketNo === '') changes['Ticket no.'] = nextTicketNo(picnic, all, booking.picnicDate)
      // Everyone pays the same fee: the amount in the picnic's contribution (e.g. ₹499)
      changes['Fee paid'] = defaultFee(picnic)
      if (!booking.paidAt) changes['Paid at'] = new Date()
    }
    if (params.clearCheckIn === 'Yes') changes['Checked in at'] = ''
    setBookingCells(sheet, booking.row, changes)
    SpreadsheetApp.flush()
    const updated = readBookings(sheet).find((b) => b.code === key)
    delete updated.row
    return { ok: true, booking: updated }
  } finally {
    lock.releaseLock()
  }
}

// Next ticket number for a picnic, starting from the admin's start number (so it can follow the paper ticket book).
// Call while holding the script lock.
function nextTicketNo(picnic, all, picnicDate) {
  const start = Math.max(Number(picnic && picnic.ticketStart) || 1, 1)
  const used = all.filter((b) => b.picnicDate === picnicDate && Number.isFinite(b.ticketNo)).map((b) => b.ticketNo)
  return Math.max(start - 1, ...used) + 1
}

// ---------- Picnic fee (Cashfree) ----------

const PICNIC_ORDER = /^PIC-[0-9a-f-]{36}$/

// A Cashfree order for the picnic fee. The amount comes from the picnic's contribution, never from the browser.
// returnUrl: the website's address, where Cashfree sends people back when it can't use its popup.
function createPicnicOrder(picnic, code, person, returnUrl) {
  const fee = defaultFee(picnic)
  if (!(fee > 0)) throw new Error('no_fee')
  const orderId = `PIC-${Utilities.getUuid()}`
  const expires = new Date(Date.now() + ORDER_HOURS * 60 * 60 * 1000)
  const customer = { customer_id: `P${person.phone}`, customer_phone: person.phone }
  if (person.name && person.name.length >= 3) customer.customer_name = person.name.slice(0, 100)
  if (validEmail(person.email) && person.email.length <= 100) customer.customer_email = person.email
  const body = {
    order_id: orderId,
    order_amount: fee,
    order_currency: 'INR',
    customer_details: customer,
    order_note: `Picnic fee ${picnic.date}`,
    order_expiry_time: Utilities.formatDate(expires, 'Asia/Kolkata', "yyyy-MM-dd'T'HH:mm:ssXXX"),
  }
  const site = String(returnUrl || '')
  if (/^https:\/\/[^\s/?#]+$/.test(site)) body.order_meta = { return_url: `${site}/picnic/ticket/${code}?order_id=${orderId}` }
  const order = cashfree('post', '/orders', body)
  return { orderId, sessionId: order.payment_session_id, mode: cashfreeConfig().mode }
}

// Public: pay (again) for a booking that is still unpaid, e.g. after closing the payment window.
// Reuses the open order when Cashfree still has it, otherwise makes a new one.
function payForBooking(params) {
  if (!cashfreeConfig()) return { ok: false, error: 'payment_unavailable' }
  const key = String(params.code || '')
  if (!BOOKING_CODE.test(key)) return { ok: false, error: 'not_found' }
  const picnic = readPicnic()
  const sheet = bookingSheet()
  const booking = readBookings(sheet).find((b) => b.code === key)
  if (!booking) return { ok: false, error: 'not_found' }
  if (booking.status === 'Paid') return { ok: true, paid: true }
  if (booking.status !== 'Pending' || !picnic || picnic.date !== booking.picnicDate || picnic.date < todayText()) {
    return { ok: false, error: 'bookings_closed' }
  }
  if (booking.orderId) {
    const result = settlePicnicOrder(booking.orderId)
    if (result.paid) return { ok: true, paid: true }
    if (result.sessionId) return { ok: true, payment: { orderId: booking.orderId, sessionId: result.sessionId, mode: result.mode } }
  }
  let order
  try {
    order = createPicnicOrder(picnic, key, booking, params.returnUrl)
  } catch (err) {
    console.error(err)
    return { ok: false, error: 'payment_unavailable' }
  }
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const current = readBookings(sheet).find((b) => b.code === key)
    if (!current || current.status !== 'Pending') return { ok: false, error: 'bookings_closed' }
    setBookingCells(sheet, current.row, { 'Order ID': order.orderId })
    SpreadsheetApp.flush()
  } finally {
    lock.releaseLock()
  }
  return { ok: true, payment: { orderId: order.orderId, sessionId: order.sessionId, mode: order.mode } }
}

// Asks Cashfree for a picnic order's status. When it is paid, the booking is marked Paid and gets its ticket
// number, once; the organisers and the student are emailed.
function settlePicnicOrder(orderId) {
  const order = cashfree('get', `/orders/${orderId}`)
  const paid = order.order_status === 'PAID'
  const expired = order.order_status === 'EXPIRED' || order.order_status === 'TERMINATED'
  let payment = null
  if (paid) {
    try {
      payment = successfulPayment(orderId)
    } catch (err) {
      console.error(err)
    }
  }

  let booking = null
  let justPaid = false
  const lock = LockService.getScriptLock()
  lock.waitLock(10000)
  try {
    const sheet = bookingSheet()
    const all = readBookings(sheet)
    booking = all.find((b) => b.orderId === orderId) || null
    // Money received counts even if the booking was cancelled meanwhile (e.g. replaced by a newer one)
    if (booking && paid && booking.status !== 'Paid') {
      const changes = {
        Status: 'Paid',
        'Fee paid': Number(order.order_amount) || defaultFee(readPicnic()),
        'Paid at': new Date(),
        'Payment Ref': payment ? paymentRef(payment) : `Cashfree order ${orderId}`,
      }
      if (booking.ticketNo === '') changes['Ticket no.'] = nextTicketNo(readPicnic(), all, booking.picnicDate)
      setBookingCells(sheet, booking.row, changes)
      SpreadsheetApp.flush()
      booking = readBookings(sheet).find((b) => b.orderId === orderId)
      justPaid = true
    }
  } finally {
    lock.releaseLock()
  }
  if (justPaid) emailTicket(booking)

  return {
    paid,
    expired,
    code: booking ? booking.code : '',
    // Lets the website reopen the payment window for an order that is still open
    sessionId: paid || expired ? '' : order.payment_session_id,
    mode: cashfreeConfig().mode,
  }
}

// Emails the student their ticket link, and the organisers a copy if NOTIFY_PAYMENTS is on. The link uses the SITE_URL script property
// (e.g. https://your-site.vercel.app); without it the student email is skipped. Failures never undo a payment.
function emailTicket(booking) {
  const site = String(PropertiesService.getScriptProperties().getProperty('SITE_URL') || '').replace(/\/+$/, '')
  const link = /^https:\/\/[^\s/?#]+$/.test(site) ? `${site}/picnic/ticket/${booking.code}` : ''
  if (NOTIFY_PAYMENTS && NOTIFY_EMAIL) {
    try {
      MailApp.sendEmail(
        NOTIFY_EMAIL,
        `Picnic ticket ${booking.ticketNo} paid online: ${booking.name}`,
        [
          `Ticket no.: ${booking.ticketNo}`,
          `Name: ${booking.name}`,
          `Mobile: ${booking.phone}`,
          `Email: ${booking.email}`,
          `University: ${booking.university}`,
          `Department / College: ${booking.department}`,
          `Course: ${booking.course}  Session: ${booking.session}`,
          `Address: ${booking.address}`,
          `Fee: ₹${booking.fee} (${booking.paymentRef})`,
        ].join('\n')
      )
    } catch (err) {
      console.error(err)
    }
  }
  if (link && validEmail(booking.email)) {
    try {
      MailApp.sendEmail({
        to: booking.email,
        subject: `आपका पिकनिक टिकट (क्रम सं0 ${booking.ticketNo}) — आदिवासी छात्र संघ`,
        body:
          `जय जोहार ${booking.name}!\n\n` +
          `₹${booking.fee} picnic fee received. Your ticket no. is ${booking.ticketNo}.\n` +
          `Open your ticket and show its QR code at the gate:\n${link}\n\n` +
          `Adivasi Chhatra Sangh, Jharkhand`,
        name: 'Adivasi Chhatra Sangh',
      })
    } catch (err) {
      console.error(err)
    }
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

// Sheet row number holding this order id, or 0
function findOrderRow(sheet, orderId) {
  if (sheet.getLastRow() < 2) return 0
  const ids = sheet.getRange(2, columnFor(sheet, 'Order ID'), sheet.getLastRow() - 1, 1).getValues()
  const index = ids.findIndex(([id]) => id === orderId)
  return index < 0 ? 0 : index + 2
}

// A row's values in the order of form.headers; a column the tab doesn't have reads as empty
function rowValues(sheet, form, row) {
  const width = sheet.getLastColumn()
  const sheetHeaders = sheet.getRange(1, 1, 1, width).getValues()[0].map((h) => String(h).trim())
  const cells = sheet.getRange(row, 1, 1, width).getValues()[0]
  return form.headers.map((header) => {
    const index = sheetHeaders.indexOf(header)
    return index >= 0 ? cellText(cells[index]) : ''
  })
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

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim())
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// Caps length, and stops text starting with = + - @ from being run as a spreadsheet formula
function clean(value) {
  const text = String(value || '').trim().slice(0, 5000)
  return /^[=+\-@]/.test(text) ? `'${text}` : text
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON)
}
