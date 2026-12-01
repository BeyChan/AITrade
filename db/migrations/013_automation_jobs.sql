CREATE TABLE IF NOT EXISTS automation_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN (
    'decision_recalculate',
    'go_validation_prepare',
    'media_pack_prepare',
    'calibration_proposal_prepare'
  )),
  entity_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'dead')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  result_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_until TIMESTAMPTZ,
  last_error TEXT,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, dedupe_key, is_demo)
);

CREATE INDEX IF NOT EXISTS automation_jobs_due_idx
  ON automation_jobs (is_demo, status, available_at)
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS automation_jobs_entity_idx
  ON automation_jobs (kind, entity_id, is_demo);

CREATE TABLE IF NOT EXISTS automation_artifacts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES automation_jobs(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL,
  storage_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id)
);

CREATE INDEX IF NOT EXISTS automation_artifacts_entity_idx
  ON automation_artifacts (entity_id, is_demo, created_at DESC);

CREATE TABLE IF NOT EXISTS calibration_proposals (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'dismissed')),
  suggestion JSONB NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (batch_id, is_demo)
);

CREATE OR REPLACE FUNCTION enqueue_automation_event(
  p_kind TEXT,
  p_entity_id TEXT,
  p_dedupe_key TEXT,
  p_is_demo BOOLEAN,
  p_payload JSONB,
  p_created_by TEXT,
  p_repeatable BOOLEAN DEFAULT TRUE
) RETURNS VOID AS $$
BEGIN
  INSERT INTO automation_jobs
    (id, kind, entity_id, dedupe_key, is_demo, payload, created_by)
  VALUES
    (gen_random_uuid()::text, p_kind, p_entity_id, p_dedupe_key, p_is_demo,
     COALESCE(p_payload, '{}'::jsonb), COALESCE(NULLIF(p_created_by, ''), 'system'))
  ON CONFLICT (kind, dedupe_key, is_demo) DO UPDATE SET
    status = CASE
      WHEN automation_jobs.status = 'running' THEN 'running'
      ELSE 'queued'
    END,
    payload = EXCLUDED.payload,
    result_json = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.result_json ELSE '{}'::jsonb END,
    attempt = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.attempt ELSE 0 END,
    max_attempts = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.max_attempts ELSE 5 END,
    available_at = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.available_at ELSE NOW() END,
    lease_until = CASE WHEN automation_jobs.status = 'running' THEN automation_jobs.lease_until ELSE NULL END,
    last_error = NULL,
    updated_at = NOW()
  WHERE p_repeatable;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION automation_quote_changed() RETURNS TRIGGER AS $$
DECLARE
  v_hypothesis_id TEXT;
  v_quote_id TEXT;
  v_actor TEXT;
  v_demo BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_hypothesis_id := OLD.hypothesis_id;
    v_quote_id := OLD.id;
    v_actor := OLD.created_by;
  ELSE
    v_hypothesis_id := NEW.hypothesis_id;
    v_quote_id := NEW.id;
    v_actor := NEW.created_by;
  END IF;

  SELECT r.is_demo INTO v_demo
  FROM ai_sourcing_runs r
  WHERE r.id = (SELECT run_id FROM opportunity_hypotheses WHERE id = v_hypothesis_id);

  IF v_demo IS NOT NULL THEN
    PERFORM enqueue_automation_event(
      'decision_recalculate',
      v_hypothesis_id,
      'quote:' || v_hypothesis_id,
      v_demo,
      jsonb_build_object('trigger', TG_OP, 'quoteId', v_quote_id),
      v_actor,
      TRUE
    );
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS automation_supplier_quote_event ON sourcing_supplier_quotes;
CREATE TRIGGER automation_supplier_quote_event
AFTER INSERT OR UPDATE OR DELETE ON sourcing_supplier_quotes
FOR EACH ROW EXECUTE FUNCTION automation_quote_changed();

CREATE OR REPLACE FUNCTION automation_go_decided() RETURNS TRIGGER AS $$
DECLARE
  v_demo BOOLEAN;
BEGIN
  IF NEW.decision <> 'GO' OR (TG_OP = 'UPDATE' AND OLD.decision = 'GO') THEN
    RETURN NULL;
  END IF;

  SELECT r.is_demo INTO v_demo
  FROM ai_sourcing_runs r
  WHERE r.id = (SELECT run_id FROM opportunity_hypotheses WHERE id = NEW.hypothesis_id);

  IF v_demo IS NOT NULL THEN
    PERFORM enqueue_automation_event(
      'go_validation_prepare',
      NEW.hypothesis_id,
      NEW.hypothesis_id || ':GO',
      v_demo,
      jsonb_build_object('decisionId', NEW.id, 'humanPromotionRequired', TRUE),
      'system',
      FALSE
    );
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS automation_selection_go_event ON selection_decisions;
CREATE TRIGGER automation_selection_go_event
AFTER INSERT OR UPDATE OF decision ON selection_decisions
FOR EACH ROW EXECUTE FUNCTION automation_go_decided();
