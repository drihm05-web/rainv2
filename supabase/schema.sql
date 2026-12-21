-- RainSmiles Ink (Pty) Ltd — Supabase Postgres Schema, RLS & Private Storage
-- Ready for production Cloudflare Pages + Supabase Free Tier deployment.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Admin & Artist Profiles (role-based access control)
CREATE TABLE IF NOT EXISTS public.admin_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'artist')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Bookings Table (unique slot constraint prevents double-booking)
CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  artist_id TEXT NOT NULL,
  artist_name TEXT NOT NULL,
  style_id TEXT NOT NULL,
  style_name TEXT NOT NULL,
  slot_date DATE NOT NULL,
  slot_time TEXT NOT NULL,
  slot_key TEXT NOT NULL,
  quoted_total_zar INTEGER,
  deposit_percent INTEGER NOT NULL DEFAULT 50,
  deposit_zar INTEGER NOT NULL CHECK (deposit_zar >= 0),
  final_balance_zar INTEGER NOT NULL DEFAULT 0,
  quote_notes TEXT DEFAULT '',
  quoted_at TIMESTAMPTZ,
  quoted_by TEXT,
  client_accepted_at TIMESTAMPTZ,
  client_declined_reason TEXT,
  client_id UUID,
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  placement TEXT NOT NULL,
  story_notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'awaiting_quotation',
  rejection_reason TEXT,
  pop_storage_path TEXT,
  pop_original_name TEXT,
  pop_mime_type TEXT,
  ref_storage_path TEXT,
  ref_original_name TEXT,
  ref_mime_type TEXT,
  final_receipt_storage_path TEXT,
  final_receipt_original_name TEXT,
  final_receipt_mime_type TEXT,
  completed_at TIMESTAMPTZ,
  final_balance_paid_at TIMESTAMPTZ,
  final_balance_method TEXT,
  final_balance_notes TEXT DEFAULT '',
  google_calendar_event_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES public.admin_profiles(id)
);

-- Idempotent column & status upgrades for existing installations
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS quoted_total_zar INTEGER;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS deposit_percent INTEGER NOT NULL DEFAULT 50;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_balance_zar INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS quote_notes TEXT DEFAULT '';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS quoted_at TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS quoted_by TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS client_accepted_at TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS client_declined_reason TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS client_id UUID;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_receipt_storage_path TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_receipt_original_name TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_receipt_mime_type TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_balance_paid_at TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_balance_method TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS final_balance_notes TEXT DEFAULT '';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS google_calendar_event_id TEXT;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN (
    'awaiting_quotation',
    'quoted',
    'accepted',
    'declined',
    'deposit_pending_verification',
    'pending_verification',
    'confirmed',
    'completed',
    'rejected',
    'cancelled'
  ));

-- Partial unique index: only active holds/confirmed slots lock the slot_key
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_slot_key_key;
DROP INDEX IF EXISTS bookings_active_slot_idx;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot_idx
  ON public.bookings (slot_key)
  WHERE status IN ('deposit_pending_verification', 'pending_verification', 'confirmed');

CREATE INDEX IF NOT EXISTS bookings_status_created_idx
  ON public.bookings (status, created_at DESC);

-- 3. Manually Blocked Slots
CREATE TABLE IF NOT EXISTS public.blocked_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artist_id TEXT NOT NULL,
  slot_date DATE NOT NULL,
  slot_time TEXT NOT NULL,
  slot_key TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL,
  created_by UUID REFERENCES public.admin_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  booking_reference TEXT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx
  ON public.audit_logs (created_at DESC);

-- 5. Google Business Profile Sync Snapshots (updated via /api/gbp-sync)
CREATE TABLE IF NOT EXISTS public.gbp_sync_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL DEFAULT 'gbp_sync',
  display_name TEXT NOT NULL,
  formatted_address TEXT NOT NULL,
  national_phone_number TEXT,
  website_uri TEXT,
  google_maps_uri TEXT,
  rating NUMERIC(2,1),
  user_rating_count INTEGER,
  opening_hours JSONB DEFAULT '[]'::jsonb,
  reviews JSONB DEFAULT '[]'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Studio CMS & Notification Email Settings
CREATE TABLE IF NOT EXISTS public.studio_cms (
  id TEXT PRIMARY KEY DEFAULT 'main',
  content JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Client Accounts (18+ verified profiles)
CREATE TABLE IF NOT EXISTS public.client_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  date_of_birth DATE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Client Disclosure & Consent Forms
CREATE TABLE IF NOT EXISTS public.disclosures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  booking_reference TEXT NOT NULL,
  client_id UUID,
  client_email TEXT NOT NULL,
  title TEXT NOT NULL,
  instructions TEXT DEFAULT '',
  file_url TEXT DEFAULT '',
  file_name TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'acknowledged')),
  completion_method TEXT CHECK (completion_method IN ('digital', 'printed_upload')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_by TEXT NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  signature_name TEXT,
  attested_consent BOOLEAN NOT NULL DEFAULT FALSE,
  requires_before_session BOOLEAN NOT NULL DEFAULT TRUE,
  signature_data_url TEXT,
  signed_document_url TEXT,
  signed_ip TEXT,
  signed_user_agent TEXT
);

-- Helper function checking admin/artist role without exposing PII
CREATE OR REPLACE FUNCTION public.is_studio_staff()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_profiles
    WHERE id = auth.uid() AND role IN ('admin', 'artist')
  );
$$;

