import './isolate-home.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/commands.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import type { CliIo } from '@postie-internal/cli-common/output'
import { cliSignInUrlForApiUrl, defaultClientIdForApiUrl } from '@postie-internal/client/workos-auth'

function captureIo(options: { isTTY?: boolean; stdin?: string } = {}) {
  let stdout = ''
  let stderr = ''
  const io: CliIo = {
    stdout: (text) => { stdout += text },
    stderr: (text) => { stderr += text },
    isTTY: options.isTTY ?? false,
    readStdin: async () => options.stdin ?? '',
  }
  return { io, getStdout: () => stdout, getStderr: () => stderr }
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'req_test_1', ...headers },
  })
}

test('profile import stores 0600 file and never prints the token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-test-'))
  const configPath = join(dir, 'nested', 'profiles.json')
  try {
    const cap = captureIo({ stdin: 'sk_test_super_secret_token_999\n' })
    const code = await runCli(
      ['auth', 'import', '--token-stdin', '--profile', 'staging', '--api-url', 'https://api.example.test', '--workspace', 'ws_1'],
      { io: cap.io, env: {}, configPath },
    )
    assert.equal(code, EXIT_CODES.ok)
    assert.ok(!cap.getStdout().includes('sk_test_super_secret_token_999'), 'token must never appear on stdout')
    assert.ok(!cap.getStderr().includes('sk_test_super_secret_token_999'), 'token must never appear on stderr')

    const envelope = JSON.parse(cap.getStdout())
    assert.equal(envelope.schemaVersion, '1')
    assert.equal(envelope.ok, true)
    assert.equal(envelope.data.profile, 'staging')
    assert.equal(envelope.data.apiUrl, 'https://api.example.test')

    const fileMode = statSync(configPath).mode & 0o777
    assert.equal(fileMode, 0o600, 'profiles.json must be mode 0600')

    const listCap = captureIo()
    const listCode = await runCli(['auth', 'list'], { io: listCap.io, env: {}, configPath })
    assert.equal(listCode, EXIT_CODES.ok)
    assert.ok(!listCap.getStdout().includes('sk_test_super_secret_token_999'))
    const listed = JSON.parse(listCap.getStdout())
    assert.equal(listed.data.activeProfile, 'staging')
    assert.equal(listed.data.profiles.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('HTTP client refuses redirects so Authorization header is never leaked', async () => {
  const cap = captureIo()
  const fetchImpl: typeof fetch = async (_input, init) => {
    assert.equal(init?.redirect, 'error')
    throw new TypeError('fetch failed: unexpected redirect')
  }
  const code = await runCli(['auth', 'status'], {
    io: cap.io,
    env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
    fetchImpl,
  })
  assert.equal(code, EXIT_CODES.unavailable)
  const envelope = JSON.parse(cap.getStdout())
  assert.equal(envelope.ok, false)
  assert.equal(envelope.error.code, 'redirect_refused')
  assert.equal(envelope.error.retryable, false)
})

test('GET retries on 429 and 503, but POST never auto-retries', async () => {
  let getCalls = 0
  const getCap = captureIo()
  const getCode = await runCli(['auth', 'status'], {
    io: getCap.io,
    env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
    sleep: async () => {},
    fetchImpl: async () => {
      getCalls += 1
      if (getCalls === 1) return jsonResponse({ error: { code: 'rate_limited', message: 'slow down', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'req_1' }, 429, { 'retry-after': '0' })
      return jsonResponse({ data: { kind: 'api_key', permissions: [] }, requestId: 'req_2' })
    },
  })
  assert.equal(getCode, EXIT_CODES.ok)
  assert.equal(getCalls, 2)

  let postCalls = 0
  const postCap = captureIo()
  const postCode = await runCli(
    ['mail', 'send', '--yes', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--subject', 'Hi', '--body', 'Hello', '--operation-id', 'op_1'],
    {
      io: postCap.io,
      env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
      sleep: async () => {},
      fetchImpl: async () => {
        postCalls += 1
        return jsonResponse({ error: { code: 'unavailable', message: 'retry later', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'req_2' }, 503)
      },
    },
  )
  assert.equal(postCode, EXIT_CODES.unavailable)
  assert.equal(postCalls, 1, 'POST must never be auto-retried')
})

test('exit codes map cleanly from API error codes', async () => {
  const cases: Array<[string, number, number]> = [
    ['invalid_request', 400, EXIT_CODES.invalidInput],
    ['unauthenticated', 401, EXIT_CODES.unauthenticated],
    ['forbidden', 403, EXIT_CODES.forbidden],
    ['not_found', 404, EXIT_CODES.notFound],
    ['conflict', 409, EXIT_CODES.conflict],
    ['rate_limited', 429, EXIT_CODES.rateLimited],
    ['maintenance', 503, EXIT_CODES.unavailable],
  ]
  for (const [errorCode, status, expectedExit] of cases) {
    const cap = captureIo()
    const code = await runCli(['auth', 'status'], {
      io: cap.io,
      env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
      sleep: async () => {},
      fetchImpl: async () =>
        jsonResponse({ error: { code: errorCode, message: `msg ${errorCode}`, docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: `req_${errorCode}` }, status),
    })
    assert.equal(code, expectedExit, `${errorCode} (${status}) should exit ${expectedExit}`)
    const envelope = JSON.parse(cap.getStdout())
    assert.equal(envelope.ok, false)
    assert.equal(envelope.error.code, errorCode)
    assert.equal(envelope.requestId, `req_${errorCode}`)
  }
})

test('send and delete-forever require confirmation guards', async () => {
  const sendCap = captureIo()
  const sendCode = await runCli(
    ['mail', 'send', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com'],
    { io: sendCap.io, env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_MODE: 'agent' } },
  )
  assert.equal(sendCode, EXIT_CODES.invalidInput)
  assert.equal(JSON.parse(sendCap.getStdout()).error.code, 'confirmation_required')

  const delCap = captureIo()
  const delCode = await runCli(
    ['mail', 'messages', 'delete-forever', 'msg_1', '--workspace', 'ws_1', '--confirm'],
    { io: delCap.io, env: { POSTIE_TOKEN: 'sk_test_123' } },
  )
  assert.equal(delCode, EXIT_CODES.invalidInput)
  assert.equal(JSON.parse(delCap.getStdout()).error.code, 'confirmation_required')
})

test('workspace auto-resolves from /v1/me and send generates a UUID operationId when omitted', async () => {
  const requests: Array<{ url: string; method: string; body?: unknown }> = []
  const cap = captureIo()
  const code = await runCli(
    ['mail', 'send', '--yes', '--mailbox', 'mb_1', '--from', 'me@example.com', '--to', 'you@example.com', '--subject', 'Test', '--body', 'Hello'],
    {
      io: cap.io,
      env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
      fetchImpl: async (input, init) => {
        const url = String(input)
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        requests.push({ url, method: init?.method ?? 'GET', body })
        if (url.endsWith('/v1/me')) {
          return jsonResponse({ data: { workspaceId: 'ws_auto' }, requestId: 'req_me' })
        }
        return jsonResponse({
          data: {
            operationId: body.operationId,
            status: 'pending',
            delivery: 'pending_undo',
            pendingSendId: 'ps_1',
            messageId: null,
            sendAfter: Date.now() + 10_000,
            errorMessage: null,
          },
          requestId: 'req_send',
        })
      },
    },
  )
  assert.equal(code, EXIT_CODES.ok)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].url, 'https://api.example.test/v1/workspaces/ws_auto/mail/sends')
  const sentBody = requests[1].body as { operationId: string }
  assert.match(sentBody.operationId, /^[0-9a-f-]{36}$/i)
})

test('draft attachment upload and message attachment download handle binary files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-bin-'))
  const uploadPath = join(dir, 'hello.txt')
  const downloadPath = join(dir, 'downloaded.txt')
  writeFileSync(uploadPath, 'hello postie')
  try {
    const upCap = captureIo()
    let uploadedBody: Record<string, unknown> | undefined
    const upCode = await runCli(
      ['mail', 'drafts', 'attachments', 'add', 'dr_1', '--workspace', 'ws_1', '--file', uploadPath, '--mime-type', 'text/plain'],
      {
        io: upCap.io,
        env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
        fetchImpl: async (_input, init) => {
          uploadedBody = JSON.parse(String(init?.body))
          return jsonResponse({ data: { id: 'att_1', filename: 'hello.txt', mimeType: 'text/plain', sizeBytes: 12, imageSize: null }, requestId: 'req_up' })
        },
      },
    )
    assert.equal(upCode, EXIT_CODES.ok)
    assert.equal(uploadedBody?.filename, 'hello.txt')
    assert.equal(uploadedBody?.dataBase64, Buffer.from('hello postie').toString('base64'))

    const dlCap = captureIo()
    const dlCode = await runCli(
      ['mail', 'messages', 'attachments', 'get', 'msg_1', 'att_1', '--workspace', 'ws_1', '--out', downloadPath],
      {
        io: dlCap.io,
        env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
        fetchImpl: async () => new Response('downloaded bytes', { status: 200, headers: { 'content-type': 'text/plain', 'x-request-id': 'req_dl' } }),
      },
    )
    assert.equal(dlCode, EXIT_CODES.ok)
    assert.equal(readFileSync(downloadPath, 'utf8'), 'downloaded bytes')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('schema returns bundled /v1 operations and auth login is disabled in agent mode', async () => {
  const schemaCap = captureIo()
  const schemaCode = await runCli(['schema'], { io: schemaCap.io, env: {} })
  assert.equal(schemaCode, EXIT_CODES.ok)
  const schemaData = JSON.parse(schemaCap.getStdout())
  assert.equal(schemaData.ok, true)
  assert.ok(Array.isArray(schemaData.data.operations))
  assert.ok(schemaData.data.operations.some((op: { operationId: string }) => op.operationId === 'sendMail'))

  const loginCap = captureIo()
  const loginCode = await runCli(['auth', 'login'], { io: loginCap.io, env: { POSTIE_MODE: 'agent' } })
  assert.equal(loginCode, EXIT_CODES.invalidInput)
  const loginData = JSON.parse(loginCap.getStdout())
  assert.equal(loginData.ok, false)
  assert.equal(loginData.error.code, 'interactive_login_disabled')
})

test('POSTIE_API_TOKEN overrides saved active profile and POSTIE_TOKEN, while explicit --profile wins', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-env-override-'))
  const configPath = join(dir, 'profiles.json')
  try {
    const imp = captureIo({ stdin: 'sk_saved_profile_token\n' })
    assert.equal(
      await runCli(['auth', 'import', '--token-stdin', '--profile', 'work', '--api-url', 'https://api.example.test'], { io: imp.io, env: {}, configPath }),
      EXIT_CODES.ok,
    )

    const seenAuth: string[] = []
    const fetchImpl: typeof fetch = async (_input, init) => {
      seenAuth.push(String((init?.headers as Record<string, string>)?.Authorization ?? ''))
      return jsonResponse({ data: { kind: 'user_key', workspaceId: 'ws_1' }, requestId: 'req_me' })
    }

    // POSTIE_API_TOKEN overrides both POSTIE_TOKEN and saved active profile.
    const envCap = captureIo()
    assert.equal(
      await runCli(['auth', 'status'], {
        io: envCap.io,
        env: { POSTIE_API_TOKEN: 'sk_env_api_token', POSTIE_TOKEN: 'sk_old_env_token', POSTIE_API_URL: 'https://api.example.test' },
        configPath,
        fetchImpl,
      }),
      EXIT_CODES.ok,
    )
    assert.equal(seenAuth[0], 'Bearer sk_env_api_token')
    assert.equal(JSON.parse(envCap.getStdout()).data.envVar, 'POSTIE_API_TOKEN')

    // Explicit --profile still selects the named profile.
    const profCap = captureIo()
    assert.equal(
      await runCli(['auth', 'status', '--profile', 'work'], {
        io: profCap.io,
        env: { POSTIE_API_TOKEN: 'sk_env_api_token' },
        configPath,
        fetchImpl,
      }),
      EXIT_CODES.ok,
    )
    assert.equal(seenAuth[1], 'Bearer sk_saved_profile_token')
    assert.equal(JSON.parse(profCap.getStdout()).data.profile, 'work')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auth login completes WorkOS device flow, auto-refreshes expired sessions, and signs out on logout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-device-'))
  const configPath = join(dir, 'profiles.json')
  try {
    let pollCount = 0
    let signOutCalled = false
    let refreshCount = 0
    const accessJwt = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.sig1`
    const refreshedJwt = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 7200 })).toString('base64url')}.sig2`

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      const body = String(init?.body ?? '')
      if (url.endsWith('/user_management/authorize/device')) {
        return jsonResponse({
          device_code: 'dev_code_123',
          user_code: 'ABCD-EFGH',
          verification_uri: 'https://auth.example/device',
          verification_uri_complete: 'https://auth.example/device?user_code=ABCD-EFGH',
          expires_in: 300,
          interval: 1,
        })
      }
      if (url.endsWith('/user_management/authenticate') && body.includes('device_code')) {
        pollCount += 1
        if (pollCount === 1) return jsonResponse({ error: 'authorization_pending' }, 400)
        return jsonResponse({
          access_token: accessJwt,
          refresh_token: 'rt_initial_secret',
          user: { id: 'user_1', email: 'conor@example.com', first_name: 'Conor', last_name: 'Ryan' },
        })
      }
      if (url.endsWith('/user_management/authenticate') && body.includes('refresh_token')) {
        refreshCount += 1
        return jsonResponse({ access_token: refreshedJwt, refresh_token: 'rt_rotated_secret' })
      }
      if (url.endsWith('/v1/me')) {
        const authHeader = (init?.headers as Record<string, string>)?.Authorization
        if (authHeader === `Bearer ${accessJwt}`) {
          return jsonResponse({ error: { code: 'unauthenticated', message: 'expired', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'req_401' }, 401)
        }
        return jsonResponse({ data: { kind: 'person', workspaceId: null }, requestId: 'req_me' })
      }
      if (url.endsWith('/v1/workspaces')) {
        return jsonResponse({ data: [{ id: 'ws_personal', name: 'Personal', access: { mail: true } }], requestId: 'req_ws' })
      }
      if (url.endsWith('/v1/workspaces/ws_personal/mail/mailboxes')) {
        return jsonResponse({ data: [{ id: 'mb_1', name: 'Me' }], nextCursor: null, requestId: 'req_mb' })
      }
      if (url.endsWith('/v1/auth/sign-out')) {
        signOutCalled = true
        return jsonResponse({ data: { signedOut: true }, requestId: 'req_out' })
      }
      return jsonResponse({}, 404)
    }

    const loginCap = captureIo()
    const openedUrls: string[] = []
    const loginCode = await runCli(
      ['auth', 'login', '--api-url', 'https://api.example.test', '--client-id', 'client_test_123'],
      {
        io: { ...loginCap.io, isTTY: true },
        env: {},
        configPath,
        fetchImpl,
        sleep: async () => {},
        openBrowser: (url) => {
          openedUrls.push(url)
          return true
        },
      },
    )
    assert.equal(loginCode, EXIT_CODES.ok)
    assert.equal(defaultClientIdForApiUrl('https://api.example.test'), null)
    assert.equal(cliSignInUrlForApiUrl('https://api.gopostie.xyz', 'ABCD-EFGH'), 'https://mail.gopostie.xyz/cli/sign-in?code=ABCD-EFGH')
    assert.equal(cliSignInUrlForApiUrl('http://api.localhost:3000', 'ABCD-EFGH'), 'http://mail.localhost:3000/cli/sign-in?code=ABCD-EFGH')
    assert.equal(cliSignInUrlForApiUrl('https://custom.example.test', 'ABCD-EFGH'), null)
    assert.deepEqual(openedUrls, ['https://mail.example.test/cli/sign-in?code=ABCD-EFGH'])
    assert.match(loginCap.getStderr(), /https:\/\/mail\.example\.test\/cli\/sign-in\?code=ABCD-EFGH/)
    assert.equal(defaultClientIdForApiUrl('https://api.gopostie.xyz'), 'client_01M94MYAXKMGPJGRTZQQGZ0V01')
    assert.equal(pollCount, 2)
    assert.ok(!loginCap.getStdout().includes(accessJwt), 'access token must never print to stdout')
    assert.ok(!loginCap.getStdout().includes('rt_initial_secret'), 'refresh token must never print to stdout')
    assert.match(loginCap.getStderr(), /ABCD-EFGH/)
    assert.equal(statSync(configPath).mode & 0o777, 0o600)

    // Calling mail mailboxes list triggers 401 -> refresh_token -> retry -> auto-selects single workspace.
    const mbCap = captureIo()
    const mbCode = await runCli(['mail', 'mailboxes', 'list'], { io: mbCap.io, env: {}, configPath, fetchImpl })
    assert.equal(mbCode, EXIT_CODES.ok)
    assert.equal(refreshCount, 1)
    assert.equal(JSON.parse(mbCap.getStdout()).data[0].id, 'mb_1')
    assert.ok(readFileSync(configPath, 'utf8').includes('rt_rotated_secret'), 'rotated refresh token persisted')

    // Logout calls /v1/auth/sign-out and removes the session profile.
    const outCap = captureIo()
    const outCode = await runCli(['auth', 'logout'], { io: outCap.io, env: {}, configPath, fetchImpl })
    assert.equal(outCode, EXIT_CODES.ok)
    assert.equal(signOutCalled, true)
    assert.equal(JSON.parse(outCap.getStdout()).data.sessionSignedOut, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auth login falls back to WorkOS verification URL for non-api custom hosts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-fallback-'))
  const configPath = join(dir, 'profiles.json')
  try {
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/user_management/authorize/device')) {
        return jsonResponse({
          device_code: 'dev_code_fallback',
          user_code: 'WXYZ-1234',
          verification_uri: 'https://auth.example/device',
          verification_uri_complete: 'https://auth.example/device?user_code=WXYZ-1234',
          expires_in: 300,
          interval: 1,
        })
      }
      if (url.endsWith('/user_management/authenticate')) {
        return jsonResponse({
          access_token: 'header.payload.sig',
          refresh_token: 'rt_fallback',
          user: { id: 'user_2', email: 'alex@example.com' },
        })
      }
      return jsonResponse({}, 404)
    }
    const cap = captureIo()
    const opened: string[] = []
    const code = await runCli(
      ['auth', 'login', '--api-url', 'https://custom.example.test', '--client-id', 'client_test_123'],
      {
        io: { ...cap.io, isTTY: true },
        env: {},
        configPath,
        fetchImpl,
        sleep: async () => {},
        openBrowser: (url) => {
          opened.push(url)
          return true
        },
      },
    )
    assert.equal(code, EXIT_CODES.ok)
    assert.deepEqual(opened, ['https://auth.example/device?user_code=WXYZ-1234'])
    assert.match(cap.getStderr(), /https:\/\/auth\.example\/device\?user_code=WXYZ-1234/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('send formats inline \\n into HTML by default, supports --plain, and reads --body-file / stdin cleanly', async () => {
  const sentBodies: Array<Record<string, unknown>> = []
  const fakeFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body))
    sentBodies.push(body)
    return jsonResponse({
      data: {
        operationId: body.operationId,
        status: 'accepted',
        delivery: 'queued',
        pendingSendId: null,
        messageId: 'msg_1',
        sendAfter: null,
        errorMessage: null,
      },
      requestId: 'req_body_test',
    })
  }

  // 1. Default: inline \n unescaped + HTML generated and safely escaped
  const htmlCap = captureIo()
  const htmlCode = await runCli(
    ['mail', 'send', '--yes', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--subject', 'Hi', '--body', 'Hi <Conor>,\\n\\nLine 1\\nLine 2 & more'],
    { io: htmlCap.io, env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }, fetchImpl: fakeFetch },
  )
  assert.equal(htmlCode, EXIT_CODES.ok)
  assert.equal(sentBodies[0].body, 'Hi <Conor>,\n\nLine 1\nLine 2 & more')
  assert.equal(sentBodies[0].bodyHtml, '<p>Hi &lt;Conor&gt;,</p>\n<p>Line 1<br>Line 2 &amp; more</p>')

  // 2. --plain: inline \n still unescaped, but no bodyHtml sent
  const plainCap = captureIo()
  const plainCode = await runCli(
    ['mail', 'send', '--yes', '--plain', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--subject', 'Plain', '--body', 'Line 1\\n\\nLine 2'],
    { io: plainCap.io, env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }, fetchImpl: fakeFetch },
  )
  assert.equal(plainCode, EXIT_CODES.ok)
  assert.equal(sentBodies[1].body, 'Line 1\n\nLine 2')
  assert.equal(sentBodies[1].bodyHtml, undefined)

  // 3. --body-file - (stdin): preserves real newlines without altering literal \n
  const stdinCap = captureIo({ stdin: 'First paragraph.\n\nKeep literal \\n in code.' })
  const stdinCode = await runCli(
    ['mail', 'send', '--yes', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--subject', 'Stdin', '--body-file', '-'],
    { io: stdinCap.io, env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }, fetchImpl: fakeFetch },
  )
  assert.equal(stdinCode, EXIT_CODES.ok)
  assert.equal(sentBodies[2].body, 'First paragraph.\n\nKeep literal \\n in code.')
  assert.equal(sentBodies[2].bodyHtml, '<p>First paragraph.</p>\n<p>Keep literal \\n in code.</p>')

  // 4. --plain combined with --body-html is rejected
  const conflictCap = captureIo()
  const conflictCode = await runCli(
    ['mail', 'send', '--yes', '--plain', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--body-html', '<p>Hi</p>'],
    { io: conflictCap.io, env: { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }, fetchImpl: fakeFetch },
  )
  assert.equal(conflictCode, EXIT_CODES.invalidInput)
})

test('signatures list displays ID, name, defaults, and preview; send --attach uploads via draft and passes --signature', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-attach-'))
  const pdfPath = join(dir, 'invoice.pdf')
  writeFileSync(pdfPath, '%PDF-1.4 fake')
  try {
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input)
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
      calls.push({ url, body })
      if (url.endsWith('/signatures')) {
        return jsonResponse({
          data: [{ id: 'sig_1', mailboxId: 'mb_1', name: 'Work', preview: 'Conor Ryan · Postie', isDefaultNew: true, isDefaultReply: false }],
          nextCursor: null,
          requestId: 'req_sig',
        })
      }
      if (url.endsWith('/mail/drafts')) {
        return jsonResponse({ data: { id: 'dr_tmp', revision: 1, updatedAt: Date.now() }, requestId: 'req_dr' })
      }
      if (url.endsWith('/mail/drafts/dr_tmp/attachments')) {
        return jsonResponse({ data: { id: 'att_1', filename: 'invoice.pdf', mimeType: 'application/pdf', sizeBytes: 13, imageSize: null }, requestId: 'req_att' })
      }
      if (url.endsWith('/mail/sends')) {
        return jsonResponse({
          data: { operationId: body?.operationId, status: 'accepted', delivery: 'queued', pendingSendId: null, messageId: 'msg_att', sendAfter: null, errorMessage: null },
          requestId: 'req_send',
        })
      }
      return jsonResponse({}, 404)
    }

    const sigCap = captureIo({ isTTY: true })
    assert.equal(
      await runCli(['mail', 'signatures', 'list', '--workspace', 'ws_1', '--mailbox', 'mb_1'], {
        io: sigCap.io,
        env: { POSTIE_API_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' },
        fetchImpl,
      }),
      EXIT_CODES.ok,
    )
    assert.match(sigCap.getStdout(), /sig_1\s+Work \[default:new\] — Conor Ryan · Postie/)

    const sendCap = captureIo()
    assert.equal(
      await runCli(
        ['mail', 'send', '--yes', '--workspace', 'ws_1', '--mailbox', 'mb_1', '--from', 'a@example.com', '--to', 'b@example.com', '--subject', 'Inv', '--body', 'Attached', '--attach', pdfPath, '--signature', 'sig_1'],
        { io: sendCap.io, env: { POSTIE_API_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }, fetchImpl },
      ),
      EXIT_CODES.ok,
    )
    assert.equal(calls.length, 4)
    assert.equal(calls[2].body?.mimeType, 'application/pdf')
    assert.equal(calls[3].body?.draftId, 'dr_tmp')
    assert.equal(calls[3].body?.signatureId, 'sig_1')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a saved profile only talks to its own server; a different --api-url or POSTIE_API_URL is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-profile-server-'))
  const configPath = join(dir, 'profiles.json')
  try {
    const imp = captureIo({ stdin: 'sk_staging_token\n' })
    assert.equal(
      await runCli(['auth', 'import', '--token-stdin', '--profile', 'staging', '--api-url', 'https://api.example.test'], { io: imp.io, env: {}, configPath }),
      EXIT_CODES.ok,
    )

    const seen: Array<{ url: string; auth: string }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), auth: String((init?.headers as Record<string, string>)?.Authorization ?? '') })
      return jsonResponse({ data: { kind: 'user_key', workspaceId: 'ws_1' }, requestId: 'req_me' })
    }

    // A different server via --api-url, on the active profile and a named one: refused, nothing sent.
    for (const argv of [
      ['auth', 'status', '--api-url', 'https://api.gopostie.xyz'],
      ['auth', 'status', '--profile', 'staging', '--api-url', 'https://evil.example'],
    ]) {
      const cap = captureIo()
      assert.equal(await runCli(argv, { io: cap.io, env: {}, configPath, fetchImpl }), EXIT_CODES.invalidInput)
      const err = JSON.parse(cap.getStdout()).error
      assert.match(err.message, /Profile "staging" is signed in to https:\/\/api\.example\.test, but --api-url asks for/)
    }

    // A different server via POSTIE_API_URL: refused too, and the message names the variable.
    const envCap = captureIo()
    assert.equal(
      await runCli(['auth', 'status'], { io: envCap.io, env: { POSTIE_API_URL: 'https://api.gopostie.xyz' }, configPath, fetchImpl }),
      EXIT_CODES.invalidInput,
    )
    assert.match(JSON.parse(envCap.getStdout()).error.message, /but POSTIE_API_URL asks for https:\/\/api\.gopostie\.xyz/)
    assert.equal(seen.length, 0, 'the profile token must never be sent to another server')

    // The same server (even with a trailing slash), or no override, works.
    for (const env of [{}, { POSTIE_API_URL: 'https://api.example.test/' }]) {
      const cap = captureIo()
      assert.equal(await runCli(['auth', 'status'], { io: cap.io, env, configPath, fetchImpl }), EXIT_CODES.ok)
    }
    assert.equal(seen.length, 2)
    assert.ok(seen.every((call) => call.url.startsWith('https://api.example.test/') && call.auth === 'Bearer sk_staging_token'))

    // A one-off POSTIE_API_TOKEN (no saved profile used) still follows --api-url.
    const tokCap = captureIo()
    assert.equal(
      await runCli(['auth', 'status', '--api-url', 'https://api.gopostie.xyz'], { io: tokCap.io, env: { POSTIE_API_TOKEN: 'sk_one_off' }, configPath, fetchImpl }),
      EXIT_CODES.ok,
    )
    assert.ok(seen[2].url.startsWith('https://api.gopostie.xyz/'))
    assert.equal(seen[2].auth, 'Bearer sk_one_off')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('--env has been removed and says what to use instead', async () => {
  const cap = captureIo()
  const code = await runCli(['auth', 'login', '--env', 'staging'], { io: cap.io, env: {}, configPath: join(tmpdir(), 'postie-cli-unused.json') })
  assert.equal(code, EXIT_CODES.invalidInput)
  assert.match(JSON.parse(cap.getStdout()).error.message, /--env has been removed.*--api-url/)
})

test('mail commands live under "postie mail" and are not exposed at the root', async () => {
  const rootHelp = captureIo({ isTTY: true })
  assert.equal(await runCli(['--help'], { io: rootHelp.io, env: {} }), EXIT_CODES.ok)
  const rootCommands = rootHelp.getStdout().split('Commands:\n')[1].split('\n\n')[0].split('\n').map(l => l.trim().split(' ')[0])
  assert.deepEqual(rootCommands, ['doctor', 'auth', 'completion', 'schema', 'workspaces', 'mail', 'dispatch'])

  const mailHelp = captureIo({ isTTY: true })
  assert.equal(await runCli(['mail', '--help'], { io: mailHelp.io, env: {} }), EXIT_CODES.ok)
  const mailCommands = mailHelp.getStdout().split('Commands:\n')[1].split('\n\n')[0].split('\n').map(l => l.trim().split(' ')[0])
  assert.deepEqual(mailCommands, ['capabilities', 'mailboxes', 'messages', 'labels', 'signatures', 'recipients', 'outbox', 'actions', 'drafts', 'send', 'deliveries', 'contacts', 'calendars'])

  for (const removed of [['send'], ['messages', 'list'], ['mailboxes', 'list'], ['drafts', 'list'], ['mail', 'snooze'], ['mail', 'unsnooze'], ['mail', 'compose', 'preview'], ['health'], ['me'], ['capabilities'], ['mail', 'sends', 'get', 'op_1']]) {
    const cap = captureIo()
    assert.equal(await runCli(removed, { io: cap.io, env: {} }), EXIT_CODES.invalidInput, removed.join(' '))
    assert.match(JSON.parse(cap.getStdout()).error.message, /^Unknown command/)
  }

  const schemaCap = captureIo()
  assert.equal(await runCli(['schema'], { io: schemaCap.io, env: {} }), EXIT_CODES.ok)
  const ops = JSON.parse(schemaCap.getStdout()).data.operations as Array<{ operationId: string; cliCommand: string }>
  assert.equal(ops.find((op) => op.operationId === 'sendMail')?.cliCommand, 'mail send')
  assert.equal(ops.find((op) => op.operationId === 'previewCompose')?.cliCommand, 'mail send')
  assert.equal(ops.find((op) => op.operationId === 'getMailCapabilities')?.cliCommand, 'mail capabilities')
  assert.equal(ops.find((op) => op.operationId === 'getHealth')?.cliCommand, 'doctor')
  assert.equal(ops.find((op) => op.operationId === 'getMe')?.cliCommand, 'auth status')
})

test('mail actions snooze and unsnooze send targets to the snooze endpoints', async () => {
  const seen: Array<{ url: string; body: Record<string, unknown> }> = []
  const fetchImpl: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), body: JSON.parse(String(init?.body)) })
    return jsonResponse({ data: { updated: 1 }, requestId: 'req_snooze' })
  }
  const env = { POSTIE_TOKEN: 'sk_test_123', POSTIE_API_URL: 'https://api.example.test' }
  const base = ['--workspace', 'ws_1', '--mailbox', 'mb_1', '--thread', 'th_1']

  const snooze = captureIo()
  assert.equal(await runCli(['mail', 'actions', 'snooze', ...base, '--until', '2030-01-01T09:00:00Z'], { io: snooze.io, env, fetchImpl }), EXIT_CODES.ok)
  const unsnooze = captureIo()
  assert.equal(await runCli(['mail', 'actions', 'unsnooze', ...base], { io: unsnooze.io, env, fetchImpl }), EXIT_CODES.ok)

  assert.equal(seen[0].url, 'https://api.example.test/v1/workspaces/ws_1/mail/snooze')
  assert.deepEqual(seen[0].body, { targets: [{ mailboxId: 'mb_1', threadId: 'th_1' }], snoozeUntil: Date.parse('2030-01-01T09:00:00Z') })
  assert.equal(seen[1].url, 'https://api.example.test/v1/workspaces/ws_1/mail/unsnooze')
  assert.deepEqual(seen[1].body, { targets: [{ mailboxId: 'mb_1', threadId: 'th_1' }] })
})

