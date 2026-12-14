-- Métricas adicionais do Meta usadas na tabela detalhada por conta/campanha/conjunto/anúncio.
alter table public.meta_insights_daily
  add column if not exists reach bigint not null default 0,
  add column if not exists frequency numeric(12,5) not null default 0,
  add column if not exists total_clicks bigint not null default 0,
  add column if not exists link_clicks bigint not null default 0,
  add column if not exists view_content bigint not null default 0,
  add column if not exists thruplays bigint not null default 0,
  add column if not exists video_p25_views bigint not null default 0,
  add column if not exists video_p50_views bigint not null default 0,
  add column if not exists video_p75_views bigint not null default 0,
  add column if not exists video_p95_views bigint not null default 0,
  add column if not exists video_p100_views bigint not null default 0;

comment on column public.meta_insights_daily.reach is 'Alcance deduplicado retornado pela Meta';
comment on column public.meta_insights_daily.frequency is 'Frequência retornada pela Meta; não deve ser somada entre entidades';
