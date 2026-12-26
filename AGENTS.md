# AGENTS.md — product_recommend 목차

> 이 파일은 목차(TOC)만 담당합니다. 실제 내용은 `docs/`와 루트 문서를 참조하세요.

## 핵심 규칙

- 작업 전 반드시 `CLAUDE.md` → 해당 `docs/*.md` 순으로 읽기
- 방향 충돌 시 `platform_direction.md`가 최우선
- cron 레포이므로 코드 수정 후 커밋 전 사용자 확인

---

## 목표·기획·조사 (2026-12-26 신설)

| 파일 | 역할 |
|------|------|
| [`docs/README.md`](./docs/README.md) | 문서 안내와 문서를 고치는 규칙. 처음이면 여기부터 |
| [`docs/goals.md`](./docs/goals.md) | 사업 목표, 판매처별 현재 실적 |
| [`docs/status.md`](./docs/status.md) | 지금 하는 일, 다음 할 일, 시험 결과 |
| [`docs/decisions/`](./docs/decisions/README.md) | 결정 기록: 무엇을 왜 정했나 (확정/제안 구분) |
| [`docs/research/`](./docs/research/README.md) | 자료조사: 판매처 비교, 바이마, 국내 위탁, 운영 원칙, 해외 배송 |

방향이 정해지거나 조사 결과가 나오면 같은 작업에서 위 문서도 갱신한다.

---

## 정체성 (한 줄)

> **오픈마켓 셀러 자동화 도구** — 트렌드로 발굴 → ggsan 도매 소싱 → 쿠팡 자동 등록 → 재고·주문 운영.
> 쿠팡 우선, 멀티마켓 지향. (본업 짐스캐너 배대지 사업과 분리됨)

---

## 문서 맵

