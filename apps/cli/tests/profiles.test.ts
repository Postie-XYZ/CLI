import './isolate-home.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/commands.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import type { CliIo } from '@postie-internal/cli-common/output'

const API = 'https://api.example.test'
const LOGIN = ['auth', 'login', '--api-url', API, '--client-id', 'client_test', '--no-browser']

/** A person at a terminal (prompt answers) or a script (no prompt, JSON output). */
function captureIo(options: { tty?: boolean; answers?: Array<string | null>; stdin?: string } = {}) {
  let stdout = ''
  let stderr = ''
  const questions: string[] = []
  const answers = [...(options.answers ?? [])]
  const io: CliIo = {
    stdout: (text) => { stdout += text },
    stderr: (text) => { stderr += text },
    isTTY: options.tty ?? false,
    readStdin: async () => options.stdin ?? '',
    ...(options.tty
      ? {
          prompt: async (question: string) => {
            questions.push(question)
            return answers.length ? answers.shift()! : null
          },
        }
      : {}),
  }
  return { io, questions, out: () => stdout, err: () => stderr }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

/** Fake WorkOS + Postie server. `as(user)` picks who approves the next device login. */
function fakeServer() {
  let next = { id: 'user_cjwr', email: 'conor@cjwr.dev' }
  let issued = 0
  const signedOut: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url.endsWith('/user_management/authorize/device')) {
      return json({ device_code: 'dc', user_code: 'ABCD-EFGH', verification_uri: 'https://auth.example/device', expires_in: 300, interval: 1 })
    }
    if (url.endsWith('/user_management/authenticate')) {
      issued += 1
      return json({ access_token: `at_${next.id}_${issued}`, refresh_token: `rt_${issued}`, user: { ...next, first_name: 'Conor' } })
    }
    if (url.endsWith('/v1/auth/sign-out')) {
      signedOut.push(String((init?.headers as Record<string, string>).Authorization).replace('Bearer ', ''))
      return json({ data: { signedOut: true } })
    }
    return json({}, 404)
  }
  return {
    fetchImpl,
    signedOut,
    as: (user: { id: string; email: string }) => { next = user },
  }
}

