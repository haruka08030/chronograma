-- 習慣の並び順（#753）。習慣の画面で並べ替えた順を端末間で同じにする。
-- - habits.sort_order: 小さいほど上。null = まだ並べ替えていない（作った順のまま、並べ替えた習慣の後ろ）
-- - 列を知らない前の版のアプリは sort_order を送らない（upsert で送らない列は今の値のまま）
-- 既にある行の値は変えない。何度流しても同じ形になる。

alter table public.habits add column if not exists sort_order double precision;
