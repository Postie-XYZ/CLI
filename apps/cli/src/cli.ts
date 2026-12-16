import { runCli } from './commands.ts'

// Streaming writes report a closed pipe through their callbacks. Node also
// emits an error event, which would otherwise replace the structured error.
process.stdout.on('error', error => {
  if (!('code' in error) || error.code !== 'EPIPE') throw error
  process.exitCode = 1
})

const exitCode = await runCli(process.argv.slice(2))
process.exitCode ||= exitCode
