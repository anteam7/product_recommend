/**
 * 쿠팡 리스팅의 매입처 품절 상태 → 토스 재고 맞춤 (2026-12-02 사장님 "매입처 품절건은 토스도 판매중지처리해").
 *
 * 매시 재고 싱크(local-cron-stock-sync.mjs)가 매입처를 보고 쿠팡 리스팅에 auto_paused·stock_status 를 남긴다
 * → 여기서는 매입처를 다시 조회하지 않고 그 값만 토스에 옮긴다.
 *  - 품절: 토스 판매중(SELLING·재고>0) 아이템의 재고를 0 으로(토스 상태 SOLD_OUT). 캠핑문 옵션 싱크와 같은 방식이고 되돌리기가 재고 숫자 하나라 hide 는 안 쓴다.
 *  - 재입고: 토스 SOLD_OUT·재고 0 이고 쿠팡이 정상 판매중이면 재고를 다시 채운다.
 *    단 토스 판매가가 하한(msp_price_krw) 밑이면 채우지 않고 보고한다(토스 가격은 자동 동기화가 없다).
 *  - 사람이 내린 것(STOPPED·auto_paused=false)·삭제·반려 리스팅은 재고 추적이 멈춰 stock_status 가 옛 값이다 → 양방향 모두 건드리지 않는다.
 *  - 캠핑문은 옵션 단위로 local-cron-stock-sync.mjs campingmoonOptionStage 가 맡는다 → 제외.
 */
import { tossApi, tossSetStock } from './toss-api.mjs'

export const TOSS_RESTOCK_QTY = 99 // 캠핑문 싱크와 같은 값
const OWN_STAGE_SOURCES = new Set(['campingmoon'])

/** 쿠팡 리스팅 한 행 → 'sold_out' | 'in_stock' | null(판단 안 함) */
export function supplierState(c) {
  if (!c) return null
  // 크론이 품절로 내린 상태. 지금 stock_status 가 unknown(매입처 "구매 불가" 페이지)이어도 재입고가 확인될 때까지 품절로 본다
  if (c.auto_paused) return 'sold_out'
  if (!['APPROVED', 'SELLING'].includes(c.status)) return null
  return ['sold_out', 'in_stock'].includes(c.stock_status) ? c.stock_status : null
}

/**
 * @param {Array} products 토스 grouped-by-products 항목
 * @param {Array} tossRows jimscanner_toss_listings (toss_product_id, coupang_seller_product_id, source, name)
 * @param {Array} listings jimscanner_coupang_listings (seller_product_id, status, auto_paused, stock_status, msp_price_krw)
 * @returns {{stop: Array, resume: Array, held: Array}}
 */
export function tossStockPlan(products, tossRows, listings) {
  const rowBy = new Map(tossRows.map((r) => [String(r.toss_product_id), r]))
  const cpBy = new Map(listings.map((c) => [String(c.seller_product_id), c]))
  const stop = [], resume = [], held = []
  for (const p of products) {
    const r = rowBy.get(String(p.productId))
    if (!r || OWN_STAGE_SOURCES.has(r.source)) continue
    const c = cpBy.get(String(r.coupang_seller_product_id))
    const state = supplierState(c)
    if (!state) continue
    for (const it of p.productItems ?? []) {
      const e = { productId: p.productId, itemId: it.itemId, source: r.source, name: r.name ?? p.productName, salePrice: it.salePrice }
      if (state === 'sold_out' && it.status?.code === 'SELLING' && it.quantity > 0) stop.push(e)
      else if (state === 'in_stock' && it.status?.code === 'SOLD_OUT' && !(it.quantity > 0)) {
        if (c.msp_price_krw > 0 && it.salePrice >= c.msp_price_krw) resume.push(e)
        else held.push({ ...e, floor: c.msp_price_krw ?? null })
      }
    }
  }
  return { stop, resume, held }
}

/** 토스 전체 상품(아이템 상태 포함). 한 쪽이라도 실패하거나 개수가 안 맞으면 throw — 잘린 목록으로 판단하지 않는다 */
export async function listTossProducts(api = tossApi) {
  const out = new Map()
  let cursor, total = null
  for (let page = 0; page < 400; page++) {
    // pageSize 상한 50, 커서 파라미터 이름은 nextCursor (실측 2026-12-02 — 다른 이름은 무시되고 첫 쪽이 반복된다)
    const r = await api('GET', '/product-items/grouped-by-products', { query: { pageSize: 50, nextCursor: cursor } })
    if (!r.ok) throw new Error(`토스 상품 목록 조회 실패: ${JSON.stringify(r.error)}`)
    total ??= r.data.productCount
    const before = out.size
    for (const p of r.data.items) out.set(p.productId, p)
    if (!r.data.hasNext) break
    if (out.size === before) throw new Error('토스 상품 목록 커서가 진행되지 않음')
    cursor = r.data.nextCursor
  }
  if (out.size < total) throw new Error(`토스 상품 목록이 잘림: ${out.size}/${total}`)
  return [...out.values()]
}

export async function runTossStockMirror(sb, { dry = false, log = console.log } = {}) {
  const tossRows = []
  for (let f = 0; ; f += 1000) {
    const { data, error } = await sb.from('jimscanner_toss_listings').select('id, toss_product_id, coupang_seller_product_id, source, name').not('toss_product_id', 'is', null).order('id').range(f, f + 999)
    if (error) throw new Error(`토스 리스팅 조회 실패: ${error.message}`)
    tossRows.push(...data)
    if (data.length < 1000) break
  }
  const spids = [...new Set(tossRows.map((r) => r.coupang_seller_product_id).filter(Boolean))]
  const listings = []
  for (let i = 0; i < spids.length; i += 200) {
    const { data, error } = await sb.from('jimscanner_coupang_listings').select('seller_product_id, status, auto_paused, stock_status, msp_price_krw').in('seller_product_id', spids.slice(i, i + 200))
    if (error) throw new Error(`쿠팡 리스팅 조회 실패: ${error.message}`)
    listings.push(...data)
  }
  const plan = tossStockPlan(await listTossProducts(), tossRows, listings)
  const fails = []
  const apply = async (list, qty, label) => {
    let n = 0
    for (const e of list) {
      const r = dry ? { ok: true } : await tossSetStock(e.productId, e.itemId, qty)
      if (r.ok) { n++; log(`  토스 ${label} ${e.productId} ${e.source} ${String(e.name).slice(0, 40)}${dry ? ' [dry]' : ''}`) }
      else { fails.push({ ...e, error: r.error }); log(`  ✗ 토스 ${label} 실패 ${e.productId} ${JSON.stringify(r.error).slice(0, 160)}`) }
    }
    return n
  }
  const stopped = await apply(plan.stop, 0, '품절 → 판매중지')
  const resumed = await apply(plan.resume, TOSS_RESTOCK_QTY, '재입고 → 판매재개')
  for (const h of plan.held) log(`  · 토스 재개 보류 ${h.productId} ${h.source} ${String(h.name).slice(0, 40)} — 토스가 ${h.salePrice} / 하한 ${h.floor ?? '없음'}`)
  return { stopped, resumed, held: plan.held, fails }
}
