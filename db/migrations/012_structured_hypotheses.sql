ALTER TABLE opportunity_hypotheses
  ADD COLUMN structured_hypothesis JSONB;

CREATE INDEX opportunity_hypotheses_structured_hypothesis_gin
  ON opportunity_hypotheses USING GIN (structured_hypothesis jsonb_path_ops);
