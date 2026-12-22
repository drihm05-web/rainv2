export type BookingStatus =
  | 'awaiting_quotation'
  | 'quoted'
  | 'accepted'
  | 'declined'
  | 'deposit_pending_verification'
  | 'pending_verification' // legacy alias treated as deposit_pending_verification
  | 'confirmed'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export interface UploadedFileMeta {
  storedName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface BookingRecord {
  id: string;
  reference: string; // Tattoo-XXXXXX
  artistId: string;
  artistName: string;
  styleId: string;
  styleName: string;
  slotDate: string; // YYYY-MM-DD
  slotTime: string; // HH:mm
  slotKey: string; // YYYY-MM-DDTHH:mm|artistId
  // Quotation & 50% deposit lifecycle (no fixed R800 deposit)
  quotedTotalZar: number | null;
  depositPercent: number; // default 50
  depositZar: number; // 50% of quotedTotalZar (0 until quoted)
  finalBalanceZar: number; // remaining balance after deposit (0 until quoted)
  quoteNotes: string;
  quotedAt: string | null;
  quotedBy: string | null;
  clientAcceptedAt: string | null;
  clientDeclinedReason: string | null;
  // Client info & account ownership
  clientId?: string | null;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  placement: string;
  storyNotes: string;
  status: BookingStatus;
  rejectionReason: string | null;
  // Private uploads
  proofOfPayment: UploadedFileMeta | null;
  referencePhoto: UploadedFileMeta | null;
  finalBalanceReceipt: UploadedFileMeta | null;
  // Verification & final balance completion (same reference)
  completedAt: string | null;
  finalBalancePaidAt: string | null;
  finalBalanceMethod: 'eft' | 'cash' | null;
  finalBalanceStatus?: 'unpaid' | 'pending_verification' | 'paid';
  finalBalanceNotes: string;
  // Optional Google Calendar event reference
  googleCalendarEventId?: string | null;
  // Timestamps
  createdAt: string;
  updatedAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface ClientAccountProfile {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  dateOfBirth: string; // YYYY-MM-DD
  createdAt: string;
}

export interface DisclosureSignedFields {
  idOrPassport?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  allergiesOrConditions?: string;
  fitAndSoberConfirmed?: boolean;
  aftercareUnderstood?: boolean;
}

export interface DisclosureFormRecord {
  id: string;
  bookingId: string | null;
  bookingReference: string;
  clientId: string | null;
  clientEmail: string;
  title: string;
  instructions: string;
  fileUrl: string;
  fileName: string;
  status: 'sent' | 'acknowledged';
  completionMethod?: 'digital' | 'printed_upload' | null;
  sentAt: string;
  sentBy: string;
  acknowledgedAt: string | null;
  signatureName: string | null;
  attestedConsent?: boolean;
  requiresBeforeSession?: boolean;
  signedFields?: DisclosureSignedFields | null;
  signatureImageMeta?: UploadedFileMeta | null;
  signedDocumentMeta?: UploadedFileMeta | null;
  signedIp?: string | null;
  signedUserAgent?: string | null;
  // Short-lived view URLs populated only on authorized detail fetches
  signatureSignedUrl?: string | null;
  signedDocumentUrl?: string | null;
}

export interface AdminBookingView
  extends Omit<BookingRecord, 'proofOfPayment' | 'referencePhoto' | 'finalBalanceReceipt'> {
  hasProofOfPayment: boolean;
  hasReferencePhoto: boolean;
  hasFinalBalanceReceipt: boolean;
  proofOriginalName: string | null;
  referenceOriginalName: string | null;
  finalReceiptOriginalName: string | null;
  proofMimeType: string | null;
  referenceMimeType: string | null;
  finalReceiptMimeType: string | null;
}

export interface AdminBookingDetail extends AdminBookingView {
  proofSignedUrl: string | null;
  referenceSignedUrl: string | null;
  finalReceiptSignedUrl: string | null;
  disclosures: DisclosureFormRecord[];
  auditLogs: AuditLogEntry[];
}

export interface BookingEftDetails {
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  branchCode: string;
  accountType?: string;
}

/** Public client booking lookup payload (excludes internal notes/admin email). */
export interface ClientBookingStatusView {
  reference: string;
  status: BookingStatus;
  artistName: string;
  styleName: string;
  slotDate: string;
  slotTime: string;
  placement: string;
  clientName: string;
  quotedTotalZar: number | null;
  depositPercent: number;
  depositZar: number;
  finalBalanceZar: number;
  quoteNotes: string;
  quotedAt: string | null;
  clientAcceptedAt: string | null;
  rejectionReason: string | null;
  hasProofOfPayment: boolean;
  proofOriginalName: string | null;
  completedAt: string | null;
  finalBalancePaidAt: string | null;
  finalBalanceMethod: 'eft' | 'cash' | null;
  finalBalanceStatus?: 'unpaid' | 'pending_verification' | 'paid';
  hasFinalBalanceReceipt?: boolean;
  finalReceiptOriginalName?: string | null;
  eftDetails?: BookingEftDetails;
  createdAt: string;
  updatedAt: string;
}

export interface ClientAuthStatusResponse {
  authenticated: boolean;
  client: ClientAccountProfile | null;
}

export interface AuditLogEntry {
  id: string;
  bookingId: string | null;
  bookingReference: string | null;
  actor: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface BlockedSlot {
  id: string;
  artistId: string;
  slotDate: string;
  slotTime: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface GoogleReview {
  authorName: string;
  rating: number;
  relativeTimeDescription: string;
  text: string;
}

export interface GoogleBusinessProfileData {
  source: 'live_google_places' | 'gbp_snapshot' | 'static_config';
  configured: boolean;
  cachedAt: string;
  cacheTtlHours: number;
  displayName: string;
  formattedAddress: string;
  nationalPhoneNumber: string | null;
  websiteUri: string;
  googleMapsUri: string;
  rating: number | null;
  userRatingCount: number | null;
  openingHours: string[];
  reviews: GoogleReview[];
  attribution: string;
}

export interface AvailableSlotsResponse {
  artistId: string;
  date: string;
  isClosedDay: boolean;
  slots: Array<{
    time: string;
    available: boolean;
    reason: 'available' | 'booked' | 'held' | 'blocked';
  }>;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  setupRequired: boolean;
  envManaged: boolean;
  adminEmail: string | null;
  role: 'admin' | 'artist' | null;
}

export interface HealedPhotoSubmission {
  id: string;
  bookingReference: string;
  clientId: string | null;
  clientName: string;
  clientEmail: string;
  title: string;
  timeframe: string;
  caption: string;
  status: 'pending' | 'published' | 'dismissed';
  photoMeta: UploadedFileMeta;
  previewSignedUrl?: string | null;
  publicImageUrl?: string | null;
  submittedAt: string;
  reviewedAt?: string | null;
}
