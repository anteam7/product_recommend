import { test } from 'node:test'
import assert from 'node:assert/strict'
import { supplierState, tossStockPlan, listTossProducts } from './toss-stock-mirror.mjs'

const prod = (id, code, quantity, salePrice = 10000) => ({ productId: id, productItems: [{ itemId: id * 10, quantity, salePrice, status: { code } }] })
const row = (id, source = 'ggsan') => ({ toss_product_id: id, coupang_seller_product_id: 1000 + id, source, name: `상품${id}` })
const cp = (id, o) => ({ seller_product_id: 1000 + id, status: 'APPROVED', auto_paused: false, stock_status: 'in_stock', msp_price_krw: 9000, ...o })
const ids = (l) => l.map((e) => e.productId)
const PAUSED = { status: 'STOPPED', auto_paused: true, stock_status: 'sold_out' }

test('매입처 품절로 자동중지된 것만 품절 — 사람이 내린 것·삭제·반려는 옛 stock_status 라 무시', () => {
  assert.equal(supplierState(cp(1, PAUSED)), 'sold_out')
  assert.equal(supplierState(cp(1, { ...PAUSED, stock_status: 'unknown' })), 'sold_out')
  for (const status of ['STOPPED', 'DELETED', 'REJECTED', 'PENDING_APPROVAL']) assert.equal(supplierState(cp(1, { status, stock_status: 'sold_out' })), null)
  assert.equal(supplierState(cp(1, { stock_status: 'unknown' })), null)
  assert.equal(supplierState(undefined), null)
})

test('품절 → 판매중 아이템만 중지, 이미 품절·반려면 다시 부르지 않는다', () => {
  const p = tossStockPlan([prod(1, 'SELLING', 99), prod(2, 'SOLD_OUT', 0), prod(3, 'REJECTED', 99)], [row(1), row(2), row(3)], [cp(1, PAUSED), cp(2, PAUSED), cp(3, PAUSED)])
  assert.deepEqual(ids(p.stop), [1])
  assert.equal(p.resume.length, 0)
})

test('재입고 → 품절 아이템만 재개, 토스가가 하한 밑이거나 하한을 모르면 보류', () => {
  const products = [prod(1, 'SOLD_OUT', 0), prod(2, 'SOLD_OUT', 0, 8000), prod(3, 'WAITING_FOR_SALE', 0), prod(4, 'SELLING', 99), prod(5, 'SOLD_OUT', 0)]
  const p = tossStockPlan(products, [1, 2, 3, 4, 5].map((i) => row(i)), [cp(1), cp(2), cp(3), cp(4), cp(5, { msp_price_krw: null })])
  assert.deepEqual(ids(p.resume), [1])
  assert.deepEqual(ids(p.held), [2, 5])
  assert.equal(p.stop.length, 0)
})

test('캠핑문(옵션 단위 싱크)과 DB 에 없는 토스 상품은 건드리지 않는다', () => {
  const p = tossStockPlan([prod(1, 'SELLING', 99), prod(2, 'SELLING', 99)], [row(1, 'campingmoon')], [cp(1, PAUSED)])
  assert.equal(p.stop.length, 0)
})

test('목록: 커서로 끝까지 읽고, 잘리거나 커서가 멈추면 throw', async () => {
  const first = { productCount: 3, items: [{ productId: 3 }, { productId: 2 }], hasNext: true, nextCursor: 2 }
  const last = { productCount: 3, items: [{ productId: 1 }], hasNext: false }
  const all = await listTossProducts(async (m, u, { query }) => ({ ok: true, data: query.nextCursor === 2 ? last : first }))
  assert.equal(all.length, 3)
  await assert.rejects(listTossProducts(async () => ({ ok: true, data: first })), /진행되지 않음/)
  await assert.rejects(listTossProducts(async () => ({ ok: true, data: { productCount: 9, items: [{ productId: 1 }], hasNext: false } })), /잘림/)
})
