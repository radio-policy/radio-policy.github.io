-- tables — tools_db_baseline.py가 실DB에서 생성(손으로 고치지 말 것), 비밀 마스킹됨

create table if not exists public._bak_superseded_emb_20260925 (
  id bigint,
  embedding vector(1024)
);
alter table public._bak_superseded_emb_20260925 enable row level security;

create table if not exists public.advisory_usage (
  user_id uuid not null,
  day date not null,
  kind text not null,
  count integer default 0 not null,
  constraint advisory_usage_pkey PRIMARY KEY (user_id, day, kind),
  constraint advisory_usage_kind_check CHECK ((kind = ANY (ARRAY['advisory'::text, 'general'::text])))
);
alter table public.advisory_usage enable row level security;

create table if not exists public.ai_usage_hour (
  user_id uuid not null,
  hour timestamp with time zone not null,
  count integer default 0 not null,
  constraint ai_usage_hour_pkey PRIMARY KEY (user_id, hour)
);
alter table public.ai_usage_hour enable row level security;

create table if not exists public.alert_suppress_log (
  id bigint generated always as identity not null,
  created_at timestamp with time zone default now() not null,
  article_title text not null,
  article_url text,
  matched_title text not null,
  shared_keywords text,
  constraint alert_suppress_log_pkey PRIMARY KEY (id)
);
alter table public.alert_suppress_log enable row level security;

create table if not exists public.answer_feedback (
  id bigint generated always as identity not null,
  log_id uuid,
  channel text not null,
  rating smallint not null,
  reason text,
  chat_id bigint,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint answer_feedback_log_id_key UNIQUE (log_id),
  constraint answer_feedback_pkey PRIMARY KEY (id),
  constraint answer_feedback_channel_check CHECK ((channel = ANY (ARRAY['telegram_ask'::text, 'telegram_law'::text, 'dashboard'::text]))),
  constraint answer_feedback_rating_check CHECK ((rating = ANY (ARRAY[1, '-1'::integer])))
);
alter table public.answer_feedback enable row level security;

create table if not exists public.api_usage (
  id bigint default nextval('api_usage_id_seq'::regclass) not null,
  ts timestamp with time zone default now() not null,
  host text default 'pc'::text not null,
  site text not null,
  model text,
  input_tokens integer default 0 not null,
  cache_read integer default 0 not null,
  cache_write integer default 0 not null,
  output_tokens integer default 0 not null,
  constraint api_usage_pkey PRIMARY KEY (id)
);
alter table public.api_usage enable row level security;

create table if not exists public.app_config (
  key text not null,
  value text not null,
  constraint app_config_pkey PRIMARY KEY (key)
);
alter table public.app_config enable row level security;

create table if not exists public.assembly_bills (
  id uuid default gen_random_uuid() not null,
  bill_id text not null,
  bill_no text,
  bill_name text not null,
  proposer text,
  committee text,
  proc_result text default '접수'::text,
  propose_dt text,
  proc_dt text,
  age integer default 22,
  matched_keywords text[],
  link_url text,
  prev_proc_result text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  summary text,
  notice_end_dt text,
  notice_url text,
  notice_alert_stage smallint default 0,
  notice_briefed_at timestamp with time zone,
  committee_dt text,
  cmt_present_dt text,
  cmt_proc_dt text,
  cmt_proc_result text,
  law_submit_dt text,
  law_present_dt text,
  law_proc_dt text,
  constraint assembly_bills_bill_id_key UNIQUE (bill_id),
  constraint assembly_bills_pkey PRIMARY KEY (id)
);
alter table public.assembly_bills enable row level security;

create table if not exists public.assembly_speeches (
  id uuid default gen_random_uuid() not null,
  speaker text not null,
  speaker_raw text,
  "position" text,
  party text,
  meeting_date date,
  confer_num text not null,
  chunk_seq integer not null,
  agenda text,
  topic text,
  summary text,
  source_url text,
  created_at timestamp with time zone default now() not null,
  constraint assembly_speeches_uniq UNIQUE (confer_num, speaker, chunk_seq),
  constraint assembly_speeches_pkey PRIMARY KEY (id)
);
alter table public.assembly_speeches enable row level security;

create table if not exists public.bridge_export_log (
  id bigint generated always as identity not null,
  fn text not null,
  at timestamp with time zone default now() not null,
  ua text,
  ip text,
  constraint bridge_export_log_pkey PRIMARY KEY (id)
);
alter table public.bridge_export_log enable row level security;

create table if not exists public.changes (
  id uuid default gen_random_uuid() not null,
  doc_name text not null,
  change_type text,
  description text,
  source_url text,
  detected_at timestamp with time zone default now(),
  constraint changes_pkey PRIMARY KEY (id),
  constraint changes_change_type_check CHECK ((change_type = ANY (ARRAY['개정'::text, '폐지'::text, '제정'::text, '예고'::text])))
);
alter table public.changes enable row level security;

create table if not exists public.chat_logs (
  id uuid default gen_random_uuid() not null,
  question text not null,
  answer text not null,
  category text,
  sources text,
  created_at timestamp with time zone default now(),
  channel text,
  chat_id bigint,
  chunk_ids jsonb,
  user_id uuid,
  cite_verdicts jsonb,
  search_meta jsonb,
  constraint chat_logs_pkey PRIMARY KEY (id)
);
alter table public.chat_logs enable row level security;

