/**
 * 매입처 주문 추적 등록표 — 쿠팡(local-cron-ggsan-sync.mjs)·토스(local-cron-toss-orders-sync.mjs) 공용 (2026-12-04 쿠팡 크론에서 분리)
 *
 * 토스 크론이 건강산 파서 사본만 갖고 있어 다른 매입처 주문의 송장을 못 찾던 문제로 분리했다.
 * 여기 한 줄을 추가하면 두 마켓이 함께 추적한다. 읽은 뒤의 처리(상태머신·마켓 송장 등록)는 각 크론 몫.
 */
import { withUpickSession, fetchUpickOrder } from './upick-tracking.mjs'
import { withBio77Session, fetchBio77Order } from './bio77-tracking.mjs'
import { withCafe24Session, fetchCafe24Order } from './cafe24-tracking.mjs'
import { createGgsanSession } from './ggsan-tracking.mjs'
import { createDomeatozApi, normalizeDomeatozOrder, domeatozDateIso, DOMEATOZ_CANCELLED } from './domeatoz-api.mjs'

export const PAID_WAIT_HOURS = 24 // 입금대기 / 미캡처 ORDERED 지연 임계

// 입금확인 신호 — 무통장 완주(AWAITING_DEPOSIT) 뒤 매입처가 입금을 확인하면 상태가 입금대기를 벗어난다(고도몰 상태어 기준)
export const PAID_LIKE = new Set(['결제완료', '상품준비중', '배송준비중', '배송지시', '배송중', '배송완료', '구매확정'])

// ─── 매입처 등록표 — with(env, fn): 세션 1회 열고 fn(fetchOrder) 실행. fetchOrder(orderNo) → {found, status, cancelLike, invoiceRaw, carrier, carrierSno?, actualPaid?}
//     depositSync: 무통장 완주(AWAITING_DEPOSIT) 주문도 추적해 입금확인 → ORDERED + 쿠팡 발주확인(상태어가 PAID_LIKE 어휘인 고도몰만 켠다)
//     ⚠ 새 매입처: 같은 플랫폼이면 한 줄 추가, 새 플랫폼이면 lib/<x>-tracking.mjs 어댑터 + 한 줄. order-server.mjs RUN_FLOWS · local-cron-stock-sync.mjs SUPPLIERS 와 같은 방식.
async function withGodomall(envLike, fn) {
  const s = createGgsanSession(envLike)
  await s.login()
  await fn((no) => s.fetchOrder(no))
}
const cafe24 = (source, label, defaultBase, prefix) => ({
  source, label,
  with: (e, fn) => withCafe24Session({ base: e[`${prefix}_BASE_URL`] || defaultBase, user: e[`${prefix}_USER`], pass: e[`${prefix}_PASS`], label: source }, (page, base) => fn((no) => fetchCafe24Order(page, base, no, source))),
})
// 도매아토즈 = 판매사 OPEN API(브라우저 없음, lib/domeatoz-api.mjs). 최근 60일 주문을 한 번에 받아 주문번호로 찾고, 없으면 '주문번호' 단건 검색
async function withDomeatozApi(e, fn) {
  const api = createDomeatozApi(e)
  const byNo = new Map((await api.orders({ days: 60 })).map((o) => [String(o.orderNumber), o]))
  await fn(async (no) => normalizeDomeatozOrder(byNo.get(String(no)) ?? await api.orderByNo(no)))
}
// recent(env) → 최근 매입처 주문 [{orderNo, refText, cancelled, status, paid, goods, orderedAt}] — 직접 결제 주문 연결(captureOrders)용.
// refText 에 쿠팡 주문번호가 들어 있으면 그 쿠팡 주문의 매입 주문으로 본다(도매아토즈 주문서의 외부주문코드·주문관리메모 칸)
async function recentDomeatoz(e) {
  return (await createDomeatozApi(e).orders({ days: 30 })).map((o) => {
    const n = normalizeDomeatozOrder(o) // 상태 null 가드 등 판정은 추적과 같은 함수로
    const code = o.status == null || o.status === '' ? NaN : Number(o.status)
    return {
      orderNo: String(o.orderNumber), refText: `${o.externalCode ?? ''} ${o.memo ?? ''}`,
      cancelled: DOMEATOZ_CANCELLED.has(code), status: n.status, paid: n.actualPaid, goods: Number(o.totalPrice) || null, orderedAt: domeatozDateIso(o.setDate),
    }
  })
}
export const TRACKERS = [
  { source: 'ggsan', label: '건강산', depositSync: true, with: (e, fn) => withGodomall(e, fn) },
  // 화장품스토리 = 건강산 화장품 서브몰(같은 고도몰·같은 회원 계정) — 호스트·계정만 바꿔 건강산 세션 재사용, CMTSTORY_* 없으면 GGSAN_* 폴백
  { source: 'cmtstory', label: '화장품스토리', depositSync: true, with: (e, fn) => withGodomall({ ...e, GGSAN_BASE_URL: e.CMTSTORY_BASE_URL || 'https://www.cmtstory.com', GGSAN_USER: e.CMTSTORY_USER || e.GGSAN_USER, GGSAN_PASS: e.CMTSTORY_PASS || e.GGSAN_PASS }, fn) },
  { source: 'upickb2b', label: '유픽', with: (e, fn) => withUpickSession(e, (page, base) => fn((no) => fetchUpickOrder(page, base, no))) },
  { source: 'bio77', label: '77bio', with: (e, fn) => withBio77Session(e, (page, base) => fn((no) => fetchBio77Order(page, base, no))) },
  cafe24('wellroot', '웰루트', 'https://wellrootb2b.com', 'WELLROOT'),       // 예치금 결제(입금대기 없음)
  cafe24('kwholesale', 'K홀세일', 'https://kwholesale.co.kr', 'KWHOLESALE'), // 무통장(입금 확인 후 출고) — 상태어가 고도몰과 달라 depositSync 미적용
  cafe24('campingmoon', '캠핑문', 'https://campingmoon.co.kr', 'CAMPINGMOON'), // 2026-10-14 무통장·한진택배 — 첫 배송에서 fetchCafe24Order 송장 파싱 실측 필요(docs/plan-campingmoon.md P5)
  // 2026-10-27 적립금 결제(입금대기 없음) · OPEN API. recent = 사이트에서 직접 결제한 주문도 외부주문코드로 찾아 연결
  { source: 'domeatoz', label: '도매아토즈', with: (e, fn) => withDomeatozApi(e, fn), recent: (e) => recentDomeatoz(e) },
]
