import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const specPath = resolve(root, 'contracts/openapi.v1.json')
const outPath = resolve(root, 'packages/client/src/generated/contract.ts')
const checkMode = process.argv.includes('--check')

const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const schemas = spec.components?.schemas ?? {}

const operations = []
for (const [path, methods] of Object.entries(spec.paths ?? {})) {
  for (const [method, op] of Object.entries(methods)) {
    if (!op || typeof op !== 'object' || typeof op.operationId !== 'string') continue
    operations.push({
      operationId: op.operationId,
      method: method.toUpperCase(),
      path,
      permission: op['x-postie-permission'] ?? null,
      summary: typeof op.summary === 'string' ? op.summary : '',
    })
  }
}

const folders = schemas.MailCapabilities?.properties?.folders?.items?.enum
const mailActions = schemas.MailCapabilities?.properties?.actions?.items?.enum
const errorCodes = schemas.Error?.properties?.error?.properties?.code?.enum

if (!Array.isArray(folders) || !Array.isArray(mailActions) || !Array.isArray(errorCodes)) {
  throw new Error('contracts/openapi.v1.json is missing expected MailCapabilities or Error enums.')
}

function schemaKeys(name) {
  const props = schemas[name]?.properties
  if (!props || typeof props !== 'object') {
    throw new Error(`contracts/openapi.v1.json is missing schema "${name}".`)
  }
  return Object.keys(props)
}

const listFields = {
  MessageSummary: schemaKeys('MessageSummary'),
  Mailbox: schemaKeys('Mailbox'),
  Workspace: schemaKeys('Workspace'),
  DispatchItem: schemaKeys('DispatchItem'),
  Contact: schemaKeys('Contact'),
}

const generated = `// Generated from contracts/openapi.v1.json by scripts/generate-contract.mjs.
// Do not edit manually; run "npm run contract:generate" after updating the spec.

export interface ApiOperationMetadata {
  readonly operationId: ApiOperationId
  readonly method: string
  readonly path: string
  readonly permission: string | null
  readonly summary: string
}

export const API_OPERATIONS = ${JSON.stringify(operations, null, 2)} as const

export type ApiOperationId = (typeof API_OPERATIONS)[number]['operationId']

export const API_FOLDERS = ${JSON.stringify(folders)} as const

export type ApiFolder = (typeof API_FOLDERS)[number]

export const API_MAIL_ACTIONS = ${JSON.stringify(mailActions)} as const

export type ApiMailAction = (typeof API_MAIL_ACTIONS)[number]

export const API_ERROR_CODES = ${JSON.stringify(errorCodes)} as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export const SCHEMA_FIELDS = ${JSON.stringify(listFields, null, 2)} as const
`

if (checkMode) {
  let current = ''
  try {
    current = readFileSync(outPath, 'utf8')
  } catch {
    console.error(`Missing generated contract file: ${outPath}. Run "npm run contract:generate".`)
    process.exit(1)
  }
  if (current !== generated) {
    console.error(`Generated contract is out of date (${outPath}). Run "npm run contract:generate".`)
    process.exit(1)
  }
  console.log(`Contract metadata matches contracts/openapi.v1.json (${operations.length} operations).`)
} else {
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, generated)
  console.log(`Generated ${outPath} (${operations.length} operations).`)
}