create table if not exists public.custom_knowledge (
  id bigint default nextval('custom_knowledge_id_seq'::regclass) not null,
  title text not null,
  content text not null,
  category text default '일반'::text,
  tags text[] default '{}'::text[],
  created_at timestamp with time zone default now(),
  is_active boolean default true,
  constraint custom_knowledge_pkey PRIMARY KEY (id)
);
alter table public.custom_knowledge enable row level security;

create table if not exists public.daily_briefings (
  id uuid default gen_random_uuid() not null,
  briefing_date date not null,
  content text not null,
  news_count integer default 0,
  terms_count integer default 0,
  created_at timestamp with time zone default now(),
  constraint daily_briefings_briefing_date_key UNIQUE (briefing_date),
  constraint daily_briefings_pkey PRIMARY KEY (id)
);
alter table public.daily_briefings enable row level security;

create table if not exists public.daily_briefings_backup (
  id bigint generated always as identity not null,
  briefing_date date not null,
  content text not null,
  news_count integer,
  terms_count integer,
  original_created_at timestamp with time zone,
  backed_up_at timestamp with time zone default now() not null,
  reason text,
  constraint daily_briefings_backup_pkey PRIMARY KEY (id)
);
alter table public.daily_briefings_backup enable row level security;

create table if not exists public.deleted_news (
  id bigint generated always as identity not null,
  url text,
  title text,
  deleted_at timestamp with time zone default now() not null,
  news_id uuid,
  constraint deleted_news_pkey PRIMARY KEY (id)
);
alter table public.deleted_news enable row level security;

create table if not exists public.document_chunks (
  id bigint default nextval('document_chunks_id_seq'::regclass) not null,
  doc_name text not null,
  doc_category text,
  chunk_index integer,
  content text not null,
  created_at timestamp with time zone default now(),
  notice_no text,
  article_no text,
  effective_date text,
  embedding vector(1024),
  file_path text,
  is_approved boolean default true not null,
  law_id text,
  law_mst text,
  status text default 'current'::text not null,
  constraint document_chunks_pkey PRIMARY KEY (id),
  constraint document_chunks_status_chk CHECK ((status = ANY (ARRAY['current'::text, 'pending'::text, 'superseded'::text])))
);
alter table public.document_chunks enable row level security;

create table if not exists public.documents (
  id uuid default gen_random_uuid() not null,
  name text not null,
  type text,
  version text,
  file_url text,
  file_path text,
  status text default '최신'::text,
  updated_at timestamp with time zone default now(),
  constraint documents_pkey PRIMARY KEY (id),
  constraint documents_status_check CHECK ((status = ANY (ARRAY['최신'::text, '업로드필요'::text, '개정예고'::text]))),
  constraint documents_type_check CHECK ((type = ANY (ARRAY['법령'::text, '고시'::text, 'ITU-R'::text, '전파법'::text, '전파법_시행령'::text, '전파법_시행규칙'::text, '전기통신사업법'::text, '전기통신사업법_시행령'::text, '방송통신발전기본법'::text, '방송통신발전기본법_시행령'::text, '기술기준'::text, '적합성평가'::text, '주파수할당'::text, '주파수분배표'::text, '전자파'::text, '정보통신망법'::text, '정보통신기반시설'::text, '방송통신설비'::text, '약관'::text])))
);
alter table public.documents enable row level security;

create table if not exists public.feedback_rules (
  id integer not null,
  rules text,
  feedback_count integer default 0 not null,
  updated_at timestamp with time zone default now() not null,
  constraint feedback_rules_pkey PRIMARY KEY (id)
);
alter table public.feedback_rules enable row level security;

create table if not exists public.importance_feedback (
  id bigint generated always as identity not null,
  news_id uuid,
  title text,
  summary text,
  ai_importance text,
  user_importance text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  team_id smallint,
  reason text,
  constraint importance_feedback_news_team_key UNIQUE NULLS NOT DISTINCT (news_id, team_id),
  constraint importance_feedback_pkey PRIMARY KEY (id)
);
alter table public.importance_feedback enable row level security;

create table if not exists public.issue_link_excludes (
  issue_id bigint not null,
  item_type text not null,
  item_id text not null,
  reason text,
  excluded_by text,
  created_at timestamp with time zone default now() not null,
  constraint issue_link_excludes_pkey PRIMARY KEY (issue_id, item_type, item_id)
);
alter table public.issue_link_excludes enable row level security;

create table if not exists public.issue_links (
  id bigint generated always as identity not null,
  issue_id bigint not null,
  item_type text not null,
  item_id text not null,
  item_date date,
  title text,
  note text,
  added_by text default 'operator'::text,
  created_at timestamp with time zone default now(),
  constraint issue_links_issue_id_item_type_item_id_key UNIQUE (issue_id, item_type, item_id),
  constraint issue_links_pkey PRIMARY KEY (id)
);
alter table public.issue_links enable row level security;

create table if not exists public.issues (
  id bigint generated always as identity not null,
  title text not null,
  definition text,
  category text,
  state text default 'proposed'::text not null,
  stage text default '발생'::text not null,
  dormant boolean default false not null,
  stage_log jsonb default '[]'::jsonb,
  resolution_kind text,
  norm_key text,
  proposal_reason jsonb,
  source text default 'auto'::text,
  embedding vector(1024),
  impact_summary jsonb,
  impact_history jsonb default '[]'::jsonb,
  last_activity_at timestamp with time zone default now(),
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  constraint issues_pkey PRIMARY KEY (id)
);
alter table public.issues enable row level security;

