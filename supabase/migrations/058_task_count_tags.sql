-- 記録の時間を数えるタグ（#763）。中国語・統計学のように「時間を数える」印を付けたタグを記録に付ける。
-- - tasks.count_tags: 記録の行だけ。null = 付いていない
-- - 記録の tags は前の版のアプリのためにラベル名の写しに使っているので、別の列にする
-- - 列を知らない前の版のアプリは count_tags を送らない（upsert で送らない列は今の値のまま）
-- 既にある行の値は変えない。何度流しても同じ形になる。

alter table public.tasks add column if not exists count_tags text[];
