#!/usr/bin/env node
/**
 * 로컬 cron — 토스쇼핑 주문 수집 + 발주확인 + 매입처 송장 추적 + 토스 송장 등록 (P2)
 * canon: docs/plan-toss-shopping.md §3
 *
 * Windows 작업 "Toss-Orders-Sync" 매시간 실행 (:17 — 쿠팡 :03/:33, ggsan-sync 오프셋과 분리).
 * 토스 API는 IP 허용제라 Vercel 불가 → 쿠팡과 달리 송장 등록까지 이 크론이 직접 수행.
 *
 * 흐름:
 *   ① runs insert(running)
 *   ② GET /orders/v2 (31일 창, 커서 페이징) → jimscanner_toss_orders upsert (수집 실패 시 전체 중단)
 *      멱등: 이미 있는 행의 매입 추적 컬럼(purchase_*, ggsan_*, supplier_*)은 건드리지 않음
 *   ③ 발주확인: order_status=PAID → PUT /orders/products/status PREPARING_PRODUCT (≤100 배치)
 *      (발송기한 페널티 방지 1단계 — 발주 자체는 어드민 결제진행/원격 큐)
 *   ④ 매입처 추적(2026-12-04 건강산만 → 등록표 전 매입처): toss_invoice_status in (none,pending,failed) & purchase AWAITING_DEPOSIT/ORDERED/SHIPPED
 *      → 쿠팡 크론과 같은 등록표(lib/supplier-trackers.mjs)로 매입처별 주문상세 조회, 판정은 lib/toss-order-tracking.mjs
 *        송장 발견 → SHIPPED + toss_invoice_status='pending' · 취소/반품·주문 못 찾음·번호 미입력·미지원 매입처 → needs_attention
 *        토스에 이미 송장이 있으면(파트너센터 수동 등록) 조회 없이 registered
 *   ⑤ 토스 송장 등록: toss_invoice_status='pending' & 송장·택배사 有
 *      → PUT /orders/products/delivery {orderProductId, deliveryCompany(한글명), trackingNumber}
 *      → 성공 registered(주문상태 자동 DELIVERING), 실패 failed + toss_invoice_error
 *   ⑥ 매입처 품절·재입고 → 토스 재고(lib/toss-stock-mirror.mjs, 쿠팡 재고 싱크가 남긴 상태를 옮김) (2026-12-02)
 *   ⑦ runs update
 *
 * 실행: node scripts/local-cron-toss-orders-sync.mjs [--dry]   --dry: 주문 수집과 매입처 조회만, 발주확인·추적 기록·송장 등록은 안 함(갱신값 출력)
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { tossOrders, tossSetOrderStatus, tossSetDelivery } from './lib/toss-api.mjs'
import { runTossStockMirror } from './lib/toss-stock-mirror.mjs'
import { logExecution } from './lib/execution-log.mjs'
import { runTossTracking, registerTossInvoices } from './lib/toss-order-tracking.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const env = Object.fromEntries(
  readFileSync(path.join(__dirname, '..', '.env.local'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => {
      const i = l.indexOf('=')
      let v = l.slice(i + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
      return [l.slice(0, i).trim(), v]
    }),
)
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)
const DRY = process.argv.includes('--dry')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()

// ─── runs ───
let runId = null
try {
  const { data } = await sb.from('jimscanner_toss_orders_sync_runs').insert({ status: 'running', triggered_by: DRY ? 'manual-dry' : 'local-cron' }).select('id').single()
  runId = data?.id
} catch { /* 테이블 없으면 스킵 */ }
let totalFetched = 0, inserted = 0, acked = 0, tracked = 0, invoiceOk = 0, invoiceErr = 0, errors = 0
async function finish(status, errorMessage = null) {
  if (runId) {
    await sb.from('jimscanner_toss_orders_sync_runs').update({
      finished_at: new Date().toISOString(), status,
      total_fetched: totalFetched, inserted_count: inserted, acked_count: acked,
      tracked_count: tracked, invoice_ok: invoiceOk, invoice_err: invoiceErr,
      error_count: errors, duration_ms: Date.now() - t0, error_message: errorMessage,
    }).eq('id', runId).then(() => {}, () => {})
  }
  console.log(`[toss-orders-sync] ${status} fetched=${totalFetched} upserted=${inserted} acked=${acked} tracked=${tracked} invoice_ok=${invoiceOk} invoice_err=${invoiceErr} errors=${errors} (${((Date.now() - t0) / 1000).toFixed(1)}s)${errorMessage ? ' | ' + errorMessage.slice(0, 160) : ''}`)
  process.exit(0) // 작업 스케줄러 Result=0 유지 — 상태는 runs 테이블이 진실
}

// ─── ② 주문 수집 (31일 창 — 쿠팡과 동일: PC 꺼진 구간 자가복구) ───
const fmt = (d) => d.toISOString().slice(0, 10)
const now = new Date()
const startDate = fmt(new Date(now.getTime() - 31 * 24 * 3600 * 1000))
const endDate = fmt(now)
const rows = []
let cursor = null
try {
  for (let page = 0; page < 200; page++) {
    const r = await tossOrders({ startDate, endDate, limit: 50, nextCursor: cursor ?? undefined })
    if (!r.ok) throw new Error(`주문 조회 실패 ${r.error?.errorCode}: ${r.error?.reason}`)
    const items = r.data?.results ?? r.data?.items ?? []
    rows.push(...items)
    cursor = r.data?.nextCursor ?? null
    if (!cursor || !items.length) break
    await sleep(150)
  }
} catch (e) {
  await finish('error', String(e.message || e))
}
totalFetched = rows.length