create table if not exists public.kb_chunks (
  id bigint generated by default as identity not null,
  doc_id bigint not null,
  chunk_idx integer,
  content text not null,
  embedding vector(1024),
  created_at timestamp with time zone default now(),
  constraint kb_chunks_pkey PRIMARY KEY (id)
);
alter table public.kb_chunks enable row level security;

create table if not exists public.kb_documents (
  id bigint generated by default as identity not null,
  dedup_key text,
  title text not null,
  concept_type text,
  family text,
  law_type text,
  law_number text,
  enforcement_date text,
  competent_authority text,
  status text default 'current'::text not null,
  superseded_by text,
  path text not null,
  description text,
  body_md text,
  created_at timestamp with time zone default now(),
  constraint kb_documents_pkey PRIMARY KEY (id)
);
alter table public.kb_documents enable row level security;

create table if not exists public.kb_quality_ack (
  doc_name text not null,
  acked_at timestamp with time zone default now() not null,
  note text,
  constraint kb_quality_ack_pkey PRIMARY KEY (doc_name)
);
alter table public.kb_quality_ack enable row level security;

create table if not exists public.kmcc_press_verdict (
  url text not null,
  title text,
  relevant boolean not null,
  reason text,
  judged_at timestamp with time zone default now() not null,
  constraint kmcc_press_verdict_pkey PRIMARY KEY (url)
);
alter table public.kmcc_press_verdict enable row level security;

create table if not exists public.law_amendments (
  id uuid default gen_random_uuid() not null,
  law_id text not null,
  law_nm text not null,
  law_type text not null,
  ann_type text,
  public_dt text,
  enf_dt text,
  public_no text,
  matched_keywords text[],
  link_url text,
  prev_public_dt text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  summary text,
  constraint law_amendments_law_id_key UNIQUE (law_id),
  constraint law_amendments_pkey PRIMARY KEY (id)
);
alter table public.law_amendments enable row level security;

create table if not exists public.law_delegations (
  id bigint default nextval('law_delegations_id_seq'::regclass) not null,
  parent_law text not null,
  parent_article text not null,
  parent_title text,
  child_law text not null,
  child_article text not null,
  child_title text,
  child_kind text,
  synced_at timestamp with time zone default now() not null,
  constraint law_delegations_parent_law_parent_article_child_law_child_a_key UNIQUE (parent_law, parent_article, child_law, child_article),
  constraint law_delegations_pkey PRIMARY KEY (id)
);
alter table public.law_delegations enable row level security;

create table if not exists public.law_diffs (
  id bigint default nextval('law_diffs_id_seq'::regclass) not null,
  law_name text not null,
  law_id text,
  mst text,
  law_no text,
  enf_date text,
  diff_kind text not null,
  base_doc text not null,
  new_doc text not null,
  summary text,
  impact text,
  urgency text,
  articles jsonb default '[]'::jsonb not null,
  stats jsonb,
  model text,
  analyzed_at timestamp with time zone default now(),
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now(),
  origin text default 'gov'::text,
  constraint law_diffs_uniq UNIQUE (law_name, new_doc, diff_kind),
  constraint law_diffs_pkey PRIMARY KEY (id)
);
alter table public.law_diffs enable row level security;

create table if not exists public.law_graph_edges (
  id uuid default gen_random_uuid() not null,
  source_id uuid not null,
  target_id uuid not null,
  relation_type text not null,
  description text,
  source text default 'seed'::text not null,
  weight integer default 1 not null,
  created_at timestamp with time zone default now(),
  constraint law_graph_edges_source_id_target_id_relation_type_key UNIQUE (source_id, target_id, relation_type),
  constraint law_graph_edges_pkey PRIMARY KEY (id),
  constraint law_graph_edges_source_check CHECK ((source = ANY (ARRAY['family'::text, 'citation'::text, 'seed'::text, 'ai'::text, 'thdcmp'::text, 'delegation'::text])))
);
alter table public.law_graph_edges enable row level security;

create table if not exists public.law_graph_nodes (
  id uuid default gen_random_uuid() not null,
  name text not null,
  node_type text not null,
  description text,
  doc_name text,
  source text default 'seed'::text not null,
  created_at timestamp with time zone default now(),
  constraint law_graph_nodes_name_key UNIQUE (name),
  constraint law_graph_nodes_pkey PRIMARY KEY (id),
  constraint law_graph_nodes_node_type_check CHECK ((node_type = ANY (ARRAY['topic'::text, 'law'::text, 'decree'::text, 'rules'::text, 'notice'::text, 'etc'::text]))),
  constraint law_graph_nodes_source_check CHECK ((source = ANY (ARRAY['seed'::text, 'citation'::text, 'ai'::text])))
);
alter table public.law_graph_nodes enable row level security;

create table if not exists public.law_pending (
  id bigint default nextval('law_pending_id_seq'::regclass) not null,
  law_name text not null,
  law_id text,
  law_type_token text,
  api_target text default 'law'::text not null,
  watch_doc_name text,
  mst text not null,
  law_no text,
  enf_date text not null,
  doc_name text,
  sync_state text default 'detected'::text not null,
  note text,
  detected_at timestamp with time zone default now() not null,
  loaded_at timestamp with time zone,
  promoted_at timestamp with time zone,
  updated_at timestamp with time zone default now() not null,
  constraint law_pending_uniq UNIQUE (law_name, mst, enf_date),
  constraint law_pending_pkey PRIMARY KEY (id)
);
alter table public.law_pending enable row level security;

