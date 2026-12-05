import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, ImagePlus, Images, LoaderCircle, RefreshCw, Trash2, Upload } from 'lucide-react'
import { deleteGalleryPhoto, listGallery, setGalleryPhotoVisible, uploadGalleryPhoto } from '../adminApi'
import { driveImage, formatEventDate } from '../galleryApi'
import { compressPhoto } from '../submitForm'

const errorText = {
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'The forms endpoint is not configured yet (formsEndpoint in src/data/content.js).',
  caption_required: 'Please write a description for the photo.',
  invalid_photo: 'This photo could not be saved. Try a different JPEG or PNG image.',
  invalid_date: 'The event date is not valid.',
  sharing_blocked:
    'Google Drive did not allow the photo to be shared publicly, so the website could not show it. Check the Drive sharing settings of the Google account that runs the script.',
  not_found: 'This photo is no longer in the Google Sheet. Refresh the list.',
}

const inputClass =
  'min-h-11 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-3 py-2 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

// Width and height of an image URL in pixels
function imageSize(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = reject
    img.src = url
  })
}

// Admin section for the home page gallery: upload photos, hide/show them and delete them
export default function AdminGallery({ onExpired }) {
  const [photos, setPhotos] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState({})
  const [photoErrors, setPhotoErrors] = useState({})

  async function load() {
    setLoading(true)
    setLoadError('')
    try {
      setPhotos(await listGallery())
      setPhotoErrors({})
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setLoadError(errorText[err.code] || 'Could not load the gallery. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  // Runs one change for a photo, marking it busy and showing any error on its card
  async function change(id, action) {
    setBusy((b) => ({ ...b, [id]: true }))
    setPhotoErrors((e) => ({ ...e, [id]: '' }))
    try {
      await action()
      return true
    } catch (err) {
      if (err.code === 'unauthorized') onExpired()
      else setPhotoErrors((e) => ({ ...e, [id]: errorText[err.code] || 'Could not save. Please try again.' }))
      return false
    } finally {
      setBusy((b) => ({ ...b, [id]: false }))
    }
  }

  async function toggleVisible(photo) {
    const visible = !photo.visible
    const saved = await change(photo.id, () => setGalleryPhotoVisible(photo.id, visible))
    if (saved) setPhotos((list) => list.map((p) => (p.id === photo.id ? { ...p, visible } : p)))
  }

  async function remove(photo) {
    const deleted = await change(photo.id, () => deleteGalleryPhoto(photo.id))
    if (deleted) setPhotos((list) => list.filter((p) => p.id !== photo.id))
  }

  const hidden = photos ? photos.filter((p) => !p.visible).length : 0

  return (
    <section aria-labelledby="gallery-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="gallery-heading" className="text-2xl font-extrabold text-forest-900 sm:text-3xl">
            Gallery
          </h1>
          <p className="text-sm text-forest-800/70">
            Photos uploaded here appear first in the home page gallery, newest first.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2 font-bold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-50 disabled:opacity-60"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      <UploadForm onUploaded={(photo) => setPhotos((list) => [photo, ...(list || [])])} onExpired={onExpired} />

      {loadError && (
        <div role="alert" className="mt-5 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-4 text-red-800 ring-1 ring-red-200">
          <p className="min-w-0 flex-1">{loadError}</p>
          <button onClick={load} className="font-bold underline">
            Try again
          </button>
        </div>
      )}

      {!photos && loading && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-label="Loading photos">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="aspect-[4/3] animate-pulse rounded-2xl bg-white ring-1 ring-forest-100" />
          ))}
        </div>
      )}

      {photos && (
        <>
          <p className="mt-8 text-sm text-forest-800/70">
            {photos.length} uploaded {photos.length === 1 ? 'photo' : 'photos'}
            {hidden > 0 && ` · ${hidden} hidden from the website`}
          </p>
          {photos.length === 0 ? (
            <div className="mt-3 rounded-2xl bg-white px-6 py-14 text-center ring-1 ring-forest-100">
              <Images className="mx-auto text-forest-300" size={44} />
              <p className="mt-3 font-semibold text-forest-900">No photos uploaded yet.</p>
              <p className="mt-1 text-sm text-forest-800/70">The photos that came with the website still show.</p>
            </div>
          ) : (
            <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {photos.map((photo) => (
                <PhotoCard
                  key={photo.id}
                  photo={photo}
                  busy={busy[photo.id]}
                  error={photoErrors[photo.id]}
                  onToggle={() => toggleVisible(photo)}
                  onDelete={() => remove(photo)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function UploadForm({ onUploaded, onExpired }) {
  const [image, setImage] = useState(null) // { url, w, h }
  const [caption, setCaption] = useState('')
  const [event, setEvent] = useState('')
  const [date, setDate] = useState('')
  const [status, setStatus] = useState('idle') // idle | reading | uploading
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const fileRef = useRef(null)

  async function pick(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setStatus('reading')
    setError('')
    setDone(false)
    try {
      const url = await compressPhoto(file)
      setImage({ url, ...(await imageSize(url)) })
    } catch {
      setImage(null)
      setError('This file could not be read as a photo. Try a JPEG or PNG image.')
      if (fileRef.current) fileRef.current.value = ''
    } finally {
      setStatus('idle')
    }
  }

  function reset() {
    setImage(null)
    setCaption('')
    setEvent('')
    setDate('')
    if (fileRef.current) fileRef.current.value = ''
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!image) return setError('Choose a photo first.')
    setStatus('uploading')
    setError('')
    try {
      const photo = await uploadGalleryPhoto({
        photo: image.url.split(',')[1],
        w: image.w,
        h: image.h,
        caption: caption.trim(),
        event: event.trim(),
        date,
      })
      onUploaded(photo)
      reset()
      setDone(true)
    } catch (err) {
      if (err.code === 'unauthorized') return onExpired()
      setError(errorText[err.code] || 'Could not upload the photo. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  const working = status !== 'idle'

  return (
    <form onSubmit={handleSubmit} className="mt-6 rounded-2xl bg-white p-4 ring-1 ring-forest-100 sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold text-forest-900">
        <ImagePlus size={20} className="text-forest-600" /> Add a photo
      </h2>

      <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,16rem)_1fr]">
        <label className="group relative flex aspect-[4/3] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-forest-200 bg-forest-50 text-center transition hover:border-forest-400 focus-within:ring-4 focus-within:ring-forest-200">
          {image ? (
            <img src={image.url} alt="Selected photo" className="h-full w-full object-cover" />
          ) : (
            <span className="flex flex-col items-center gap-2 px-4 text-sm font-semibold text-forest-700">
              {status === 'reading' ? <LoaderCircle size={28} className="animate-spin" /> : <Upload size={28} />}
              {status === 'reading' ? 'Preparing photo…' : 'Choose a photo'}
            </span>
          )}
          {image && (
            <span className="absolute inset-x-0 bottom-0 bg-forest-950/70 py-1.5 text-xs font-semibold text-white">
              Change photo
            </span>
          )}
          <input ref={fileRef} type="file" accept="image/*" onChange={pick} disabled={working} className="sr-only" />
        </label>

        <div className="grid content-start gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-sm font-semibold text-forest-900">
              Description <span className="text-red-700">*</span>
            </span>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              required
              maxLength={300}
              rows={2}
              placeholder="e.g. Students march with green flags demanding the e-Kalyan scholarship"
              className={`${inputClass} resize-y`}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-forest-900">Event (optional)</span>
            <input
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              maxLength={150}
              placeholder="e.g. e-Kalyan dharna, Ranchi"
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-forest-900">Event date (optional)</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              max={new Date().toLocaleDateString('en-CA')}
              className={inputClass}
            />
          </label>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
          {error}
        </p>
      )}
      {done && !error && (
        <p role="status" className="mt-4 rounded-xl bg-forest-50 p-3 text-sm font-semibold text-forest-800 ring-1 ring-forest-200">
          Photo uploaded. It is now on the home page gallery.
        </p>
      )}

      <div className="mt-5 flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={working || !image || !caption.trim()}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-forest-700 px-5 py-2 font-bold text-white hover:bg-forest-800 disabled:opacity-50"
        >
          {status === 'uploading' ? <LoaderCircle size={16} className="animate-spin" /> : <Upload size={16} />}
          {status === 'uploading' ? 'Uploading…' : 'Upload photo'}
        </button>
        {(image || caption || event || date) && (
          <button
            type="button"
            onClick={reset}
            disabled={working}
            className="min-h-11 rounded-full px-4 py-2 font-bold text-forest-700 hover:bg-forest-50 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>
    </form>
  )
}

function PhotoCard({ photo, busy, error, onToggle, onDelete }) {
  const [confirming, setConfirming] = useState(false)
  const meta = [photo.event, formatEventDate(photo.date)].filter(Boolean).join(' · ')

  return (
    <article className={`overflow-hidden rounded-2xl bg-white ring-1 ring-forest-100 ${busy ? 'opacity-70' : ''}`}>
      <div className="relative aspect-[4/3] bg-forest-100">
        <img
          src={driveImage(photo.id, 640)}
          alt={photo.caption}
          loading="lazy"
          className={`h-full w-full object-cover ${photo.visible ? '' : 'opacity-40 grayscale'}`}
        />
        {!photo.visible && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-forest-950/80 px-2.5 py-1 text-xs font-bold text-white">
            <EyeOff size={13} /> Hidden
          </span>
        )}
      </div>
      <div className="p-4">
        <p className="font-semibold text-forest-950 [overflow-wrap:anywhere]">{photo.caption}</p>
        {meta && <p className="mt-1 text-sm text-earth-500">{meta}</p>}

        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
            {error}
          </p>
        )}

        {confirming ? (
          <div className="mt-4 rounded-xl bg-red-50 p-3 ring-1 ring-red-200">
            <p className="text-sm font-semibold text-red-800">Delete this photo from the website and Google Drive?</p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={onDelete}
                disabled={busy}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-red-700 px-4 py-1.5 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-60"
              >
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Trash2 size={15} />} Delete
              </button>
              <button
                onClick={() => setConfirming(false)}
                disabled={busy}
                className="min-h-10 rounded-full px-4 py-1.5 text-sm font-bold text-forest-800 hover:bg-white disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={onToggle}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-forest-50 px-4 py-1.5 text-sm font-bold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100 disabled:opacity-60"
            >
              {busy ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : photo.visible ? (
                <EyeOff size={15} />
              ) : (
                <Eye size={15} />
              )}
              {photo.visible ? 'Hide' : 'Show'}
            </button>
            <button
              onClick={() => setConfirming(true)}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-60"
            >
              <Trash2 size={15} /> Delete
            </button>
          </div>
        )}
      </div>
    </article>
  )
}
