/**
 * 토스 주문의 매입처 추적·송장 등록 (2026-12-04) — 판정은 순수 함수, 실행은 runTossTracking · registerTossInvoices
 *
 * 매입처 주문상세를 읽는 일은 공용 등록표(supplier-trackers.mjs)가 하고, 여기서는 읽은 결과를 토스 주문 행 갱신값으로 바꾼다.
 * 규칙은 쿠팡 크론(local-cron-ggsan-sync.mjs trackRow)과 같고, 다른 점만:
 *  - 입금대기(AWAITING_DEPOSIT)도 모든 매입처를 추적한다 — 송장이 나왔다면 입금된 것이므로 [입금완료]를 안 눌렀어도 등록한다.
 *  - 주문을 못 찾으면 확인 필요로 올린다(쿠팡은 로그만). 2026-12 에 67회 헛조회가 "추적함 · 오류 0"으로 묻혔다.
 *  - 자동으로 붙인 표시는 '[추적]' 으로 시작하고, 원인이 풀리면 다음 회차에 스스로 푼다. 사람이 쓴 사유는 건드리지 않는다.
 */
import { carrierToCode } from './coupang-carrier-map.mjs'
import { normalizeInvoiceNo } from './coupang-invoice.mjs'
import { TRACKERS, PAID_LIKE, PAID_WAIT_HOURS } from './supplier-trackers.mjs'

// 토스 deliveryCompany 는 한글 공식명(GET /delivery-companies 2026-12-04 실측). 매입처 표기 → 쿠팡 코드표 → 토스 이름. 없으면 null(추측 금지 — 가송장 페널티)
const TOSS_CARRIER_BY_CODE = { CJGLS: 'CJ대한통운', HANJIN: '한진택배', HYUNDAI: '롯데택배', EPOST: '우체국택배', KGB: '로젠택배', KDEXP: '경동택배', DAESIN: '대신택배' }
export const tossCarrierName = (name) => TOSS_CARRIER_BY_CODE[carrierToCode(name)] ?? null

const AUTO = '[추적]'
export const INVOICE_FAIL_REASON = '토스 송장등록 실패'
const isAuto = (row) => !!row.needs_attention && String(row.attention_reason ?? '').startsWith(AUTO)
/** 송장 등록에 성공했을 때 풀어도 되는 표시인가 */
export const clearsAttention = (row) => isAuto(row) || (!!row.needs_attention && row.attention_reason === INVOICE_FAIL_REASON)

/** 매입처 = order-server.mjs resolveTossOrder 와 같은 규칙: 주문별 변경 > 관리코드("{source}:…") > 토스 리스팅. 모르면 null */
export function tossOrderSource(row, listingSource) {
  if (row.supplier_source && row.supplier_goods_no) return row.supplier_source
  return /^([a-z0-9]+):/i.exec(row.item_management_code ?? '')?.[1] ?? listingSource.get(String(row.toss_product_id)) ?? null
}

/** 토스에 이미 송장이 있으면(파트너센터에서 직접 등록) 갱신값, 아니면 null */
export function tossShippedElsewhere(row, now) {
  if (!row.toss_tracking) return null
  return {
    purchase_status: 'RECEIVED', toss_invoice_status: 'registered', toss_invoice_error: null,
    toss_invoice_registered_at: row.toss_dispatched ? `${row.toss_dispatched}+09:00` : now, // 토스 시각은 KST, 시간대 표기 없음
    ggsan_invoice_number: row.ggsan_invoice_number ?? row.toss_tracking, ggsan_carrier_name: row.ggsan_carrier_name ?? row.toss_carrier ?? null,
    ...(clearsAttention(row) ? { needs_attention: false, attention_reason: null } : {}), updated_at: now,
  }
}

/** 추적 대상 나누기 — bySource: 매입처별 행, unsupported: 등록표 밖·매입처 미상, elsewhere: 토스에 이미 송장이 있는 행 */
export function planTossTracking(rows, listingSource, trackers) {
  const known = new Set(trackers.map((t) => t.source))
  const bySource = new Map(), unsupported = [], elsewhere = []
  for (const row of rows) {
    if (row.toss_tracking) { elsewhere.push(row); continue }
    const source = tossOrderSource(row, listingSource)
    if (!known.has(source)) { unsupported.push({ row, source }); continue }
    if (!bySource.has(source)) bySource.set(source, [])
    bySource.get(source).push(row)
  }
  return { bySource, unsupported, elsewhere }
}

/** 자동 확인 필요 표시 갱신값 */
export const flagUpdate = (reason) => ({ needs_attention: true, attention_reason: `${AUTO} ${reason}` })

/**
 * @param t 등록표 항목({label, depositSync})  @param row jimscanner_toss_orders 행  @param p 어댑터가 읽은 주문상세
 * @returns 행 갱신값. toss_invoice_status='pending' 이 들어 있으면 이번 회차에 토스로 송장을 등록한다
 */