create table if not exists public.law_terms (
  id bigint generated by default as identity not null,
  term text not null,
  term_key text not null,
  term_alias text,
  law_name text not null,
  full_name text,
  law_type text default '기타'::text not null,
  doc_name text not null,
  doc_category text,
  article_no text not null,
  article_key text,
  item_no text not null,
  definition text not null,
  law_no text,
  effective_date text,
  synced_at timestamp with time zone default now() not null,
  constraint law_terms_uq UNIQUE (doc_name, article_no, item_no),
  constraint law_terms_pkey PRIMARY KEY (id)
);
alter table public.law_terms enable row level security;

create table if not exists public.law_watch (
  id bigint default nextval('law_watch_id_seq'::regclass) not null,
  doc_name text not null,
  law_name text,
  law_type_token text,
  api_target text,
  law_id text,
  registered_mst text,
  registered_law_no text,
  registered_enf text,
  latest_mst text,
  latest_law_no text,
  latest_enf text,
  pending_mst text,
  pending_law_no text,
  pending_enf text,
  watch_status text default 'watching'::text not null,
  sync_status text default 'unknown'::text not null,
  approved_at timestamp with time zone,
  approved_mst text,
  last_checked_at timestamp with time zone,
  note text,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  constraint law_watch_doc_name_key UNIQUE (doc_name),
  constraint law_watch_pkey PRIMARY KEY (id),
  constraint law_watch_sync_status_chk CHECK ((sync_status = ANY (ARRAY['current'::text, 'outdated'::text, 'approved'::text, 'synced'::text, 'unknown'::text]))),
  constraint law_watch_watch_status_chk CHECK ((watch_status = ANY (ARRAY['watching'::text, 'unmatched'::text, 'excluded'::text])))
);
alter table public.law_watch enable row level security;

create table if not exists public.lawmap_proposals (
  id uuid default gen_random_uuid() not null,
  created_at timestamp with time zone default now() not null,
  created_by uuid default auth.uid(),
  requester text,
  origin text default 'advisory'::text not null,
  question text,
  topic text not null,
  description text,
  relations jsonb default '[]'::jsonb not null,
  gate jsonb,
  status text default 'pending'::text not null,
  decided_at timestamp with time zone,
  decided_by uuid,
  decision_note text,
  result jsonb,
  constraint lawmap_proposals_pkey PRIMARY KEY (id),
  constraint lawmap_proposals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);
alter table public.lawmap_proposals enable row level security;

create table if not exists public.news_embeddings (
  news_id uuid not null,
  embedding vector(1024) not null,
  embedded_at timestamp with time zone default now(),
  constraint news_embeddings_pkey PRIMARY KEY (news_id)
);
alter table public.news_embeddings enable row level security;

create table if not exists public.news_feed (
  id uuid default gen_random_uuid() not null,
  title text not null,
  source text,
  category text,
  url text,
  is_read boolean default false,
  published_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  content text,
  content_fetched_at timestamp with time zone,
  briefed_date date,
  summary text,
  importance text default '참고'::text,
  urgency text default '참고'::text,
  locked boolean default false not null,
  tags text[],
  event text,
  impact_analysis text,
  impact_analyzed_at timestamp with time zone,
  urgency_screen text,
  urgency_rule text,
  origin text,
  screen_text text,
  urgency_check_scope text,
  urgency_check_grade text,
  urgency_check_basis text,
  urgency_check_capped boolean,
  urgency_check_restored_at timestamp with time zone,
  ai_summary text,
  urgency_propagate_shadow_from uuid,
  urgency_propagate_shadow_at timestamp with time zone,
  urgency_grader text,
  urgency_v2_scope text,
  urgency_v2_grade text,
  urgency_v2_basis text,
  urgency_reason text,
  urgency_lowered_by text,
  urgency_event_of uuid,
  urgency_v1_grade text,
  urgency_listed_at timestamp with time zone,
  urgency_list_of uuid,
  constraint news_feed_pkey PRIMARY KEY (id),
  constraint news_feed_urgency_check CHECK ((urgency = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text]))),
  constraint news_feed_urgency_v1_grade_check CHECK (((urgency_v1_grade IS NULL) OR (urgency_v1_grade = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text, '긴급>보통'::text, '미판정'::text]))))
);
alter table public.news_feed enable row level security;

create table if not exists public.news_screen_cache (
  url text not null,
  title_hash text not null,
  criteria_hash text not null,
  judged_at timestamp with time zone default now() not null,
  created_at timestamp with time zone default now(),
  constraint news_screen_cache_pkey PRIMARY KEY (url)
);
alter table public.news_screen_cache enable row level security;

create table if not exists public.news_screen_shadow (
  id bigint generated always as identity not null,
  created_at timestamp with time zone default now() not null,
  batch_key text not null,
  kind text not null,
  model text not null,
  criteria_hash text,
  host text,
  status text,
  prod_ok boolean,
  ms integer,
  detail text,
  n_items integer,
  n_prod integer,
  n_shadow integer,
  n_diff integer,
  n_tag_diff integer,
  url text,
  title text,
  summary text,
  prod_relevant boolean,
  shadow_relevant boolean,
  prod_tags text[],
  shadow_tags text[],
  constraint news_screen_shadow_pkey PRIMARY KEY (id),
  constraint news_screen_shadow_kind_check CHECK ((kind = ANY (ARRAY['batch'::text, 'relevance'::text, 'tags'::text])))
);
alter table public.news_screen_shadow enable row level security;

