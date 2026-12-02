#!/usr/bin/env node
/**
 * 매입처 품절·재입고 → 토스 재고 맞춤 수동 실행 (규칙: lib/toss-stock-mirror.mjs).
 *   node scripts/toss-stock-mirror.mjs [--dry]
 * 매시 자동 실행은 local-cron-toss-orders-sync.mjs ⑥.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import { runTossStockMirror } from './lib/toss-stock-mirror.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = Object.fromEntries(readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => { const i = l.indexOf('='); let v = l.slice(i + 1).trim(); if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1); return [l.slice(0, i).trim(), v] }))
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

const r = await runTossStockMirror(sb, { dry: process.argv.includes('--dry') })
console.log(`판매중지 ${r.stopped} · 재개 ${r.resumed} · 재개 보류 ${r.held.length} · 실패 ${r.fails.length}`)
process.exit(r.fails.length ? 1 : 0)
