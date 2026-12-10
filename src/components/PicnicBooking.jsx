import { useState } from 'react'
import { Link } from 'react-router'
import {
  Building2,
  CalendarDays,
  CheckCircle2,
  GraduationCap,
  IndianRupee,
  LoaderCircle,
  Lock,
  Mail,
  MapPin,
  Phone,
  Send,
  Ticket,
  User,
  UserPlus,
} from 'lucide-react'
import { picnicColleges, picnicUniversities } from '../data/content'
import { bookPicnic, saveBooking, savedBookings, shortDate } from '../picnicApi'
import { BookingIdNote } from './BookingId'

const errorText = {
  network: 'Could not reach the server. Check your internet connection and try again.',
  not_configured: 'Online booking is not set up yet. Please call one of the numbers below.',
  bookings_closed: 'Online booking is closed. Please call one of the numbers below.',
  already_booked:
    'This mobile number already has a booking. Open the ticket link you got when you booked, or call one of the numbers below.',
  invalid_phone: 'Please enter a valid 10-digit mobile number.',
  name_required: 'Please enter your name.',
  email_required: 'Please enter your email address.',
  invalid_email: 'Please check your email address.',
  address_required: 'Please enter your address.',
  university_required: 'Please choose your university.',
  course_required: 'Please choose UG or PG.',
  gender_required: 'Please choose your gender.',
  food_required: 'Please choose veg or non-veg food.',
  busy: 'Too many bookings are coming in right now. Please try again in a few minutes.',
}

const OTHER = 'Other'
const emptyForm = {
  name: '', gender: '', food: '', phone: '', email: '', university: '', otherUniversity: '', college: '',
  otherCollege: '', department: '', course: '', session: '', address: '', website: '',
}

const inputClass =
  'min-h-12 w-full min-w-0 rounded-xl border border-forest-200 bg-white px-4 py-2.5 text-base text-forest-950 outline-none transition focus:border-forest-500 focus:ring-4 focus:ring-forest-200'

