import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Backpack,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  LoaderCircle,
  IndianRupee,
  MapPin,
  MessageCircle,
  Music,
  Phone,
  ShieldAlert,
  Sparkles,
  Ticket,
  Trophy,
  Users,
  Utensils,
} from 'lucide-react'
import { Button, Hills, PageHeader, SectionHeading } from '../components/ui'
import PaperTicket from '../components/PaperTicket'
import PicnicBooking from '../components/PicnicBooking'
import { FindTicket } from '../components/BookingId'
import PhotoSlider from '../components/PhotoSlider'
import { picnicPhotos } from '../data/content'
import { bannerUrls, cachedPicnic, daysUntil, fetchPicnic, formatPicnicDate } from '../picnicApi'

// Activities have no icon of their own; these go round in order
const activityIcons = [Utensils, Music, Trophy, Users, Sparkles]

export default function Picnic() {
  // undefined while loading, null when switched off. The copy saved on this device shows at once, then updates.
  const [picnic, setPicnic] = useState(cachedPicnic)
  useEffect(() => {
    let active = true
    fetchPicnic().then((p) => active && setPicnic(p))
    return () => {
      active = false
    }
  }, [])

  if (picnic === undefined) return <Loading />
  if (picnic === null) return <NoPicnic />
  return <PicnicDetails picnic={picnic} />
}

