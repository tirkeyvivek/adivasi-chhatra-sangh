import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, ImagePlus, LoaderCircle, Plus, RefreshCw, Save, Trash2, X } from 'lucide-react'
import { getPicnic, savePicnic } from '../adminApi'
import { picnicDefaults } from '../data/content'
import { bannerUrls } from '../picnicApi'
import { driveImage } from '../galleryApi'
import { compressPhoto, imageSize } from '../submitForm'

const MAX_ITEMS = 20
const MAX_BANNERS = 4
// Banners carry text, so they are kept sharper and larger than gallery photos
const BANNER_OPTIONS = { maxSide: 2400, quality: 0.85 }
// Photos cycling under the ticket at the top of the Picnic page
const MAX_PHOTOS = 8
const PHOTO_OPTIONS = { maxSide: 1600, quality: 0.8 }

const errorText = {
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'The forms endpoint is not configured yet (formsEndpoint in src/data/content.js).',
  invalid_photo: 'A banner or photo could not be saved. Try a different JPEG or PNG image.',
  invalid_date: 'The picnic date is not valid.',
  invalid_data: 'The details could not be read by the server. Reload the page and try again.',
  sharing_blocked:
    'Google Drive did not allow an image to be shared publicly, so the website could not show it. Check the Drive sharing settings of the Google account that runs the script.',
}

const iconButton =
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-forest-700 hover:bg-forest-50 disabled:opacity-30'

const inputClass =
  'min-h-11 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-3 py-2 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

// Lists of plain text are edited as { text } rows like the other lists
// Banners keep what the server needs ({ id } or { src, w, h }); a new one also has a data URL until it is saved.
const toForm = (picnic) => ({
  ...picnicDefaults,
  ...picnic,
  banners: picnic.banners || [],
  // Settings saved before photos existed have none yet: they start from the built-in photos
  photos: picnic.photos ?? picnicDefaults.photos ?? [],
  contacts: picnic.contacts || [],
  activities: picnic.activities || [],
  schedule: picnic.schedule || [],
  bring: (picnic.bring || []).map((text) => ({ text })),
  rules: (picnic.rules || []).map((text) => ({ text })),
})

// A small preview of a photo: picked now (data URL), uploaded before (Drive) or bundled with the website
function photoThumb(photo) {
  if (photo.dataUrl) return photo.dataUrl
  if (photo.id) return driveImage(photo.id, 480)
  return photo.w ? `${photo.src}-sm.webp` : `${photo.src}-640.webp`
}

// The settings to send, and the new banners and photos to upload with them (numbered across both lists)
function fromForm(form) {
  const uploads = []
  const toEntry = (image) => {
    if (!image.dataUrl) return image
    uploads.push({ photo: image.dataUrl.split(',')[1], w: image.w, h: image.h })
    return { upload: uploads.length - 1 }
  }
  const data = {
    ...form,
    banners: form.banners.map(toEntry),
    photos: form.photos.map(toEntry),
    bring: form.bring.map((item) => item.text),
    rules: form.rules.map((item) => item.text),
  }
  return { data, uploads }
}

