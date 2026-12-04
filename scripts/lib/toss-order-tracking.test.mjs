import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tossCarrierName, tossOrderSource, tossTrackUpdate, tossShippedElsewhere, planTossTracking, clearsAttention, runTossTracking, registerTossInvoices } from './toss-order-tracking.mjs'
import { TRACKERS } from './supplier-trackers.mjs'

const NOW = '2026-12-04T00:17:00.000Z'
const bio77 = { source: 'bio77', label: '77bio' }
const ggsan = { source: 'ggsan', label: '건강산', depositSync: true }
const row = (o) => ({ id: 'a', ggsan_order_no: '2601010000000001', purchase_status: 'ORDERED', purchase_ordered_at: '2026-12-03T20:00:00Z', toss_invoice_status: 'none', ggsan_invoice_number: null, purchase_total_cost: 9500, needs_attention: false, attention_reason: null, ...o })
const shipped = (o) => ({ found: true, status: '배송중', cancelLike: false, invoiceRaw: '600000000040', carrier: 'CJ택배', ...o })

test('택배사 이름: 매입처 표기 → 토스 공식 이름, 모르는 택배사는 추측하지 않고 null', () => {
  assert.equal(tossCarrierName('CJ택배'), 'CJ대한통운')
  assert.equal(tossCarrierName('CJ 대한통운'), 'CJ대한통운')
  assert.equal(tossCarrierName('한진'), '한진택배')
  assert.equal(tossCarrierName('롯데택배'), '롯데택배')
  assert.equal(tossCarrierName('로젠'), '로젠택배')
  assert.equal(tossCarrierName('처음보는택배'), null)
  assert.equal(tossCarrierName(null), null)
})

test('매입처 판별: 주문별 변경 > 관리코드 > 토스 리스팅, 모르면 null(건강산으로 간주하지 않는다)', () => {
  const ls = new Map([['77', 'wellroot']])
  assert.equal(tossOrderSource({ item_management_code: 'bio77:1000000147' }, ls), 'bio77')
  assert.equal(tossOrderSource({ item_management_code: 'campingmoon:12:P000:1' }, ls), 'campingmoon')
  assert.equal(tossOrderSource({ item_management_code: 'bio77:1', supplier_source: 'ggsan', supplier_goods_no: '9' }, ls), 'ggsan')
  assert.equal(tossOrderSource({ item_management_code: 'bio77:1', supplier_source: 'ggsan', supplier_goods_no: null }, ls), 'bio77')
  assert.equal(tossOrderSource({ item_management_code: null, toss_product_id: 77 }, ls), 'wellroot')
  assert.equal(tossOrderSource({ item_management_code: null, toss_product_id: 1 }, ls), null)
})

test('송장 발견 → 매입처발송 + 토스 등록 대기(토스 택배사 이름으로 저장)', () => {
  const u = tossTrackUpdate(bio77, row(), shipped({ invoiceRaw: '6000-0000-0040' }), NOW)
  assert.equal(u.purchase_status, 'SHIPPED')
  assert.equal(u.ggsan_invoice_number, '600000000040')
  assert.equal(u.ggsan_carrier_name, 'CJ대한통운')
  assert.equal(u.ggsan_shipped_at, NOW)
  assert.equal(u.toss_invoice_status, 'pending')
  assert.equal(u.needs_attention, undefined)
})

test('같은 송장을 다시 봐도 발송 시각은 처음 값 유지, 등록 실패분은 다시 대기로', () => {
  const u = tossTrackUpdate(bio77, row({ purchase_status: 'SHIPPED', ggsan_invoice_number: '600000000040', toss_invoice_status: 'failed' }), shipped(), NOW)
  assert.equal('ggsan_shipped_at' in u, false)
  assert.equal(u.toss_invoice_status, 'pending')
})

test('택배사를 모르면 토스에 등록하지 않고 확인 필요', () => {
  for (const carrier of [null, '처음보는택배']) {
    const u = tossTrackUpdate(bio77, row(), shipped({ carrier }), NOW)
    assert.equal('toss_invoice_status' in u, false)
    assert.equal(u.ggsan_carrier_name, null)
    assert.equal(u.needs_attention, true)
    assert.match(u.attention_reason, /택배사/)
  }
})

test('주문을 못 찾으면 조용히 넘어가지 않고 확인 필요 — 나중에 찾으면 그 표시만 저절로 풀린다', () => {
  const miss = tossTrackUpdate(bio77, row(), { found: false }, NOW)
  assert.equal(miss.needs_attention, true)
  assert.match(miss.attention_reason, /77bio.*2601010000000001/)
  assert.equal('toss_invoice_status' in miss, false)
  const back = tossTrackUpdate(bio77, row({ needs_attention: true, attention_reason: miss.attention_reason }), { found: true, status: '상품준비중', invoiceRaw: null, carrier: null }, NOW)
  assert.equal(back.needs_attention, false)
  assert.equal(back.attention_reason, null)
  const human = tossTrackUpdate(bio77, row({ needs_attention: true, attention_reason: '고객 문의' }), { found: true, status: '상품준비중' }, NOW)
  assert.equal('needs_attention' in human, false)
})