export function tossTrackUpdate(t, row, p, now) {
  const base = { ggsan_last_checked_at: now, updated_at: now }
  if (!p.found) return { ...base, ...flagUpdate(`${t.label}에서 주문번호 ${row.ggsan_order_no} 을(를) 찾지 못함 — 주문번호·매입처 확인`) }
  base.ggsan_order_status = p.status ?? null
  if (p.cancelLike) return { ...base, ...flagUpdate(`${t.label} ${p.status} — 확인 필요`) } // 자동취소 금지

  const u = { ...base }
  let reason = null
  if (t.depositSync && row.purchase_status === 'AWAITING_DEPOSIT' && PAID_LIKE.has(p.status)) u.purchase_status = 'ORDERED'
  if (p.status === '입금대기' || p.status === '입금전') {
    const at = row.purchase_ordered_at ? new Date(row.purchase_ordered_at).getTime() : NaN
    if (new Date(now).getTime() - at > PAID_WAIT_HOURS * 3600e3) reason = `${t.label} 입금 확인 안 됨(${PAID_WAIT_HOURS}시간 경과)`
  }
  if (p.actualPaid != null) {
    u.ggsan_actual_paid = p.actualPaid
    if (!(row.purchase_total_cost > 0)) u.purchase_total_cost = p.actualPaid
  }
  const invoiceNo = normalizeInvoiceNo(p.invoiceRaw)
  if (invoiceNo) {
    const carrier = tossCarrierName(p.carrier)
    u.purchase_status = 'SHIPPED'
    u.ggsan_invoice_number = invoiceNo
    u.ggsan_carrier_name = carrier
    if (row.ggsan_invoice_number !== invoiceNo) u.ggsan_shipped_at = now
    if (carrier) u.toss_invoice_status = 'pending'
    else reason = `택배사 확인 필요(${t.label} 표시: ${p.carrier ?? '없음'}, 송장 ${invoiceNo}) — 토스에 직접 등록`
  }
  if (reason) Object.assign(u, flagUpdate(reason))
  else if (isAuto(row)) Object.assign(u, { needs_attention: false, attention_reason: null })
  return u
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const nowIso = () => new Date().toISOString()
const TABLE = 'jimscanner_toss_orders'
// 토스에 이미 들어 있는 송장은 수집 단계가 저장한 원본(raw_payload)에서 읽는다
const COLS = 'id, order_product_id, toss_product_id, item_management_code, supplier_source, supplier_goods_no, ggsan_order_no, purchase_status, purchase_ordered_at, toss_invoice_status, ggsan_invoice_number, ggsan_carrier_name, purchase_total_cost, needs_attention, attention_reason, toss_tracking:raw_payload->>shippingTrackingNumber, toss_carrier:raw_payload->>deliveryCompanyCode, toss_dispatched:raw_payload->>dispatchedAt'

const makeWriter = (sb, dry, log) => async (row, update, tag) => {
  if (dry) { log(`  [dry] ${tag} ← ${JSON.stringify(update)}`); return }
  const { error } = await sb.from(TABLE).update(update).eq('id', row.id)
  if (error) throw new Error(`기록 실패: ${error.message}`)
}

/**
 * 크론 ④ — 아직 토스에 송장이 없는 주문을 매입처에서 조회해 기록한다(토스 등록은 registerTossInvoices).
 * 한 매입처의 접속 실패는 다른 매입처에 영향을 주지 않고 problems 로 돌려준다.
 * @returns {Promise<{tracked:number, errors:number, problems:string[]}>}
 */
export async function runTossTracking(sb, env, { trackers = TRACKERS, dry = false, log = console.log, deadlineAt = Infinity, stepMs = 300 } = {}) {
  const write = makeWriter(sb, dry, log)
  const out = { tracked: 0, errors: 0, problems: [] }
  const { data: rows, error } = await sb.from(TABLE).select(COLS)
    .in('toss_invoice_status', ['none', 'pending', 'failed'])
    .in('purchase_status', ['AWAITING_DEPOSIT', 'ORDERED', 'SHIPPED'])
    .order('ordered_at').limit(200)
  if (error) throw new Error(`추적 대상 조회: ${error.message}`)

  const listingSource = new Map()
  const noCode = rows.filter((r) => !r.item_management_code && r.toss_product_id).map((r) => r.toss_product_id)
  if (noCode.length) {
    const { data: ls, error: lsErr } = await sb.from('jimscanner_toss_listings').select('toss_product_id, source').in('toss_product_id', noCode)
    if (lsErr) throw new Error(`토스 리스팅 조회: ${lsErr.message}`)
    for (const l of ls) listingSource.set(String(l.toss_product_id), l.source)
  }
  const plan = planTossTracking(rows, listingSource, trackers)
  const safeWrite = async (row, update, tag) => { try { await write(row, update, tag) } catch (e) { out.errors++; log(`  ✗ ${tag} ${e.message}`) } }

  for (const row of plan.elsewhere) await safeWrite(row, tossShippedElsewhere(row, nowIso()), `토스에 이미 송장 있음 ${row.order_product_id}`)
  for (const { row, source } of plan.unsupported) await safeWrite(row, { ...flagUpdate(`자동추적을 지원하지 않는 매입처(${source ?? '미연결'}) — 송장을 토스에 직접 등록`), updated_at: nowIso() }, `매입처 미지원 ${row.order_product_id}`)

  for (const t of trackers) {
    const list = plan.bySource.get(t.source) ?? []
    // 주문번호가 없으면 조회할 수 없다 — 발주완료 후 24시간이 지나도 비어 있으면 확인 필요
    for (const row of list.filter((r) => !r.ggsan_order_no && r.purchase_status !== 'AWAITING_DEPOSIT')) {
      if (Date.now() - new Date(row.purchase_ordered_at ?? 0).getTime() > PAID_WAIT_HOURS * 3600e3) await safeWrite(row, { ...flagUpdate(`${t.label} 주문번호 미입력 — 입력해야 송장이 자동 등록됨`), updated_at: nowIso() }, `주문번호 없음 ${row.order_product_id}`)
    }
    const targets = list.filter((r) => r.ggsan_order_no)
    if (!targets.length) continue
    if (Date.now() > deadlineAt) { log(`  시간 초과 — ${t.label} ${targets.length}건은 다음 회차`); continue }
    try {
      await t.with(env, async (fetchOrder) => {
        for (const row of targets) {
          if (Date.now() > deadlineAt) { log(`  시간 초과 — 남은 ${t.label} 주문은 다음 회차`); break }
          const tag = `${t.source}#${row.ggsan_order_no}`
          try {
            const p = await fetchOrder(row.ggsan_order_no)
            const u = tossTrackUpdate(t, row, p, nowIso())
            await write(row, u, tag)
            out.tracked++
            if (!p.found) out.errors++
            log(`  ${tag} ${p.found ? p.status ?? '상태 미상' : '주문 못 찾음'}${u.toss_invoice_status === 'pending' ? ` · ${u.ggsan_carrier_name} ${u.ggsan_invoice_number}` : ''}${u.needs_attention ? ` · 확인 필요: ${u.attention_reason}` : ''}`)
          } catch (e) {
            if (/session expired|login failed/.test(String(e?.message))) throw e // 세션 문제는 그 매입처만 중단
            out.errors++
            log(`  ✗ ${tag} ${e.message}`)
          }
          await sleep(stepMs)
        }
      })
    } catch (e) {
      out.errors++
      out.problems.push(`${t.label}: ${e.message}`)
      log(`  ✗ ${t.label} 접속 실패 — ${targets.length}건 추적 건너뜀: ${e.message}`)
    }
  }
  return out
}

/** 크론 ⑤ — 송장이 확보된 주문을 토스에 등록하고 매입상태를 발송완료(RECEIVED)로 — 쿠팡(coupang-invoice.mjs)과 같다. setDelivery = toss-api tossSetDelivery(orderProductId, 택배사 한글명, 송장) */
export async function registerTossInvoices(sb, setDelivery, { log = console.log, stepMs = 200 } = {}) {
  const write = makeWriter(sb, false, log)
  const out = { ok: 0, failed: 0, errors: 0 }
  const { data, error } = await sb.from(TABLE).select('id, order_product_id, ggsan_invoice_number, ggsan_carrier_name, needs_attention, attention_reason')
    .eq('toss_invoice_status', 'pending')
    .not('ggsan_invoice_number', 'is', null)
    .not('ggsan_carrier_name', 'is', null)
    .limit(50)
  if (error) throw new Error(`송장 등록 대상 조회: ${error.message}`)
  for (const row of data) {
    const r = await setDelivery(row.order_product_id, row.ggsan_carrier_name, normalizeInvoiceNo(row.ggsan_invoice_number))
    const now = nowIso()
    if (r.ok) { out.ok++; log(`  토스 송장등록 ${row.order_product_id} ${row.ggsan_carrier_name} ${row.ggsan_invoice_number}`) }
    else { out.failed++; log(`  ✗ 토스 송장등록 실패 ${row.order_product_id}: ${JSON.stringify(r.error).slice(0, 200)}`) }
    try {
      await write(row, r.ok
        ? { purchase_status: 'RECEIVED', toss_invoice_status: 'registered', toss_invoice_registered_at: now, order_status: 'DELIVERING', toss_invoice_error: null, ...(clearsAttention(row) ? { needs_attention: false, attention_reason: null } : {}), updated_at: now }
        // 진행 중 클레임이면 실패함(스펙) → 확인 필요. 원인이 풀리면 ④ 가 다음 회차에 다시 대기로 돌린다
        : { toss_invoice_status: 'failed', toss_invoice_error: JSON.stringify(r.error).slice(0, 500), needs_attention: true, attention_reason: INVOICE_FAIL_REASON, updated_at: now }, `송장등록 ${row.order_product_id}`)
    } catch (e) { out.errors++; log(`  ✗ 송장등록 ${e.message}`) } // 토스엔 들어갔으므로 다음 회차에 '이미 송장 있음'으로 맞춰진다
    await sleep(stepMs)
  }
  return out
}
