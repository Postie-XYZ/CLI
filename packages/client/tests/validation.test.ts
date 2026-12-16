import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  parseApiError,
  parseShareRecipients,
  validateDispatchName,
  validRecipientLists,
} from '../src/validation.ts'

test('parseApiError validates standard Postie /v1 error envelopes', () => {
  const valid = parseApiError({
    error: { code: 'rate_limited', message: 'Slow down', docsUrl: 'https://api.example.test/v1/docs/errors' },
    requestId: 'req_123',
  })
  assert.equal(valid?.error.code, 'rate_limited')
  assert.equal(valid?.requestId, 'req_123')

  assert.equal(parseApiError({ error: { code: 'unknown_code', message: 'x', docsUrl: 'y' }, requestId: 'r' }), null)
  assert.equal(parseApiError({ error: { code: 'not_found', message: 'x' } }), null)
  assert.equal(parseApiError(null), null)
})

test('validateDispatchName rejects reserved names, slashes, control chars, and long names', () => {
  assert.deepEqual(validateDispatchName('  Report.pdf  '), { ok: true, name: 'Report.pdf', nameLower: 'report.pdf' })
  assert.equal(validateDispatchName('   ').ok, false)
  assert.equal(validateDispatchName('.').ok, false)
  assert.equal(validateDispatchName('..').ok, false)
  assert.equal(validateDispatchName('a/b').ok, false)
  assert.equal(validateDispatchName('a\\b').ok, false)
  assert.equal(validateDispatchName('bad\x00name').ok, false)
  assert.equal(validateDispatchName('x'.repeat(256)).ok, false)
})

test('parseShareRecipients normalizes, deduplicates, and flags invalid addresses', () => {
  assert.deepEqual(parseShareRecipients('Alice@Example.com, bob@example.org; alice@example.com, not-an-email'), {
    emails: ['alice@example.com', 'bob@example.org'],
    invalid: ['not-an-email'],
  })
})

test('validRecipientLists enforces count, line-break, and format bounds', () => {
  assert.equal(validRecipientLists('a@example.com, b@example.org', 'c@example.net'), true)
  assert.equal(validRecipientLists(''), false)
  assert.equal(validRecipientLists('a@example.com\r\nb@example.com'), false)
  assert.equal(validRecipientLists(Array.from({ length: 11 }, (_, i) => `u${i}@example.com`).join(',')), false)
})