test('취소·반품은 확인 필요만, 송장이 있어도 등록 대기로 보내지 않는다', () => {
  const u = tossTrackUpdate(ggsan, row(), shipped({ status: '반품', cancelLike: true }), NOW)
  assert.equal(u.needs_attention, true)
  assert.equal('toss_invoice_status' in u, false)
  assert.equal('purchase_status' in u, false)
})

test('입금대기: 입금확인 매입처는 발주완료로, 24시간 넘게 미입금이면 확인 필요, 송장이 나왔으면 매입처발송', () => {
  const wait = row({ purchase_status: 'AWAITING_DEPOSIT' })
  assert.equal(tossTrackUpdate(ggsan, wait, { found: true, status: '상품준비중' }, NOW).purchase_status, 'ORDERED')
  assert.equal('purchase_status' in tossTrackUpdate(bio77, wait, { found: true, status: '상품준비중' }, NOW), false)
  assert.equal('needs_attention' in tossTrackUpdate(ggsan, wait, { found: true, status: '입금대기' }, NOW), false)
  assert.match(tossTrackUpdate(ggsan, { ...wait, purchase_ordered_at: '2026-12-02T00:00:00Z' }, { found: true, status: '입금대기' }, NOW).attention_reason, /입금/)
  assert.equal(tossTrackUpdate(bio77, wait, shipped(), NOW).purchase_status, 'SHIPPED')
})

test('실결제액: 매입합계가 비었을 때만 채운다', () => {
  assert.equal('purchase_total_cost' in tossTrackUpdate(ggsan, row(), { found: true, status: '상품준비중', actualPaid: 8000 }, NOW), false)
  assert.equal(tossTrackUpdate(ggsan, row({ purchase_total_cost: null }), { found: true, status: '상품준비중', actualPaid: 8000 }, NOW).purchase_total_cost, 8000)
})

test('토스에 이미 송장이 있으면(파트너센터 수동 등록) 다시 등록하지 않고 등록됨으로 맞춘다', () => {
  assert.equal(tossShippedElsewhere(row(), NOW), null)
  const u = tossShippedElsewhere(row({ toss_tracking: '600000000020', toss_carrier: 'CJ대한통운', toss_dispatched: '2026-11-23T15:00:17' }), NOW)
  assert.equal(u.toss_invoice_status, 'registered')
  assert.equal(u.toss_invoice_registered_at, '2026-11-23T15:00:17+09:00')
  assert.equal(u.purchase_status, 'RECEIVED')
  assert.equal(u.ggsan_invoice_number, '600000000020')
})

test('대상 나누기: 매입처별로 묶고, 이미 발송된 것·등록표 밖 매입처는 따로', () => {
  const rows = [
    row({ id: '1', item_management_code: 'bio77:1' }), row({ id: '2', item_management_code: 'domeatoz:1' }),
    row({ id: '3', item_management_code: 'domeggook:1' }), row({ id: '4', item_management_code: null, toss_product_id: 5 }),
    row({ id: '5', item_management_code: 'ggsan:1', toss_tracking: '123456789' }),
  ]
  const p = planTossTracking(rows, new Map(), TRACKERS)
  assert.deepEqual([...p.bySource].map(([s, l]) => [s, l.map((r) => r.id)]), [['bio77', ['1']], ['domeatoz', ['2']]])
  assert.deepEqual(p.unsupported.map((u) => [u.row.id, u.source]), [['3', 'domeggook'], ['4', null]])
  assert.deepEqual(p.elsewhere.map((r) => r.id), ['5'])
})

test('토스에서 판매하는 매입처가 모두 등록표에 있다', () => {
  const have = new Set(TRACKERS.map((t) => t.source))
  for (const s of ['ggsan', 'cmtstory', 'upickb2b', 'bio77', 'wellroot', 'kwholesale', 'campingmoon', 'domeatoz']) assert.ok(have.has(s), s)
})

test('송장 등록에 성공하면 자동으로 붙인 표시만 푼다', () => {
  assert.equal(clearsAttention({ needs_attention: true, attention_reason: '토스 송장등록 실패' }), true)
  assert.equal(clearsAttention({ needs_attention: true, attention_reason: '[추적] 77bio 주문 못 찾음' }), true)
  assert.equal(clearsAttention({ needs_attention: true, attention_reason: '고객 문의' }), false)
  assert.equal(clearsAttention({ needs_attention: false, attention_reason: null }), false)
})

