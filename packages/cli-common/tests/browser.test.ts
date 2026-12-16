import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canOpenBrowser, tryOpenBrowser } from '../src/browser.ts'

test('canOpenBrowser needs a display on Linux', () => {
  assert.equal(canOpenBrowser({}, 'linux'), false)
  assert.equal(canOpenBrowser({ DISPLAY: ':0' }, 'linux'), true)
  assert.equal(canOpenBrowser({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), true)
  assert.equal(canOpenBrowser({}, 'freebsd'), false)
})

test('canOpenBrowser is off over SSH, even with a forwarded display', () => {
  assert.equal(canOpenBrowser({ DISPLAY: ':0', SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' }, 'linux'), false)
  assert.equal(canOpenBrowser({ SSH_TTY: '/dev/pts/0' }, 'darwin'), false)
})

test('canOpenBrowser is on for macOS and Windows desktops', () => {
  assert.equal(canOpenBrowser({}, 'darwin'), true)
  assert.equal(canOpenBrowser({}, 'win32'), true)
})

test('tryOpenBrowser does not crash when the opener is not installed', async () => {
  const errors: unknown[] = []
  const onError = (err: unknown) => { errors.push(err) }
  process.on('uncaughtException', onError)
  try {
    tryOpenBrowser('https://example.com', {
      env: { DISPLAY: ':0' },
      platform: 'linux',
      command: ['postie-test-no-such-opener', ['https://example.com']],
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
  } finally {
    process.off('uncaughtException', onError)
  }
  assert.deepEqual(errors, [])
})
