import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBio77Status } from './bio77-tracking.mjs'

test('배송중: 상태어 + 괄호 안 택배사', () => {
  assert.deepEqual(parseBio77Status(' 배송중 (CJ택배) ', 'd1'), { status: '배송중', carrier: 'CJ택배' })
})

test('배송완료: 상태어가 사라지고 택배사만 남는다(실측 2026-12-04) → 택배사를 상태로 읽지 않는다', () => {
  assert.deepEqual(parseBio77Status('CJ택배', 'd2'), { status: '배송완료', carrier: 'CJ택배' })
  assert.deepEqual(parseBio77Status('한진택배', 'd2'), { status: '배송완료', carrier: '한진택배' })
  assert.deepEqual(parseBio77Status('CJ택배', 'x9'), { status: null, carrier: 'CJ택배' }) // 모르는 코드는 상태를 지어내지 않음
})

test('미발송·취소: 상태어만', () => {
  assert.deepEqual(parseBio77Status('상품준비중', 'g1'), { status: '상품준비중', carrier: null })
  assert.deepEqual(parseBio77Status('취소완료', 'c1'), { status: '취소완료', carrier: null })
  assert.deepEqual(parseBio77Status('', null), { status: null, carrier: null })
})
