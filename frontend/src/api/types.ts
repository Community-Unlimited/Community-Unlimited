export type Severity = "red" | "amber" | "green";

export type MemberBadge =
  | "white"
  | "green"
  | "gold"
  | "platinum"
  | "black"
  | "purple";

export type MemberRank = MemberBadge;

export interface BulkBadgeUpdateItemResult {
  person_id: number;
  ok: boolean;
  rank: MemberBadge | null;
  detail: string;
}

export interface BulkBadgeUpdateResult {
  succeeded: number;
  failed: number;
  results: BulkBadgeUpdateItemResult[];
}

export interface Tier {
  person_id: number;
  core_completed: string[];
  core_missing: string[];
  leadership_held: string[];
  pending_approval: string[];
  highest_qualification: string | null;
  deployable: boolean;
  can_lead: boolean;
  tier_label: string;
  disciple_status: string | null;
  next_module: string | null;
}

export interface AvailabilitySlot {
  weekday: number;
  start_time: string;
  end_time: string;
}

export interface ConsentRecord {
  consent_type: string;
  granted: boolean;
  granted_at: string | null;
  method: string | null;
}

export interface Person {
  id: number;
  preferred_name: string;
  full_name: string | null;
  nric_last4: string | null;
  phone_e164: string;
  email: string | null;
  age_band: string | null;
  preferred_language: string;
  written_languages: string[] | null;
  spoken_languages: string[] | null;
  home_zone: string | null;
  home_precinct: string | null;
  requires_pmd: boolean;
  mobility_aid: string | null;
  has_health_conditions: boolean;
  health_conditions: string[] | null;
  health_notes: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relationship: string | null;
  is_grassroots_volunteer: boolean;
  grassroots_organisation: string | null;
  status: string;
  registration_source: string;
  assisted_registration: boolean;
  assisted_by?: string | null;
  disciple_status: string | null;
  first_awareness_source?: string | null;
  first_awareness_other?: string | null;
  decision_source?: string | null;
  decision_source_other?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  is_test?: boolean;
  rank?: MemberRank;
  rank_updated_at?: string | null;
  rank_updated_by_name?: string | null;
  notes?: string | null;
  created_at: string;
  interests: string[];
  availability?: AvailabilitySlot[];
  consents?: ConsentRecord[];
  tier: Tier | null;
  feedback_summary?: PersonFeedbackSummary | null;
}

export interface SessionFeedbackEntry {
  id: number;
  person_id: number;
  event_id: number | null;
  event_title?: string | null;
  trainer_id?: number | null;
  session_date?: string | null;
  module_code: string;
  next_module_code: string | null;
  session_enjoyment: "loved" | "good" | "okay";
  brewing_confidence?: "confident" | "getting_there" | "needs_guidance" | null;
  improvement_priority?:
    | "more_hands_on"
    | "more_tasting"
    | "more_tips"
    | "slower_pace"
    | "more_questions"
    | "just_right"
    | "something_else"
    | null;
  improvement_other?: string | null;
  wants_more_kopi: "yes" | "maybe" | "no";
  wants_to_volunteer: "yes" | "maybe" | "no";
  contact_opt_in_cb2?: boolean | null;
  contact_opt_in_community?: boolean | null;
  keen_to_be_contacted: boolean;
  decision_source?: string | null;
  decision_source_other?: string | null;
  comments: string | null;
  extra_responses?: Record<string, unknown> | null;
  submitted_at: string;
}

export interface PersonFeedbackSummary {
  feedback_count: number;
  keen_for_next: boolean;
  keen_target_module: string | null;
  wants_to_volunteer: "yes" | "maybe" | "no" | null;
  wants_more_kopi: "yes" | "maybe" | "no" | null;
  priority_tier: "keen" | "standard" | "declined";
  latest_feedback: SessionFeedbackEntry | null;
  feedback_entries: SessionFeedbackEntry[];
}

export interface PassportUpcomingEvent {
  id: number;
  title: string;
  venue: string;
  starts_at: string;
  ends_at: string;
}

