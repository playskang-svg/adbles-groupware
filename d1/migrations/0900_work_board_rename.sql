-- 애디-012: 자료실 → 업무게시판 이름 변경 (2026-12-22)
-- 기존 글·첨부·권한은 그대로 둔다. 게시판 id와 주소(slug 'files')도 바꾸지 않아
-- 기존 링크가 깨지지 않는다. 표시 이름과 설명만 바꾼다.
-- 이미 이름이 바뀐 DB에서는 아무 일도 하지 않는다(다시 적용해도 안전).

UPDATE boards
SET name = '업무게시판',
    description = '업무 자료·조사·회의록을 공유하는 게시판',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE slug = 'files' AND name = '자료실';
