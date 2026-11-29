# 여행 환율계산기 (PWA)

기존 기차 알리미와 별개로 동작하는 개인용 환율 계산기입니다. GitHub Pages(무료)로 호스팅되며, 휴대폰 홈 화면에 앱처럼 설치해 사용합니다.

- 위치 감지: GPS → BigDataCloud 무료 역지오코딩(실패 시 OpenStreetMap) → 국가 → 통화. GPS 권한이 없거나 오프라인이면 휴대폰 시간대로 국가 추정
- 환율: ExchangeRate-API 무료 공개 엔드포인트(실패 시 fawazahmed0 currency-api) · USD 기준 교차 계산 · 기기에 저장해 오프라인 사용
- 모든 API는 무료·무인증(API 키 불필요)

## 배포
Settings → Pages → Build and deployment → Source: `Deploy from a branch` → Branch: 이 브랜치 / 폴더 `/docs` → Save
