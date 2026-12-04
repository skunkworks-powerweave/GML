-- Supabase Storage: the private bucket for documents people hand in (spec 172,
-- AS-02; ADR-16): consent forms first (consent/<participant>/<n>), later
-- assignment evidence and certificates. Same portability guard as _post/005: a
-- plain Postgres with no storage schema skips cleanly.
--
--   public = false          every read goes through /api/documents/[id], which
--                           decides who may see the document and audits the
--                           view before a byte moves; a signed URL is never
--                           handed out (it could be shared).
--   file_size_limit 9 MiB   lib/documents.ts DOCUMENT_MAX_BYTES: the request
--                           passes through proxy.ts, which buffers at most
--                           10 MiB of a body (admin/pdf-upload.ts explains).
--   pdf, jpeg, png          what a consent form arrives as; the route sniffs the
--                           bytes and stores the sniffed type, never the
--                           browser's claim.
--
-- NO POLICIES: only the service role reads or writes these objects.

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE NOTICE '[_post/020] storage schema absent (not a Supabase database) -- skipping';
    RETURN;
  END IF;

  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('documents', 'documents', false, 9437184, ARRAY['application/pdf', 'image/jpeg', 'image/png'])
  ON CONFLICT (id) DO UPDATE
    SET public             = EXCLUDED.public,
        file_size_limit    = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;
END
$$;