create table if not exists public.people (
  id bigint default nextval('people_id_seq'::regclass) not null,
  speaker_key text not null,
  name text not null,
  kind text default '의원'::text not null,
  party text,
  "position" text,
  terms text,
  is_22 boolean default false,
  speech_count integer default 0,
  first_speech date,
  last_speech date,
  stance_summary text,
  stance_updated_at timestamp with time zone,
  updated_at timestamp with time zone default now(),
  speaker_match text,
  speech_from date,
  speech_to date,
  constraint people_speaker_key_key UNIQUE (speaker_key),
  constraint people_pkey PRIMARY KEY (id)
);
alter table public.people enable row level security;

create table if not exists public.profiles (
  user_id uuid not null,
  name text default ''::text not null,
  team_id smallint,
  role text default 'member'::text not null,
  daily_limit integer default 10 not null,
  unlimited boolean default false not null,
  approved boolean default false not null,
  active boolean default true not null,
  created_at timestamp with time zone default now() not null,
  can_edit_issues boolean default false not null,
  division text,
  requested_team_id smallint,
  constraint profiles_pkey PRIMARY KEY (user_id),
  constraint profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'leader'::text, 'member'::text])))
);
alter table public.profiles enable row level security;

create table if not exists public.security_audit_log (
  id bigint generated always as identity not null,
  at timestamp with time zone default now() not null,
  hash text not null,
  lines jsonb,
  violations jsonb default '[]'::jsonb not null,
  changed boolean not null,
  constraint security_audit_log_pkey PRIMARY KEY (id)
);
alter table public.security_audit_log enable row level security;

create table if not exists public.security_config (
  key text not null,
  value jsonb not null,
  updated_at timestamp with time zone default now() not null,
  constraint security_config_pkey PRIMARY KEY (key)
);
alter table public.security_config enable row level security;

create table if not exists public.speech_field_stats (
  id bigint generated always as identity not null,
  confer_num text not null,
  meeting_date date,
  meeting_title text,
  meeting_kind text,
  meeting_default text,
  speaker text not null,
  "position" text default ''::text not null,
  n_blocks integer default 0 not null,
  n_chars integer default 0 not null,
  fields jsonb default '{}'::jsonb not null,
  field_chars jsonb default '{}'::jsonb not null,
  n_noise integer default 0 not null,
  n_chair integer default 0 not null,
  n_proc integer default 0 not null,
  n_unclassified integer default 0 not null,
  n_direct numeric default 0 not null,
  n_inherit numeric default 0 not null,
  n_default numeric default 0 not null,
  src text,
  rules_version text not null,
  created_at timestamp with time zone default now() not null,
  constraint speech_field_stats_uniq UNIQUE (confer_num, speaker, "position"),
  constraint speech_field_stats_pkey PRIMARY KEY (id)
);
alter table public.speech_field_stats enable row level security;

create table if not exists public.subscriber_alert_log (
  id bigint generated always as identity not null,
  audience text not null,
  channel text not null,
  news_id uuid not null,
  article_title text default ''::text not null,
  article_url text,
  outcome text not null,
  matched_title text,
  shared_keywords text,
  created_at timestamp with time zone default now() not null,
  constraint subscriber_alert_log_audience_channel_news_id_key UNIQUE (audience, channel, news_id),
  constraint subscriber_alert_log_pkey PRIMARY KEY (id),
  constraint subscriber_alert_log_audience_check CHECK ((audience ~ '^(c|t:[0-9]+|d:.+)$'::text)),
  constraint subscriber_alert_log_channel_check CHECK ((channel = ANY (ARRAY['긴급'::text, '보통'::text]))),
  constraint subscriber_alert_log_outcome_check CHECK ((outcome = ANY (ARRAY['sent'::text, 'remind'::text, 'suppressed'::text, 'merged'::text])))
);
alter table public.subscriber_alert_log enable row level security;

create table if not exists public.subscriber_queue (
  id bigint default nextval('subscriber_queue_id_seq'::regclass) not null,
  topic text not null,
  html text not null,
  created_at timestamp with time zone default now() not null,
  news_url text,
  tags text[],
  audience text,
  level text,
  released_at timestamp with time zone,
  constraint subscriber_queue_pkey PRIMARY KEY (id),
  constraint subscriber_queue_news_shape_check CHECK ((((topic = 'news'::text) AND (audience ~ '^(c|t:[0-9]+|d:.+)$'::text) AND (level = ANY (ARRAY['긴급'::text, '보통'::text])) AND (news_url IS NOT NULL)) OR ((topic = 'team'::text) AND (audience ~ '^t:[0-9]+$'::text) AND (level IS NULL) AND (news_url IS NULL)) OR ((topic <> ALL (ARRAY['news'::text, 'team'::text])) AND (audience IS NULL) AND (level IS NULL)))),
  constraint subscriber_queue_topic_check CHECK ((topic = ANY (ARRAY['urgent'::text, 'assembly'::text, 'kmcc'::text, 'news'::text, 'team'::text])))
);
alter table public.subscriber_queue enable row level security;