| 파일 | 역할 |
|------|------|
| [`CLAUDE.md`](./CLAUDE.md) | 하네스 규칙 (작업 순서, 제약, DB 연결) |
| [`platform_direction.md`](./platform_direction.md) | **최우선 방향 정의서** (파이프라인, 쿠팡 연동, 로드맵) |
| [`docs/architecture.md`](./docs/architecture.md) | 발굴→소싱→등록→운영 파이프라인 아키텍처 |
| [`docs/coupang-integration-guide.md`](./docs/coupang-integration-guide.md) | 쿠팡 Open API 연동 레퍼런스(이 레포 종속) — 인증·엔드포인트·등록상태머신·가격(MSP)·DB스키마·크론·함정. 새 AI가 이 레포에서 쿠팡 작업 시작 시 1순위 |
| [`docs/coupang-integration-starter.md`](./docs/coupang-integration-starter.md) | 쿠팡 연동 **독립형** 원샷 가이드(레포 비종속, 타 프로젝트/타 AI 전달용) — 사전 질문 체크리스트 + 실행 가능한 코드 전체(인증·등록·가격재고·주문·송장) |
| [`docs/personas-and-scenarios.md`](./docs/personas-and-scenarios.md) | 팀 페르소나·작업 시나리오·운영 일지 (셀러 조직 시뮬레이션, 이커머스 프레임워크 근거) |
| [`docs/phase-roadmap.md`](./docs/phase-roadmap.md) | 단계별 로드맵 |
| [`docs/tech-stack.md`](./docs/tech-stack.md) | 기술 스택 & 개발 환경 |
| [`docs/database.md`](./docs/database.md) | Supabase DB 연결 & 테이블 인벤토리 |
| [`docs/json-import-rules.md`](./docs/json-import-rules.md) | JSON 임포트 규칙 |
| [`docs/trend-radar-upgrade-design.md`](./docs/trend-radar-upgrade-design.md) | 트렌드 레이더 5축·DIKW·Topic Cluster 설계 |
| [`docs/trend-radar-v4-execution-plan.md`](./docs/trend-radar-v4-execution-plan.md) | 트렌드 레이더 v4 실행 계획 |
| [`docs/trend-radar-v4-poc-results.md`](./docs/trend-radar-v4-poc-results.md) | v4 소스 PoC 결과 |
| [`docs/plan-keyword-intelligence.md`](./docs/plan-keyword-intelligence.md) | 키워드 인텔리전스 설계 (loword.co.kr 리버스엔지니어링 → 순위추적·꿀지수·키워드랩, 구현 미착수) |
| [`docs/plan-2026-07-swot-workorders.md`](./docs/plan-2026-07-swot-workorders.md) | 강점·약점 실측 분석 + 보강 작업지시서 WO-01~08 (병목=판매전환·영양제편중·발굴→등록 단절) |
| [`docs/plan-beseller-naver-compete.md`](./docs/plan-beseller-naver-compete.md) | 비셀러↔네이버 가격경쟁력 태깅 설계 (그룹 최저옵션 vs 네이버 P20, 등급 strong/ok/weak) |
| [`docs/plan-beseller-naver-register.md`](./docs/plan-beseller-naver-register.md) | 비셀러 강력그룹→네이버 등록 설계 (옵션묶음·마진 판매가·식품 카테고리/고시) |
| [`docs/plan-wellroot-collect.md`](./docs/plan-wellroot-collect.md) | 웰루트B2B(Cafe24) 상품 수집 설계 + 쿠팡 등록(wellroot-register.mjs) — 재판매 178/444, MSP 5형태 OCR, 등록대상 141 |
| [`docs/plan-purchase-catalog.md`](./docs/plan-purchase-catalog.md) | 매입 대상 상품 카탈로그 `/admin/purchase-catalog` — 매입처 5곳 통합 뷰·MSP 마진·쿠팡 등록현황·체크 일괄등록 큐(register-agent) |
| [`docs/plan-kwholesale.md`](./docs/plan-kwholesale.md) | K-홀세일(Cafe24) 위탁 도매 온보딩 — 수집·쿠팡 등록·결제진행·재고/송장 싱크, 판매가=max(MSP, 순마진 10%) |
| [`docs/plan-cmtstory.md`](./docs/plan-cmtstory.md) | 화장품스토리(건강산 화장품 서브몰, 고도몰5) 위탁 화장품 → 쿠팡 등록·재고/품절 연동 계획 — 건강산 계정·코드 재사용, 계획 단계 |
| [`docs/plan-domeatoz.md`](./docs/plan-domeatoz.md) | 도매아토즈(위탁 도매 마켓) 입점 공급사 삼일유통 브랜드 식품 → 쿠팡 등록·적립금 결제진행·송장/재고 싱크 계획 — 수집=상품DB 다운로드 JSON, 가격=clamp(순마진 10%, 하한, 쿠팡 규격 일치 시세 P25), P0~P1 진행 |
| [`docs/scout-protocol.md`](./docs/scout-protocol.md) | 쿠팡 소싱 스카우트 — 크롬 확장(손)↔로컬 Claude 두뇌 아키텍처·JSON 프로토콜·설치 |
| [`SEPARATION_NOTES.md`](./SEPARATION_NOTES.md) | 본업 분리(옵션 A) 내역 + 잔재 제거 가이드 |
| [`README.md`](./README.md) | 레포 개요 / 로컬 실행 |
| [`archive/`](./archive/) | 폐기된 배대지/물류 SaaS 기획 문서 (히스토리) |

---

## 실제 화면 (사이드바 = 정체성)

| 그룹 | 메뉴 |
|------|------|
| 개요 | 대시보드 |
| 위탁 발굴 | 추천 후보 / ggsan 카탈로그 / TV↔ggsan 매칭 / 기회 점수 / TV 편성표 / 수집 상태 / 핀 |
| 쿠팡 자동등록 | 매입 대상 상품 / 등록 상품 관리 / 주문↔매입 |
| 메타 | 개선 제안 |

> source of truth: `src/app/admin/(dashboard)/AdminShell.tsx`

---

## 서브시스템 가이드

| 영역 | 위치 |
|------|------|
| 쿠팡 등록/운영 | `src/app/admin/(dashboard)/coupang-publish`, `orders`(전 마켓 주문↔매입 통합, 2026-10-13), `scripts/coupang-*.mjs`, `src/app/api/cron/coupang-*` |
| 발굴(트렌드) | `src/app/admin/(dashboard)/trend-radar/**`, `src/app/api/cron/collect-*` |
| 소싱(ggsan) | `scripts/ggsan-*.mjs`, ggsan 테이블·RPC (본업 DB 공유) |
| 본업 잔재 | 사이드바 미노출 라우트 (`SEPARATION_NOTES.md` 참조) |