export interface PassportStamp {
  code: string;
  name: string;
  display_title: string | null;
  sequence: number;
  kind: string;
  required_for_deployment: boolean;
  status: "approved" | "pending_approval" | "enrolled" | "next" | "locked";
  achieved_at: string | null;
  approved_at: string | null;
  upcoming_event: PassportUpcomingEvent | null;
  feedback_submitted: boolean;
  feedback_keen: boolean | null;
}

export interface PassportEnrollment {
  enrollment_id: number;
  event_id: number;
  title: string;
  kind: string;
  module_code: string | null;
  venue: string;
  starts_at: string;
  ends_at: string;
  status: string;
  attended_at: string | null;
  feedback_submitted: boolean;
  feedback_keen: boolean | null;
}

export interface PassportData {
  person_id: number;
  member_code: string;
  preferred_name: string;
  phone_masked: string;
  registered_at: string;
  registration_decision_source?: string | null;
  interests: string[];
  tier: Tier;
  core_progress: {
    completed: number;
    total: number;
    percent: number;
  };
  stamps: PassportStamp[];
  enrollments: PassportEnrollment[];
  feedback_entries: SessionFeedbackEntry[];
  priority_status: {
    keen_for_next: boolean;
    target_module: string | null;
    wants_to_volunteer: string | null;
    message: string;
  };
}

export interface PassportLookupResponse {
  passport_token: string;
  passport: PassportData;
}

export interface PublicEventInfo {
  id: number;
  title: string;
  kind: string;
  module_code: string;
  module_name: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  next_module_code: string | null;
  next_module_name: string | null;
}

export interface SessionFeedbackResponse {
  feedback: SessionFeedbackEntry;
  passport_token: string;
  priority_banner: string;
}

export interface FeedbackOptInResponse {
  feedback: SessionFeedbackEntry;
  priority_banner: string;
}

export interface CB2SessionOption {
  id: number;
  title: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  seats_taken: number;
  seats_available: number;
  is_full: boolean;
  status: string;
  notes: string | null;
}

export interface CB2EnrollmentSummary {
  enrollment_id: number;
  event_id: number;
  title: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  status: string;
  waitlisted: boolean;
}

export interface CB2Eligibility {
  person_id: number;
  member_code: string;
  preferred_name: string;
  phone_masked: string;
  cb1_completed: boolean;
  cb1_pending: boolean;
  cb2_completed: boolean;
  cb2_pending: boolean;
  eligible: boolean;
  eligibility_state:
    | "eligible"
    | "cb1_incomplete"
    | "already_enrolled"
    | "already_completed";
  message: string;
  active_enrollment: CB2EnrollmentSummary | null;
  sessions: CB2SessionOption[];
}

export interface CB2RegisterResponse {
  enrollment: CB2EnrollmentSummary;
  message: string;
  passport: PassportData;
}

export interface FeedbackQueueItem {
  feedback_id: number;
  person_id: number;
  member_code: string;
  preferred_name: string;
  full_name: string | null;
  phone_e164: string;
  preferred_language: string;
  whatsapp_consent: boolean;
  tier: Tier;
  event_id: number | null;
  event_title?: string | null;
  trainer_id?: number | null;
  session_date?: string | null;
  module_code: string;
  next_module_code: string | null;
  session_enjoyment: string;
  brewing_confidence?: string | null;
  improvement_priority?: string | null;
  improvement_other?: string | null;
  wants_more_kopi: string;
  wants_to_volunteer: string;
  contact_opt_in_cb2?: boolean | null;
  contact_opt_in_community?: boolean | null;
  keen_to_be_contacted: boolean;
  decision_source?: string | null;
  decision_source_other?: string | null;
  comments: string | null;
  extra_responses?: Record<string, unknown> | null;
  submitted_at: string;
  is_test?: boolean;
  priority_group: "keen" | "not_keen";
  priority_rank: number;
}

export interface FeedbackQueueSummary {
  total_responses: number;
  test_responses_excluded?: number;
  keen_count: number;
  not_keen_count: number;
  cb2_opt_in_count?: number;
  community_opt_in_count?: number;
  volunteer_yes: number;
  volunteer_maybe: number;
  more_kopi_yes: number;
  by_module: Record<string, { total: number; keen: number }>;
}

