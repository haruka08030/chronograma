-- 習慣のタグ（#764）。To-Do と同じタグを習慣にも付け、時間を数えるタグなら習慣から作る記録に付ける。
-- - habits.tags: null = 無し
-- - 列を知らない前の版のアプリは tags を送らない（upsert で送らない列は今の値のまま）
-- 既にある行の値は変えない。何度流しても同じ形になる。

alter table public.habits add column if not exists tags text[];