function PicnicDetails({ picnic }) {
  const banners = picnic.banners || []
  const contacts = picnic.contacts || []
  const days = daysUntil(picnic.date)
  const bookingOpen = Boolean(picnic.bookingOpen) && days !== null && days >= 0
  const bannerAlt =
    [picnic.titleHi || picnic.title, formatPicnicDate(picnic.date), picnic.venue].filter(Boolean).join(' — ') || 'Picnic banner'
  const details = [
    { icon: CalendarDays, label: 'Date', value: formatPicnicDate(picnic.date) },
    { icon: Clock, label: 'Time', value: picnic.time },
    { icon: MapPin, label: 'Venue', value: picnic.venue, href: picnic.mapUrl },
    { icon: IndianRupee, label: 'Contribution', value: picnic.contribution },
  ].filter((d) => d.value)

  return (
    <>
      <PicnicHero picnic={picnic} days={days} bookingOpen={bookingOpen} />

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16">
        {banners.length > 0 && (
          <div id="banners" className="space-y-4 sm:space-y-6">
            {banners.map((banner, i) => {
              const urls = bannerUrls(banner)
              return (
                <a
                  key={banner.id || banner.src}
                  href={urls.lg}
                  target="_blank"
                  rel="noreferrer"
                  className="block overflow-hidden rounded-3xl bg-forest-100 shadow-xl ring-1 shadow-forest-900/10 ring-forest-100"
                >
                  <img
                    src={urls.sm}
                    srcSet={`${urls.sm} ${Math.min(banner.w, 1200)}w, ${urls.lg} ${Math.min(banner.w, 2400)}w`}
                    sizes="(min-width: 1280px) 1232px, 100vw"
                    width={banner.w}
                    height={banner.h}
                    alt={banners.length > 1 ? `${bannerAlt} (banner ${i + 1})` : bannerAlt}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    className="h-auto w-full"
                  />
                </a>
              )
            })}
          </div>
        )}

        {details.length > 0 && (
          <div className={`mt-8 grid gap-4 min-[480px]:grid-cols-2 ${details.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
            {details.map(({ icon: Icon, label, value, href }) => (
              <div key={label} className="flex items-center gap-4 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-forest-100">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-forest-700 text-white">
                  <Icon size={24} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold tracking-wide text-earth-500 uppercase">{label}</p>
                  <p className="font-semibold text-forest-900 [overflow-wrap:anywhere]">{value}</p>
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 text-sm font-bold text-forest-600 hover:underline"
                    >
                      Open map <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {picnic.about && (
          <p className="mx-auto mt-10 max-w-3xl text-center text-base whitespace-pre-line text-forest-900/80 sm:text-lg">
            {picnic.about}
          </p>
        )}

        {picnic.activities?.length > 0 && (
          <div className="mt-14 sm:mt-20">
            <SectionHeading eyebrow="What's planned" title="एक दिन, साथ-साथ" />
            <div className="mt-8 grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
              {picnic.activities.map(({ title, text }, i) => {
                const Icon = activityIcons[i % activityIcons.length]
                return (
                  <article
                    key={i}
                    className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-forest-100 transition hover:shadow-lg hover:shadow-forest-900/10"
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sun-300/40 text-earth-600">
                      <Icon size={26} />
                    </div>
                    <h3 className="mt-4 text-lg font-bold text-forest-900">{title}</h3>
                    {text && <p className="mt-2 text-forest-900/80">{text}</p>}
                  </article>
                )
              })}
            </div>
          </div>
        )}

        {picnic.schedule?.length > 0 && (
          <div className="mt-14 sm:mt-20">
            <SectionHeading eyebrow="Schedule" title="कार्यक्रम" />
            <ol className="mx-auto mt-8 max-w-3xl space-y-4">
              {picnic.schedule.map(({ time, text }, i) => (
                <li key={i} className="flex gap-4 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-forest-100">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-forest-700 font-bold text-white">
                    {i + 1}
                  </span>
                  <div>
                    {time && <p className="text-sm font-bold tracking-wide text-earth-500 uppercase">{time}</p>}
                    <p className="text-forest-900">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        {(picnic.bring?.length > 0 || picnic.rules?.length > 0) && (
          <div className="mt-14 grid gap-4 sm:mt-20 sm:gap-6 md:grid-cols-2">
            {picnic.bring?.length > 0 && (
              <ChecklistCard icon={Backpack} title="साथ क्या लाएँ" items={picnic.bring} />
            )}
            {picnic.rules?.length > 0 && (
              <ChecklistCard icon={ShieldAlert} title="पिकनिक के नियम" items={picnic.rules} />
            )}
          </div>
        )}

        <div id="register" className="mt-10 rounded-3xl bg-forest-100 px-5 py-8 text-center sm:mt-14 sm:p-12">
          {days !== null && days >= 0 && <SeatsAlert picnic={picnic} className="mb-5" />}
          {bookingOpen ? (
            <>
              <p className="mx-auto mt-3 max-w-2xl text-base text-forest-900/80 sm:text-lg">
                Book your seat online, then pay the fee by UPI to get your ticket.
              </p>
              <div className="mt-6">
                <PicnicBooking picnic={picnic} />
              </div>
              <FindTicket />
              {contacts.length > 0 && <p className="mt-8 font-bold text-forest-900">Questions? Call us:</p>}
            </>
          ) : (
            <p className="mx-auto mt-3 max-w-2xl text-base text-forest-900/80 sm:text-lg">
              Want to come along or help as a volunteer?{' '}
              {contacts.length > 0 ? 'Call any of us to book your ticket.' : 'Get in touch with the Sangh to book your ticket.'}
            </p>
          )}
          {/* Students who already booked can still open their ticket after online booking closes */}
          {!bookingOpen && <FindTicket />}

          {contacts.length > 0 && (
            <ul className="mx-auto mt-4 grid max-w-5xl gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3">
              {contacts.map(({ name, phone }, i) => (
                <li key={i}>
                  <a
                    href={phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : undefined}
                    className="flex h-full items-center gap-3 rounded-2xl bg-white p-4 text-left ring-1 ring-forest-200 transition hover:ring-forest-400"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-forest-700 text-white">
                      <Phone size={20} />
                    </span>
                    <span className="min-w-0">
                      {name && <span className="block font-bold text-forest-900">{name}</span>}
                      {phone && <span className="block font-semibold text-forest-700">{phone}</span>}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-6 grid gap-3 sm:flex sm:flex-wrap sm:justify-center sm:gap-4">
            {picnic.whatsappUrl && (
              <Button href={picnic.whatsappUrl} target="_blank" rel="noreferrer" variant="green">
                <MessageCircle size={18} /> Join the WhatsApp group
              </Button>
            )}
            {contacts.length === 0 && (
              <Button to="/contact" variant="green">Register Interest</Button>
            )}
            <Button to="/join">Become a Member</Button>
          </div>
        </div>
      </section>
    </>
  )
}

// Pine trees along the bottom of the hero, as one path: [x, height] per tree on a 1440 × 120 canvas
const TREES = [
  [30, 70], [75, 95], [115, 60], [170, 85], [230, 55], [300, 75], [345, 100], [390, 65], [470, 50], [560, 70],
  [610, 90], [660, 55], [760, 45], [850, 65], [900, 88], [945, 58], [1030, 50], [1110, 72], [1160, 98],
  [1205, 66], [1270, 80], [1330, 58], [1385, 92], [1425, 64],
]
const treePath = TREES.map(([x, h]) => `M${x - h * 0.28} 120 L${x} ${120 - h} L${x + h * 0.28} 120 Z`).join(' ')

// '' when the admin hasn't given a number
function seatsLeftText(seatsLeft) {
  const n = Number(seatsLeft)
  if (seatsLeft === '' || seatsLeft === undefined || !Number.isFinite(n)) return ''
  if (n <= 0) return 'All seats booked'
  return n === 1 ? 'Only 1 seat left' : `Only ${n} seats left`
}

// "Limited seats, book fast" call-out, with the seats left when the admin has set it
function SeatsAlert({ picnic, className = '' }) {
  const left = seatsLeftText(picnic.seatsLeft)
  if (!picnic.seatsNote && !left) return null
  return (
    <p
      role="status"
      className={`inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl bg-red-600 px-4 py-2.5 font-bold text-white shadow-lg ring-2 shadow-red-900/30 ring-red-300/60 ${className}`}
    >
      <Flame size={20} className="shrink-0 animate-pulse text-sun-300" />
      {picnic.seatsNote && <span className="font-display text-lg font-normal sm:text-xl">{picnic.seatsNote}</span>}
      {left && <span className="rounded-full bg-white px-2.5 py-0.5 text-sm text-red-700">{left}</span>}
    </p>
  )
}

function countdownText(days) {
  if (days > 1) return `${days} days to go`
  if (days === 1) return 'Tomorrow!'
  if (days === 0) return 'Today!'
  return 'This picnic is over — see you at the next one'
}

function PicnicHero({ picnic, days, bookingOpen }) {
  const upcoming = days !== null && days >= 0
  return (
    <section className="leaf-pattern relative overflow-hidden bg-gradient-to-b from-forest-950 via-forest-800 to-forest-600 text-white">
      {/* Evening sun with its glow, and a few birds */}
      <div className="pointer-events-none absolute -top-10 right-[8%] h-[26rem] w-[26rem] rounded-full bg-sun-400/25 blur-3xl" />
      <div className="pointer-events-none absolute top-16 right-[14%] hidden h-44 w-44 rounded-full bg-gradient-to-b from-sun-300 to-sun-500 opacity-90 shadow-[0_0_120px_40px_rgb(251_191_36/0.35)] sm:block lg:top-20 lg:h-56 lg:w-56" />
      <svg
        viewBox="0 0 160 60"
        className="pointer-events-none absolute top-10 left-[46%] hidden w-40 text-white/60 md:block"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M10 30 q8 -9 16 0 q8 -9 16 0" />
        <path d="M70 12 q6 -7 12 0 q6 -7 12 0" />
        <path d="M112 38 q5 -6 10 0 q5 -6 10 0" />
      </svg>

      <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pt-8 pb-28 sm:px-6 sm:pt-10 sm:pb-36 lg:grid-cols-[1.25fr_1fr] lg:gap-14 lg:pt-12 lg:pb-40">
        <div className="text-center lg:text-left">
          {days !== null && (
            <p
              className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold ring-1 ${
                upcoming ? 'bg-sun-400 text-forest-950 ring-sun-300' : 'bg-white/10 text-forest-100 ring-white/20'
              }`}
            >
              {upcoming && (
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-forest-700 opacity-60" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-forest-800" />
                </span>
              )}
              {countdownText(days)}
            </p>
          )}
          {picnic.titleHi && (
            <h1 className="mt-5 font-display text-5xl leading-tight text-sun-300 drop-shadow-[0_4px_0_rgb(11_34_19/0.6)] min-[400px]:text-6xl sm:text-7xl lg:text-8xl">
              {picnic.titleHi}
            </h1>
          )}
          {picnic.title && (
            <p className={`${picnic.titleHi ? 'mt-1' : 'mt-5'} text-2xl font-extrabold tracking-wide sm:text-4xl`}>{picnic.title}</p>
          )}
          {picnic.subtitle && (
            <p className="mx-auto mt-4 max-w-xl text-base text-forest-100 sm:text-lg lg:mx-0">{picnic.subtitle}</p>
          )}
          {upcoming && <SeatsAlert picnic={picnic} className="mt-6" />}
          <div className="mt-8 grid gap-3 sm:flex sm:flex-wrap sm:justify-center sm:gap-4 lg:justify-start">
            {upcoming && (
              <Button href="#register">
                {bookingOpen ? 'Book your seat' : 'Register now'} <ArrowRight size={18} />
              </Button>
            )}
            {picnic.whatsappUrl ? (
              <Button href={picnic.whatsappUrl} target="_blank" rel="noreferrer" variant="outline">
                <MessageCircle size={18} /> WhatsApp group
              </Button>
            ) : (
              picnic.banners?.length > 0 && (
                <Button href="#banners" variant="outline">
                  See the banners
                </Button>
              )
            )}
          </div>
        </div>

        {/* Right column: the ticket, and under it photos from days out together */}
        <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-7">
          <PicnicPass picnic={picnic} />
          {/* Settings saved before photos existed have none: those show the built-in photos */}
          {(picnic.photos ?? picnicPhotos).length > 0 && (
            <PhotoSlider photos={picnic.photos ?? picnicPhotos} label="Picnic photos" aspect="aspect-[16/10]" whole />
          )}
        </div>
      </div>

      <svg
        viewBox="0 0 1440 120"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-8 h-16 w-full text-forest-950/45 sm:bottom-14 sm:h-24 lg:bottom-16 lg:h-28"
        aria-hidden="true"
      >
        <path fill="currentColor" d={treePath} />
      </svg>
      <Hills className="absolute inset-x-0 bottom-0 text-clay" />
    </section>
  )
}

