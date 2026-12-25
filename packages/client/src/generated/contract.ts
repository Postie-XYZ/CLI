// Generated from contracts/openapi.v1.json by scripts/generate-contract.mjs.
// Do not edit manually; run "npm run contract:generate" after updating the spec.

export interface ApiOperationMetadata {
  readonly operationId: ApiOperationId
  readonly method: string
  readonly path: string
  readonly permission: string | null
  readonly summary: string
}

export const API_OPERATIONS = [
  {
    "operationId": "getHealth",
    "method": "GET",
    "path": "/v1/health",
    "permission": null,
    "summary": "Check that the Postie API is answering."
  },
  {
    "operationId": "getMe",
    "method": "GET",
    "path": "/v1/me",
    "permission": "any",
    "summary": "Show who is calling, with which credential and permissions."
  },
  {
    "operationId": "listWorkspaces",
    "method": "GET",
    "path": "/v1/workspaces",
    "permission": "any",
    "summary": "List the workspaces this credential can use."
  },
  {
    "operationId": "signOut",
    "method": "POST",
    "path": "/v1/auth/sign-out",
    "permission": "any",
    "summary": "Sign this app out, ending its sign-in session."
  },
  {
    "operationId": "listMailboxes",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes",
    "permission": "mail:read",
    "summary": "List the mailboxes this credential may read in a workspace."
  },
  {
    "operationId": "listMessages",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/messages",
    "permission": "mail:read",
    "summary": "List messages in a mailbox, newest first, with filters and paging."
  },
  {
    "operationId": "getMessage",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/messages/{messageId}",
    "permission": "mail:read",
    "summary": "Read one message: body, recipients and attachment list."
  },
  {
    "operationId": "getMessageBatch",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/messages/batch",
    "permission": "mail:read",
    "summary": "Read up to 25 messages at once, as original files where Postie kept them."
  },
  {
    "operationId": "getAttachment",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/messages/{messageId}/attachments/{attachmentId}",
    "permission": "mail:read",
    "summary": "Download one attachment of a message."
  },
  {
    "operationId": "getMailCapabilities",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/capabilities",
    "permission": "mail:read",
    "summary": "Show what this credential can read, write and send in this workspace."
  },
  {
    "operationId": "listLabels",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/labels",
    "permission": "mail:read",
    "summary": "List labels in a mailbox."
  },
  {
    "operationId": "listSignatures",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/signatures",
    "permission": "mail:read",
    "summary": "List signatures configured on a mailbox."
  },
  {
    "operationId": "listRecipients",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/recipients",
    "permission": "mail:read",
    "summary": "Suggest recipient addresses from contacts, directory and recent mail."
  },
  {
    "operationId": "listOutbox",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/outbox",
    "permission": "mail:read",
    "summary": "List pending undo-sends and failed outbound messages."
  },
  {
    "operationId": "getOutboxItem",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/outbox/{outboxId}",
    "permission": "mail:read",
    "summary": "Read one pending undo-send or failed outbound message."
  },
  {
    "operationId": "getReplyContext",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/messages/{messageId}/reply-context",
    "permission": "mail:read",
    "summary": "Prepare reply, reply-all or forward recipients, subject and quote."
  },
  {
    "operationId": "runMailActions",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/actions",
    "permission": "mail:write",
    "summary": "Run a state or folder action on one or more messages or threads."
  },
  {
    "operationId": "undoMailAction",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/actions/undo",
    "permission": "mail:write",
    "summary": "Undo a recent bulk mail action using its undo token."
  },
  {
    "operationId": "markAllMailRead",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/actions/mark-all-read",
    "permission": "mail:write",
    "summary": "Mark all matching unread messages in a mailbox as read."
  },
  {
    "operationId": "snoozeMail",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/snooze",
    "permission": "mail:write",
    "summary": "Snooze one or more conversations until a future timestamp."
  },
  {
    "operationId": "unsnoozeMail",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/unsnooze",
    "permission": "mail:write",
    "summary": "Return snoozed conversations to the inbox immediately."
  },
  {
    "operationId": "deleteMessageForever",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/messages/{messageId}/delete-forever",
    "permission": "mail:write",
    "summary": "Permanently delete a message that is already in Trash."
  },
  {
    "operationId": "listDrafts",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts",
    "permission": "mail:write",
    "summary": "List drafts authored by this caller."
  },
  {
    "operationId": "saveDraft",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts",
    "permission": "mail:write",
    "summary": "Create or update a draft."
  },
  {
    "operationId": "getDraft",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts/{draftId}",
    "permission": "mail:write",
    "summary": "Read one draft including its attachment metadata."
  },
  {
    "operationId": "discardDraft",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts/{draftId}/discard",
    "permission": "mail:write",
    "summary": "Discard a draft and delete its attachments."
  },
  {
    "operationId": "addDraftAttachment",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts/{draftId}/attachments",
    "permission": "mail:write",
    "summary": "Attach a file to a draft."
  },
  {
    "operationId": "getDraftAttachment",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts/{draftId}/attachments/{attachmentId}",
    "permission": "mail:write",
    "summary": "Download one attachment from a draft."
  },
  {
    "operationId": "removeDraftAttachment",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/drafts/{draftId}/attachments/{attachmentId}/remove",
    "permission": "mail:write",
    "summary": "Remove an attachment from a draft."
  },
  {
    "operationId": "previewCompose",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/compose/preview",
    "permission": "mail:write",
    "summary": "Evaluate outgoing mail rules before sending."
  },
  {
    "operationId": "sendMail",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/sends",
    "permission": "mail:send",
    "summary": "Send an email idempotently using a client-chosen operationId."
  },
  {
    "operationId": "getSendStatus",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/sends/{operationId}",
    "permission": "mail:send",
    "summary": "Check the status of an idempotent send operation."
  },
  {
    "operationId": "cancelPendingSend",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/sends/{operationId}/cancel",
    "permission": "mail:send",
    "summary": "Cancel a pending undo-send before it is dispatched."
  },
  {
    "operationId": "retryFailedOutbound",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/outbox/{outboxId}/retry",
    "permission": "mail:send",
    "summary": "Retry a failed outbound message in place."
  },
  {
    "operationId": "listContacts",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts",
    "permission": "contacts:read",
    "summary": "List the saved contacts in a mailbox, by name."
  },
  {
    "operationId": "createContact",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts",
    "permission": "contacts:write",
    "summary": "Save a new contact."
  },
  {
    "operationId": "getContact",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts/{contactId}",
    "permission": "contacts:read",
    "summary": "Read one saved contact."
  },
  {
    "operationId": "getContactBatch",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts/batch",
    "permission": "contacts:read",
    "summary": "Read up to 200 saved contacts at once."
  },
  {
    "operationId": "getContactBook",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contact-book",
    "permission": "contacts:read",
    "summary": "Check whether a mailbox's contacts have changed."
  },
  {
    "operationId": "listContactChanges",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contact-book/changes",
    "permission": "contacts:read",
    "summary": "List contacts added, edited or deleted since a sync token."
  },
  {
    "operationId": "getContactCards",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts/cards",
    "permission": "contacts:read",
    "summary": "Read the original cards of contacts saved by contacts apps."
  },
  {
    "operationId": "updateContact",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts/{contactId}/update",
    "permission": "contacts:write",
    "summary": "Change a saved contact."
  },
  {
    "operationId": "deleteContact",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/mail/mailboxes/{mailboxId}/contacts/{contactId}/delete",
    "permission": "contacts:write",
    "summary": "Delete a saved contact."
  },
  {
    "operationId": "listCalendars",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/calendars",
    "permission": "calendar:read",
    "summary": "List every calendar the person can see."
  },
  {
    "operationId": "listCalendarEvents",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/calendar-events",
    "permission": "calendar:read",
    "summary": "List what is on between two dates."
  },
  {
    "operationId": "createCalendarEvent",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendar-events",
    "permission": "calendar:write",
    "summary": "Add an event to a calendar."
  },
  {
    "operationId": "getCalendarEvent",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/calendar-events/{eventId}",
    "permission": "calendar:read",
    "summary": "Read one event."
  },
  {
    "operationId": "updateCalendarEvent",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendar-events/{eventId}/update",
    "permission": "calendar:write",
    "summary": "Change an event, or some dates of a repeating one."
  },
  {
    "operationId": "deleteCalendarEvent",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendar-events/{eventId}/delete",
    "permission": "calendar:write",
    "summary": "Delete an event, or some dates of a repeating one."
  },
  {
    "operationId": "listCalendarChanges",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/calendars/{calendarId}/changes",
    "permission": "calendar:read",
    "summary": "List events added, changed or deleted since a sync token."
  },
  {
    "operationId": "getCalendarFiles",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendars/{calendarId}/files/batch",
    "permission": "calendar:read",
    "summary": "Read up to 200 events at once as iCalendar files."
  },
  {
    "operationId": "saveCalendarFile",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendars/{calendarId}/files/save",
    "permission": "calendar:write",
    "summary": "Save an event from an iCalendar file."
  },
  {
    "operationId": "deleteCalendarFile",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/calendars/{calendarId}/files/delete",
    "permission": "calendar:write",
    "summary": "Delete an event by its file name."
  },
  {
    "operationId": "listDispatchSpaces",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/spaces",
    "permission": "dispatch:read",
    "summary": "List the Dispatch spaces this person can use, with their role and space used."
  },
  {
    "operationId": "listDispatchItems",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items",
    "permission": "dispatch:read",
    "summary": "List or search files and folders in a Dispatch space, its Trash, or items shared with you."
  },
  {
    "operationId": "resolveDispatchPath",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/resolve",
    "permission": "dispatch:read",
    "summary": "Resolve an absolute path to an active file or folder ID and kind."
  },
  {
    "operationId": "getDispatchItem",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/{itemId}",
    "permission": "dispatch:read",
    "summary": "Get one Dispatch file or folder, with its folder path and checksum."
  },
  {
    "operationId": "getDispatchPreview",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/{itemId}/preview",
    "permission": "dispatch:read",
    "summary": "Get a short-lived link to view an image, PDF or text file."
  },
  {
    "operationId": "getDispatchDownload",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/{itemId}/download",
    "permission": "dispatch:read",
    "summary": "Get a short-lived link to download one file."
  },
  {
    "operationId": "createDispatchFolder",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/folders",
    "permission": "dispatch:add",
    "summary": "Create a folder in a Dispatch space."
  },
  {
    "operationId": "startDispatchUpload",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/uploads",
    "permission": "dispatch:add",
    "summary": "Start uploading one file to Dispatch and get signed links for its parts."
  },
  {
    "operationId": "signDispatchUploadParts",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/uploads/{sessionId}/parts",
    "permission": "dispatch:add",
    "summary": "Get signed links for more parts of an upload."
  },
  {
    "operationId": "completeDispatchUpload",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/uploads/{sessionId}/complete",
    "permission": "dispatch:add",
    "summary": "Finish an upload once every part is sent."
  },
  {
    "operationId": "abortDispatchUpload",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/uploads/{sessionId}/abort",
    "permission": "dispatch:add",
    "summary": "Cancel an unfinished upload and free its reserved space."
  },
  {
    "operationId": "trashDispatchItems",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/trash",
    "permission": "dispatch:remove",
    "summary": "Move up to 200 Dispatch files or folders to Trash."
  },
  {
    "operationId": "restoreDispatchItems",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/restore",
    "permission": "dispatch:remove",
    "summary": "Restore up to 200 Dispatch files or folders from Trash."
  },
  {
    "operationId": "listDispatchShareLinks",
    "method": "GET",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/{itemId}/share-links",
    "permission": "dispatch:share",
    "summary": "List the share links on a Dispatch file or folder."
  },
  {
    "operationId": "createDispatchShareLink",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/items/{itemId}/share-links",
    "permission": "dispatch:share",
    "summary": "Make a share link so people outside the workspace can open a file or folder."
  },
  {
    "operationId": "revokeDispatchShareLink",
    "method": "POST",
    "path": "/v1/workspaces/{workspaceId}/dispatch/share-links/{linkId}/revoke",
    "permission": "dispatch:share",
    "summary": "Turn off a share link at once."
  }
] as const

