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
  deposit_zar INTEGER NOT NULL CHECK (deposit_zar >= 0),
  client_name TEXT NOT NULL,
  client_email TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  placement TEXT NOT NULL,
  story_notes TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification', 'confirmed', 'rejected', 'cancelled')),
  rejection_reason TEXT,
  pop_storage_path TEXT,
  pop_original_name TEXT,
  pop_mime_type TEXT,
  ref_storage_path TEXT,
  ref_original_name TEXT,
  ref_mime_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES public.admin_profiles(id)
);

-- Partial unique index: only active holds/confirmed slots lock the slot_key
CREATE UNIQUE INDEX IF NOT EXISTS bookings_active_slot_idx
  ON public.bookings (slot_key)
  WHERE status IN ('pending_verification', 'confirmed');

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
    'pending_verification', p_pop_storage_path, p_pop_original_name, p_pop_mime_type,
    p_ref_storage_path, p_ref_original_name, p_ref_mime_type
  )
  RETURNING * INTO v_booking;

  INSERT INTO public.audit_logs (booking_id, booking_reference, actor, action, details)
  VALUES (v_booking.id, v_booking.reference, 'client', 'booking_created', 'Manual EFT booking submitted for slot ' || v_slot_key);

  RETURN v_booking;
END;
$$;

-- Strict Row-Level Security (Blocks anonymous PII reads)
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gbp_sync_snapshots ENABLE ROW LEVEL SECURITY;

-- Admin Profiles
CREATE POLICY "staff read own profile" ON public.admin_profiles
  FOR SELECT USING (auth.uid() = id);

-- Bookings: Staff only for reading/updating PII
CREATE POLICY "staff read bookings" ON public.bookings
  FOR SELECT USING (public.is_studio_staff());

CREATE POLICY "staff update bookings" ON public.bookings
  FOR UPDATE USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Blocked Slots: Public read of dates/times (no PII), staff write
CREATE POLICY "public read blocked slots" ON public.blocked_slots
  FOR SELECT USING (TRUE);

CREATE POLICY "staff manage blocked slots" ON public.blocked_slots
  FOR ALL USING (public.is_studio_staff())
  WITH CHECK (public.is_studio_staff());

-- Audit Logs: Append-only immutable history, staff read only
CREATE POLICY "staff read audit logs" ON public.audit_logs
  FOR SELECT USING (public.is_studio_staff());

CREATE POLICY "staff insert audit logs" ON public.audit_logs
  FOR INSERT WITH CHECK (public.is_studio_staff());

-- GBP Snapshots: Public read (non-PII business info), service-role write only
CREATE POLICY "public read gbp snapshots" ON public.gbp_sync_snapshots
  FOR SELECT USING (TRUE);

-- Private Storage Buckets (Create via Supabase Dashboard or CLI)
-- Buckets: 'proofs-of-payment' (private), 'booking-references' (private)
-- Serve exclusively via short-lived signed URLs requested by authenticated admins.
INSERT INTO storage.buckets (id, name, public)
VALUES ('proofs-of-payment', 'proofs-of-payment', FALSE),
       ('booking-references', 'booking-references', FALSE)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "staff read proofs" ON storage.objects
  FOR SELECT USING (bucket_id = 'proofs-of-payment' AND public.is_studio_staff());

CREATE POLICY "staff read references" ON storage.objects
  FOR SELECT USING (bucket_id = 'booking-references' AND public.is_studio_staff());