// The general picnic pass in the hero, drawn like the Sangh's printed ticket; the stub carries the date
function PicnicPass({ picnic }) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(picnic.date || '')
  const date = day && new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
  const stub = date && (
    <>
      <span className="rounded-[3px] bg-ticket-ink px-2 py-0.5 text-xs font-bold text-ticket-paper">पिकनिक आयोजन</span>
      <span className="text-6xl leading-none font-extrabold">{date.getDate()}</span>
      <span className="font-display text-2xl leading-none">{date.toLocaleDateString('hi-IN', { month: 'long' })}</span>
      <span className="text-sm font-bold">
        {date.getFullYear()} · {date.toLocaleDateString('hi-IN', { weekday: 'long' })}
      </span>
    </>
  )
  return (
    <div className="mx-auto w-full max-w-xl lg:rotate-2">
      <PaperTicket picnic={picnic} stub={stub} stubOnNarrow={false} />
    </div>
  )
}

function ChecklistCard({ icon: Icon, title, items }) {
  return (
    <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-forest-100 sm:p-7">
      <div className="flex items-center gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-forest-700 text-white">
          <Icon size={26} />
        </div>
        <h2 className="font-display text-2xl text-forest-900 sm:text-[1.75rem]">{title}</h2>
      </div>
      <ul className="mt-5 space-y-3">
        {items.map((item, i) => (
          <li key={i} className="flex gap-3 text-forest-900/80">
            <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-forest-600" />
            {item}
          </li>
        ))}
      </ul>
    </div>
  )
}

