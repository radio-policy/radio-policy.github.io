-- 20261209021506 queue_released_at_20261209

alter table public.subscriber_queue add column if not exists released_at timestamptz;
comment on column public.subscriber_queue.released_at is
  '받는 단위(topic news·audience 있음) 행을 send-subscriber-briefing이 그 단위 구독자에게 내보낸 시각(관심분야 거름 전·보류 취소 뺀 평가 대상, 처음 한 번만). team_alerts_export의 기준(#342-보론6, 설계 §15-5)';
create index if not exists subscriber_queue_released_idx
  on public.subscriber_queue (audience, released_at) where released_at is not null;;