// ─── 실행부 — 가짜 DB·매입처로 ───
function fakeDb(rows) {
  const writes = []
  const query = (data) => new Proxy({}, { get: (_, k) => (k === 'then' ? (res) => res({ data, error: null }) : () => query(data)) })
  return { writes, from: (table) => ({ select: () => query(table === 'jimscanner_toss_orders' ? rows : []), update: (u) => ({ eq: async (_, id) => { writes.push([id, u]); return { error: null } } }) }) }
}
const quiet = { log: () => {}, stepMs: 0 }
const tracker = (source, orders, fail) => ({ source, label: source, with: async (_, fn) => { if (fail) throw new Error(fail); await fn(async (no) => { if (orders[no] instanceof Error) throw orders[no]; return orders[no] ?? { found: false } }) } })

test('매입처마다 자기 사이트에서 조회하고, 한 곳 접속 실패는 다른 곳을 막지 않으며 보고된다', async () => {
  const db = fakeDb([
    row({ id: '1', item_management_code: 'ggsan:1', ggsan_order_no: '111' }),
    row({ id: '2', item_management_code: 'bio77:1', ggsan_order_no: '222' }),
    row({ id: '3', item_management_code: 'upickb2b:1', ggsan_order_no: '333' }),
    row({ id: '4', item_management_code: 'upickb2b:1', ggsan_order_no: '444' }),
  ])
  const r = await runTossTracking(db, {}, { ...quiet, trackers: [tracker('ggsan', {}, 'ggsan login failed'), tracker('bio77', { 222: shipped() }), tracker('upickb2b', { 333: new Error('timeout'), 444: shipped({ carrier: '롯데택배' }) })] })
  assert.equal(r.tracked, 2)
  assert.equal(r.errors, 2)
  assert.deepEqual(r.problems, ['ggsan: ggsan login failed'])
  assert.deepEqual(db.writes.map(([id, u]) => [id, u.toss_invoice_status, u.ggsan_carrier_name]), [['2', 'pending', 'CJ대한통운'], ['4', 'pending', '롯데택배']])
})

test('주문 못 찾음은 오류로 세고, 주문번호가 24시간 넘게 비면 확인 필요', async () => {
  const old = '2026-01-01T00:00:00Z'
  const db = fakeDb([
    row({ id: '1', item_management_code: 'bio77:1', ggsan_order_no: '999' }),
    row({ id: '2', item_management_code: 'bio77:1', ggsan_order_no: null, purchase_ordered_at: old }),
    row({ id: '3', item_management_code: 'bio77:1', ggsan_order_no: null, purchase_ordered_at: new Date().toISOString() }),
  ])
  const r = await runTossTracking(db, {}, { ...quiet, trackers: [tracker('bio77', {})] })
  assert.equal(r.errors, 1)
  assert.deepEqual(db.writes.map(([id, u]) => [id, u.needs_attention]), [['2', true], ['1', true]])
})

test('dry 는 아무것도 기록하지 않는다', async () => {
  const db = fakeDb([row({ id: '1', item_management_code: 'bio77:1', ggsan_order_no: '222' }), row({ id: '2', item_management_code: 'x:1' })])
  const r = await runTossTracking(db, {}, { ...quiet, dry: true, trackers: [tracker('bio77', { 222: shipped() })] })
  assert.equal(r.tracked, 1)
  assert.equal(db.writes.length, 0)
})

test('토스 등록: 성공은 registered + 자동 표시 해제, 실패는 failed + 확인 필요', async () => {
  const db = fakeDb([
    { id: '1', order_product_id: 11, ggsan_invoice_number: '6000-0000-0040', ggsan_carrier_name: 'CJ대한통운', needs_attention: true, attention_reason: '토스 송장등록 실패' },
    { id: '2', order_product_id: 22, ggsan_invoice_number: '600000000041', ggsan_carrier_name: '한진택배', needs_attention: false, attention_reason: null },
  ])
  const calls = []
  const r = await registerTossInvoices(db, async (...a) => { calls.push(a); return a[0] === 11 ? { ok: true } : { ok: false, error: { reason: '클레임 진행중' } } }, quiet)
  assert.deepEqual(calls, [[11, 'CJ대한통운', '600000000040'], [22, '한진택배', '600000000041']])
  assert.deepEqual([r.ok, r.failed, r.errors], [1, 1, 0])
  assert.equal(db.writes[0][1].toss_invoice_status, 'registered')
  assert.equal(db.writes[0][1].purchase_status, 'RECEIVED') // 화면 '발송완료'
  assert.equal('purchase_status' in db.writes[1][1], false) // 실패하면 매입처발송에 남아 다음 회차에 다시 시도
  assert.equal(db.writes[0][1].needs_attention, false)
  assert.equal(db.writes[1][1].toss_invoice_status, 'failed')
  assert.equal(db.writes[1][1].needs_attention, true)
})