// Admin section for the picnic page: every detail, the lists and the banners
export default function AdminPicnic({ onExpired }) {
  const [form, setForm] = useState(null)
  const [saved, setSaved] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [bannerStatus, setBannerStatus] = useState('idle') // idle | reading
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const fileRef = useRef(null)
  const [photoStatus, setPhotoStatus] = useState('idle') // idle | reading
  const photoFileRef = useRef(null)

  async function load() {
    setLoading(true)
    setLoadError('')
    try {
      const result = await getPicnic()
      setSaved(result.saved)
      setForm(toForm(result.saved ? result.picnic : picnicDefaults))
      setDone(false)
      setError('')
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setLoadError(errorText[err.code] || 'Could not load the picnic page. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const set = (key) => (value) => {
    setForm((f) => ({ ...f, [key]: value }))
    setDone(false)
  }
  const field = (key) => ({ value: form[key] ?? '', onChange: (e) => set(key)(e.target.value) })

  function moveBanner(i, step) {
    const next = [...form.banners]
    ;[next[i], next[i + step]] = [next[i + step], next[i]]
    set('banners')(next)
  }

  function movePhoto(i, step) {
    const next = [...form.photos]
    ;[next[i], next[i + step]] = [next[i + step], next[i]]
    set('photos')(next)
  }

  // Several photos can be picked at once, up to MAX_PHOTOS in all
  async function pickPhotos(e) {
    const files = Array.from(e.target.files || []).slice(0, MAX_PHOTOS - form.photos.length)
    if (files.length === 0) return
    setPhotoStatus('reading')
    setError('')
    setDone(false)
    try {
      const added = []
      for (const file of files) {
        const dataUrl = await compressPhoto(file, PHOTO_OPTIONS)
        added.push({ dataUrl, ...(await imageSize(dataUrl)) })
      }
      setForm((f) => ({ ...f, photos: [...f.photos, ...added].slice(0, MAX_PHOTOS) }))
    } catch {
      setError('A file could not be read as an image. Try JPEG or PNG images.')
    } finally {
      setPhotoStatus('idle')
      if (photoFileRef.current) photoFileRef.current.value = ''
    }
  }

  async function pickBanner(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setBannerStatus('reading')
    setError('')
    setDone(false)
    try {
      const dataUrl = await compressPhoto(file, BANNER_OPTIONS)
      const banner = { dataUrl, ...(await imageSize(dataUrl)) }
      setForm((f) => ({ ...f, banners: [...f.banners, banner] }))
    } catch {
      setError('This file could not be read as an image. Try a JPEG or PNG image.')
    } finally {
      setBannerStatus('idle')
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setDone(false)
    try {
      const { data, uploads } = fromForm(form)
      const result = await savePicnic(data, uploads)
      setForm(toForm(result))
      setSaved(true)
      setDone(true)
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setError(errorText[err.code] || 'Could not save the picnic page. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const newBanners = form ? form.banners.filter((b) => b.dataUrl).length : 0

  return (
    <section aria-labelledby="picnic-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="picnic-heading" className="text-2xl font-extrabold text-forest-900 sm:text-3xl">
            Picnic
          </h1>
          <p className="text-sm text-forest-800/70">Everything shown on the website’s Picnic page.</p>
        </div>
        <div className="flex gap-2">
          <a
            href="/picnic"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2 font-bold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-50"
          >
            <ExternalLink size={16} /> View page
          </a>
          <button
            onClick={load}
            disabled={loading || saving}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2 font-bold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-50 disabled:opacity-60"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Reload
          </button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">
          <p className="min-w-0 flex-1">{loadError}</p>
          <button onClick={load} className="font-bold underline">
            Try again
          </button>
        </div>
      )}

      {!form && loading && (
        <div className="mt-6 space-y-4" aria-label="Loading picnic details">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-white ring-1 ring-forest-100" />
          ))}
        </div>
      )}

      {form && (
        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          {!saved && (
            <p className="rounded-xl bg-sun-300/40 p-4 text-sm font-semibold text-earth-600 ring-1 ring-sun-400/70">
              Not saved yet: the website is showing the details built into it, filled in below. Change anything you
              like and press Save to take over the page.
            </p>
          )}

          <Card title="Show on website">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={form.published}
                onChange={(e) => set('published')(e.target.checked)}
                className="mt-1 h-5 w-5 accent-forest-700"
              />
              <span>
                <span className="block font-semibold text-forest-900">Show this picnic on the Picnic page</span>
                <span className="block text-sm text-forest-800/70">
                  When off, the page says no picnic is planned right now. Your details stay saved here.
                </span>
              </span>
            </label>
          </Card>

          <Card title="Online booking">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={Boolean(form.bookingOpen)}
                onChange={(e) => set('bookingOpen')(e.target.checked)}
                className="mt-1 h-5 w-5 accent-forest-700"
              />
              <span>
                <span className="block font-semibold text-forest-900">Accept booking requests on the Picnic page</span>
                <span className="block text-sm text-forest-800/70">
                  Requests appear under Tickets. Booking closes by itself after the picnic date.
                </span>
              </span>
            </label>
            <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_12rem]">
              <Field label="Note above the booking form">
                <textarea {...field('bookingNote')} maxLength={500} rows={2} className={`${inputClass} resize-y`} />
              </Field>
              <Field label="First ticket number">
                <input
                  type="number"
                  min="1"
                  max="999999"
                  inputMode="numeric"
                  {...field('ticketStart')}
                  className={inputClass}
                />
              </Field>
            </div>
            <p className="mt-2 text-sm text-forest-800/70">
              Online tickets are numbered from the first ticket number. Set it past the last number in the paper ticket
              book so the two never clash.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="UPI ID for the fee">
                <input
                  {...field('upiId')}
                  required={Boolean(form.bookingOpen)}
                  maxLength={100}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  pattern="[a-zA-Z0-9._\-]{2,64}@[a-zA-Z0-9]{2,64}"
                  title="A UPI ID such as 98xxxxxxxx@ybl"
                  placeholder="e.g. 98xxxxxxxx@ybl"
                  className={inputClass}
                />
              </Field>
              <Field label="Name on that UPI ID">
                <input {...field('upiName')} maxLength={60} placeholder="Exactly as GPay/PhonePe shows it after scanning" className={inputClass} />
              </Field>
            </div>
            <p className="mt-2 text-sm text-forest-800/70">
              After booking, students pay the Contribution amount (set under Details) to this UPI ID and send the
              payment’s 12-digit UTR. Match the UTR in your bank app, then mark the booking paid under Tickets. The UPI
              ID is shown publicly on ticket pages, and is needed while online booking is on.
            </p>
          </Card>

          <Card title="Banners">
            <p className="-mt-2 mb-4 text-sm text-forest-800/70">
              Shown in full at the top of the page, in this order. Wide images work best. Up to {MAX_BANNERS} banners.
            </p>
            {form.banners.length === 0 && (
              <p className="mb-3 rounded-xl border-2 border-dashed border-forest-200 bg-forest-50 px-4 py-8 text-center text-sm font-semibold text-forest-700">
                No banners
              </p>
            )}
            <ol className="grid gap-4 sm:grid-cols-2">
              {form.banners.map((banner, i) => (
                <li key={banner.id || banner.src || banner.dataUrl} className="overflow-hidden rounded-xl bg-forest-50 ring-1 ring-forest-100">
                  <img
                    src={banner.dataUrl || bannerUrls(banner).sm}
                    alt={`Banner ${i + 1}`}
                    className="aspect-[2/1] w-full bg-forest-100 object-contain"
                  />
                  <div className="flex items-center gap-1 p-2">
                    <span className="min-w-0 flex-1 px-2 text-sm font-semibold text-forest-800">
                      Banner {i + 1}
                      {banner.dataUrl && <span className="text-earth-600"> · new, uploads on Save</span>}
                    </span>
                    <button
                      type="button"
                      onClick={() => moveBanner(i, -1)}
                      disabled={i === 0}
                      aria-label={`Move banner ${i + 1} up`}
                      className={iconButton}
                    >
                      <ArrowUp size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBanner(i, 1)}
                      disabled={i === form.banners.length - 1}
                      aria-label={`Move banner ${i + 1} down`}
                      className={iconButton}
                    >
                      <ArrowDown size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => set('banners')(form.banners.filter((_, j) => j !== i))}
                      aria-label={`Remove banner ${i + 1}`}
                      className={`${iconButton} text-red-700 hover:bg-red-50`}
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {form.banners.length < MAX_BANNERS && (
              <label className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-forest-700 px-4 py-2 font-bold text-white hover:bg-forest-800 focus-within:ring-4 focus-within:ring-forest-200">
                {bannerStatus === 'reading' ? <LoaderCircle size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                {bannerStatus === 'reading' ? 'Preparing…' : 'Add banner'}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  onChange={pickBanner}
                  disabled={saving || bannerStatus !== 'idle'}
                  className="sr-only"
                />
              </label>
            )}
            <p className="mt-3 text-sm text-forest-800/70">Removed banners are moved to the Google Drive trash when you press Save.</p>
          </Card>

          <Card title="Photos">
            <p className="-mt-2 mb-4 text-sm text-forest-800/70">
              Shown one after another under the ticket at the top of the page, in this order. Wide (landscape) photos
              work best. Up to {MAX_PHOTOS} photos. Give each a short description (e.g. “Students dancing by the
              river”): it is read out to visitors who can’t see the photo.
            </p>
            {form.photos.length === 0 && (
              <p className="mb-3 rounded-xl border-2 border-dashed border-forest-200 bg-forest-50 px-4 py-8 text-center text-sm font-semibold text-forest-700">
                No photos — the photo box is hidden on the page
              </p>
            )}
            <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {form.photos.map((photo, i) => (
                <li key={photo.id || photo.src || photo.dataUrl} className="overflow-hidden rounded-xl bg-forest-50 ring-1 ring-forest-100">
                  <img src={photoThumb(photo)} alt={photo.alt || `Photo ${i + 1}`} className="aspect-[2/1] w-full bg-forest-100 object-cover" />
                  <label className="block px-2 pt-2">
                    <span className="sr-only">Description of photo {i + 1}</span>
                    <input
                      value={photo.alt || ''}
                      onChange={(e) =>
                        set('photos')(form.photos.map((p, j) => (j === i ? { ...p, alt: e.target.value } : p)))
                      }
                      required
                      maxLength={200}
                      placeholder="Describe the photo *"
                      title="A short description of the photo, read out by screen readers"
                      className="min-h-9 w-full min-w-0 rounded-lg border border-forest-200 bg-white px-2 py-1 text-sm text-forest-950 outline-none focus:border-forest-500 focus:ring-2 focus:ring-forest-200"
                    />
                  </label>
                  <div className="flex items-center p-1">
                    <span className="min-w-0 flex-1 px-1.5 text-xs font-semibold text-forest-800">
                      {i + 1}
                      {photo.dataUrl && <span className="text-earth-600"> · new</span>}
                    </span>
                    <button
                      type="button"
                      onClick={() => movePhoto(i, -1)}
                      disabled={i === 0}
                      aria-label={`Move photo ${i + 1} earlier`}
                      className={iconButton}
                    >
                      <ArrowUp size={16} className="-rotate-90" />
                    </button>
                    <button
                      type="button"
                      onClick={() => movePhoto(i, 1)}
                      disabled={i === form.photos.length - 1}
                      aria-label={`Move photo ${i + 1} later`}
                      className={iconButton}
                    >
                      <ArrowDown size={16} className="-rotate-90" />
                    </button>
                    <button
                      type="button"
                      onClick={() => set('photos')(form.photos.filter((_, j) => j !== i))}
                      aria-label={`Remove photo ${i + 1}`}
                      className={`${iconButton} text-red-700 hover:bg-red-50`}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {form.photos.length < MAX_PHOTOS && (
              <label className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-forest-700 px-4 py-2 font-bold text-white hover:bg-forest-800 focus-within:ring-4 focus-within:ring-forest-200">
                {photoStatus === 'reading' ? <LoaderCircle size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                {photoStatus === 'reading' ? 'Preparing…' : 'Add photos'}
                <input
                  ref={photoFileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={pickPhotos}
                  disabled={saving || photoStatus !== 'idle'}
                  className="sr-only"
                />
              </label>
            )}
            <p className="mt-3 text-sm text-forest-800/70">
              New photos upload when you press Save. Removed uploaded photos are moved to the Google Drive trash.
            </p>
          </Card>

          <Card title="Title">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Hindi title">
                <input {...field('titleHi')} maxLength={100} placeholder="e.g. पिकनिक 2026" className={inputClass} />
              </Field>
              <Field label="English title">
                <input {...field('title')} maxLength={100} placeholder="e.g. Sangh Picnic" className={inputClass} />
              </Field>
              <Field label="Short line under the title" wide>
                <input {...field('subtitle')} maxLength={300} className={inputClass} />
              </Field>
            </div>
          </Card>

          <Card title="Details">
            <p className="-mt-2 mb-4 text-sm text-forest-800/70">Anything left empty is not shown.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date">
                <input type="date" {...field('date')} className={inputClass} />
              </Field>
              <Field label="Time">
                <input {...field('time')} maxLength={100} placeholder="e.g. 9:00 AM to 5:00 PM" className={inputClass} />
              </Field>
              <Field label="Venue">
                <input {...field('venue')} maxLength={200} placeholder="e.g. Baghmari River" className={inputClass} />
              </Field>
              <Field label="Google Maps link">
                <input type="url" {...field('mapUrl')} maxLength={500} placeholder="https://maps.app.goo.gl/…" className={inputClass} />
              </Field>
              <Field label="Contribution">
                <input {...field('contribution')} maxLength={100} placeholder="e.g. ₹200 per person" className={inputClass} />
              </Field>
              <Field label="Limited seats message">
                <input
                  {...field('seatsNote')}
                  maxLength={150}
                  placeholder="e.g. सीटें सीमित हैं — जल्दी बुक करें!"
                  className={inputClass}
                />
              </Field>
              <Field label="Seats left (optional)">
                <input
                  type="number"
                  min="0"
                  max="99999"
                  inputMode="numeric"
                  {...field('seatsLeft')}
                  placeholder="e.g. 25"
                  className={inputClass}
                />
              </Field>
              <Field label="WhatsApp group link">
                <input
                  type="url"
                  {...field('whatsappUrl')}
                  maxLength={300}
                  placeholder="https://chat.whatsapp.com/…"
                  className={inputClass}
                />
              </Field>
              <Field label="About the picnic" wide>
                <textarea {...field('about')} maxLength={2000} rows={3} className={`${inputClass} resize-y`} />
              </Field>
            </div>
          </Card>

          <Card title="Contacts for registration">
            <ListEditor
              items={form.contacts}
              onChange={set('contacts')}
              fields={[
                { key: 'name', label: 'Name', placeholder: 'Name', max: 100, className: 'flex-1' },
                { key: 'phone', label: 'Phone', placeholder: '+91 …', max: 20, type: 'tel', className: 'sm:w-52' },
              ]}
              addLabel="Add contact"
            />
          </Card>

          <Card title="Activities">
            <ListEditor
              items={form.activities}
              onChange={set('activities')}
              fields={[
                { key: 'title', label: 'Activity', placeholder: 'e.g. Games', max: 100, className: 'sm:w-48' },
                { key: 'text', label: 'Description', placeholder: 'One line about it', max: 300, className: 'flex-1' },
              ]}
              addLabel="Add activity"
            />
          </Card>

          <Card title="कार्यक्रम (Schedule)">
            <ListEditor
              items={form.schedule}
              onChange={set('schedule')}
              fields={[
                { key: 'time', label: 'Time', placeholder: 'e.g. 10:00 AM', max: 50, className: 'sm:w-40' },
                { key: 'text', label: 'What happens', placeholder: 'e.g. Leave from Karamtoli', max: 300, className: 'flex-1' },
              ]}
              addLabel="Add to schedule"
            />
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="साथ क्या लाएँ (What to bring)">
              <ListEditor
                items={form.bring}
                onChange={set('bring')}
                fields={[{ key: 'text', label: 'Item', placeholder: 'जैसे: पानी की बोतल', max: 200, className: 'flex-1' }]}
                addLabel="Add item"
              />
            </Card>
            <Card title="पिकनिक के नियम (Rules)">
              <ListEditor
                items={form.rules}
                onChange={set('rules')}
                fields={[{ key: 'text', label: 'Rule', placeholder: 'जैसे: धूम्रपान वर्जित', max: 200, className: 'flex-1' }]}
                addLabel="Add rule"
              />
            </Card>
          </div>

          <div className="sticky bottom-0 -mx-4 border-t border-forest-200 bg-clay/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:px-5">
            {error && (
              <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
                {error}
              </p>
            )}
            {done && !error && (
              <p role="status" className="mb-3 rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800 ring-1 ring-forest-200">
                Saved. The Picnic page now shows these details.
              </p>
            )}
            <button
              type="submit"
              disabled={saving || bannerStatus !== 'idle'}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-forest-700 px-6 py-2 font-bold text-white hover:bg-forest-800 disabled:opacity-50"
            >
              {saving ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
              {saving ? (newBanners ? 'Uploading banners and saving…' : 'Saving…') : 'Save'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

function Card({ title, children }) {
  return (
    <fieldset className="rounded-2xl bg-white p-4 ring-1 ring-forest-100 sm:p-6">
      <legend className="float-left mb-4 w-full text-lg font-bold text-forest-900">{title}</legend>
      <div className="clear-both">{children}</div>
    </fieldset>
  )
}

function Field({ label, wide = false, children }) {
  return (
    <label className={`block ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="mb-1.5 block text-sm font-semibold text-forest-900">{label}</span>
      {children}
    </label>
  )
}

// Rows of one or more text inputs that can be added, removed and moved up or down
function ListEditor({ items, onChange, fields, addLabel }) {
  const update = (i, key, value) => onChange(items.map((item, j) => (j === i ? { ...item, [key]: value } : item)))
  const remove = (i) => onChange(items.filter((_, j) => j !== i))
  const move = (i, step) => {
    const next = [...items]
    ;[next[i], next[i + step]] = [next[i + step], next[i]]
    onChange(next)
  }
  const add = () => onChange([...items, Object.fromEntries(fields.map((f) => [f.key, '']))])
  return (
    <div>
      {items.length === 0 && <p className="mb-3 text-sm text-forest-800/70">Nothing added, so this section is not shown.</p>}
      <ol className="space-y-3">
        {items.map((item, i) => (
          <li key={i} className="flex flex-col gap-2 rounded-xl bg-forest-50/60 p-2 sm:flex-row sm:items-center">
            {fields.map((f) => (
              <input
                key={f.key}
                aria-label={`${f.label} ${i + 1}`}
                value={item[f.key] ?? ''}
                onChange={(e) => update(i, f.key, e.target.value)}
                placeholder={f.placeholder}
                type={f.type || 'text'}
                maxLength={f.max}
                className={`${inputClass} ${f.className || ''}`}
              />
            ))}
            <div className="flex justify-end">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className={iconButton}>
                <ArrowUp size={17} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === items.length - 1}
                aria-label="Move down"
                className={iconButton}
              >
                <ArrowDown size={17} />
              </button>
              <button type="button" onClick={() => remove(i)} aria-label="Remove" className={`${iconButton} text-red-700 hover:bg-red-50`}>
                <X size={18} />
              </button>
            </div>
          </li>
        ))}
      </ol>
      {items.length < MAX_ITEMS && (
        <button
          type="button"
          onClick={add}
          className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold text-forest-700 ring-1 ring-forest-200 hover:bg-forest-50"
        >
          <Plus size={16} /> {addLabel}
        </button>
      )}
    </div>
  )
}
