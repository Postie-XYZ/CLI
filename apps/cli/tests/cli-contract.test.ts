import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { API_OPERATIONS } from '@postie-internal/client/contract'
import { ALL_COMMANDS, MULTI_OPERATION_COMMANDS, OPERATION_COMMANDS, OPERATIONS_WITHOUT_COMMAND, runCli } from '../src/commands.ts'

test('every /v1 API operation has a registered CLI command or is listed as having none', () => {
  const expectedIds = API_OPERATIONS
    .map((op) => op.operationId)
    .filter((id) => !(OPERATIONS_WITHOUT_COMMAND as readonly string[]).includes(id))
    .sort()

  const cliIds = Object.keys(OPERATION_COMMANDS).sort()
  assert.deepEqual(cliIds, expectedIds, 'Every /v1 operation must be in OPERATION_COMMANDS or OPERATIONS_WITHOUT_COMMAND')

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

test('schema lists operations that have no command', async () => {
  let out = ''
  const code = await runCli(['schema'], { env: {}, io: { isTTY: false, stdout: (text) => { out += text }, stderr: () => {} } })
  assert.equal(code, 0)
  const operations = JSON.parse(out).data.operations as Array<{ operationId: string; cliCommand: string | null }>
  const commandOf = (id: string) => operations.find((op) => op.operationId === id)?.cliCommand
  assert.equal(commandOf('listCalendarEvents'), 'mail calendars events list')
  assert.equal(commandOf('listCalendarChanges'), null)
})

test('help lists each command once, including multi-operation commands', () => {
  const commands = ALL_COMMANDS.map((spec) => spec.command)
  assert.equal(new Set(commands).size, commands.length)
  for (const command of MULTI_OPERATION_COMMANDS) assert.ok(commands.includes(command), command)
})
