-- 20261207082328 team_news_settings_20261207

-- 마케팅전략팀 뉴스(설계 local_docs/마케팅전략팀_설계_261207.md §7-1) — 팀별 뉴스 설정·팀 전용 후보 기록 + news_feed 읽기 정책(origin='team' 가림)
create table public.team_news_settings (
  team_id        smallint primary key references public.teams(id) on delete cascade,
  mode           text not null default 'follow' check (mode in ('follow','own')),
  source_oids    text[],
  search_terms   text[],
  gate_rule_ids  text[],
  ops_echo_until timestamptz,
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
create table public.team_candidate_log (
  team_id      smallint not null references public.teams(id) on delete cascade,
  url          text   not null,
  title        text   not null,
  snippet      text,
  oid          text,
  published_at timestamptz,
  seen_at      timestamptz not null default now(),
  gate_hit     boolean not null default false,
  saved        boolean not null default false,
  primary key (team_id, url)
);
create index team_candidate_log_seen_idx on public.team_candidate_log (seen_at);
alter table public.team_news_settings enable row level security;
alter table public.team_candidate_log enable row level security;
revoke all on public.team_news_settings, public.team_candidate_log from anon, authenticated;
grant all on public.team_news_settings, public.team_candidate_log to service_role;

drop policy news_feed_sel on public.news_feed;
create policy news_feed_sel on public.news_feed for select to anon, authenticated
  using (origin is distinct from 'team');;
