# CLAUDE.md — Harness 설정

## 하네스: 오픈마켓 셀러 자동화

**목표:** 트렌드 발굴 → 유픽/ggsan 소싱 → 쿠팡·네이버 등록 → 재고·주문 운영을 Loop Engineering L1/L2 수준으로 자동화한다.

**트리거:** 등록·소싱·운영·진단 작업 요청 시 `.claude/skills/market-orchestrator/SKILL.md`의 `market-orchestrator` 스킬을 사용하라. 단순 질문·코드 설명은 직접 응답 가능.

**에이전트:** `.claude/agents/` — orchestrator, trend-analyst, registrar, ops-diagnostician  
**스킬:** `.claude/skills/` — market-orchestrator, trend-triage, upick-naver-register, coupang-register-pipeline, naver-seo-ops, ops-sweep, script-diagnose

**변경 이력:**
| 날짜 | 변경 내용 | 대상 | 사유 |
|------|----------|------|------|
| 2026-06-13 | 초기 구성 | 전체 | Loop Engineering 적용 + 유픽→네이버 파이프라인 신규 구축 |
| 2026-07-22 | 쿠팡 소싱 스카우트 구축 | extension/, /api/ext/scout, scripts/scout-agent·analyze.mjs | 크롬 확장(손)↔로컬 Claude 두뇌로 수요 발굴 — docs/scout-protocol.md |
| 2026-10-13 | 실수익 공식 정정: 부가세 = (결제액−매입원가)÷11(매입세액 공제) + 쿠팡 수수료 매입처별(화장품 9.6%) — 판매내역(쿠팡·네이버)·등록보드 공통 모듈화 + 단위테스트(`npm run test:ts`); 쿠팡 시세 조회에 Aside 브라우저 백엔드(aside.exe repl) 추가, CDP 9222는 폴백 | src/lib/margin.ts·coupang/fee.ts(신규), coupang/price.ts, admin coupang-orders·naver-orders, api coupang-publish/update, scripts/lib/market-price.mjs | 화장품스토리 주문이 실제 10% 순마진인데 화면에 2%로 과소 표시(옛 공식: 결제액÷11·10.6% 고정); 시세 조회의 크롬 워밍업 의존 제거(사용자 요청) |
| 2026-10-13 | 주문 ↔ 매입 메뉴를 전 마켓 통합(`/admin/orders`): 쿠팡·네이버·토스 주문을 한 목록에 합치고 마켓 칩(`?market=`)·기간·매입상태·검색·정렬, 매출·실수익 카드 통합 + 마켓별 분해, 기간 무관 "처리 대기" 배너(미발주·입금대기·확인필요). 옛 세 라우트는 리다이렉트, 마켓별 셀은 `orders/{coupang,naver,toss}/`로 이동, 매입가 셀 공통화(CostCell), 순수 모델 단위테스트 | src/app/admin/(dashboard)/orders/*(신규), coupang-orders·naver-orders·toss-orders/page.tsx(리다이렉트), AdminShell, src/lib/toss/fee.ts(신규), api */update revalidatePath | 마켓별로 메뉴가 나뉘어 다른 마켓 주문을 놓치는 일이 반복(사용자 요청) |
| 2026-10-13 | 토스쇼핑 등록 재개: 8/19 등록분 11건이 두 달간 판매 대기(WAITING_FOR_SALE)였던 것을 show API로 SELLING 전환, 가격·매핑 정합(MSP 미달 인상·품절 hide·재등록 spid 교정), 등록기 옵션/카테고리 버그 수정, 1건씩 검수 확인 후 다음으로 도는 일괄 러너 신설 | scripts/toss-register.mjs, scripts/toss-register-batch.mjs(신규), docs/plan-toss-shopping.md §3.8 | 토스 주문 0건의 원인이 hide 후 판매 대기 상태였음, 쿠팡과 동일하게 토스 등록(사용자 요청) |
| 2026-10-14 | 토스 일반 식품 카테고리 매핑(식품 leaf 1,280 캐시 + 규칙), 반려 자동 조치(카테고리 불일치→추천 카테고리 재등록, 여백→strict 썸네일 교체), 옵션 자리값 가드·품절 건너뜀, 토스 등록가 수수료 차이 보정(+0.5%, 기등록 41건 일괄 반영) | scripts/toss-register.mjs, toss-register-batch.mjs, toss-reprice.mjs(신규), lib/toss-price.mjs·toss-categories.mjs·toss-food-leaves.json·toss-dump-food-leaves.mjs(신규), docs/plan-toss-shopping.md §3.8.1 | 올리브오일 등 일반 식품이 카테고리 불일치로 반려(사용자 요청), 토스 11% 수수료로 같은 가격이면 순이익이 0.4%p 낮음(사용자 요청) |
| 2026-10-14 | 토스 감독 루프 공회전 수정: 대표 이미지 404 폴백(쿠팡 CDN·ggsan 현재 이미지), 등록 전 실패를 DB FAILED 로 기록해 후보 제외(`--retry-failed`), 이어받은 검수 대기분은 1회만 확인·실패로 안 셈(창 7일), 옵션 파싱에 고시 제품명 보강, 감독 루프 진전 판정(등록·통과 기준)+연속 6회 무진전 종료 | scripts/toss-register.mjs, toss-register-batch.mjs, toss-register-supervise.sh | 새벽 감독 40회 중 38회가 같은 3건(ggsan 이미지 교체로 404)에서 "연속 실패 3건"으로 2분 만에 멈추는 공회전, 토스가 일부 상품을 3시간+ 수동 검수로 돌림 |
| 2026-10-14 | 토스 "옵션 수량" 반려 대응: 수량 옵션 기본 1개(세트, `--pack-qty` 로 묶음 수)·병/통만 있는 상품은 개당 수량 N개, 러너가 이 사유+수량≠1 이면 삭제 후 재등록(tryRequant), 감독 루프는 연속 실패 중단 시 재시작 않고 종료 | scripts/toss-register.mjs, toss-register-batch.mjs, toss-register-supervise.sh, docs/plan-toss-shopping.md §3.8.3 | 묶음 수량(2·6개)으로 올린 29건 중 3건만 통과(반려 11·수동검수 15), 오전 8건 연속 반려를 감독 루프가 등록 수로 진전 오판해 30초 뒤 재시작 |

