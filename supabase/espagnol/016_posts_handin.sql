-- Type de travail : « à rendre sur le site » ou « au prof » (appliqué via apply_migration es_posts_handin)
alter table public.es_posts add column handin text not null default 'site' check (handin in ('site','prof'));
-- es_post_done_student_insert accepte aussi les travaux à rendre au prof (kind = 'assignment' and handin = 'prof')
