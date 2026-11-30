# 이탈리아 기차 알리미

한국인 신혼여행자를 위한 이탈리아 기차 파업·지연·플랫폼 변경 알림 앱입니다. Italo 앱의 불편한 UX/UI와 한국어 미지원 문제를 보완하기 위해 제작했습니다.

## 1. 프로젝트 구성 (팀 역할별 산출물)

| 영역 | 산출물 | 설명 |
|---|---|---|
| PM / 데이터 조사 | 데이터 소스 타당성 검토 | 이탈리아 교통부(MIT) 공식 파업 RSS, ViaggiaTreno 비공식 실시간 데이터 확인 |
| 백엔드 | `backend/` | Express 서버, 파업·열차상태 감시 크론, 웹푸시 발송 |
| 프론트엔드 | `frontend/` | 한국어 PWA (홈 화면 설치 가능), 알림 구독, 일정/파업/실시간 허브 UI |
| 배포 | 본 문서 5장 | Render.com 무료 호스팅 배포 가이드 |

## 2. 폴더 구조

```
italy-train-alert/
├── backend/
│   ├── server.js              # 서버 진입점 (API + 정적 파일 서빙 + 크론)
│   ├── services/
│   │   ├── strikeWatcher.js   # MIT 공식 파업 RSS 감시
│   │   ├── trainWatcher.js    # ViaggiaTreno 비공식 실시간 지연/플랫폼 조회
│   │   ├── push.js            # 웹푸시 발송
│   │   └── store.js           # 저장소 (Upstash 우선, 없으면 로컬 파일)
│   ├── data/
│   │   ├── trips.json         # ★ 여행 일정 (여기에 구간 추가/수정)
│   │   └── state.json         # 로컬 개발용 런타임 상태 (Render 배포 시 미사용 권장)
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
- 앱을 완전히 종료해도 서버가 살아있는 한 알림이 옵니다. 다만 서버가 24시간 켜져 있어야 하므로 아래 5장의 배포가 필요합니다.

## 4. 영구 저장소 설정 (⚠️ 매우 중요 — 배포 전 필독)

**Render 무료 플랜은 서버가 재시작되거나 재배포될 때마다 로컬 파일에 저장된 내용을 전부 잃어버립니다** (Render 공식 문서 기준). 무료 플랜은 15분간 요청이 없으면 자동으로 재시작되기 때문에, 알림 구독 정보를 로컬 파일에만 저장하면 몇 분~몇십 분 뒤 조용히 사라질 수 있습니다. (실제로 이 문제 때문에 테스트 알림이 오지 않는 현상이 있었습니다.)

이를 해결하기 위해 별도의 무료 저장소를 하나 더 연결해야 합니다. 비용은 들지 않습니다. **구글(Firebase) 계정 기반이라 더 친숙하고 신뢰할 수 있는 방법(방법 A)을 추천드립니다.**

### 방법 A: Firebase (Google) — 추천

1. https://console.firebase.google.com 접속 → 이미 쓰시는 Google 계정(rezx987@gmail.com)으로 로그인
2. "프로젝트 추가" → 이름은 아무거나 입력(예: `italy-train-alert`) → 애널리틱스는 꺼도 무방 → "프로젝트 만들기"
3. 왼쪽 메뉴에서 "빌드" → "Firestore Database" → "데이터베이스 만들기" → 위치는 유럽(예: `eur3`) 선택 → "테스트 모드에서 시작" 선택 → 완료
4. 좌측 상단 톱니바퀴 아이콘 → "프로젝트 설정" → 상단 탭에서 "서비스 계정" 클릭
5. "새 비공개 키 생성" 클릭 → JSON 파일이 다운로드됨
6. 다운로드된 JSON 파일을 **메모장으로 열어서, 내용 전체를 한 줄로 복사**해둡니다 (파일 전체 선택 → 복사)

### 방법 B: Upstash (Redis) — Firebase 대신 쓰고 싶으실 때만

1. https://upstash.com 접속 → "Sign Up" (GitHub 계정으로 바로 가입 가능)
2. 로그인 후 "Create Database" 클릭
3. 이름은 아무거나 입력(예: `italy-train-alert`), Type은 **Regional**, Region은 아무 유럽 지역(예: `eu-west-1`) 선택 → "Create"
4. 생성된 데이터베이스 상세 화면에서 **"REST API"** 탭(또는 섹션) 클릭
5. 거기 보이는 두 값을 복사해둡니다: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`