// Booking request form on the Picnic page. A booking made on this device is shown instead, with its ticket link.
export default function PicnicBooking({ picnic }) {
  const mine = savedBookings().filter((b) => b.date === picnic.date)
  const [showForm, setShowForm] = useState(mine.length === 0)
  const [booked, setBooked] = useState(null) // { code, name } just made
  const [form, setForm] = useState(emptyForm)
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')

  const field = (key) => ({
    value: form[key],
    onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })),
  })

  // The colleges listed for the chosen university; with none listed (or "Other university") the college is typed
  const colleges = picnicColleges[form.university] || []
  const typedCollege = colleges.length === 0 || form.college === OTHER

  // Choosing another university clears the college picked for the one before
  const universityField = {
    value: form.university,
    onChange: (e) => setForm((f) => ({ ...f, university: e.target.value, college: '', otherCollege: '' })),
  }

  // Date, place and fee shown as small tags at the top of the form
  const chips = [
    { icon: CalendarDays, text: shortDate(picnic.date) },
    { icon: MapPin, text: picnic.venue },
    { icon: IndianRupee, text: picnic.contribution },
  ].filter((chip) => chip.text)

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('sending')
    setError('')
    try {
      const { otherUniversity, otherCollege, ...fields } = form
      const university = form.university === OTHER ? otherUniversity.trim() : form.university
      const college = typedCollege ? otherCollege.trim() : form.college
      const { code, bookingId } = await bookPicnic({ ...fields, university, college })
      if (code) saveBooking({ code, date: picnic.date, name: form.name.trim(), bookingId })
      setBooked({ code, bookingId, name: form.name.trim() })
      setForm(emptyForm)
      setShowForm(false)
    } catch (err) {
      setError(errorText[err.code] || 'Could not send your booking. Please try again.')
    } finally {
      setStatus('idle')
    }
  }

  return (
    <div className="mx-auto max-w-2xl text-left">
      {booked && (
        <div role="status" className="rounded-2xl bg-white p-5 ring-2 ring-forest-500 sm:p-6">
          <p className="flex items-center gap-2 text-lg font-bold text-forest-800">
            <CheckCircle2 className="shrink-0 text-forest-600" /> Booking request received!
          </p>
          <p className="mt-2 text-forest-900/85">अब UPI से शुल्क जमा करें। जाँच के बाद आपका टिकट तैयार हो जाएगा।</p>
          {booked.bookingId && <BookingIdNote bookingId={booked.bookingId} />}
          {booked.code && (
            <Link
              to={`/picnic/ticket/${booked.code}`}
              className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-full bg-forest-700 px-6 py-3 font-bold text-white hover:bg-forest-800"
            >
              <Ticket size={18} /> Pay now
            </Link>
          )}
        </div>
      )}

      {!booked && mine.length > 0 && (
        <div className="rounded-2xl bg-white p-5 ring-1 ring-forest-200 sm:p-6">
          <p className="font-bold text-forest-900">Booked on this phone</p>
          <ul className="mt-3 space-y-2">
            {mine.map((b) => (
              <li key={b.code}>
                <Link
                  to={`/picnic/ticket/${b.code}`}
                  className="flex items-center justify-between gap-3 rounded-xl bg-forest-50 px-4 py-3 font-semibold text-forest-800 ring-1 ring-forest-200 hover:bg-forest-100"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {b.name}
                    {b.bookingId && <span className="ml-2 font-mono text-sm text-forest-700/80">{b.bookingId}</span>}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-bold">
                    <Ticket size={16} /> Open ticket
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!showForm && (
        <p className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 shadow-lg shadow-sun-500/20 hover:bg-sun-300"
          >
            <UserPlus size={18} /> Book a seat for someone else
          </button>
        </p>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="mt-4 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-forest-200"
        >
          <div className="bg-forest-800 px-5 py-5 text-white sm:px-6">
            <h3 className="flex items-center gap-2 text-xl font-bold">
              <Ticket className="text-sun-300" /> Book your seat
            </h3>
            {chips.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2">
                {chips.map(({ icon: Icon, text }) => (
                  <li
                    key={text}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm font-semibold ring-1 ring-white/15"
                  >
                    <Icon size={14} className="shrink-0 text-sun-300" /> {text}
                  </li>
                ))}
              </ul>
            )}
            <ol className="mt-4 flex items-center gap-2 text-sm font-bold" aria-label="Booking steps">
              <li className="inline-flex items-center gap-1.5" aria-current="step">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sun-400 text-xs text-forest-950">
                  1
                </span>
                Details
              </li>
              <li aria-hidden="true" className="h-px w-8 bg-white/30" />
              <li className="inline-flex items-center gap-1.5 text-white/60">
                <span className="flex h-6 w-6 items-center justify-center rounded-full ring-1 ring-white/40 text-xs">
                  2
                </span>
                Pay
              </li>
            </ol>
            {picnic.bookingNote && <p className="mt-3 text-sm text-forest-100">{picnic.bookingNote}</p>}
          </div>

          <div className="space-y-6 px-5 py-6 sm:px-6">
            <FormSection icon={User} title="About you">
              <label className="col-span-2 block">
                <FieldLabel required>Full name</FieldLabel>
                <IconInput icon={User}>
                  <input {...field('name')} required maxLength={100} autoComplete="name" className={iconInputClass} />
                </IconInput>
              </label>
              <SelectField label="Gender" options={['Male', 'Female', 'Other']} {...field('gender')} />
              <SelectField label="Food" options={['Veg', 'Non-veg']} {...field('food')} />
            </FormSection>

            <FormSection icon={Phone} title="Contact">
              <label className="col-span-2 block sm:col-span-1">
                <FieldLabel required>Mobile number</FieldLabel>
                <IconInput icon={Phone}>
                  <input
                    {...field('phone')}
                    type="tel"
                    required
                    inputMode="numeric"
                    autoComplete="tel"
                    maxLength={14}
                    pattern="(\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}"
                    title="10-digit mobile number"
                    placeholder="10-digit mobile"
                    className={iconInputClass}
                  />
                </IconInput>
              </label>
              <label className="col-span-2 block sm:col-span-1">
                <FieldLabel required>Email</FieldLabel>
                <IconInput icon={Mail}>
                  <input {...field('email')} type="email" required maxLength={150} autoComplete="email" className={iconInputClass} />
                </IconInput>
              </label>
              <label className="col-span-2 block">
                <FieldLabel required>Address</FieldLabel>
                <IconInput icon={MapPin} top>
                  <textarea
                    {...field('address')}
                    required
                    maxLength={300}
                    rows={2}
                    autoComplete="street-address"
                    className={`${iconInputClass} resize-y`}
                  />
                </IconInput>
              </label>
            </FormSection>

            <FormSection icon={GraduationCap} title="College">
              <label className="col-span-2 block">
                <FieldLabel>University</FieldLabel>
                <select {...universityField} className={inputClass}>
                  <option value="">Choose your university</option>
                  {picnicUniversities.map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                  <option value={OTHER}>Other university</option>
                </select>
              </label>
              {form.university === OTHER && (
                <label className="col-span-2 block">
                  <FieldLabel>University name</FieldLabel>
                  <input {...field('otherUniversity')} maxLength={150} className={inputClass} />
                </label>
              )}
              {form.university && colleges.length > 0 && (
                <label className="col-span-2 block">
                  <FieldLabel>College</FieldLabel>
                  <select {...field('college')} className={inputClass}>
                    <option value="">Choose your college</option>
                    {colleges.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                    <option value={OTHER}>Other college</option>
                  </select>
                </label>
              )}
              {form.university && typedCollege && (
                <label className="col-span-2 block">
                  <FieldLabel>College name</FieldLabel>
                  <IconInput icon={Building2}>
                    <input
                      {...field('otherCollege')}
                      maxLength={150}
                      placeholder="e.g. St. Xavier's College, Ranchi"
                      className={iconInputClass}
                    />
                  </IconInput>
                </label>
              )}
              <label className="col-span-2 block">
                <FieldLabel>Department / Subject</FieldLabel>
                <IconInput icon={GraduationCap}>
                  <input {...field('department')} maxLength={150} placeholder="e.g. History" className={iconInputClass} />
                </IconInput>
              </label>
              <fieldset className="block">
                <legend className="mb-1.5 block text-sm font-semibold text-forest-900">Course</legend>
                <div className="grid grid-cols-2 gap-2">
                  {['UG', 'PG'].map((c) => (
                    <label
                      key={c}
                      className={`flex min-h-12 cursor-pointer items-center justify-center rounded-xl border font-bold transition ${
                        form.course === c
                          ? 'border-forest-700 bg-forest-700 text-white'
                          : 'border-forest-200 bg-white text-forest-800 hover:border-forest-400'
                      }`}
                    >
                      <input
                        type="radio"
                        name="course"
                        value={c}
                        checked={form.course === c}
                        onChange={field('course').onChange}
                        className="sr-only"
                      />
                      {c}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="block">
                <FieldLabel>Session</FieldLabel>
                <IconInput icon={CalendarDays}>
                  <input {...field('session')} maxLength={20} placeholder="e.g. 2024-27" className={iconInputClass} />
                </IconInput>
              </label>
            </FormSection>

            {/* Hidden from people; bots fill it in */}
            <input {...field('website')} type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
          </div>

          <div className="border-t border-forest-100 bg-forest-50 px-5 py-5 sm:px-6">
            {error && (
              <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={status === 'sending'}
              className="mx-auto flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-sun-400 px-6 py-3 font-bold text-forest-950 shadow-lg shadow-sun-500/20 hover:bg-sun-300 disabled:opacity-60 sm:w-auto"
            >
              {status === 'sending' ? <LoaderCircle size={18} className="animate-spin" /> : <Send size={18} />}
              {status === 'sending' ? 'Sending…' : 'Send booking request'}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-forest-800/70">
              <Lock size={12} className="shrink-0" /> Your details are seen only by the Sangh’s organisers, to confirm
              your seat.
            </p>
          </div>
        </form>
      )}
    </div>
  )
}

const iconInputClass = `${inputClass} pl-11`

function FieldLabel({ children, required = false }) {
  return (
    <span className="mb-1.5 block text-sm font-semibold text-forest-900">
      {children} {required && <span className="text-red-700">*</span>}
    </span>
  )
}

// An input with a small icon inside on the left (top: for a textarea, the icon stays by the first line)
function IconInput({ icon: Icon, top = false, children }) {
  return (
    <span className="relative block">
      <Icon
        size={18}
        aria-hidden="true"
        className={`pointer-events-none absolute left-4 text-forest-400 ${top ? 'top-3.5' : 'top-1/2 -translate-y-1/2'}`}
      />
      {children}
    </span>
  )
}

// A titled group of fields: About you, Contact, College
function FormSection({ icon: Icon, title, children }) {
  return (
    <fieldset>
      <legend className="flex items-center gap-2 text-sm font-extrabold tracking-wide text-forest-700 uppercase">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-forest-100 text-forest-700">
          <Icon size={15} />
        </span>
        {title}
      </legend>
      <div className="mt-3 grid grid-cols-2 gap-4">{children}</div>
    </fieldset>
  )
}

// A required dropdown with a "Choose" placeholder
function SelectField({ label, options, value, onChange }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm font-semibold text-forest-900">
        {label} <span className="text-red-700">*</span>
      </span>
      <select value={value} onChange={onChange} required className={inputClass}>
        <option value="">Choose</option>
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  )
}
