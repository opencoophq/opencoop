/**
 * Calls that may answer 2xx with one coop B id in them, keyed as the test reports them:
 * `METHOD /path [:param]` for routes, `tool [argument]` for MCP tools. Each entry says
 * why it is not a tenant leak. The response is still checked for coop B data, and coop
 * B's rows must stay unchanged.
 *
 * Ratchet: an entry that no longer matches a route or tool fails the test.
 */

const FILTER = 'A filter: a foreign id matches no coop A row, so the result is empty.';
const PARENT_NOT_CHECKED =
  "The handler ignores the parent meeting id and loads the child by its own id within the path coop, so it acts on coop A's own row. Not a tenant leak; the meeting/child pairing is not checked.";

export const ADMIN_ROUTE_ALLOWLIST: Record<string, string> = {
  'GET /admin/coops/:coopId/shareholders/:shareholderId/household/search-users [:shareholderId]':
    'Searches shareholders of the path coop only; the shareholder id is only excluded from the results.',
  'PATCH /admin/coops/:coopId/meetings/:id/agenda-items/:itemId [:id]': PARENT_NOT_CHECKED,
  'DELETE /admin/coops/:coopId/meetings/:id/agenda-items/:itemId [:id]': PARENT_NOT_CHECKED,
  'DELETE /admin/coops/:coopId/meetings/:id/proxies/:proxyId [:id]': PARENT_NOT_CHECKED,
  'POST /admin/coops/:coopId/meetings/:id/kiosk/:sessionId/end [:id]': PARENT_NOT_CHECKED,
};

export const MCP_SUCCESS_ALLOWLIST: Record<string, string> = {
  'list_shareholders [channelId]': FILTER,
  'list_registrations [shareholderId]': FILTER,
  'list_registrations [channelId]': FILTER,
  'list_bank_transactions [bankImportId]': FILTER,
  'list_audit_logs [entityId]': FILTER,
  'get_project_investment_report [projectId]': FILTER,
  'search_household_users [shareholderId]':
    'Searches shareholders of the key coop only; the shareholder id is only excluded from the results.',
  'preview_message_audience [projectId]':
    'The test sends audience type ALL (first enum value), which ignores projectId; the count is coop A only.',
  'preview_message_audience [shareholderIds]':
    'The test sends audience type ALL (first enum value), which ignores shareholderIds; the count is coop A only.',
  'create_conversation [shareholderId]':
    'The test sends type BROADCAST (first enum value), which ignores shareholderId; the audience is coop A only.',
  'preview_share_transfer [fromShareholderId]':
    'Writes nothing; the result is valid: false with "Source shareholder not found".',
  'preview_share_transfer [toShareholderId]':
    'Writes nothing; the result is valid: false with "Recipient shareholder not found".',
  'preview_share_transfer [shareClassId]':
    'Writes nothing; the result is valid: false with "Share class not found".',
  'delete_proxy [meetingId]': PARENT_NOT_CHECKED,
};

/**
 * Real cross-tenant findings, open until fixed. The test expects each one to reproduce:
 * when a fix lands, its entry fails the test until it is removed here. A new finding is
 * not added here; it fails the test.
 */
export const KNOWN_CROSS_TENANT_FINDINGS: Record<string, string> = {
  'create_conversation [existingDocumentIds]':
    "MessagesService.createConversation stores the ids as EXISTING_DOCUMENT attachments without checking that each ShareholderDocument belongs to the coop, so coop A's message can reference coop B's document. The download route refuses EXISTING_DOCUMENT attachments, so no file is served today. Same code path as POST /admin/coops/:coopId/conversations.",
  'reply_to_conversation [existingDocumentIds]':
    'MessagesService.addAdminReply has the same unchecked createMany as createConversation. Same code path as POST /admin/coops/:coopId/conversations/:conversationId/messages.',
  'update_shareholder [registeredByUserId]':
    'ShareholdersService.update accepts any user id as guardian (registeredByUserId) without checking the user belongs to the coop, so coop A can make a coop B user the guardian of a coop A shareholder; for a MINOR that user then passes the member-portal access check (shareholder-access.ts). registeredByShareholderId is checked. Same code path as PUT /admin/coops/:coopId/shareholders/:id.',
};

export function findStaleAllowlistEntries(routes: string[], tools: string[]): string[] {
  const routeSet = new Set(routes);
  const toolSet = new Set(tools);
  const routeOf = (key: string) => key.replace(/ \[[^\]]+\]$/, '');
  return [
    ...Object.keys(ADMIN_ROUTE_ALLOWLIST).filter((k) => !routeSet.has(routeOf(k))),
    ...[...Object.keys(MCP_SUCCESS_ALLOWLIST), ...Object.keys(KNOWN_CROSS_TENANT_FINDINGS)].filter(
      (k) => !toolSet.has(routeOf(k)),
    ),
  ];
}