export interface FeedbackQueueResponse {
  summary: FeedbackQueueSummary;
  items: FeedbackQueueItem[];
}

export interface RankedImprovement {
  code: string;
  label: string;
  count: number;
  other_notes: string[];
}

export interface ChannelMetricRow {
  channel: string;
  label: string;
  registrations: number;
  cb1_attendees: number;
  cb1_feedback_count: number;
  cb2_enrolments: number;
  deployable_volunteers: number;
  direct_spend: number | null;
  staff_hours: number | null;
  cost_per_attendee: number | null;
  cost_per_converted: number | null;
}

export interface CB1Analytics {
  cb1_attendees: number;
  cb1_feedback_count: number;
  feedback_completion_pct: number | null;
  satisfaction_counts: Record<string, number>;
  confidence_counts: Record<string, number>;
  ranked_improvements: RankedImprovement[];
  cb2_interest_counts: Record<string, number>;
  cb2_contact_opt_ins: number;
  cb2_actual_enrolments: number;
  cb2_actual_attendance: number;
  community_interest_counts: Record<string, number>;
  community_contact_opt_ins: number;
  actual_deployable_volunteers: number;
  attribution_known_count: number;
  attribution_unknown_count: number;
  attribution_blank_count: number;
  attribution_coverage_pct: number | null;
  decision_source_channels: ChannelMetricRow[];
  first_awareness_channels: Record<string, number>;
  observed_utm_channels: Record<string, number>;
}

export interface ScheduledEvent {
  id: number;
  kind: string;
  title: string;
  venue: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  status: string;
  assessment_required: boolean;
  module_code: string | null;
  seats_taken: number;
  seats_available: number;
  acknowledged_yes: number;
  acknowledged_no: number;
  acknowledged_maybe: number;
  awaiting_reply: number;
  invites_sent_count: number;
  renotified_count?: number;
  notification_failed_count?: number;
}

export interface EventDeleteResult {
  deleted: boolean;
  event_id: number;
  notified_count: number;
  failed_count: number;
}

export interface Enrollment {
  id: number;
  person_id: number;
  event_id: number;
  status: string;
  source: string;
  attended_at: string | null;
  assessment_outcome: string | null;
  preferred_name: string | null;
  member_code?: string | null;
  phone_e164?: string | null;
  rsvp_response?: "yes" | "no" | "maybe" | null;
  whatsapp_consent?: boolean;
  has_health_conditions?: boolean;
  requires_pmd?: boolean;
}

export interface Module {
  id: number;
  code: string;
  name: string;
  sequence: number;
  kind: string;
  required_for_deployment: boolean;
  display_title: string | null;
  default_capacity: number;
}

export interface Finding {
  code: string;
  severity: Severity;
  title: string;
  detail: string;
  metrics: Record<string, unknown>;
}

export interface LaunchControl {
  generated_at: string;
  worst_severity: Severity;
  headline: {
    deployable: number;
    deployable_target: number;
    registered: number;
    cb5_leaders: number;
    leader_duties_per_week: number;
    assets_live: number;
    assets_target: number;
    training_slots: number;
    learner_seats_total: number;
    learner_seats_remaining: number;
    learner_seat_gap: number;
    red_findings: number;
    amber_findings: number;
  };
  findings: Finding[];
}

export interface Asset {
  id: number;
  code: string;
  name: string;
  block_address: string | null;
  zone: string | null;
  precinct: string | null;
  venue_owner?: string | null;
  partner_operator?: string | null;
  cu_coordinator?: string | null;
  target_crew_size?: number;
  status: string;
  planned_launch_date: string | null;
  actual_launch_date: string | null;
  notes?: string | null;
  gates_met: number;
  gates?: Record<string, boolean>;
  blockers: string[];
  is_ready_to_launch: boolean;
}

export interface PipelineSummary {
  registered: number;
  by_module: Record<string, number>;
  by_rank?: Record<MemberBadge, number>;
  by_badge?: Record<MemberBadge, number>;
  deployable: number;
  missing_exactly_one_module: {
    person_id: number;
    preferred_name: string;
    missing: string;
  }[];
  disciples: number;
}