### 4-공통. Render 환경변수에 추가
Render 대시보드 → 서비스 선택 → "Environment" 메뉴 → 아래 중 **선택한 방법에 해당하는 값만** 추가:
- 방법 A(Firebase)를 선택했다면: `FIREBASE_SERVICE_ACCOUNT_JSON` = (5-6단계에서 복사한 JSON 전체 내용)
- 방법 B(Upstash)를 선택했다면: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` = (복사한 값)

저장하면 Render가 자동으로 재배포합니다. 재배포 후 `https://(내 주소)/api/health` 에 접속했을 때 `"persistentStorage": true` 라고 나오면 정상 연결된 것입니다. (`false`면 아직 연결이 안 된 것이니 값이 정확히 들어갔는지 다시 확인해주세요. `persistentStorageBackend` 항목에 `firebase` 또는 `upstash`가 표시됩니다.)

## 5. 배포 가이드 (Render.com 무료 호스팅, 예상 소요 15~20분)

### 5-1. GitHub에 코드 올리기 (Git 명령어 몰라도 가능)
1. https://github.com 에서 계정 생성 (이미 있으면 생략)
2. 우측 상단 "+" → "New repository" → 이름 입력(예: `italy-train-alert`) → Create
3. 생성된 저장소 페이지에서 "uploading an existing file" 클릭
4. 이 프로젝트 폴더 전체(단, `backend/node_modules` 폴더는 제외)를 드래그 앤 드롭으로 업로드 → Commit changes

### 5-2. Render에서 배포
1. https://render.com 접속 → GitHub 계정으로 가입/로그인
2. "+ New" → "Web Service" 선택 → 방금 만든 저장소 연결 (처음이면 GitHub 앱 설치/승인 화면이 먼저 나올 수 있습니다)
3. 설정값 입력:
   - **Root Directory**: `backend`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
4. "Environment Variables"에서 `.env.example` 파일 내용을 그대로 하나씩 추가
   (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, 그리고 4장에서 선택한 방법의 값(FIREBASE_SERVICE_ACCOUNT_JSON 또는 UPSTASH 2개) — PORT는 비워두면 Render가 자동 지정)
5. "Deploy" 클릭 → 2~3분 후 `https://(이름).onrender.com` 주소로 접속 가능

### 5-3. 배포 확인
- 브라우저(안드로이드 Chrome 권장)로 배포된 주소 접속
- `/api/health` 접속해서 `"persistentStorage": true` 확인 (4장 참고)
- "알림 켜기" 버튼 클릭 → 권한 허용
- "🔔 테스트 알림 보내보기" 버튼으로 실제 알림이 폰까지 오는지 확인
- 화면 우측 상단 메뉴 → "홈 화면에 추가" → 앱처럼 아이콘 생성

### ⚠️ 무료 플랜 관련 중요 안내
Render 무료 플랜은 15분간 요청이 없으면 서버가 휴면 상태로 전환되고, 다음 요청 시 재기동에 수십 초가 걸릴 수 있습니다. 크론(정기 확인)은 서버가 깨어 있을 때만 실행되므로, **여행 당일만큼은 유료 플랜(월 약 7달러)으로 잠시 전환하거나, 외부 무료 핑 서비스(예: UptimeRobot)로 5분마다 서버를 깨워두는 것을 권장**합니다. (유료 전환은 반드시 사전에 여쭤보고 진행하겠습니다.) 출발 며칠 전 미리 "지금 새로고침"과 실제 알림 수신을 꼭 테스트해보세요.

## 6. 여행 일정 추가/수정하기

