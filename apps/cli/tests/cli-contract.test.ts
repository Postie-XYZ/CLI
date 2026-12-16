import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { API_OPERATIONS } from '@postie-internal/client/contract'
import { ALL_COMMANDS, OPERATION_COMMANDS } from '../src/commands.ts'
import { MULTI_OPERATION_COMMANDS } from '../src/dispatch.ts'

test('every non-session /v1 API operation has a registered CLI command', () => {
  const expectedIds = API_OPERATIONS
    .map((op) => op.operationId)
    .filter((id) => id !== 'signOut')
    .sort()

  const cliIds = Object.keys(OPERATION_COMMANDS).sort()
  assert.deepEqual(cliIds, expectedIds, 'Every /v1 operation (except browser-only signOut) must have a CLI command in OPERATION_COMMANDS')

  const commandStrings = new Set<string>()
  for (const [opId, spec] of Object.entries(OPERATION_COMMANDS)) {
    assert.equal(spec.operationId, opId)
    assert.ok(spec.command.trim().length > 0, `${opId}: command must not be empty`)
    if (!MULTI_OPERATION_COMMANDS.has(spec.command)) {
      assert.ok(!commandStrings.has(spec.command), `Duplicate CLI command string: ${spec.command}`)
    }
    commandStrings.add(spec.command)
  }
})

test('help lists each command once, including multi-operation commands', () => {
  const commands = ALL_COMMANDS.map((spec) => spec.command)
  assert.equal(new Set(commands).size, commands.length)
  for (const command of MULTI_OPERATION_COMMANDS) assert.ok(commands.includes(command), command)
})