export type ApiOperationId = (typeof API_OPERATIONS)[number]['operationId']

export const API_FOLDERS = ["inbox","starred","snoozed","sent","archive","junk","trash","all"] as const

export type ApiFolder = (typeof API_FOLDERS)[number]

export const API_MAIL_ACTIONS = ["read","unread","star","unstar","archive","trash","inbox","junk","not_junk","move","add_label","remove_label"] as const

export type ApiMailAction = (typeof API_MAIL_ACTIONS)[number]

export const API_ERROR_CODES = ["invalid_request","unauthenticated","forbidden","not_found","method_not_allowed","conflict","rate_limited","maintenance","unavailable"] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

export const SCHEMA_FIELDS = {
  "MessageSummary": [
    "id",
    "mailboxId",
    "threadId",
    "folder",
    "direction",
    "from",
    "recipients",
    "subject",
    "preview",
    "receivedAt",
    "unread",
    "starred",
    "snoozeUntil",
    "labelIds",
    "attachmentCount"
  ],
  "Mailbox": [
    "id",
    "kind",
    "name",
    "address",
    "addresses",
    "unreadCount",
    "unreadCountScope"
  ],
  "Workspace": [
    "id",
    "slug",
    "name",
    "role",
    "membership",
    "access"
  ],
  "DispatchItem": [
    "id",
    "spaceId",
    "parentId",
    "kind",
    "name",
    "mimeType",
    "sizeBytes",
    "createdByUserId",
    "updatedByUserId",
    "trashedAt",
    "purgeAfterAt",
    "createdAt",
    "updatedAt",
    "versionCount",
    "sha256",
    "path",
    "sharedWithMe"
  ],
  "Contact": [
    "id",
    "fileName",
    "revision",
    "updatedAt",
    "name",
    "firstName",
    "lastName",
    "company",
    "notes",
    "tags",
    "emails",
    "phones",
    "customFields"
  ]
} as const
