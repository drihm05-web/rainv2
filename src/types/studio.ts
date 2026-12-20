export type BookingStatus =
  | 'pending_verification'
  | 'confirmed'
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
  reference: string;
  artistId: string;
  artistName: string;
  styleId: string;
  styleName: string;
  slotDate: string; // YYYY-MM-DD
  slotTime: string; // HH:mm
  slotKey: string; // YYYY-MM-DDTHH:mm|artistId
  depositZar: number;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  placement: string;
  storyNotes: string;
  status: BookingStatus;
  rejectionReason: string | null;
  proofOfPayment: UploadedFileMeta | null;
  referencePhoto: UploadedFileMeta | null;
  createdAt: string;
  updatedAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface AdminBookingView extends Omit<BookingRecord, 'proofOfPayment' | 'referencePhoto'> {
  hasProofOfPayment: boolean;
  hasReferencePhoto: boolean;
  proofOriginalName: string | null;
  referenceOriginalName: string | null;
  proofMimeType: string | null;
  referenceMimeType: string | null;
}

export interface AdminBookingDetail extends AdminBookingView {
  proofSignedUrl: string | null;
  referenceSignedUrl: string | null;
  auditLogs: AuditLogEntry[];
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