for (const o of rows) {
  const row = {
    order_product_id: o.orderProductId,
    order_id: o.orderId ?? null,
    toss_product_id: o.productId ?? null,
    stock_id: o.stockId ?? null,
    product_name: o.productName ?? null,
    option_name: o.optionName ?? null,
    quantity: o.quantity ?? 1,
    price: o.price ?? null,
    total_discount_price: o.totalDiscountPrice ?? null,
    product_management_code: o.productManagementCode ?? null,
    item_management_code: o.productItemManagementCode ?? null,
    order_status: o.orderProductStatus ?? null,
    shipping_deadline_at: o.shippingDeadlineAt ?? null,
    receiver_name: o.receiverName ?? null,
    receiver_phone: o.receiverPhone ?? null,
    receiver_address: o.address ?? null,
    receiver_address_detail: o.detailAddress ?? null,
    receiver_zip_code: o.zipCode ?? null,
    shipping_note: o.shippingNote ?? null,
    ordered_at: o.orderedAt ?? null,
    raw_payload: o,
    last_synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  const { error } = await sb.from('jimscanner_toss_orders').upsert(row, { onConflict: 'order_product_id' })
  if (error) { errors++; console.error(`  upsert 실패 ${o.orderProductId}: ${error.message}`) } else inserted++
}

// ─── ③ 발주확인: PAID → PREPARING_PRODUCT ───
if (!DRY) {
  const paid = rows.filter((o) => o.orderProductStatus === 'PAID').map((o) => o.orderProductId)
  for (let i = 0; i < paid.length; i += 100) {
    const batch = paid.slice(i, i + 100)
    const r = await tossSetOrderStatus({ orderProductIds: batch, status: 'PREPARING_PRODUCT' })
    if (!r.ok) { errors++; console.error(`  발주확인 실패: ${JSON.stringify(r.error).slice(0, 200)}`); continue }
    const failedIds = new Set((r.data?.failedReasons ?? []).map((f) => f.orderProductId))
    const okIds = batch.filter((id) => !failedIds.has(id))
    acked += okIds.length
    if (failedIds.size) console.error(`  발주확인 부분실패 ${failedIds.size}건: ${JSON.stringify(r.data?.failedReasons).slice(0, 200)}`)
    if (okIds.length) {
      await sb.from('jimscanner_toss_orders')
        .update({ order_status: 'PREPARING_PRODUCT', acknowledged_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .in('order_product_id', okIds)
    }
  }
}

// ─── ④ 매입처 송장 추적 → ⑤ 토스 송장 등록 (lib/toss-order-tracking.mjs) ───
const problems = []
try {
  const r = await runTossTracking(sb, env, { dry: DRY, deadlineAt: t0 + 10 * 60_000 }) // 작업 제한 30분 안에서 ⑤·⑥ 시간을 남긴다
  tracked = r.tracked; errors += r.errors; problems.push(...r.problems)
} catch (e) { errors++; problems.push(e.message); console.error(`  송장 추적 실패: ${e.message}`) }
if (!DRY) {
  try {
    const r = await registerTossInvoices(sb, tossSetDelivery)
    invoiceOk = r.ok; invoiceErr = r.failed; errors += r.errors
  } catch (e) { errors++; problems.push(e.message); console.error(`  송장 등록 실패: ${e.message}`) }
}

// ─── ⑥ 매입처 품절·재입고 → 토스 재고 (2026-12-02 사장님 "매입처 품절건은 토스도 판매중지") — 실패해도 주문 동기화 결과는 그대로 기록 ───
{
  const t1 = Date.now(), task = '매입처 품절 → 토스 판매중지'
  try {
    const r = await runTossStockMirror(sb, { dry: DRY })
    const summary = `판매중지 ${r.stopped} · 재개 ${r.resumed} · 재개 보류 ${r.held.length} · 실패 ${r.fails.length}`
    errors += r.fails.length
    console.log(`[toss-orders-sync] 토스 재고 맞춤: ${summary}`)
    if (!DRY) await logExecution(sb, { kind: 'cron', source: 'toss-stock-mirror', task, status: r.fails.length ? 'fail' : r.held.length ? 'blocked' : 'ok', summary, durationMs: Date.now() - t1, output: { held: r.held.slice(0, 30), fails: r.fails.slice(0, 30) } })
  } catch (e) {
    errors++
    console.error(`  토스 재고 맞춤 실패: ${e.message}`)
    if (!DRY) await logExecution(sb, { kind: 'cron', source: 'toss-stock-mirror', task, status: 'fail', error: e.message, durationMs: Date.now() - t1 })
  }
}

// 매입처 접속·조회 실패는 error 로 남겨 감시(에이전트 틱)에 보이게 한다 — 쿠팡 크론과 같은 기준
await finish(problems.length ? 'error' : 'success', problems.length ? problems.join(' | ') : errors > 0 ? `${errors}건 부분 오류` : null)