---

## 핵심 규칙

```
Agent = Model + Harness
```

- 작업 전 반드시 `AGENTS.md` → 관련 `docs/*.md` 순으로 읽기
- 방향 충돌 시 `platform_direction.md`가 최우선 문서
- 사용자가 방향을 정하면 `docs/decisions/`에, 조사 결과는 `docs/research/`에, 진행 상황은 `docs/status.md`에 남긴다. 규칙은 `docs/README.md`
- 소스코드 변경 후 반드시 `npm run build` 검증
- implementer cron이 도는 레포이므로, 코드 수정 후엔 **다음 cron 전에 커밋 여부를 사용자에게 먼저 확인**

---

## 프로젝트 개요

**오픈마켓 셀러 자동화 도구** (쿠팡 우선, 멀티마켓 지향)

> 트렌드로 발굴한 상품을 도매처(ggsan)에서 소싱해 **쿠팡 등 오픈마켓에 자동 등록**하고,
> **재고·주문을 운영**하는 1인 셀러 자동화 도구.

- 본업(짐스캐너 — 배대지 비교)에서 **2026-05-11 분리**된 개인 비즈니스용 레포
- 상세: `platform_direction.md`, `docs/architecture.md`

> ⚠️ 이 레포에는 본업 robocopy 잔재(배대지 비교/물류 SaaS 라우트·문서)가 남아 있습니다.
> 배대지/물류 SaaS 방향은 **본업 소관, 이 레포에서 폐기**. 옛 문서는 `archive/`.

---

## 핵심 파이프라인