export interface PendingQualification {
  qualification_id: number;
  person_id: number;
  preferred_name: string;
  module_code: string;
  module_name: string;
  achieved_at: string | null;
}

export interface WhatsAppAdminStatus {
  ok: boolean;
  provider: string;
  providerLabel?: string | null;
  bridgeHost?: string | null;
  connected: boolean;
  state: "connected" | "qr" | "disconnected" | "starting" | "error" | "unconfigured";
  phone?: string | null;
  displayName?: string | null;
  qrDataUrl?: string | null;
  error?: string | null;
  sessionGeneration?: string | null;
  isBusiness?: boolean;
  labelCount?: number;
  pollSupport?: boolean;
}

export interface WhatsAppBusinessLabel {
  id: string;
  name: string;
  color?: number;
  predefinedId?: string | null;
}

export interface WhatsAppConversationRsvp {
  event_id: number;
  event_title: string | null;
  response: "yes" | "no" | "maybe";
  responded_at: string;
}

export interface WhatsAppConversationSummary {
  key: string;
  person_id: number | null;
  member_code: string | null;
  name: string;
  phone_e164: string;
  phone_masked: string;
  wa_id: string;
  whatsapp_consent: boolean;
  is_test: boolean;
  last_message_text: string;
  last_message_direction: "inbound" | "outbound" | null;
  last_message_status: string | null;
  last_message_at: string | null;
  outbound_count: number;
  inbound_count: number;
  failed_count: number;
  latest_rsvp: WhatsAppConversationRsvp | null;
  label_ids: string[];
}

export interface WhatsAppContactCandidate {
  person_id: number;
  member_code: string;
  name: string;
  phone_masked: string;
  wa_id: string;
  whatsapp_consent: boolean;
}

export interface WhatsAppConversationsResponse {
  conversations: WhatsAppConversationSummary[];
  contacts: WhatsAppContactCandidate[];
  labels: WhatsAppBusinessLabel[];
  labels_available: boolean;
  is_business_account: boolean;
}

export interface WhatsAppChatMessage {
  id: string;
  direction: "outbound" | "inbound";
  kind: string;
  text: string;
  poll_options: string[] | null;
  rsvp_response: "yes" | "no" | "maybe" | null;
  event_id: number | null;
  event_title: string | null;
  status: string | null;
  error: string | null;
  timestamp: string;
}

export interface WhatsAppConversationThread {
  conversation: {
    key: string;
    person_id: number | null;
    member_code: string | null;
    name: string;
    phone_e164: string;
    phone_masked: string;
    wa_id: string;
    whatsapp_consent: boolean;
    is_test: boolean;
    latest_rsvp: WhatsAppConversationRsvp | null;
    label_ids: string[];
  };
  messages: WhatsAppChatMessage[];
}

export interface StaffMe {
  id: number;
  email: string;
  full_name: string;
  role: string;
}

export interface StaffUser {
  id: number;
  email: string;
  full_name: string;
  role: string;
  active: boolean;
  created_at: string;
}

