/**
 * RainSmiles Ink (Pty) Ltd — Canonical Business Profile (Single Source of Truth)
 * Shared strictly across header, footer, editorial routes, booking modal, and JSON-LD.
 */

export const STUDIO_ASSETS = {
  emblem: '/assets/rainsmiles-logo-44.webp',
  emblemLarge: '/assets/rainsmiles-emblem-416.webp',
  heroSession: '/assets/hero-studio-session.webp',
  heroSessionMobile: '/assets/hero-studio-session-768.webp',
  finelineFlorals: '/assets/portfolio-fineline-florals.webp',
  mandalaGeometry: '/assets/portfolio-mandala-geometry.webp',
  ornamentalBackwork: '/assets/portfolio-ornamental-backwork.webp',
  geometricAbstract: '/assets/portfolio-geometric-abstract.webp',
} as const;

const LEGACY_ASSET_MAP: Record<string, string> = {
  '/src/assets/images/rainsmiles_emblem_1797798641879.jpg': STUDIO_ASSETS.emblemLarge,
  '/src/assets/images/hero_studio_session_1797798640936.jpg': STUDIO_ASSETS.heroSession,
  '/src/assets/images/portfolio_fineline_florals_1797798642953.jpg': STUDIO_ASSETS.finelineFlorals,
  '/src/assets/images/portfolio_mandala_geometry_1797798641851.jpg': STUDIO_ASSETS.mandalaGeometry,
  '/src/assets/images/portfolio_ornamental_backwork_1797798642596.jpg':
    STUDIO_ASSETS.ornamentalBackwork,
  '/src/assets/images/portfolio_geometric_abstract_1797798642289.jpg':
    STUDIO_ASSETS.geometricAbstract,
};

export function resolveFastImageSrc(url?: string | null): string {
  if (!url) return '';
  const trimmed = url.trim();
  return LEGACY_ASSET_MAP[trimmed] || trimmed;
}

