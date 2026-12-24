-- V35: learner explanations for the P1 placement bank (R1-021, ADR-0032).
-- Shown only after a placement is complete. The column is nullable: an item without
-- an explanation still shows the answer, and the text is never generated at runtime.
ALTER TABLE content_placement_item
    ADD COLUMN explanation_json JSON NULL;

UPDATE content_placement_item
   SET explanation_json = CASE item_code
       WHEN 'p1.place.vocab.01' THEN '{"zh-CN":"glad 和 happy 都表示高兴。angry 是生气，tired 是累。","en-US":"Glad and happy both mean pleased. Angry means mad, and tired means in need of rest."}'
       WHEN 'p1.place.vocab.02' THEN '{"zh-CN":"fast 和 quick 都表示快。slow 是慢，late 是晚。","en-US":"Fast and quick both describe speed. Slow is the opposite, and late is about time."}'
       WHEN 'p1.place.vocab.03' THEN '{"zh-CN":"start 和 begin 都表示开始。finish 是完成，stop 是停下。","en-US":"Start and begin mean the same. Finish means complete, and stop means not continue."}'
       WHEN 'p1.place.grammar.01' THEN '{"zh-CN":"every day 表示经常做的事。主语是 She，go 要变成 goes。","en-US":"Every day shows a habit. With she, go becomes goes."}'
       WHEN 'p1.place.grammar.02' THEN '{"zh-CN":"two books 是复数，所以用 There are。只有一样东西时用 There is。","en-US":"Two books is plural, so use there are. Use there is for one thing."}'
       WHEN 'p1.place.grammar.03' THEN '{"zh-CN":"说几点钟用 at。in 用在月份和年份前，on 用在某一天前。","en-US":"Use at with clock times, in with months and years, and on with days."}'
       WHEN 'p1.place.reading.01' THEN '{"zh-CN":"第一句说 Li Lei gets up at six thirty。seven 是他吃早餐的时间。","en-US":"The first sentence says he gets up at six thirty. Seven is when he eats breakfast."}'
       WHEN 'p1.place.reading.02' THEN '{"zh-CN":"第二句的 there 指前一句的 library，学生在图书馆看书。","en-US":"There refers back to the library, so students read books in the library."}'
       WHEN 'p1.place.listening.01' THEN '{"zh-CN":"这段话里说 The train leaves at nine，所以是九点。","en-US":"The text says the train leaves at nine."}'
       WHEN 'p1.place.listening.02' THEN '{"zh-CN":"这段话里说 We play football after school，所以是踢足球。","en-US":"The text says we play football after school."}'
   END
 WHERE tenant_id = 'platform' AND bank_code = 'P1_PLACEMENT_V1' AND content_version_id = 266100;
