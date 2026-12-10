import { formsEndpoint } from './data/content'

// Photos the admin uploads from /admin live in a link-shared Google Drive folder (see google-apps-script/Code.gs).

// Drive serves a copy of a link-shared image resized to this width
export function driveImage(id, width) {
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w${width}`
}

// An uploaded photo in the shape PhotoGallery shows
export function toGalleryPhoto(photo) {
  return {
    key: photo.id,
    sm: driveImage(photo.id, 640),
    lg: driveImage(photo.id, 1600),
    w: photo.w,
    h: photo.h,
    // Every photo needs alt text: the caption, else the event, else a general description
    alt: photo.caption || photo.event || 'Photo from a Sangh programme',
    event: photo.event,
    date: photo.date,
  }
}

// The visible uploaded photos, newest first
export async function fetchGalleryPhotos() {
  if (!formsEndpoint) return []
  const res = await fetch(`${formsEndpoint}?action=gallery`)
  const data = await res.json()
  return data.ok ? data.photos.map(toGalleryPhoto) : []
}

// '2026-11-12' → '12 Nov 2026'; anything else is returned as typed
export function formatEventDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '')
  if (!match) return date || ''
  const [, y, m, d] = match.map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