// Shown only on a first visit, while the picnic is fetched: the same hero as the real page, with placeholders
function Loading() {
  const bar = 'animate-pulse rounded-full bg-white/15'
  return (
    <section
      aria-label="Loading picnic details"
      aria-busy="true"
      className="leaf-pattern relative overflow-hidden bg-gradient-to-b from-forest-950 via-forest-800 to-forest-600 text-white"
    >
      <div className="pointer-events-none absolute -top-10 right-[8%] h-[26rem] w-[26rem] rounded-full bg-sun-400/20 blur-3xl" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 pt-8 pb-28 sm:px-6 sm:pt-10 sm:pb-36 lg:grid-cols-[1.25fr_1fr] lg:gap-14 lg:pt-12 lg:pb-40">
        <div className="flex flex-col items-center lg:items-start">
          <div className={`${bar} h-8 w-36 bg-sun-400/40`} />
          <p className="mt-5 font-display text-5xl leading-tight text-sun-300/90 min-[400px]:text-6xl sm:text-7xl lg:text-8xl">
            पिकनिक
          </p>
          <div className={`${bar} mt-4 h-8 w-56`} />
          <div className={`${bar} mt-5 h-4 w-full max-w-md`} />
          <div className={`${bar} mt-3 h-4 w-3/4 max-w-sm`} />
          <div className={`${bar} mt-8 h-12 w-48 bg-sun-400/40`} />
        </div>
        <div className="mx-auto w-full max-w-xl lg:rotate-2">
          <div className="flex aspect-[2/1] animate-pulse items-center justify-center rounded-md bg-ticket-paper/25 ring-2 ring-ticket-paper/30">
            <LoaderCircle className="animate-spin text-ticket-paper/80" size={36} />
          </div>
        </div>
      </div>
      <svg
        viewBox="0 0 1440 120"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-8 h-16 w-full text-forest-950/45 sm:bottom-14 sm:h-24 lg:bottom-16 lg:h-28"
        aria-hidden="true"
      >
        <path fill="currentColor" d={treePath} />
      </svg>
      <Hills className="absolute inset-x-0 bottom-0 text-clay" />
    </section>
  )
}

function NoPicnic() {
  return (
    <>
      <PageHeader titleHi="पिकनिक" title="Picnic" />
      <section className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6 sm:py-20">
        <h2 className="font-display text-2xl text-forest-900 sm:text-3xl">अभी कोई पिकनिक तय नहीं है</h2>
        <p className="mt-3 text-base text-forest-900/80 sm:text-lg">
          No picnic is planned right now. Follow the Sangh for the next one.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button to="/news" variant="green">Latest News</Button>
          <Button to="/join">Become a Member</Button>
        </div>
      </section>
    </>
  )
}