function withStore(run: (configPath: string) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postie-profiles-'))
    try {
      await run(join(dir, 'profiles.json'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

const read = (configPath: string) => JSON.parse(readFileSync(configPath, 'utf8'))
const GOPOSTIE = { id: 'user_gp', email: 'conor@gopostie.xyz' }

test('login as a second account never overwrites the first: a script is refused, a person is asked for a name', withStore(async (configPath) => {
  const server = fakeServer()
  const run = (args: string[], cap: ReturnType<typeof captureIo>) =>
    runCli(args, { io: cap.io, env: {}, configPath, fetchImpl: server.fetchImpl, sleep: async () => {} })

  const first = captureIo({ tty: true, answers: [''] })
  assert.equal(await run(LOGIN, first), EXIT_CODES.ok)
  assert.equal(first.questions[0], 'Name for this profile [cjwr]: ')
  assert.match(first.err(), /Choose a name for conor@cjwr\.dev\./)
  assert.equal(read(configPath).profiles.cjwr.user.email, 'conor@cjwr.dev')

  // Script (no prompt): refused, nothing saved, and the unused new session is signed out.
  server.as(GOPOSTIE)
  const script = captureIo()
  assert.equal(await run(LOGIN, script), EXIT_CODES.invalidInput)
  assert.match(JSON.parse(script.out()).error.message, /conor@gopostie\.xyz is not saved in any profile yet\. Nothing was saved\./)
  assert.deepEqual(Object.keys(read(configPath).profiles), ['cjwr'])
  assert.equal(read(configPath).profiles.cjwr.user.email, 'conor@cjwr.dev')
  assert.deepEqual(server.signedOut, ['at_user_gp_2'])

  // Person: an invalid name and a taken name are rejected, then Enter takes the suggestion.
  const person = captureIo({ tty: true, answers: ['bad name!', 'cjwr', ''] })
  assert.equal(await run(LOGIN, person), EXIT_CODES.ok)
  assert.equal(person.questions[0], 'Name for this profile [gopostie]: ')
  assert.match(person.err(), /You already have another profile on this machine, so choose a name for conor@gopostie\.xyz\./)
  assert.match(person.err(), /Profile name must be/)
  assert.match(person.err(), /"cjwr" already holds conor@cjwr\.dev/)
  const store = read(configPath)
  assert.equal(store.profiles.cjwr.user.email, 'conor@cjwr.dev')
  assert.equal(store.profiles.gopostie.user.email, 'conor@gopostie.xyz')
  assert.equal(store.activeProfile, 'gopostie')
  assert.match(person.out(), /"gopostie" is now the active profile \(was "cjwr"\)/)

  // Same account again: refreshes its own profile in place, no prompt, no new profile.
  server.as({ id: 'user_cjwr', email: 'conor@cjwr.dev' })
  const again = captureIo({ tty: true })
  assert.equal(await run(LOGIN, again), EXIT_CODES.ok)
  assert.deepEqual(again.questions, [])
  assert.deepEqual(Object.keys(read(configPath).profiles), ['cjwr', 'gopostie'])
  assert.equal(read(configPath).profiles.cjwr.token, 'at_user_cjwr_4')
  assert.equal(read(configPath).activeProfile, 'cjwr')
}))

test('login --profile saves without changing the active profile, and replaces another account only when confirmed', withStore(async (configPath) => {
  const server = fakeServer()
  const run = (args: string[], cap: ReturnType<typeof captureIo>) =>
    runCli(args, { io: cap.io, env: {}, configPath, fetchImpl: server.fetchImpl, sleep: async () => {} })

  assert.equal(await run(LOGIN, captureIo()), EXIT_CODES.ok)

  server.as(GOPOSTIE)
  const work = captureIo()
  assert.equal(await run([...LOGIN, '--profile', 'work'], work), EXIT_CODES.ok)
  assert.equal(JSON.parse(work.out()).data.active, false)
  assert.equal(read(configPath).activeProfile, 'cjwr')

  // --profile cjwr holds another account: a script is refused, a person who says no is refused.
  assert.equal(await run([...LOGIN, '--profile', 'cjwr'], captureIo()), EXIT_CODES.invalidInput)
  const declined = captureIo({ tty: true, answers: ['n'] })
  assert.equal(await run([...LOGIN, '--profile', 'cjwr'], declined), EXIT_CODES.invalidInput)
  assert.match(declined.questions[0], /Profile "cjwr" holds conor@cjwr\.dev on https:\/\/api\.example\.test\. Replace it with conor@gopostie\.xyz\?/)
  assert.equal(read(configPath).profiles.cjwr.user.email, 'conor@cjwr.dev')
  assert.equal(server.signedOut.includes('at_user_cjwr_1'), false)

  // --replace overwrites and signs the old session out on the server.
  const replaced = captureIo()
  assert.equal(await run([...LOGIN, '--profile', 'cjwr', '--replace'], replaced), EXIT_CODES.ok)
  assert.equal(read(configPath).profiles.cjwr.user.email, 'conor@gopostie.xyz')
  assert.equal(JSON.parse(replaced.out()).data.replaced.user, 'conor@cjwr.dev')
  assert.ok(server.signedOut.includes('at_user_cjwr_1'))
}))

test('auth import refuses to overwrite a profile without --replace and does not change the active profile', withStore(async (configPath) => {
  const imp = (profile: string, extra: string[] = []) => {
    const cap = captureIo({ stdin: `sk_${profile}\n` })
    return runCli(['auth', 'import', '--token-stdin', '--profile', profile, '--api-url', API, ...extra], { io: cap.io, env: {}, configPath }).then((code) => ({ code, cap }))
  }
  assert.equal((await imp('main')).code, EXIT_CODES.ok)
  assert.equal(read(configPath).activeProfile, 'main')
  assert.equal((await imp('ci')).code, EXIT_CODES.ok)
  assert.equal(read(configPath).activeProfile, 'main')

  const refused = await imp('ci')
  assert.equal(refused.code, EXIT_CODES.invalidInput)
  assert.match(JSON.parse(refused.cap.out()).error.message, /Profile "ci" already holds an API key/)
  assert.equal((await imp('ci', ['--replace'])).code, EXIT_CODES.ok)
}))

test('auth rename keeps the active profile active and refuses an existing name; auth use with no name names the profiles', withStore(async (configPath) => {
  for (const profile of ['default', 'work']) {
    const cap = captureIo({ stdin: 'sk_x' })
    await runCli(['auth', 'import', '--token-stdin', '--profile', profile, '--api-url', API], { io: cap.io, env: {}, configPath })
  }
  const run = (args: string[], cap = captureIo()) => runCli(args, { io: cap.io, env: {}, configPath }).then((code) => ({ code, cap }))

  assert.equal((await run(['auth', 'rename', 'default', 'work'])).code, EXIT_CODES.invalidInput)
  assert.equal((await run(['auth', 'rename', 'missing', 'x'])).code, EXIT_CODES.invalidInput)
  assert.equal((await run(['auth', 'rename', 'default', 'main'])).code, EXIT_CODES.ok)
  const store = read(configPath)
  assert.deepEqual(Object.keys(store.profiles), ['main', 'work'])
  assert.equal(store.activeProfile, 'main')

  const missing = await run(['auth', 'use'])
  assert.equal(missing.code, EXIT_CODES.invalidInput)
  assert.match(JSON.parse(missing.cap.out()).error.message, /Saved profiles: main, work\. Run "postie auth use <profile>"\./)
}))