`backend/data/trips.json` 파일을 열어 `segments` 배열에 항목을 추가하면 됩니다. 각 필드 설명은 파일 안의 `_필드설명`을 참고하세요. 수정 후에는 Render에서 재배포(파일을 GitHub에 다시 커밋)하면 반영됩니다.

현재 신혼여행 기차 일정 3구간이 모두 등록되어 있습니다.

| 구간 | 날짜 | 열차 | 시간 | 티켓코드 |
|---|---|---|---|---|
| 로마 테르미니 → 베네치아 산타루치아 | 2026-12-02 | Italo 8914 | 11:55 → 15:55 | - |
| 베네치아 산타루치아 → 피렌체 S.M.N. | 2026-12-04 | Italo 8911 | 11:05 → 13:20 | NKLDMX |
| 피렌체 S.M.N. → 로마 테르미니 | 2026-12-06 | Italo 8907 | 11:28 → 13:05 | IEIN4J |

앞으로 일정이 추가/변경되면 알려주시면 같은 형식으로 반영해드리겠습니다.

## 7. 로컬에서 먼저 테스트하기 (선택)

```bash
cd backend
cp .env.example .env
npm install
npm start
# 브라우저에서 http://localhost:3000 접속
```

Upstash 값을 `.env`에 채우지 않으면 로컬 파일로 자동 전환되어 테스트에는 문제없습니다 (경고 로그만 출력됩니다).

## 8. 알려진 한계 및 향후 개선 아이디어 (상용화 로드맵)

- 실시간 열차 데이터는 비공식 소스 의존 → 향후 Italo/Trenitalia와 정식 제휴 또는 유료 데이터 API 연동 검토
- 현재는 1인(Scott님) 전용 설정 파일 기반 → 다수 이용자 지원을 위해서는 로그인/예약 연동 기능 필요
- 다국어(영어) 지원 확장 시 다른 국적 여행자 대상 서비스로 확장 가능
- 이탈리아어 원문 자동 번역(현재는 원문 그대로 노출) 고도화 여지 있음

## 9. 즉시 알림 감시기 (GitHub Actions + ntfy)

Render 무료 서버는 휴면에 들어가면 감시가 멈추기 때문에, 서버와 별개로 GitHub Actions에서 도는 감시기(`monitor/monitor.mjs`, `.github/workflows/train-monitor.yml`)를 둡니다. 한 번 시작되면 4분마다 반복 점검하고 약 6시간마다 스스로 재실행해, 남은 여행 일정이 끝날 때까지(`monitor/active.mjs`) 끊김 없이 감시합니다. 알림은 휴대폰 ntfy 앱으로 옵니다.

| 감시 항목 | 출처 | 알림 조건 |
|---|---|---|
| 보장편 목록 | italotreno.com 홈페이지의 보장편 PDF | 목록 발표·갱신으로 내 열차 보장 여부가 정해지거나 바뀔 때 |
| 플랫폼 | Italo 역 출발 게시판 | 처음 배정되거나 변경될 때 |
| 지연·시각 변경 | Italo 역 게시판 / 열차 조회 | 5분 이상 변동, 예상 출발 시각 변경 |
| 취소 | 게시판 안내 문구(soppresso·cancellato 등) | 감지 즉시 |

- 당일 실시간 감시는 출발 3시간 전부터 도착 30분 후까지 진행됩니다. 보장편 감시는 `advisories`에 등록된 파업이 끝날 때까지 진행됩니다.
- 설정: 저장소 Settings → Secrets and variables → Actions → `NTFY_TOPIC`(ntfy 채널 이름). 채널 이름은 공개 저장소에 적지 않습니다.
- GitHub 예약 실행(5분)은 수 시간씩 밀릴 수 있어, 감시가 끊겼을 때 다시 살리는 보조 수단으로만 씁니다. 출발 당일에는 역 안내판도 함께 확인하세요.
- 중복 알림 방지용 상태는 `monitor-state` 브랜치에 저장됩니다.

---
문의나 추가 기능 요청은 언제든 말씀해주세요.
