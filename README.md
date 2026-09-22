# 이탈리아 기차 알리미

한국인 신혼여행자를 위한 이탈리아 기차 파업·지연·플랫폼 변경 알림 앱입니다. Italo 앱의 불편한 UX/UI와 한국어 미지원 문제를 보완하기 위해 제작했습니다.

## 1. 프로젝트 구성 (팀 역할별 산출물)

| 영역 | 산출물 | 설명 |
|---|---|---|
| PM / 데이터 조사 | 데이터 소스 타당성 검토 | 이탈리아 교통부(MIT) 공식 파업 RSS, ViaggiaTreno 비공식 실시간 데이터 확인 |
| 백엔드 | `backend/` | Express 서버, 파업·열차상태 감시 크론, 웹푸시 발송 |
| 프론트엔드 | `frontend/` | 한국어 PWA (홈 화면 설치 가능), 알림 구독, 일정/파업/실시간 허브 UI |
| 배포 | 본 문서 4장 | Render.com 무료 호스팅 배포 가이드 |

## 2. 폴더 구조

```
italy-train-alert/
├── backend/
│   ├── server.js              # 서버 진입점 (API + 정적 파일 서빙 + 크론)
│   ├── services/
│   │   ├── strikeWatcher.js   # MIT 공식 파업 RSS 감시
│   │   ├── trainWatcher.js    # ViaggiaTreno 비공식 실시간 지연/플랫폼 조회
│   │   ├── push.js            # 웹푸시 발송
│   │   └── store.js           # 파일 기반 저장소
│   ├── data/
│   │   ├── trips.json         # ★ 여행 일정 (여기에 구간 추가/수정)
│   │   └── state.json         # 런타임 상태 (구독자, 마지막 확인 결과)
│   └── .env.example           # 환경변수 예시 (복사해서 .env로 사용)
└── frontend/
    ├── index.html / app.js / style.css
    ├── manifest.json           # PWA 설정
    ├── service-worker.js       # 푸시 알림 수신 처리
    └── icons/
```

## 3. 핵심 기능과 데이터 소스 (반드시 읽어주세요)

### ✅ 파업(sciopero) 사전 알림 — 신뢰도 높음
이탈리아 교통부(Ministero delle Infrastrutture e dei Trasporti) 산하 "Osservatorio sui conflitti sindacali"가 운영하는 **공식** 파업 공고 RSS를 6시간마다 확인합니다.

- 출처: https://scioperi.mit.gov.it/mit2/public/scioperi (RSS: `/mit2/public/scioperi/rss`)
- 이탈리아 법상 파업은 통상 여행일 최소 10일 전 사전 공고 의무가 있어, 신혼여행 출발 전에 미리 알 수 있는 경우가 많습니다.
- 자동 분류(철도 섹션 여부, Italo/Trenitalia 언급 여부)는 텍스트 패턴 매칭이라 100% 완벽하지 않을 수 있어, **항상 원문 텍스트를 함께 보여줍니다.**

### ⚠️ 실시간 지연·플랫폼 정보 — best-effort (참고용)
- Trenitalia는 비공식이지만 널리 쓰이는 "ViaggiaTreno" 데이터가 있으나, **Italo(NTV)는 공식 지원 대상이 아닙니다.**
- Italo 열차도 RFI(이탈리아 철도 인프라 관리 공사)의 동일한 선로를 사용하기 때문에 역 게시판 데이터에 함께 잡히는 사례가 보고되지만, 보장되지 않습니다.
- 그래서 앱은 실시간 조회에 실패하면 **절대 추측값을 알리지 않고**, "자동 확인 불가" 안내와 함께 공식 채널(Italo In Viaggio, 고객센터) 링크를 제공합니다.
- **여행 당일에는 반드시 앱 알림과 별개로 Italo 공식 앱/역 안내판도 함께 확인하시길 권장합니다.**

### 🔔 푸시 알림 방식
- Web Push(VAPID) 표준을 사용하며, **Android Chrome에서 안정적으로 동작**합니다 (Scott님 기기 기준 확인됨).
- 앱을 완전히 종료해도 서버가 살아있는 한 알림이 옵니다. 다만 서버가 24시간 켜져 있어야 하므로 아래 4장의 배포가 필요합니다.