```
① 발굴(트렌드 9종 + TV홈쇼핑) → ② 소싱(ggsan 도매) → ③ 등록(쿠팡 Open API) → ④ 운영(재고·주문 동기화)
```

상세: `docs/architecture.md`

---

## 폴더 역할

| 폴더/파일 | 역할 |
|-----------|------|
| `docs/` | 목표·진행 상황·결정 기록·자료조사(`docs/README.md`부터) + 하네스 지식 기반 (아키텍처, 로드맵, 스택, DB, 트렌드 레이더 설계) |
| `src/app/admin/(dashboard)/` | 어드민 UI (사이드바 = 실제 정체성) |
| `src/app/api/cron/` | 쿠팡 재고·주문 동기화 + 트렌드 수집 크론 |
| `scripts/` | 쿠팡 등록·보정·진단 + ggsan 소싱 운영 스크립트 |
| `supabase/` | DB 스키마 (본업과 공유) |
| `platform_direction.md` | **최우선 방향 정의서** |
| `SEPARATION_NOTES.md` | 본업 분리(옵션 A) 내역 — 잔재 제거 가이드 |
| `archive/` | 폐기된 배대지/물류 SaaS 기획 문서 (히스토리 보존) |

---

## 작업 순서

1. `AGENTS.md` 확인 → 관련 `docs/*.md` 읽기
2. `platform_direction.md` 확인 (방향 최우선)
3. 작업 수행
4. `npm run build` (소스코드 변경 시)
5. 커밋 전 사용자 확인 (cron 레포)

---

## 기술 스택

- Next.js 16 (App Router) + React 19 + TypeScript 5
- Tailwind CSS v4 + shadcn/ui + Radix UI
- Supabase (Postgres, 서울 ap-northeast-2) — **본업과 공유**
- Vercel 배포

상세: `docs/tech-stack.md`

---

## Supabase DB 연결

- Project ref: `obxvucyhzlakensopalf` (본업과 공유)
- 직접 연결(5432) **불가** — IPv6 전용
- **Connection Pooler(6543) 사용 필수**
- DDL 작업: psql + PGPASSWORD 환경변수 방식

상세: `docs/database.md`

---

## 쿠팡 연동

- 인증: HMAC-SHA256 (`COUPANG_ACCESS_KEY` / `COUPANG_SECRET_KEY`)
- 등록 상태: DRAFT → TEMPORARY_SAVE → PENDING_APPROVAL → APPROVED → SELLING ⇄ STOPPED
- 등록/보정/진단은 `scripts/coupang-*.mjs`, 동기화는 `src/app/api/cron/coupang-*`

상세: `platform_direction.md` 섹션 4

---

## 배포 / 실행

```bash
npm run dev            # 로컬 dev (포트 3001 — 본업 3000 충돌 회피)
npm run build          # 빌드 검증 (배포 전 필수)
git push origin main   # Vercel 자동 배포
```

- 프로덕션: https://product-recommend-nine.vercel.app
- 리포: https://github.com/anteam7/product_recommend
- 쿠팡 크론은 Vercel Hobby 한도로 **로컬 스케줄러(`scripts/run-crons.mjs`) 우회**

---

## 일관성 체크리스트

작업 전:
- [ ] `platform_direction.md` 방향 확인
- [ ] 관련 `docs/*.md` 읽기
- [ ] 건드리는 라우트가 본업 잔재인지 확인 (사이드바 노출 여부)

작업 후:
- [ ] `npm run build` 통과
- [ ] cron 레포이므로 커밋 전 사용자 확인
- [ ] 문서 변경 시 `AGENTS.md` 목차 동기화

---

## 주의: 본업 잔재

사이드바(`AdminShell.tsx` NAV)에 없는 라우트는 본업 robocopy 잔재(배대지 요금/블로그/콘텐츠/신고·후기/분석 등).
무해하므로 점진 제거하되, **DB 객체는 본업과 공유 모델이므로 제거 금지**. 상세 `SEPARATION_NOTES.md`.
