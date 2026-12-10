import { Fragment } from 'react'
import { org } from '../data/content'
import { shortDate } from '../picnicApi'

// The fee as written on the ticket: 499 → '499/-'; text without a number is shown as it is
function feeText(fee, contribution) {
  if (fee !== '' && fee !== undefined && fee !== null) return `${fee}/-`
  const match = /\d[\d,]*/.exec(contribution || '')
  return match ? `${match[0]}/-` : contribution || ''
}

// The Sangh's picnic ticket as printed: lemon paper, crimson print, details "written" in blue pen.
// picnic: { date, venue, time, contribution, contacts }. holder: { ticketNo, name, department, fee } for a
// real ticket, or null for the general pass. stub: the tear-off part (left; below the ticket when narrow).
// stamp: a big rubber-stamp word across the ticket, e.g. for a cancelled one.
export default function PaperTicket({ picnic, holder = null, stub = null, stubOnNarrow = true, stamp = '' }) {
  const fee = feeText(holder?.fee, picnic.contribution)
  // "Vivek 89692 66911": first name and the number without the country code, as on the printed ticket
  const phones = (picnic.contacts || [])
    .filter((c) => c.phone)
    .map((c) => [c.name.trim().split(/\s+/)[0], c.phone.replace(/^\+91[\s-]*/, '')].filter(Boolean).join(' '))

  return (
    <div className="@container">
      <div className="relative flex flex-col overflow-hidden rounded-md bg-ticket-paper text-ticket-ink shadow-2xl shadow-forest-950/40 @lg:flex-row">
        {stub && (
          <div
            className={`order-last flex-col items-center justify-center gap-2 border-t-[3px] border-dotted border-ticket-ink/60 px-4 py-4 text-center @lg:order-first @lg:w-[32%] @lg:shrink-0 @lg:border-t-0 @lg:border-r-[3px] ${
              stubOnNarrow ? 'flex' : 'hidden @lg:flex'
            }`}
          >
            {stub}
          </div>
        )}

        <div className="@container min-w-0 flex-1 p-2 @md:p-2.5">
          <div className="relative flex h-full flex-col rounded-[3px] border-2 border-ticket-ink px-3 pt-2 pb-3 @md:px-4">
            {/* Logo pinned in the top-left corner. The logo file's ring is a little wider than tall and not centred
                (a grey line above, a blue strip below): this places the ring to fill the circle with those cut off. */}
            <span className="absolute top-2 left-2 h-14 w-14 overflow-hidden rounded-full mix-blend-multiply @md:top-3 @md:left-3 @md:h-[4.5rem] @md:w-[4.5rem]">
              <img
                src={org.logo}
                alt="Adivasi Chhatra Sangh logo"
                className="absolute max-w-none"
                style={{ width: '98.8%', height: '105.1%', left: '1%', top: '-2.45%' }}
              />
            </span>

            {/* Kept clear of the logo on both sides, so the name stays centred on the ticket */}
            <div className="px-14 @md:px-20">
              <div className="flex justify-center gap-4 text-[10px] font-bold @md:text-[11px] @lg:justify-between">
                <span className="hidden @lg:inline">!! छात्र एकता जिन्दाबाद !!</span>
                <span>!! पढ़ेंगे और हक के लिए लड़ेंगे !!</span>
                <span className="hidden @lg:inline">!! आदिवासी एकता जिन्दाबाद !!</span>
              </div>
              <div className="mt-1.5 text-center">
                <p className="text-[1.5rem] leading-none font-extrabold whitespace-nowrap @sm:text-[1.75rem] @md:text-[2rem] @lg:text-4xl">
                  {org.nameHi}
                </p>
                <p className="mt-1 text-[11px] font-bold @md:text-xs">निबंधन सं0- {org.regNo}</p>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <span className="rounded-[3px] bg-ticket-ink px-2.5 py-0.5 text-sm font-bold text-ticket-paper @md:text-base">
                पिकनिक आयोजन
              </span>
              {picnic.date && <Line label="दिनांक" value={shortDate(picnic.date)} className="ml-auto" />}
            </div>

            <div className="mt-2 space-y-1.5">
              {holder ? (
                <>
                  <p className="flex items-baseline gap-2 text-sm font-bold">
                    क्रम सं0:
                    <span className="font-mono text-xl font-extrabold tracking-wider text-forest-950">
                      {holder.ticketNo || '—'}
                    </span>
                  </p>
                  <Line label="श्री" value={holder.name} />
                  {holder.department && <Line label="पता" value={holder.department} />}
                </>
              ) : (
                <>
                  {picnic.venue && <Line label="स्थान" value={picnic.venue} />}
                  {picnic.time && <Line label="समय" value={picnic.time} />}
                </>
              )}
            </div>

            {fee && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="flex h-9 items-stretch overflow-hidden rounded-[3px] border-2 border-ticket-ink @md:h-10">
                  <span className="flex items-center bg-ticket-ink px-2.5 text-lg font-extrabold text-ticket-paper">₹</span>
                  <span className="flex min-w-24 items-center bg-white/70 px-3 text-lg font-semibold text-ticket-pen italic">
                    {fee}
                  </span>
                </div>
                <p className="text-xs font-bold @md:text-sm">
                  {holder ? 'पिकनिक हेतु शुल्क सधन्यवाद प्राप्त किया।' : 'पिकनिक हेतु शुल्क'}
                </p>
              </div>
            )}

            <div className="mt-auto pt-3">
              <p className="mx-auto w-fit rounded-t-md bg-ticket-ink px-3 py-0.5 text-center text-xs font-bold text-ticket-paper @md:text-sm">
                टिकट के बिना प्रवेश वर्जित है।
              </p>
              {phones.length > 0 && (
                <p className="border-t-2 border-ticket-ink pt-1 text-center text-[11px] leading-relaxed font-bold @md:text-xs">
                  संपर्क करें:-{' '}
                  {phones.map((p, i) => (
                    <Fragment key={i}>
                      <span className="whitespace-nowrap">
                        {p}
                        {i < phones.length - 1 ? ',' : ''}
                      </span>{' '}
                    </Fragment>
                  ))}
                </p>
              )}
            </div>
          </div>
        </div>

        {stamp && (
          <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-12 rounded-lg border-[5px] border-red-700/80 px-4 py-1 text-3xl font-black tracking-widest whitespace-nowrap text-red-700/80 uppercase @md:text-5xl">
            {stamp}
          </span>
        )}
      </div>
    </div>
  )
}

// A printed label followed by a dotted line with the value "written" on it in blue pen
function Line({ label, value, className = '' }) {
  return (
    <p className={`flex min-w-0 items-end gap-1.5 text-sm font-bold ${className}`}>
      <span className="shrink-0">{label} :</span>
      <span className="min-w-0 flex-1 border-b-2 border-dotted border-ticket-ink/70 px-1 text-base leading-tight font-semibold text-ticket-pen italic [overflow-wrap:anywhere]">
        {value}
      </span>
    </p>
  )
}