create table if not exists public.system_health (
  key text not null,
  updated_at timestamp with time zone default now() not null,
  note text,
  constraint system_health_pkey PRIMARY KEY (key)
);
alter table public.system_health enable row level security;

create table if not exists public.system_status (
  key text not null,
  value text,
  updated_at timestamp with time zone default now(),
  constraint system_status_pkey PRIMARY KEY (key)
);
alter table public.system_status enable row level security;

create table if not exists public.team_candidate_log (
  team_id smallint not null,
  url text not null,
  title text not null,
  snippet text,
  oid text,
  published_at timestamp with time zone,
  seen_at timestamp with time zone default now() not null,
  gate_hit boolean default false not null,
  saved boolean default false not null,
  sample_tried_at timestamp with time zone,
  common_dup_at timestamp with time zone,
  source text,
  constraint team_candidate_log_pkey PRIMARY KEY (team_id, url)
);
alter table public.team_candidate_log enable row level security;

create table if not exists public.team_criteria (
  team_id smallint not null,
  criteria text default ''::text not null,
  keywords text[] default '{}'::text[] not null,
  examples text default ''::text not null,
  rev integer default 1 not null,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid,
  unconverted text default ''::text not null,
  constraint team_criteria_pkey PRIMARY KEY (team_id),
  constraint team_criteria_criteria_check CHECK ((char_length(criteria) <= 500)),
  constraint team_criteria_examples_check CHECK ((char_length(examples) <= 1000)),
  constraint team_criteria_keywords_check CHECK ((cardinality(keywords) <= 20)),
  constraint team_criteria_unconverted_check CHECK ((char_length(unconverted) <= 2000))
);
alter table public.team_criteria enable row level security;

create table if not exists public.team_criteria_history (
  id bigint generated always as identity not null,
  team_id smallint not null,
  rev integer not null,
  criteria text not null,
  keywords text[] not null,
  examples text not null,
  updated_at timestamp with time zone not null,
  updated_by uuid,
  replaced_at timestamp with time zone default now() not null,
  constraint team_criteria_history_team_id_rev_key UNIQUE (team_id, rev),
  constraint team_criteria_history_pkey PRIMARY KEY (id)
);
alter table public.team_criteria_history enable row level security;

create table if not exists public.team_grading_answers (
  set_id bigint not null,
  news_id uuid not null,
  user_id uuid default auth.uid() not null,
  answer text not null,
  updated_at timestamp with time zone default now() not null,
  changed_after_lock boolean default false not null,
  constraint team_grading_answers_pkey PRIMARY KEY (set_id, news_id, user_id),
  constraint team_grading_answers_answer_check CHECK ((answer = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text, '모르겠음'::text])))
);
alter table public.team_grading_answers enable row level security;

create table if not exists public.team_grading_items (
  set_id bigint not null,
  news_id uuid not null,
  seq smallint not null,
  slot text not null,
  hit_kind_at_build text not null,
  common_level_at_build text not null,
  team_level_at_build text not null,
  team_source_at_build text not null,
  rule_id_at_build text,
  rule_sentence_at_build boolean default false not null,
  constraint team_grading_items_pkey PRIMARY KEY (set_id, news_id),
  constraint team_grading_items_common_check CHECK ((common_level_at_build = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text]))),
  constraint team_grading_items_kind_check CHECK ((hit_kind_at_build = ANY (ARRAY['rule_changed'::text, 'rule_same'::text, 'word_hit_false'::text, 'near'::text, 'unrelated'::text]))),
  constraint team_grading_items_slot_check CHECK ((slot = ANY (ARRAY['tune'::text, 'check'::text]))),
  constraint team_grading_items_source_check CHECK ((team_source_at_build = ANY (ARRAY['common'::text, 'rule'::text, 'human'::text, 'ai'::text]))),
  constraint team_grading_items_team_check CHECK ((team_level_at_build = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text])))
);
alter table public.team_grading_items enable row level security;

create table if not exists public.team_grading_sets (
  id bigint generated always as identity not null,
  team_id smallint not null,
  status text default 'requested'::text not null,
  requested_by uuid,
  built_at timestamp with time zone,
  pool_from timestamp with time zone,
  pool_to timestamp with time zone,
  pool_thin boolean default false not null,
  noise_mismatch integer,
  noise_compared integer,
  seed bigint,
  build_attempts smallint default 0 not null,
  note text default ''::text not null,
  created_at timestamp with time zone default now() not null,
  closed_at timestamp with time zone,
  constraint team_grading_sets_pkey PRIMARY KEY (id),
  constraint team_grading_sets_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'building'::text, 'open'::text, 'scored'::text, 'applied'::text, 'closed'::text, 'too_small'::text, 'no_rules'::text, 'failed'::text])))
);
alter table public.team_grading_sets enable row level security;

create table if not exists public.team_grading_trial_items (
  trial_id bigint not null,
  news_id uuid not null,
  level_pred text not null,
  source_pred text not null,
  rule_pred text,
  hit_kind_pred text,
  rule_sentence_pred boolean default false not null,
  updated_at timestamp with time zone default now() not null,
  constraint team_grading_trial_items_pkey PRIMARY KEY (trial_id, news_id),
  constraint team_grading_trial_items_kind_check CHECK (((hit_kind_pred IS NULL) OR (hit_kind_pred = ANY (ARRAY['rule_changed'::text, 'rule_same'::text, 'word_hit_false'::text, 'near'::text, 'unrelated'::text])))),
  constraint team_grading_trial_items_level_check CHECK ((level_pred = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text]))),
  constraint team_grading_trial_items_source_check CHECK ((source_pred = ANY (ARRAY['common'::text, 'rule'::text, 'human'::text, 'ai'::text, 'cand'::text])))
);
alter table public.team_grading_trial_items enable row level security;