-- Single-RPC Atomic Booking Creation with Slot Lock
CREATE OR REPLACE FUNCTION public.create_booking_with_lock(
  p_reference TEXT,
  p_artist_id TEXT,
  p_artist_name TEXT,
  p_style_id TEXT,
  p_style_name TEXT,
  p_slot_date DATE,
  p_slot_time TEXT,
  p_deposit_zar INTEGER,
  p_client_name TEXT,
  p_client_email TEXT,
  p_client_phone TEXT,
  p_placement TEXT,
  p_story_notes TEXT,
  p_pop_storage_path TEXT DEFAULT NULL,
  p_pop_original_name TEXT DEFAULT NULL,
  p_pop_mime_type TEXT DEFAULT NULL,
  p_ref_storage_path TEXT DEFAULT NULL,
  p_ref_original_name TEXT DEFAULT NULL,
  p_ref_mime_type TEXT DEFAULT NULL
)
RETURNS public.bookings
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_slot_key TEXT := p_slot_date::TEXT || 'T' || p_slot_time || '|' || p_artist_id;
  v_booking public.bookings;
BEGIN
  IF EXISTS (SELECT 1 FROM public.blocked_slots WHERE slot_key = v_slot_key) THEN
    RAISE EXCEPTION 'SLOT_BLOCKED';
  END IF;

  INSERT INTO public.bookings (
    reference, artist_id, artist_name, style_id, style_name,
    slot_date, slot_time, slot_key, deposit_zar,
    client_name, client_email, client_phone, placement, story_notes,
    status, pop_storage_path, pop_original_name, pop_mime_type,
    ref_storage_path, ref_original_name, ref_mime_type
  ) VALUES (
    p_reference, p_artist_id, p_artist_name, p_style_id, p_style_name,
    p_slot_date, p_slot_time, v_slot_key, p_deposit_zar,
    p_client_name, p_client_email, p_client_phone, p_placement, COALESCE(p_story_notes, ''),
    'awaiting_quotation', p_pop_storage_path, p_pop_original_name, p_pop_mime_type,
    p_ref_storage_path, p_ref_original_name, p_ref_mime_type
  )
  RETURNING * INTO v_booking;

  INSERT INTO public.audit_logs (booking_id, booking_reference, actor, action, details)
  VALUES (v_booking.id, v_booking.reference, 'client', 'booking_created', 'Quote request submitted for slot ' || v_slot_key);

  RETURN v_booking;
END;
$$;

-- Strict Row-Level Security (Blocks anonymous PII reads)
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gbp_sync_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_cms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disclosures ENABLE ROW LEVEL SECURITY;

-- Admin Profiles
DROP POLICY IF EXISTS "staff read own profile" ON public.admin_profiles;
CREATE POLICY "staff read own profile" ON public.admin_profiles
  FOR SELECT USING (auth.uid() = id);

-- Bookings: Staff only for reading/updating PII
DROP POLICY IF EXISTS "staff read bookings" ON public.bookings;
CREATE POLICY "staff read bookings" ON public.bookings
  FOR SELECT USING (public.is_studio_staff());

DROP POLICY IF EXISTS "staff update bookings" ON public.bookings;
CREATE POLICY "staff update bookings" ON public.bookings
  FOR UPDATE USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Blocked Slots: Public read of dates/times (no PII), staff write
DROP POLICY IF EXISTS "public read blocked slots" ON public.blocked_slots;
CREATE POLICY "public read blocked slots" ON public.blocked_slots
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "staff manage blocked slots" ON public.blocked_slots;
CREATE POLICY "staff manage blocked slots" ON public.blocked_slots
  FOR ALL USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Audit Logs: Append-only immutable history, staff read only
DROP POLICY IF EXISTS "staff read audit logs" ON public.audit_logs;
CREATE POLICY "staff read audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_studio_staff());

DROP POLICY IF EXISTS "staff insert audit logs" ON public.audit_logs;
CREATE POLICY "staff insert audit logs" ON public.audit_logs
  FOR INSERT WITH CHECK (public.is_studio_staff());

-- GBP Snapshots: Public read (non-PII business info), service-role write only
DROP POLICY IF EXISTS "public read gbp snapshots" ON public.gbp_sync_snapshots;
CREATE POLICY "public read gbp snapshots" ON public.gbp_sync_snapshots
  FOR SELECT USING (TRUE);

-- Studio CMS: Staff write via service role
DROP POLICY IF EXISTS "staff manage studio cms" ON public.studio_cms;
CREATE POLICY "staff manage studio cms" ON public.studio_cms
  FOR ALL USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Disclosures: Staff manage via service role
DROP POLICY IF EXISTS "staff manage disclosures" ON public.disclosures;
CREATE POLICY "staff manage disclosures" ON public.disclosures
  FOR ALL USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Private Storage Buckets
INSERT INTO storage.buckets (id, name, public)
VALUES ('proofs-of-payment', 'proofs-of-payment', FALSE),
       ('booking-references', 'booking-references', FALSE),
       ('final-receipts', 'final-receipts', FALSE),
       ('disclosures', 'disclosures', FALSE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "staff read proofs" ON storage.objects;
CREATE POLICY "staff read proofs" ON storage.objects
  FOR SELECT USING (bucket_id = 'proofs-of-payment' AND public.is_studio_staff());

DROP POLICY IF EXISTS "staff read references" ON storage.objects;
CREATE POLICY "staff read references" ON storage.objects
  FOR SELECT USING (bucket_id = 'booking-references' AND public.is_studio_staff());