test('--help --all prints every command under a group as a tree; JSON help is unchanged', async () => {
  const root = captureIo({ isTTY: true })
  assert.equal(await runCli(['--help', '--all'], { io: root.io, env: {} }), EXIT_CODES.ok)
  const lines = root.getStdout().split('\n')
  assert.equal(lines[0], 'postie')
  assert.ok(lines.some((line) => /^│   │   │   └── get <messageId> <attachmentId>\s+Download one message attachment$/.test(line)), 'nested commands show their arguments')
  assert.ok(lines.some((line) => /^└── dispatch\s+Manage files/.test(line)))

  const mail = captureIo({ isTTY: true })
  assert.equal(await runCli(['mail', '--help', '--all'], { io: mail.io, env: {} }), EXIT_CODES.ok)
  assert.equal(mail.getStdout().split('\n')[0], 'postie mail')
  assert.doesNotMatch(mail.getStdout(), /── (dispatch|auth|doctor)\b/)

  const operation = captureIo({ isTTY: true })
  assert.equal(await runCli(['mail', 'messages', 'list', '--help', '--all'], { io: operation.io, env: {} }), EXIT_CODES.ok)
  assert.match(operation.getStdout(), /^Usage:/m)

  const json = captureIo()
  const plain = captureIo()
  await runCli(['--help', '--all', '--json'], { io: json.io, env: {} })
  await runCli(['--help', '--json'], { io: plain.io, env: {} })
  assert.equal(json.getStdout(), plain.getStdout())
})
