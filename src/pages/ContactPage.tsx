import { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { BUSINESS_CONFIG } from '../config/business.ts';
import { useCms } from '../context/CmsContext.tsx';
import { Link } from '../lib/router.tsx';
import { buildClientWhatsAppHref } from '../components/WhatsAppButton.tsx';

interface ContactPageProps {
  onOpenBooking: () => void;
  mapsUrl?: string;
  phoneNumber?: string | null;
}

export function ContactPage({ onOpenBooking, mapsUrl, phoneNumber }: ContactPageProps) {
  const { cms } = useCms();
  const [mapLoaded, setMapLoaded] = useState(false);
  const targetMapUrl = mapsUrl || BUSINESS_CONFIG.address.googleMapsSearchUrl;
  const embedMapUrl =
    'https://maps.google.com/maps?q=22+Century+Boulevard,+Riversands,+Midrand,+2191,+South+Africa&t=&z=14&ie=UTF8&iwloc=&output=embed';
  const waHref = buildClientWhatsAppHref(
    cms.studioSettings.whatsappNumber,
    'Hi RainSmiles Ink! I would like to ask about a custom tattoo consultation or booking.'
  );
  const rawWhatsappDigits = (cms.studioSettings.whatsappNumber || '').replace(/[^\d]/g, '');
  const formattedPhone = phoneNumber?.trim()
    ? phoneNumber.trim()
    : rawWhatsappDigits.length >= 8
    ? `+${rawWhatsappDigits}`
    : null;

  return (
    <article className="mx-auto max-w-5xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
      <header className="border-b border-[#D4A857]/25 pb-8">
        <p className="text-xs font-medium tracking-[0.18em] text-[#D4A857]">
          MIDRAND, JOHANNESBURG · BY APPOINTMENT ONLY
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold text-[#F6EFE0] sm:text-4xl lg:text-5xl">
          Contact {BUSINESS_CONFIG.brandName}
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#C7B897] sm:text-base">
          Reach our private custom tattoo studio in Riversands, Midrand for custom consultations,
          quote enquiries, rescheduling requests, or privacy inquiries.
        </p>
      </header>

      <div className="mt-12 grid gap-8 md:grid-cols-12">
        {/* Studio Contact Details */}
        <section
          aria-labelledby="studio-details-heading"
          className="space-y-6 border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 sm:p-8 md:col-span-7"
        >
          <h2 id="studio-details-heading" className="font-display text-xl font-semibold text-[#EED084]">
            Studio Details &amp; Direct Contacts
          </h2>

          <ul className="space-y-5 text-sm">
            <li className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[#D4A857]" aria-hidden="true" />
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#EED084]">
                  Studio Address
                </h3>
                <p className="mt-1 text-[#F6EFE0]">{BUSINESS_CONFIG.address.full}</p>
                <p className="mt-1">
                  <a
                    href={targetMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EED084] underline-offset-4 hover:text-[#F6EFE0] hover:underline"
                  >
                    Open in Google Maps
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3 border-t border-[#D4A857]/15 pt-5">
              <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[#D4A857]" aria-hidden="true" />
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#EED084]">
                  Official Email
                </h3>
                <div className="mt-1 space-y-1 text-[#F6EFE0]">
                  <p>
                    Bookings &amp; Quotes:{' '}
                    <a
                      href={`mailto:${BUSINESS_CONFIG.contact.email}`}
                      className="text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
                    >
                      {BUSINESS_CONFIG.contact.email}
                    </a>
                  </p>
                  <p className="text-xs text-[#C7B897]">
                    Privacy &amp; POPIA Information Officer:{' '}
                    <a
                      href={`mailto:${BUSINESS_CONFIG.contact.privacyEmail}`}
                      className="text-[#EED084] underline underline-offset-4 hover:text-[#F6EFE0]"
                    >
                      {BUSINESS_CONFIG.contact.privacyEmail}
                    </a>
                  </p>
                </div>
              </div>
            </li>

            <li className="flex items-start gap-3 border-t border-[#D4A857]/15 pt-5">
              <Phone className="mt-0.5 h-5 w-5 shrink-0 text-[#D4A857]" aria-hidden="true" />
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#EED084]">
                  Phone &amp; WhatsApp
                </h3>
                <div className="mt-1 space-y-2 text-[#F6EFE0]">
                  {formattedPhone ? (
                    <p className="font-mono text-sm">{formattedPhone}</p>
                  ) : (
                    <p className="text-sm text-[#C7B897]">
                      Direct WhatsApp details are shared upon quote submission or email enquiry.
                    </p>
                  )}
                  {waHref ? (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-[#10B981]/50 bg-[#10B981]/10 px-4 py-2 text-xs font-semibold text-[#10B981] transition-colors hover:bg-[#10B981]/20"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      Message Studio on WhatsApp
                    </a>
                  ) : (
                    <p className="text-xs text-[#C7B897]">
                      Submit a booking request or email us to receive our direct WhatsApp line for
                      session coordination.
                    </p>
                  )}
                </div>
              </div>
            </li>
          </ul>
        </section>

        {/* Opening Hours */}
        <section
          aria-labelledby="hours-heading"
          className="border border-[#D4A857]/25 bg-[#0B1F3D]/70 p-6 sm:p-8 md:col-span-5"
        >
          <div className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-[#D4A857]" aria-hidden="true" />
            <h2 id="hours-heading" className="font-display text-xl font-semibold text-[#EED084]">
              Opening Hours
            </h2>
          </div>
          <p className="mt-2 text-xs text-[#C7B897]">
            Private studio — strictly by confirmed appointment. No unscheduled walk-ins.
          </p>
          <dl className="mt-5 divide-y divide-[#D4A857]/15 text-sm">
            {BUSINESS_CONFIG.hours.map((row) => (
              <div key={row.day} className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-[#F6EFE0]">{row.day}</dt>
                <dd className="font-mono text-xs text-[#EED084]">{row.hours}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      {/* Consultation & Booking Instructions */}
      <section
        aria-labelledby="booking-instructions-heading"
        className="mt-10 border border-[#D4A857]/25 bg-[#070b16]/85 p-6 sm:p-8"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#D4A857]" aria-hidden="true" />
          <h2
            id="booking-instructions-heading"
            className="font-display text-xl font-semibold text-[#EED084]"
          >
            Consultation &amp; Booking Instructions
          </h2>
        </div>
        <ol className="mt-5 grid gap-5 text-sm text-[#C7B897] sm:grid-cols-2 lg:grid-cols-4">
          <li className="border-t border-[#D4A857]/20 pt-3">
            <p className="font-mono text-xs text-[#D4A857]">STEP 01</p>
            <h3 className="mt-1 font-display text-sm font-semibold text-[#F6EFE0]">
              Submit Request
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              Share your design idea, placement, preferred date/time, and optional reference images.
              No payment is required upfront.
            </p>
          </li>
          <li className="border-t border-[#D4A857]/20 pt-3">
            <p className="font-mono text-xs text-[#D4A857]">STEP 02</p>
            <h3 className="mt-1 font-display text-sm font-semibold text-[#F6EFE0]">
              Receive Custom Quote
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              You will receive a <span className="font-mono text-[#EED084]">Tattoo-XXXXXX</span>{' '}
              reference and a tailored quotation after artist review.
            </p>
          </li>
          <li className="border-t border-[#D4A857]/20 pt-3">
            <p className="font-mono text-xs text-[#D4A857]">STEP 03</p>
            <h3 className="mt-1 font-display text-sm font-semibold text-[#F6EFE0]">
              50% Manual EFT Deposit
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              Accept your quote to unlock studio banking details, pay the 50% deposit via EFT, and
              upload proof of payment for verification ({BUSINESS_CONFIG.bookingPolicy.verificationWindow}).
            </p>
          </li>
          <li className="border-t border-[#D4A857]/20 pt-3">
            <p className="font-mono text-xs text-[#D4A857]">STEP 04</p>
            <h3 className="mt-1 font-display text-sm font-semibold text-[#F6EFE0]">
              Prepare for Session
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed">
              Complete your Disclosure &amp; Consent Form beforehand and bring valid government
              photo ID ({BUSINESS_CONFIG.bookingPolicy.minimumAge}+ required).
            </p>
          </li>
        </ol>

        <div className="mt-7 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onOpenBooking}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-[#D4A857] px-6 py-3 text-xs font-semibold tracking-[0.1em] text-[#06142B] transition-colors hover:bg-[#EED084]"
          >
            <Calendar className="h-4 w-4" aria-hidden="true" />
            REQUEST A QUOTE
          </button>
          <Link
            to="/styles"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-[#EED084] hover:text-[#F6EFE0]"
          >
            Browse Tattoo Styles
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link to="/faq" className="text-sm text-[#C7B897] hover:text-[#F6EFE0]">
            Read FAQs
          </Link>
        </div>
      </section>

      {/* Location, Parking & Quote Turnaround */}
      <section aria-labelledby="visiting-studio-heading" className="mt-10 border border-[#D4A857]/20 bg-[#0B1F3D]/55 p-6 sm:p-8">
        <h2 id="visiting-studio-heading" className="font-display text-xl font-semibold text-[#EED084]">
          Visiting Riversands, Midrand &amp; Quote Turnaround
        </h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#C7B897]">
          Our private studio sits along Century Boulevard in the Riversands / Fourways corridor of
          Midrand, conveniently reached from William Nicol Drive (R511) and easily accessible from
          Sandton, Bryanston, Waterfall, and Centurion. Safe on-site parking is available for
          confirmed appointments — exact gate and arrival notes are sent once your deposit is
          verified. Because every design is quoted custom around size, detail, and placement,
          most quote enquiries and EFT proof-of-payment verifications are answered within 2–12
          business hours during studio days (Monday by appointment; Tuesday–Friday 10:00–18:00, Saturday 09:00–16:00).
        </p>
      </section>

      {/* Click-to-Load Google Map Embed (reserves fixed aspect ratio to eliminate CLS) */}
      <section aria-labelledby="map-heading" className="mt-10 overflow-hidden border border-[#D4A857]/25 bg-[#0B1F3D]/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D4A857]/15 px-5 py-3 text-xs">
          <h2 id="map-heading" className="inline-flex items-center gap-2 font-semibold text-[#F6EFE0]">
            <MapPin className="h-4 w-4 text-[#D4A857]" aria-hidden="true" />
            Find Us in Riversands, Midrand
          </h2>
          <a
            href={targetMapUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open RainSmiles Ink location in Google Maps"
            className="inline-flex items-center gap-1.5 font-semibold text-[#EED084] hover:text-[#F6EFE0]"
          >
            Open in Google Maps
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
        <div className="relative aspect-[16/9] min-h-[288px] w-full bg-[#06142B]">
          {mapLoaded ? (
            <iframe
              title="RainSmiles Ink Midrand Studio Map"
              src={embedMapUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="absolute inset-0 h-full w-full border-0 opacity-90 grayscale-[20%] contrast-[1.05]"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <MapPin className="h-8 w-8 text-[#D4A857]" aria-hidden="true" />
              <div className="max-w-md space-y-1">
                <p className="font-display text-base font-semibold text-[#F6EFE0]">
                  {BUSINESS_CONFIG.address.full}
                </p>
                <p className="text-xs text-[#C7B897]">
                  Tap below to load the interactive Google Map (loads external Google content only on request).
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setMapLoaded(true)}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-sm bg-[#D4A857] px-5 py-2 text-xs font-semibold tracking-[0.08em] text-[#06142B] transition-colors hover:bg-[#EED084]"
                >
                  Load Interactive Map
                </button>
                <a
                  href={targetMapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-sm border border-[#D4A857]/45 px-4 py-2 text-xs font-medium text-[#EED084] transition-colors hover:border-[#EED084]"
                >
                  Open in Google Maps
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}
        </div>
      </section>
    </article>
  );
}