export interface AuditEventItem {
  id: number;
  actor_type: string;
  actor_id: number | null;
  actor_label: string | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  summary: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface ContactLog {
  id: number;
  person_id: number;
  task_id: number | null;
  event_id: number | null;
  staff_user_id: number | null;
  staff_name: string | null;
  channel: "whatsapp" | "phone" | "in_person" | "email" | "other";
  purpose: string;
  outcome: string;
  notes: string | null;
  contacted_at: string;
}

export interface ActionTask {
  id: number;
  workspace: string;
  task_type: string;
  source_type: string | null;
  source_id: string | null;
  title: string;
  description: string | null;
  priority: "critical" | "high" | "normal" | "low";
  status: "open" | "assigned" | "in_progress" | "waiting" | "resolved" | "cancelled";
  owner_id: number | null;
  owner_name: string | null;
  person_id: number | null;
  person_name: string | null;
  member_code: string | null;
  whatsapp_consent: boolean | null;
  event_id: number | null;
  event_title: string | null;
  due_at: string | null;
  resolution_note: string | null;
  last_action_by_name: string | null;
  last_action_at: string | null;
  latest_contact_outcome: string | null;
  latest_contact_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  already_existed?: boolean;
}

export interface ActionTaskBulkResult {
  succeeded: number;
  failed: number;
  results: { task_id: number; ok: boolean; detail: string }[];
}

export interface MemberQualificationDetail {
  module_code: string;
  module_name: string;
  sequence: number;
  kind: string;
  required_for_deployment: boolean;
  status: "approved" | "pending_approval" | "revoked" | "not_started";
  achieved_at: string | null;
  approved_at: string | null;
  approved_by_name: string | null;
  is_override: boolean;
  override_reason: string | null;
  external_evidence_ref: string | null;
}

export interface MemberEnrollmentDetail {
  enrollment_id: number;
  event_id: number;
  title: string;
  kind: string;
  module_code: string | null;
  venue: string;
  starts_at: string;
  ends_at: string;
  status: string;
  rsvp_response: "yes" | "no" | "maybe" | null;
  attended_at: string | null;
  assessment_outcome: string | null;
}

export interface MemberOutboundMessage {
  id: number;
  kind: string;
  status: string;
  event_id: number | null;
  event_title: string | null;
  sent_at: string | null;
  created_at: string;
  error: string | null;
}

export interface Member360 {
  person: Person;
  member_code: string;
  whatsapp_consent: boolean;
  qualifications: MemberQualificationDetail[];
  enrollments: MemberEnrollmentDetail[];
  feedback_entries: SessionFeedbackEntry[];
  contact_logs: ContactLog[];
  outbound_messages: MemberOutboundMessage[];
  tasks: ActionTask[];
  audit_events: AuditEventItem[];
}

export interface InvitePreviewRecipient {
  person_id: number;
  member_code: string;
  preferred_name: string;
  phone_masked: string;
  eligible: boolean;
  reason: string | null;
  whatsapp_consent: boolean;
  is_test: boolean;
}

export interface InvitePreview {
  event_id: number;
  event_title: string;
  starts_at: string;
  venue: string;
  whatsapp_provider: string;
  bridge_connected: boolean;
  bridge_state: string;
  eligible_count: number;
  excluded_count: number;
  message_preview: string;
  recipients: InvitePreviewRecipient[];
}

export interface BulkEnrollResult {
  event_id: number;
  enrolled: number;
  waitlisted: number;
  already_enrolled: number;
  failed: number;
  results: {
    person_id: number;
    status: "enrolled" | "waitlisted" | "already_enrolled" | "error";
    detail: string;
    enrollment_id: number | null;
  }[];
}

export interface CommunicationsActivity {
  counts: {
    queued: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
    inbound: number;
  };
  outbound: {
    id: number;
    person_id: number;
    member_code: string;
    person_name: string;
    phone_masked: string;
    event_id: number | null;
    event_title: string | null;
    kind: string;
    text?: string;
    status: string;
    attempts: number;
    error: string | null;
    sent_at: string | null;
    created_at: string;
  }[];
  rsvps: {
    id: number;
    person_id: number;
    member_code: string;
    person_name: string;
    event_id: number;
    event_title: string | null;
    response: "yes" | "no" | "maybe";
    responded_at: string;
  }[];
  manual_contacts: {
    id: number;
    person_id: number;
    member_code: string;
    person_name: string;
    staff_name: string | null;
    channel: string;
    purpose: string;
    outcome: string;
    notes: string | null;
    contacted_at: string;
  }[];
}

export interface GlobalSearchHit {
  kind: "member" | "task" | "event" | "asset";
  id: number;
  title: string;
  subtitle: string;
  badge: string | null;
  path: string;
}

export interface GlobalSearchResponse {
  query: string;
  hits: GlobalSearchHit[];
}

export interface ProgrammeConfig {
  workspace: string;
  training_window_start: string;
  training_window_end: string;
  training_venue: string;
  max_class_size: number;
  modules_required_for_deployment: number;
  target_deployable_people: number;
  target_asset_count: number;
  cny_target_date: string;
  full_rollout_target: string;
  public_holidays: string[];
  whatsapp_provider: string;
  staff_roles: string[];
  current_user_role: string;
  current_user_email: string;
  current_user_name: string;
}

export interface AssetGateDefinition {
  gate: string;
  blocker_label: string;
}