export const BUSINESS_CONFIG = {
  legalName: 'RainSmiles Ink (Pty) Ltd',
  brandName: 'RainSmiles Ink',
  artistName: 'RainSmiles',
  domain: 'rainsmilesink.co.za',
  canonicalUrl: 'https://rainsmilesink.co.za',
  primaryTagline: 'SMILES FORGED IN PAIN',
  closingMotif: 'Even after the storm, rain can still bring smiles',
  address: {
    full: '22 Century Boulevard, Riversands, Midrand, 2191, Johannesburg, South Africa',
    street: '22 Century Boulevard, Riversands',
    locality: 'Midrand',
    city: 'Johannesburg',
    province: 'Gauteng',
    postalCode: '2191',
    country: 'South Africa',
    countryCode: 'ZA',
    googleMapsSearchUrl:
      'https://www.google.com/maps/search/?api=1&query=RainSmiles+Ink+22+Century+Boulevard+Riversands+Midrand+2191+South+Africa',
  },
  contact: {
    email: 'bookings@rainsmilesink.co.za',
    privacyEmail: 'privacy@rainsmilesink.co.za',
    informationOfficer: 'RainSmiles Ink Information Officer',
    phoneDisplay: 'Available via Google Business Profile, WhatsApp & booking confirmation',
  },
  specialties: [
    'Story-driven tattoos',
    'Custom designs',
    'Emotional storytelling through ink',
  ],
  platforms: [
    { name: 'Instagram', handle: '@rainsmilesink', url: 'https://www.instagram.com/rainsmilesink/' },
    { name: 'YouTube', handle: '@smilesforgedinpain', url: 'https://www.youtube.com/@smilesforgedinpain' },
  ],
  bookingPolicy: {
    depositPercent: 50,
    depositLabel: '50% of quoted amount',
    depositRule:
      'No payment is required when submitting your initial request. Once the artist reviews your references and issues a custom quotation, a 50% manual EFT deposit secures your studio slot after proof of payment is verified. The remaining 50% balance is payable after your session (EFT or cash).',
    verificationWindow:
      'Usually verified within 2–12 business hours after proof of payment is uploaded.',
    rescheduleNoticeHours: 72,
    minimumAge: 18,
    allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'] as const,
    maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB
    maxFileSizeLabel: '5 MB',
  },
  // Kept blank in client bundles; real EFT details are stored in Admin CMS
  // and returned only by authenticated booking endpoints after quote acceptance.
  eftDetails: {
    bankName: '',
    accountHolder: '',
    accountNumber: '',
    branchCode: '',
    accountType: '',
  },
  hours: [
    { day: 'Monday', hours: 'By Appointment' },
    { day: 'Tuesday', hours: '10:00 – 18:00' },
    { day: 'Wednesday', hours: '10:00 – 18:00' },
    { day: 'Thursday', hours: '10:00 – 18:00' },
    { day: 'Friday', hours: '10:00 – 18:00' },
    { day: 'Saturday', hours: '09:00 – 16:00' },
    { day: 'Sunday', hours: 'Closed' },
  ],
  artists: [
    {
      id: 'rainsmiles',
      name: 'RainSmiles',
      role: 'Founder & Lead Tattoo Artist',
      specialtyLabel: 'RainSmiles (Story-Driven & Custom Fine-Line)',
      active: true,
    },
  ],
  certifications: [
    {
      title: 'Bloodborne Pathogens Certification',
      summary:
        'Trained in universal precautions, cross-contamination prevention, skin preparation, and safe handling of tattoo equipment and sharps.',
    },
    {
      title: 'First Aid Training',
      summary:
        'Foundational first aid readiness to support calm, attentive client care throughout every studio consultation and tattoo session.',
    },
    {
      title: 'Single-Use & Professional Hygiene Standards',
      summary:
        'Fresh sealed single-use needle cartridges, disposable ink caps, barrier-wrapped machines and surfaces, EPA/surface-appropriate disinfectants, and regulated sharps disposal.',
    },
  ],
  values: [
    {
      title: 'Resilience',
      description: 'Turning chapters of grief, endurance, and rebuilding into lasting personal artwork.',
    },
    {
      title: 'Authenticity',
      description: 'Every piece starts from a real conversation and original composition rather than generic flash copies.',
    },
    {
      title: 'Growth',
      description: 'Committed to disciplined self-improvement in line weight, composition, client comfort, and studio safety.',
    },
    {
      title: 'Community',
      description: 'Building a respectful creative space in Midrand that welcomes clients from across Johannesburg and South Africa.',
    },
  ],
  partnershipTargets: [
    {
      name: 'Red Bull',
      focus: 'Creative events, culture collaborations, and artist storytelling features',
    },
    {
      name: 'Dynamic Color Co.',
      focus: 'Professional ink supply partnerships and product ambassadorship',
    },
    {
      name: 'Ambition Tattoo Machines',
      focus: 'Rotary pen equipment partnerships, testing, and social showcases',
    },
    {
      name: 'Body Graphics Supply',
      focus: 'Studio consumables, hygiene supplies, and South African tattoo convention collaborations',
    },
    {
      name: 'Ozer Tattoo Cartridges',
      focus: 'Cartridge sponsorships, precision fine-line demonstrations, and creator content',
    },
    {
      name: 'Arrow Tattoo Cartridges',
      focus: 'Product partnerships, technical feedback, and event appearances',
    },
  ],
  portfolioItems: [
    {
      id: 'fineline-florals',
      title: 'Fine-Line Florals',
      style: 'Custom Botanical Linework',
      artist: 'RainSmiles',
      placement: 'Upper Arm Half-Sleeve',
      story: 'Botanical peony composition honoring quiet renewal after a difficult year.',
      image: STUDIO_ASSETS.finelineFlorals,
      alt: 'Healed fine-line botanical floral tattoo wrapping along the upper arm in black and grey ink',
      aspect: 'tall' as const,
    },
    {
      id: 'mandala-geometry',
      title: 'Mandala Geometry',
      style: 'Dotwork & Symmetry',
      artist: 'RainSmiles',
      placement: 'Inner Forearm',
      story: 'Precision radial symmetry built through patient stippling and layered petal geometry.',
      image: STUDIO_ASSETS.mandalaGeometry,
      alt: 'Symmetrical fine-line dotwork mandala tattoo placed on the forearm',
      aspect: 'square' as const,
    },
    {
      id: 'ornamental-backwork',
      title: 'Ornamental Blackwork',
      style: 'Custom Ornamental Lotus',
      artist: 'RainSmiles',
      placement: 'Upper Back & Spine',
      story: 'Centered lotus and filigree work designed to move naturally with the shoulder blades.',
      image: STUDIO_ASSETS.ornamentalBackwork,
      alt: 'Symmetrical ornamental blackwork lotus and filigree tattoo centered on the upper back',
      aspect: 'tall' as const,
    },
    {
      id: 'geometric-abstract',
      title: 'Geometric Abstract',
      style: 'Single-Needle Minimalist',
      artist: 'RainSmiles',
      placement: 'Inner Forearm',
      story: 'Intersecting circles and directional needle lines representing alignment and calm focus.',
      image: STUDIO_ASSETS.geometricAbstract,
      alt: 'Minimalist fine-line sacred geometric abstract tattoo on the inner forearm',
      aspect: 'tall' as const,
    },
  ],
  tattooStyles: [
    {
      id: 'story-driven',
      name: 'Story-Driven Custom',
      sessionEstimate: 'Quoted per design',
      summary: 'Deeply personal compositions translated from life milestones, grief, family names, heritage symbols, or lyrics into original artwork.',
      bestFor: 'Memorial pieces, tribute sleeves, symbolic turning-point tattoos',
    },
    {
      id: 'fine-line-florals',
      name: 'Fine-Line Botanical & Florals',
      sessionEstimate: 'Quoted per design',
      summary: 'Delicate botanical linework, soft whip-shading, and airy petal detail designed to complement the natural flow of arms, ribs, or collarbone.',
      bestFor: 'Peonies, proteas, birth flowers, delicate stem compositions',
    },
    {
      id: 'mandala-geometry',
      name: 'Mandala & Sacred Geometry',
      sessionEstimate: 'Quoted per design',
      summary: 'Balanced geometric forms, dotwork gradients, and architectural needle lines calibrated carefully to muscle contours.',
      bestFor: 'Forearm medallions, sternum symmetry, structural linework',
    },
    {
      id: 'ornamental-blackwork',
      name: 'Ornamental Blackwork',
      sessionEstimate: 'Quoted per design',
      summary: 'Rich contrast filigree, lotus structures, and flowing ornamental shading built for bold visual longevity across varied skin tones.',
      bestFor: 'Upper back centerpieces, spine flows, shoulder caps',
    },
  ],
  faqItems: [
    {
      category: 'Booking & Deposits',
      question: 'How does the quotation and manual EFT booking flow work?',
      answer:
        'Start by submitting a booking request with your preferred date, time, placement, notes, and optional reference photo — no payment is uploaded yet. The studio generates a tracking reference (Tattoo-XXXXXX), reviews your request, and issues a custom quotation. Once you accept the quote on your tracking link (or confirm via WhatsApp), our banking details and 50% deposit amount unlock so you can pay via manual EFT and upload your proof of payment. Once verified (typically within 2 to 12 business hours), your slot is confirmed.',
    },
    {
      category: 'Booking & Deposits',
      question: 'How much is the deposit and when do I pay the remaining balance?',
      answer:
        'Every booking requires a deposit strictly equal to 50% of the artist’s quoted amount, paid via manual EFT after you accept your quotation. The remaining 50% balance is settled after your in-person session via EFT or cash.',
    },
    {
      category: 'Booking & Deposits',
      question: 'Can I reschedule my appointment if something comes up?',
      answer:
        'Yes. You may reschedule once without losing your deposit provided you notify the studio at least 72 hours before your confirmed session. Late cancellations or no-shows forfeit the deposit to cover lost studio preparation and design time.',
    },
    {
      category: 'Studio & Safety',
      question: 'What hygiene protocols and training does RainSmiles Ink follow?',
      answer:
        'RainSmiles holds Bloodborne Pathogens Certification and First Aid Training. Every session uses sealed single-use needle cartridges opened in front of the client, disposable ink caps, barrier-wrapped rotary equipment and studio surfaces, appropriate surface disinfection between clients, and compliant sharps containers.',
    },
    {
      category: 'Studio & Safety',
      question: 'Where is the studio located and is it walk-in friendly?',
      answer:
        'RainSmiles Ink operates privately at 22 Century Boulevard, Riversands, Midrand, 2191, Johannesburg, South Africa. Sessions are strictly by appointment so each client receives dedicated preparation time and calm focus.',
    },
    {
      category: 'Aftercare & Healing',
      question: 'How long does a fine-line or blackwork tattoo take to heal?',
      answer:
        'Surface skin generally closes and stops flaking within 2 to 3 weeks, while deeper dermal settling continues over 4 to 8 weeks. Following our day-by-day aftercare instructions closely helps keep fine lines crisp and even.',
    },
    {
      category: 'Pricing & Sizing',
      question: 'How much does a custom tattoo cost at RainSmiles Ink?',
      answer:
        'Every piece is quoted individually based on approximate size (in cm), placement, linework intricacy, shading density, and expected studio time. Smaller minimalist fine-line pieces typically start around R800, medium custom pieces generally sit between R1,500 and R3,000, and larger ornamental or multi-session projects are quoted after reviewing your references.',
    },
    {
      category: 'Pricing & Sizing',
      question: 'Do you do cover-ups or rework older tattoos?',
      answer:
        'Yes, cover-ups and rework projects are considered on a case-by-case basis. Please submit clear, well-lit photos of the existing tattoo taken straight on so we can assess ink density, fading, and whether a dark ornamental or botanical redesign will cover cleanly without looking heavy.',
    },
    {
      category: 'Pain & Preparation',
      question: 'How painful is a fine-line tattoo and can I use numbing cream?',
      answer:
        'Pain varies by person and body area. Outer arms, forearms, and calves are usually mild to moderate, while ribs, sternum, feet, hands, and spine tend to feel sharper. If you plan to use a topical numbing cream, please let us know in advance before applying anything — some creams change skin texture or cause premature redness, so we advise on safe options during consultation.',
    },
    {
      category: 'Pain & Preparation',
      question: 'What should I do to prepare before my appointment?',
      answer:
        'Get a full night of sleep, drink plenty of water, and eat a balanced meal within two hours of your session. Avoid alcohol and blood-thinning medication (unless prescribed) for 24 hours before tattooing, wear comfortable dark clothing that gives easy access to the placement area, and bring valid government photo ID.',
    },
    {
      category: 'Aftercare & Healing',
      question: 'Which aftercare products work best in South Africa?',
      answer:
        'Wash gently with a fragrance-free liquid antibacterial soap (such as plain Cetaphil or fragrance-free Dove Sensitive) and lukewarm water. Once peeling starts, apply a very thin layer of lightweight fragrance-free lotion (such as Bepanthen Tattoo Ointment in tiny amounts, Eucerin Aquaphor thinly, or plain fragrance-free cream) twice daily. Avoid heavy petroleum jelly layers that trap moisture and suffocate fine lines.',
    },
    {
      category: 'Aftercare & Healing',
      question: 'Do you offer touch-ups after a tattoo heals?',
      answer:
        'Small touch-ups for natural pigment settling are evaluated once your tattoo has fully settled after 6 to 8 weeks. Fine-line tattoos on high-friction areas (hands, fingers, feet, or inner lips) fade faster and may require periodic maintenance, which is discussed honestly during your booking consultation.',
    },
    {
      category: 'Studio & Safety',
      question: 'What if I have sensitive skin, eczema, or ink allergies?',
      answer:
        'Please disclose any skin sensitivities, keloid scarring history, eczema near the placement area, diabetes, pregnancy, or known allergies on your Health & Consent Disclosure Form before your session. We can discuss black-ink sensitivity and schedule a small test spot when appropriate.',
    },
    {
      category: 'Policies',
      question: 'What is the minimum age to get tattooed?',
      answer:
        'Clients must be 18 years or older with a valid South African ID, passport, or driver’s license presented at the studio before any session begins. We do not tattoo minors, even with parental consent.',
    },
    {
      category: 'Partnerships',
      question: 'Are the brands listed on the About page official sponsors?',
      answer:
        'No. The brands listed under Partnership & Sponsorship Opportunities on our About page reflect brands RainSmiles Ink is actively seeking partnerships with for equipment, supply, ambassadorship, and convention collaborations — not existing endorsements.',
    },
  ],
  slotSchedule: [
    '09:30',
    '11:00',
    '13:30',
    '15:30',
  ],
} as const;

export type PortfolioItem = (typeof BUSINESS_CONFIG.portfolioItems)[number];
export type TattooStyle = (typeof BUSINESS_CONFIG.tattooStyles)[number];
