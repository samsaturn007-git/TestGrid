-- PRD-11 FR-2: LPT_AGING joins the scheduler policies (contracts §3 scheduler_settings).
-- Its starvation bound Δ = P_MAX / aging_weight only exists for a positive weight, so the row
-- refuses LPT_AGING with weight 0. The upper limit keeps the weight in a range where it still
-- means something (w ≥ P_MAX / 1 ms is already FIFO) and where w × wait stays an exact double.
ALTER TABLE scheduler_settings DROP CONSTRAINT scheduler_settings_policy_check;
ALTER TABLE scheduler_settings DROP CONSTRAINT scheduler_settings_aging_weight_check;
ALTER TABLE scheduler_settings
  ADD CONSTRAINT scheduler_settings_policy_check CHECK (policy IN ('FIFO', 'LPT_AGING')),
  ADD CONSTRAINT scheduler_settings_aging_weight_check CHECK (aging_weight BETWEEN 0 AND 1000),
  ADD CONSTRAINT scheduler_settings_lpt_needs_aging
    CHECK (policy <> 'LPT_AGING' OR aging_weight > 0);
