import type { components } from '@testgrid/contracts';

// Every type here comes from the generated contract (packages/contracts), never a copy of it.
type Schemas = components['schemas'];

export type Problem = Schemas['Problem'];
export type Project = Schemas['Project'];
export type PageProject = Schemas['PageProject'];
export type RunSummary = Schemas['RunSummary'];
export type RunTarget = Schemas['RunTarget'];
export type AttemptSummary = Schemas['AttemptSummary'];
export type CaseResult = Schemas['CaseResult'];
export type WorkerView = Schemas['WorkerView'];

export type RunStatus = Schemas['RunSummary']['status'];
export type TargetStatus = Schemas['RunTarget']['status'];
export type AttemptStatus = Schemas['AttemptSummary']['status'];
export type CaseStatus = Schemas['CaseResult']['status'];
export type WorkerState = Schemas['WorkerView']['state'];
export type Engine = Schemas['RunTarget']['engine'];

export type Capabilities = Schemas['Capabilities'];
export type Suite = Schemas['Suite'];
export type PageSuite = Schemas['PageSuite'];
export type SuiteDetail = Schemas['SuiteDetail'];
export type TestCase = Schemas['TestCase'];
export type CreateRunRequest = Schemas['CreateRunRequest'];
export type RunResponse = Schemas['RunResponse'];
export type FieldError = Schemas['FieldError'];
export type FixtureMode = Schemas['Fixture']['mode'];
export type PageRunSummary = Schemas['PageRunSummary'];
export type RunResults = Schemas['RunResults'];
export type RunResultsTarget = Schemas['RunResultsTarget'];
export type AttemptResults = Schemas['AttemptResults'];
export type RerunRequest = Schemas['RerunRequest'];
export type RerunScope = Schemas['RerunRequest']['scope'];
export type WorkersResponse = Schemas['WorkersResponse'];
export type RunCounts = Schemas['RunCounts'];

// PRD-06
export type ArtifactView = Schemas['ArtifactView'];
export type ArtifactKind = Schemas['ArtifactView']['kind'];
export type ArtifactState = Schemas['ArtifactView']['state'];
export type ArtifactLink = Schemas['Link'];
export type RunTimeline = Schemas['RunTimeline'];
export type TimelineTarget = Schemas['TimelineTarget'];
export type TimelineAttempt = Schemas['TimelineAttempt'];
export type HeartbeatGap = Schemas['HeartbeatGap'];
export type TimelineEvent = Schemas['TimelineEvent'];

// PRD-07
export type CaseHistoryView = Schemas['CaseHistoryView'];
export type EngineHistory = Schemas['CaseEngineHistory'];
export type CaseHealth = Schemas['CaseHealth'];
export type CaseHealthLabel = Schemas['CaseHealth']['label'];
export type CaseHistoryResult = Schemas['CaseHistoryResult'];
export type RunComparisonView = Schemas['RunComparisonView'];
export type ComparisonRow = Schemas['ComparisonRow'];
export type ComparisonRun = Schemas['ComparisonRun'];
export type ComparisonCategory = Schemas['ComparisonRow']['category'];
export type FailureGroupSummary = Schemas['FailureGroupSummary'];
export type PageFailureGroupSummary = Schemas['PageFailureGroupSummary'];
export type FailureGroupView = Schemas['FailureGroupView'];
export type FailureOccurrence = Schemas['FailureOccurrence'];
export type FailureEvidence = Schemas['FailureEvidence'];
export type FailureRuleCheck = Schemas['FailureRuleCheck'];
export type FailureCategory = Schemas['FailureGroupView']['category'];
export type OverrideRequest = Schemas['OverrideRequest'];
export type AuditEntry = Schemas['AuditEntry'];

// PRD-08
export type QualityOutcome = NonNullable<Schemas['RunQualityView']['outcome']>;
export type RunQualityView = Schemas['RunQualityView'];
export type QualityRuleResult = Schemas['QualityRuleResult'];
export type QualityRuleEvidence = Schemas['QualityRuleEvidence'];
export type QualityPolicy = Schemas['QualityPolicy'];
export type QualityPolicyView = Schemas['QualityPolicyView'];
export type QualityPolicyVersion = Schemas['QualityPolicyVersion'];
export type PolicyUpdateRequest = Schemas['PolicyUpdateRequest'];
export type AutoMode = Schemas['QualityPolicyQuarantine']['autoMode'];
export type Quarantine = Schemas['Quarantine'];
export type QuarantineState = Schemas['Quarantine']['state'];
export type QuarantineList = Schemas['QuarantineList'];
export type QuarantineSuggestion = Schemas['QuarantineSuggestion'];
export type CreateQuarantineRequest = Schemas['CreateQuarantineRequest'];

// PRD-09
export type CloudCapability = Schemas['CloudCapability'];
export type CapabilityProfile = Schemas['CapabilityProfile'];
export type RunExternalSessions = Schemas['RunExternalSessions'];
export type ExternalSession = Schemas['ExternalSession'];

// PRD-10
export type ChaosReportList = Schemas['ChaosReportList'];
export type ChaosReportSummary = Schemas['ChaosReportSummary'];
export type ChaosReport = Schemas['ChaosReport'];
export type ChaosDrillSummary = Schemas['ChaosDrillSummary'];
export type ChaosIteration = Schemas['ChaosIteration'];

// PRD-11
export type SchedulerView = Schemas['SchedulerView'];
export type SchedulerUpdateRequest = Schemas['SchedulerUpdateRequest'];
export type SchedulerPolicy = Schemas['SchedulerView']['policy'];
export type PredictionSource = NonNullable<Schemas['RunTarget']['predictionSource']>;
export type Sharding = Schemas['Sharding'];
export type ShardingMode = Schemas['Sharding']['mode'];

// PRD-14
export type VisualComparison = Schemas['VisualComparison'];
export type VisualComparisonList = Schemas['VisualComparisonList'];
export type VisualBaseline = Schemas['VisualBaseline'];
export type VisualBaselineDetail = Schemas['VisualBaselineDetail'];
export type VisualOutcome = Schemas['VisualComparison']['outcome'];
export type VisualReview = Schemas['VisualComparison']['review'];
export type VisualReviewRequest = Schemas['VisualReviewRequest'];

// PRD-15
export type ExplainerSettings = Schemas['ExplainerSettings'];
export type ExplainerSettingsRequest = Schemas['ExplainerSettingsRequest'];
export type FailureExplanation = Schemas['FailureExplanation'];
export type ExplanationList = Schemas['ExplanationList'];
export type ExplanationSource = Schemas['ExplanationSource'];
export type ExplanationOutcome = Schemas['FailureExplanation']['outcome'];
export type ExplainerProvider = Schemas['FailureExplanation']['provider'];
