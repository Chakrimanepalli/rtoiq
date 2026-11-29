-- Migration 0002 (Phase 3): Indian GST Invoicing, Credit Notes, Financial Year Sequences & Tenant Billing Profiles

-- 1. Extend tenants with GST / PAN billing profile
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS legal_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS billing_address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS billing_state_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS billing_state_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gstin TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pan TEXT NOT NULL DEFAULT '';

-- 2. Gap-free per-Financial-Year sequence table (protected via row-level upsert lock)
CREATE TABLE IF NOT EXISTS public.invoice_sequences (
  fy TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'INVOICE',
  last_number INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (fy, doc_type),
  CONSTRAINT chk_inv_seq_type CHECK (doc_type IN ('INVOICE', 'CREDIT_NOTE')),
  CONSTRAINT chk_inv_seq_nonneg CHECK (last_number >= 0)
);

CREATE OR REPLACE FUNCTION public.next_gst_document_sequence(
  p_fy TEXT,
  p_doc_type TEXT DEFAULT 'INVOICE'
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  INSERT INTO public.invoice_sequences (fy, doc_type, last_number, updated_at)
  VALUES (p_fy, p_doc_type, 1, NOW())
  ON CONFLICT (fy, doc_type)
  DO UPDATE SET
    last_number = public.invoice_sequences.last_number + 1,
    updated_at = NOW()
  RETURNING last_number INTO v_next;

  RETURN v_next;
END;
$$;

-- 3. Extend invoices for GST tax breakdown, FY sequencing, credit notes & encrypted PDF storage
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS document_type TEXT NOT NULL DEFAULT 'INVOICE',
  ADD COLUMN IF NOT EXISTS related_invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS financial_year TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sequence_number INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS subtotal_minor INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_type TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS cgst_minor INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_minor INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_minor INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_amount_minor INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sac_code TEXT NOT NULL DEFAULT '998314',
  ADD COLUMN IF NOT EXISTS line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS seller_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS buyer_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS razorpay_subscription_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pdf_storage_backend TEXT NOT NULL DEFAULT 'postgres_encrypted',
  ADD COLUMN IF NOT EXISTS pdf_storage_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pdf_encrypted TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pdf_checksum_sha256 TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ;

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS chk_invoice_doc_type,
  ADD CONSTRAINT chk_invoice_doc_type CHECK (document_type IN ('INVOICE', 'CREDIT_NOTE'));

ALTER TABLE public.invoices
  DROP CONSTRAINT IF EXISTS chk_invoice_tax_type,
  ADD CONSTRAINT chk_invoice_tax_type CHECK (tax_type IN ('CGST_SGST', 'IGST', 'NONE'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_fy_doc_seq
  ON public.invoices (financial_year, document_type, sequence_number)
  WHERE sequence_number > 0;

CREATE INDEX IF NOT EXISTS idx_invoices_related_invoice
  ON public.invoices (related_invoice_id)
  WHERE related_invoice_id IS NOT NULL;
