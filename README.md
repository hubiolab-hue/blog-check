# 블로그 노출 진단 (blog-check)

네이버 블로그 아이디만 입력하면 최근 글 최대 20개가 실제 네이버 블로그 검색에 나오는지 확인해 주는 무료 웹 서비스입니다.
정적 페이지(HTML/CSS/JS)와 Vercel Serverless Functions(Node.js)로 구성되어 있습니다.

- 라이브: https://blog-check-xi.vercel.app
- 소개: https://blog-check-xi.vercel.app/about.html
- 개인정보처리방침: https://blog-check-xi.vercel.app/privacy.html
- 이용약관: https://blog-check-xi.vercel.app/terms.html
- 문의: https://blog-check-xi.vercel.app/contact.html

## 구성

| 경로 | 설명 |
| --- | --- |
| `index.html` | 진단기, 결과 화면(20칸 도트 스트립·활동 차트·필터), 결과 해석 가이드, 검색 누락 원인 6가지, 복구 단계, FAQ, 사이트 푸터 |
| `about.html` | 서비스 소개(만든 이유, 진단 원리, 한계) |
| `privacy.html` | 개인정보처리방침(localStorage, Google AdSense 제3자 쿠키·맞춤형 광고 안내, 문의처) |
| `terms.html` | 이용약관(서비스 범위, 네이버 공식 제휴 아님, 참고용 안내) |
| `contact.html` | 문의 안내(rabbitlabs808@gmail.com) |
| `robots.txt` | 크롤링 허용 + 사이트맵 위치 |
| `sitemap.xml` | `/`, `/about.html`, `/privacy.html`, `/terms.html`, `/contact.html` |
| `api/rss.js` | `POST /api/rss` — 네이버 블로그 공개 RSS 파싱, 최근 글 20개 + 활동 통계 반환 |
| `api/check.js` | `POST /api/check` — 최대 3개씩 0.45초 간격으로 네이버 블로그 검색 노출 확인 |
| `vercel.json` | 보안 헤더, API no-store, 함수 `maxDuration` 설정 |

## API

### `POST /api/rss`

```json
{ "input": "blog.naver.com/아이디" }
```

응답: `blog_id`, `blog_title`, `blog_desc`, `blog_link`, `checked_date`, `checked_at`, `activity{last_30_days, avg_gap_days, latest_label, weeks[8]}`, `items[20]`

### `POST /api/check`

```json
{ "blog_id": "아이디", "items": [ { "title": "글 제목", "log_no": "123456789", "hours_ago": 3.2 } ] }
```

- `items`는 최대 3개까지 처리하며 각 요청 사이 0.45초 간격을 둡니다.
- 각 항목에 `status`를 붙여 반환합니다: `exposed`(검색에 나옴) / `pending`(발행 24시간 이내 · 반영 대기) / `missing`(나오지 않음) / `error`(확인 못 함), 그리고 `search_url`.
- 1차로 제목을 큰따옴표로 감싼 정확 검색(`search.naver.com/search.naver?ssc=tab.blog.all&query="제목"`)을 확인하고, 대괄호·기호가 섞인 제목에서 정확 검색이 비어 버리는 경우를 보완하기 위해 따옴표 없는 제목 검색으로 한 번 더 확인합니다.
- 요청 헤더: 데스크톱 Chrome User-Agent, `Referer: https://www.naver.com/`, `Accept-Language: ko-KR,ko;q=0.9`.

## 개인정보

- 서버에는 블로그 아이디나 진단 결과를 저장하지 않습니다.
- 최근 진단 기록 5건은 사용자 브라우저의 `localStorage`(`blogCheck.history.v1`)에만 저장됩니다.
- 공개 화면에는 특정 개인의 블로그 아이디나 진단 이력이 기본값으로 들어 있지 않습니다.

## Google AdSense 게시자 ID 반영 방법

현재 `index.html`의 `<head>`와 본문 중간에는 게시자 ID를 받은 뒤 주석을 해제할 수 있도록
`ca-pub-XXXXXXXXXXXXXXXX` 자리표시자가 주석 처리되어 있습니다. (화면에는 빈 광고 박스가 보이지 않습니다.)

1. AdSense에서 게시자 ID(`ca-pub-...`)와 광고 단위 ID(`data-ad-slot`)를 받습니다.
2. `index.html`에서 `Google AdSense: ca-pub-ID 받으면 아래 주석 해제` 주석 블록 두 곳의 `ca-pub-XXXXXXXXXXXXXXXX`(및 `0000000000`)을 실제 값으로 바꾸고 주석을 해제합니다.
3. 사이트 루트에 `ads.txt` 파일을 추가합니다.

```text
google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0
```

4. 커밋 후 `main`에 푸시하면 Vercel이 자동으로 재배포합니다.