create table if not exists public.team_grading_trial_verdicts (
  trial_id bigint not null,
  cand_idx smallint not null,
  news_id uuid not null,
  verdict boolean not null,
  reason text default ''::text not null,
  input_kind text default ''::text not null,
  model text default ''::text not null,
  cost_usd numeric(10,6) default 0 not null,
  reused boolean default false not null,
  created_at timestamp with time zone default now() not null,
  constraint team_grading_trial_verdicts_pkey PRIMARY KEY (trial_id, cand_idx, news_id),
  constraint team_grading_trial_verdicts_kind_check CHECK ((input_kind = ANY (ARRAY[''::text, 'body'::text, 'snippet'::text, 'title'::text])))
);
alter table public.team_grading_trial_verdicts enable row level security;

create table if not exists public.team_grading_trials (
  id bigint generated always as identity not null,
  set_id bigint not null,
  team_id smallint not null,
  kind text default 'trial'::text not null,
  candidates jsonb default '[]'::jsonb not null,
  status text default 'pending'::text not null,
  applied_rev jsonb,
  cost_usd numeric(10,6) default 0 not null,
  attempts smallint default 0 not null,
  created_by uuid,
  created_at timestamp with time zone default now() not null,
  judged_at timestamp with time zone,
  applied_at timestamp with time zone,
  copied_at timestamp with time zone,
  note text default ''::text not null,
  constraint team_grading_trials_pkey PRIMARY KEY (id),
  constraint team_grading_trials_applied_check CHECK (((applied_rev IS NULL) OR (jsonb_typeof(applied_rev) = 'object'::text))),
  constraint team_grading_trials_cand_check CHECK (((jsonb_typeof(candidates) = 'array'::text) AND (jsonb_array_length(candidates) <= 20) AND (octet_length((candidates)::text) <= 40000))),
  constraint team_grading_trials_kind_check CHECK ((kind = ANY (ARRAY['trial'::text, 'noise'::text]))),
  constraint team_grading_trials_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'judged'::text, 'applied'::text, 'failed'::text])))
);
alter table public.team_grading_trials enable row level security;

create table if not exists public.team_news_settings (
  team_id smallint not null,
  mode text default 'follow'::text not null,
  source_oids text[],
  search_terms text[],
  gate_rule_ids text[],
  ops_echo_until timestamp with time zone,
  updated_at timestamp with time zone default now() not null,
  updated_by uuid,
  sample_words text[],
  sample_per_day smallint default 0 not null,
  constraint team_news_settings_pkey PRIMARY KEY (team_id),
  constraint team_news_settings_mode_check CHECK ((mode = ANY (ARRAY['follow'::text, 'own'::text]))),
  constraint team_news_settings_sample_per_day_check CHECK (((sample_per_day >= 0) AND (sample_per_day <= 20)))
);
alter table public.team_news_settings enable row level security;

create table if not exists public.team_urgency (
  news_id uuid not null,
  team_id smallint not null,
  urgency text not null,
  source text not null,
  rule_id text,
  set_by uuid,
  updated_at timestamp with time zone default now() not null,
  constraint team_urgency_pkey PRIMARY KEY (news_id, team_id),
  constraint team_urgency_check CHECK (((source <> 'rule'::text) OR (rule_id IS NOT NULL))),
  constraint team_urgency_source_check CHECK ((source = ANY (ARRAY['human'::text, 'rule'::text, 'ai'::text]))),
  constraint team_urgency_urgency_check CHECK ((urgency = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text])))
);
alter table public.team_urgency enable row level security;

create table if not exists public.teams (
  id smallint default nextval('teams_id_seq'::regclass) not null,
  name text not null,
  daily_limit integer default 30 not null,
  unlimited boolean default false not null,
  created_at timestamp with time zone default now() not null,
  division text,
  sort_order smallint default 100 not null,
  grader_user_id uuid,
  constraint teams_name_key UNIQUE (name),
  constraint teams_pkey PRIMARY KEY (id)
);
alter table public.teams enable row level security;

create table if not exists public.tech_terms (
  id uuid default gen_random_uuid() not null,
  term text not null,
  term_en text,
  category text default '기타'::text,
  definition text,
  description text,
  diagram_html text,
  source text,
  source_url text,
  related_terms text[],
  is_reviewed boolean default false,
  created_at timestamp without time zone default now(),
  updated_at timestamp without time zone default now(),
  constraint tech_terms_term_key UNIQUE (term),
  constraint tech_terms_pkey PRIMARY KEY (id)
);
alter table public.tech_terms enable row level security;