## 4. 배포 가이드 (Render.com 무료 호스팅, 예상 소요 15~20분)

### 4-1. GitHub에 코드 올리기 (Git 명령어 몰라도 가능)
1. https://github.com 에서 계정 생성 (이미 있으면 생략)
2. 우측 상단 "+" → "New repository" → 이름 입력(예: `italy-train-alert`) → Create
3. 생성된 저장소 페이지에서 "uploading an existing file" 클릭
4. 이 프로젝트 폴더 전체(단, `backend/node_modules` 폴더는 제외)를 드래그 앤 드롭으로 업로드 → Commit changes

### 4-2. Render에서 배포
1. https://render.com 접속 → GitHub 계정으로 가입/로그인
2. "New +" → "Web Service" 선택 → 방금 만든 저장소 연결
3. 설정값 입력:
   - **Root Directory**: `backend`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
4. "Environment Variables"에서 `.env.example` 파일 내용을 그대로 하나씩 추가
   (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, PORT는 비워두면 Render가 자동 지정)
5. "Create Web Service" 클릭 → 2~3분 후 `https://(이름).onrender.com` 주소로 접속 가능

### 4-3. 배포 확인
- 브라우저(안드로이드 Chrome 권장)로 배포된 주소 접속
- "알림 켜기" 버튼 클릭 → 권한 허용
- 화면 우측 상단 메뉴 → "홈 화면에 추가" → 앱처럼 아이콘 생성
- "지금 새로고침" 버튼으로 즉시 파업/열차상태 확인 테스트

### ⚠️ 무료 플랜 관련 중요 안내
Render 무료 플랜은 15분간 요청이 없으면 서버가 휴면 상태로 전환되고, 다음 요청 시 재기동에 수십 초가 걸릴 수 있습니다. 크론(정기 확인)은 서버가 깨어 있을 때만 실행되므로, **여행 당일만큼은 유료 플랜(월 약 7달러)으로 잠시 전환하거나, 외부 무료 핑 서비스(예: UptimeRobot)로 5분마다 서버를 깨워두는 것을 권장**합니다. 출발 며칠 전 미리 "지금 새로고침"과 실제 알림 수신을 꼭 테스트해보세요.

## 5. 여행 일정 추가/수정하기

`backend/data/trips.json` 파일을 열어 `segments` 배열에 항목을 추가하면 됩니다. 각 필드 설명은 파일 안의 `_필드설명`을 참고하세요. 수정 후에는 Render에서 재배포(파일을 GitHub에 다시 커밋)하면 반영됩니다.

현재 신혼여행 기차 일정 3구간이 모두 등록되어 있습니다.

| 구간 | 날짜 | 열차 | 시간 | 티켓코드 |
|---|---|---|---|---|
| 로마 테르미니 → 베네치아 산타루치아 | 2026-12-02 | Italo 8914 | 11:55 → 15:55 | - |
| 베네치아 산타루치아 → 피렌체 S.M.N. | 2026-12-04 | Italo 8911 | 11:05 → 13:20 | NKLDMX |
| 피렌체 S.M.N. → 로마 테르미니 | 2026-12-06 | Italo 8907 | 11:28 → 13:05 | IEIN4J |

앞으로 일정이 추가/변경되면 알려주시면 같은 형식으로 반영해드리겠습니다.

## 6. 로컬에서 먼저 테스트하기 (선택)

```bash
cd backend
cp .env.example .env
npm install
npm start
# 브라우저에서 http://localhost:3000 접속
```

## 7. 알려진 한계 및 향후 개선 아이디어 (상용화 로드맵)

- 실시간 열차 데이터는 비공식 소스 의존 → 향후 Italo/Trenitalia와 정식 제휴 또는 유료 데이터 API 연동 검토
- 현재는 1인(Scott님) 전용 설정 파일 기반 → 다수 이용자 지원을 위해서는 로그인/예약 연동 기능 필요
- 다국어(영어) 지원 확장 시 다른 국적 여행자 대상 서비스로 확장 가능
- 이탈리아어 원문 자동 번역(현재는 원문 그대로 노출) 고도화 여지 있음

---
문의나 추가 기능 요청은 언제든 말씀해주세요.