create table if not exists public.telegram_subscribers (
  chat_id bigint not null,
  username text,
  first_name text,
  active boolean default true not null,
  topic_briefing boolean default true not null,
  topic_urgent boolean default true not null,
  topic_assembly boolean default true not null,
  days text default 'daily'::text not null,
  briefing_hour smallint default 7 not null,
  last_briefing_sent_date date,
  ai_allowed boolean default false not null,
  ai_count_date date,
  ai_count smallint default 0 not null,
  created_at timestamp with time zone default now() not null,
  updated_at timestamp with time zone default now() not null,
  quiet_night boolean default true not null,
  last_urgent_sent_at timestamp with time zone,
  last_assembly_sent_at timestamp with time zone,
  tags text[] default '{}'::text[] not null,
  law_count integer default 0 not null,
  law_count_date date,
  end_hour integer default 22 not null,
  unlimited boolean default false not null,
  law_allowed boolean default false not null,
  topic_kmcc boolean default true not null,
  last_kmcc_sent_at timestamp with time zone,
  team_id smallint,
  division text,
  news_level text default 'urgent'::text not null,
  last_normal_sent_at timestamp with time zone,
  last_team_sent_at timestamp with time zone,
  dashboard_user_id uuid,
  constraint telegram_subscribers_pkey PRIMARY KEY (chat_id),
  constraint telegram_subscribers_briefing_hour_check CHECK (((briefing_hour >= 6) AND (briefing_hour <= 12))),
  constraint telegram_subscribers_days_check CHECK ((days = ANY (ARRAY['daily'::text, 'weekday'::text]))),
  constraint telegram_subscribers_news_level_check CHECK ((news_level = ANY (ARRAY['urgent'::text, 'normal'::text]))),
  constraint telegram_subscribers_team_or_division_check CHECK (((team_id IS NULL) OR (division IS NULL)))
);
alter table public.telegram_subscribers enable row level security;

create table if not exists public.telegram_updates (
  update_id bigint not null,
  chat_id bigint,
  received_at timestamp with time zone default now() not null,
  constraint telegram_updates_pkey PRIMARY KEY (update_id)
);
alter table public.telegram_updates enable row level security;

create table if not exists public.telegram_usage (
  id bigint default nextval('telegram_usage_id_seq'::regclass) not null,
  chat_id bigint not null,
  command text not null,
  query text,
  ok boolean default true not null,
  result_note text,
  created_at timestamp with time zone default now() not null,
  constraint telegram_usage_pkey PRIMARY KEY (id)
);
alter table public.telegram_usage enable row level security;

create table if not exists public.urgency_rule_verdicts (
  rule_id text not null,
  sentence_rev integer not null,
  news_id uuid not null,
  team_id smallint not null,
  status text default 'pending'::text not null,
  verdict boolean,
  reason text default ''::text not null,
  input_kind text default ''::text not null,
  model text default ''::text not null,
  cost_usd numeric(10,6) default 0 not null,
  attempts smallint default 0 not null,
  requested_by uuid,
  created_at timestamp with time zone default now() not null,
  judged_at timestamp with time zone,
  constraint urgency_rule_verdicts_pkey PRIMARY KEY (rule_id, sentence_rev, news_id),
  constraint urgency_rule_verdicts_done_check CHECK (((status = 'done'::text) = (verdict IS NOT NULL))),
  constraint urgency_rule_verdicts_kind_check CHECK ((input_kind = ANY (ARRAY[''::text, 'body'::text, 'snippet'::text, 'title'::text]))),
  constraint urgency_rule_verdicts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'wait_body'::text, 'done'::text, 'failed'::text, 'stale'::text])))
);
alter table public.urgency_rule_verdicts enable row level security;

create table if not exists public.urgency_rules (
  id text not null,
  team_id smallint,
  "position" integer default 100 not null,
  mode text not null,
  level text not null,
  any_words jsonb not null,
  and_any jsonb default '[]'::jsonb not null,
  none_words jsonb default '[]'::jsonb not null,
  note text default ''::text not null,
  enabled boolean default true not null,
  updated_by uuid,
  updated_at timestamp with time zone default now() not null,
  sentence text default ''::text not null,
  sentence_rev integer default 0 not null,
  constraint urgency_rules_pkey PRIMARY KEY (id),
  constraint urgency_rules_and_any_check CHECK ((jsonb_typeof(and_any) = 'array'::text)),
  constraint urgency_rules_any_words_check CHECK (((jsonb_typeof(any_words) = 'array'::text) AND (jsonb_array_length(any_words) > 0))),
  constraint urgency_rules_id_check CHECK ((id ~ '^[a-z0-9_]+$'::text)),
  constraint urgency_rules_level_check CHECK ((level = ANY (ARRAY['긴급'::text, '보통'::text, '참고'::text]))),
  constraint urgency_rules_mode_check CHECK ((mode = ANY (ARRAY['min'::text, 'set'::text]))),
  constraint urgency_rules_none_words_check CHECK ((jsonb_typeof(none_words) = 'array'::text)),
  constraint urgency_rules_sentence_len_check CHECK ((char_length(sentence) <= 200)),
  constraint urgency_rules_sentence_team_check CHECK (((sentence = ''::text) OR (team_id IS NOT NULL)))
);
alter table public.urgency_rules enable row level security;

create table if not exists public.watchdog_targets (
  key text not null,
  thresh_h numeric not null,
  label text not null,
  active boolean default true not null,
  note text,
  created_at timestamp with time zone default now() not null,
  clock text default 'wall'::text not null,
  constraint watchdog_targets_pkey PRIMARY KEY (key),
  constraint watchdog_targets_clock_chk CHECK ((clock = ANY (ARRAY['wall'::text, 'biz'::text])))
);
alter table public.watchdog_targets enable row level security;
