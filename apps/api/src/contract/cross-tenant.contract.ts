import type { INestApplication } from '@nestjs/common';

/** Queues the app registers. A queue missing here would try to reach Redis at boot. */
export const BULL_QUEUES = [
  'audience-sync',
  'email',
  'meetings-convocation',
  'meetings-reminder',
  'ponto',
] as const;

// Floors well under today's counts (202 admin routes, 3 external routes, 100+ tools).
// They catch an enumeration that silently found nothing, not a removed route.
export const MIN_ADMIN_ROUTES = 150;
export const MIN_EXTERNAL_ROUTES = 3;
export const MIN_MCP_TOOLS = 80;

/** Ids and identifiers of the rows seeded in one coop (A and B get the same set). */
export interface CoopIds {
  coop: string;
  shareholder: string;
  delegate: string;
  shareholderEmail: string;
  shareholderName: string;
  shareClass: string;
  project: string;
  registration: string;
  bankImport: string;
  bankTransaction: string;
  dividendPeriod: string;
  dividendPayout: string;
  meeting: string;
  agendaItem: string;
  resolution: string;
  proxy: string;
  meetingDocument: string;
  kioskSession: string;
  channel: string;
  channelSlug: string;
  conversation: string;
  message: string;
  chargeCard: string;
  chargeCardNotificationRecipient: string;
  volunteer: string;
  coopAdmin: string;
  user: string;
  role: string;
  invitation: string;
  apiKey: string;
  shareholderDocument: string;
}

type RowKey = keyof CoopIds;

export interface Route {
  method: string;
  path: string;
}

/** Every route the Express router serves, as Nest registered it. */
export function routesOf(app: INestApplication): Route[] {
  const router = app.getHttpAdapter().getInstance()._router;
  const routes: Route[] = [];
  for (const layer of router.stack as any[]) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      if (method === '_all') continue;
      routes.push({ method, path: layer.route.path });
    }
  }
  return routes;
}

/** The B row an `:id` stands for, from the path segment before it. */
const ID_BY_SEGMENT: Record<string, RowKey> = {
  'api-keys': 'apiKey',
  'bank-transactions': 'bankTransaction',
  'charge-cards': 'chargeCard',
  dividends: 'dividendPeriod',
  meetings: 'meeting',
  projects: 'project',
  // charge-card-notifications/recipients/:id
  recipients: 'chargeCardNotificationRecipient',
  registrations: 'registration',
  'share-classes': 'shareClass',
  shareholders: 'shareholder',
  volunteers: 'volunteer',
};

/** Named route params. A string value is a fixed non-id value, not a B row. */
const NAMED_PARAMS: Record<string, RowKey | { fixed: string }> = {
  adminId: 'coopAdmin',
  channelId: 'channel',
  conversationId: 'conversation',
  dividendPayoutId: 'dividendPayout',
  docId: 'meetingDocument',
  documentId: 'shareholderDocument',
  invitationId: 'invitation',
  itemId: 'agendaItem',
  messageId: 'message',
  proxyId: 'proxy',
  registrationId: 'registration',
  resId: 'resolution',
  roleId: 'role',
  sessionId: 'kioskSession',
  shareholderId: 'shareholder',
  type: { fixed: 'shareholder-register' },
};

export interface ResolvedPath {
  path: string;
  /** How many params name a row (not coopId, not a fixed value). */
  resourceCount: number;
  /** The names of those params, in path order. */
  resourceParams: string[];
  /** Values the request carries, so an echo of them is not counted as a leak. */
  sent: string[];
}

/**
 * Fills a route path: `:coopId` gets `coopId`, the n-th row param the row from
 * `pick(n)`. Throws for a param this file cannot map, so a new route with a new param
 * fails the test until the param is added here.
 */
export function resolvePath(
  path: string,
  coopId: string,
  pick: (resourceIndex: number) => CoopIds,
): ResolvedPath {
  const segments = path.split('/');
  let resourceCount = 0;
  const resourceParams: string[] = [];
  const sent: string[] = [coopId];
  const out = segments.map((segment, i) => {
    if (!segment.startsWith(':')) return segment;
    const name = segment.slice(1);
    if (name === 'coopId') return coopId;
    let key: RowKey | { fixed: string } | undefined;
    if (name === 'id') key = ID_BY_SEGMENT[segments[i - 1]];
    else key = NAMED_PARAMS[name];
    if (!key) {
      throw new Error(`no row for ":${name}" after "${segments[i - 1]}"`);
    }
    if (typeof key === 'object') return key.fixed;
    const value = pick(resourceCount)[key];
    resourceCount += 1;
    resourceParams.push(name);
    sent.push(value);
    return value;
  });
  return { path: out.join('/'), resourceCount, resourceParams, sent };
}

export function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * True when `body` contains coop B's marker after removing every value the request sent
 * (an echo of the caller's own input is not B data).
 */
export function bMarkerIn(body: string, marker: string, sent: string[]): boolean {
  let text = body;
  for (const value of sent) {
    if (!value) continue;
    text = text.split(value).join('');
    // JSON-encoded and URL-encoded echoes of the same value.
    text = text.split(JSON.stringify(value).slice(1, -1)).join('');
    text = text.split(encodeURIComponent(value)).join('');
  }
  return text.toLowerCase().includes(marker.toLowerCase());
}

/** MCP tool arguments that hold a coop B row id, by argument name. */
const MCP_ID_ARGS: Record<string, RowKey> = {
  agendaItemId: 'agendaItem',
  bankImportId: 'bankImport',
  bankTransactionId: 'bankTransaction',
  channelId: 'channel',
  chargeCardId: 'chargeCard',
  conversationId: 'conversation',
  delegateShareholderId: 'delegate',
  dividendPayoutId: 'dividendPayout',
  dividendPeriodId: 'dividendPeriod',
  docId: 'meetingDocument',
  documentId: 'meetingDocument',
  // Audit log filter: the entity is a shareholder of coop B.
  entityId: 'shareholder',
  existingDocumentId: 'shareholderDocument',
  fromShareholderId: 'shareholder',
  grantorShareholderId: 'shareholder',
  itemId: 'agendaItem',
  meetingId: 'meeting',
  messageId: 'message',
  periodId: 'dividendPeriod',
  projectId: 'project',
  proxyId: 'proxy',
  // A guardian user: coop B's admin user, who is no member of coop A.
  registeredByShareholderId: 'delegate',
  registeredByUserId: 'user',
  registrationId: 'registration',
  resolutionId: 'resolution',
  shareClassId: 'shareClass',
  shareholderId: 'shareholder',
  targetShareholderId: 'delegate',
  toShareholderId: 'delegate',
  volunteerId: 'volunteer',
};

/** Arguments named like ids that are not row ids (national and external numbers). */
const MCP_NOT_ROW_IDS = new Set(['nationalId', 'companyId', 'ecoPowerId']);

/** For a tool's plain `id` argument: the noun in the tool name names the row. */
const MCP_ID_BY_TOOL_NOUN: [RegExp, RowKey][] = [
  [/agenda_item/, 'agendaItem'],
  [/channel/, 'channel'],
  [/conversation/, 'conversation'],
  [/dividend/, 'dividendPeriod'],
  [/meeting_document/, 'meetingDocument'],
  [/meeting|minutes|convocation|attendance|attendee|check_in|rsvp|resolution|votes/, 'meeting'],
  [/project/, 'project'],
  [/proxy|proxies/, 'proxy'],
  [/registration|payment/, 'registration'],
  [/share_class/, 'shareClass'],
  [/shareholder|household|certificate|minors/, 'shareholder'],
  [/volunteer/, 'volunteer'],
  [/charge_card/, 'chargeCard'],
  [/bank_transaction/, 'bankTransaction'],
  [/message_draft/, 'conversation'],
];

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  anyOf?: JsonSchema[];
  format?: string;
  minimum?: number;
  minLength?: number;
}

function sampleValue(schema: JsonSchema | undefined): unknown {
  if (!schema) return 'x';
  if (schema.enum?.length) return schema.enum[0];
  if (schema.anyOf?.length) return sampleValue(schema.anyOf[0]);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  switch (type) {
    case 'integer':
    case 'number':
      return Math.max(1, schema.minimum ?? 1);
    case 'boolean':
      return false;
    case 'array':
      return [];
    case 'object': {
      const obj: Record<string, unknown> = {};
      for (const key of schema.required ?? []) obj[key] = sampleValue(schema.properties?.[key]);
      return obj;
    }
    default:
      if (schema.format === 'date-time') return '2026-06-01T10:00:00.000Z';
      if (schema.format === 'date') return '2026-06-01';
      if (schema.format === 'email') return 'contract@example.test';
      return 'x'.repeat(Math.max(1, schema.minLength ?? 1));
  }
}

export interface ToolArgs {
  args: Record<string, unknown>;
  /** How many arguments name a row. */
  idArgCount: number;
  /** The names of those arguments, in schema order. */
  idArgNames: string[];
  sent: string[];
}

/**
 * Arguments for an MCP tool. `bAt` is the index of the id argument that gets coop B's row;
 * every other required id argument gets coop A's row. An optional id argument is sent
 * only when it is the one under test, so a coop A value in another optional argument
 * cannot take precedence over the B id and hide it. With `bAt` null, every id argument
 * is sent with A's row (to count them). Every other required argument gets a plain valid
 * value. Throws for an id-like argument this file cannot map.
 */
export function argsForTool(
  tool: { name: string; inputSchema?: JsonSchema },
  bAt: number | null,
  a: CoopIds,
  b: CoopIds,
): ToolArgs {
  const props = tool.inputSchema?.properties ?? {};
  const required = new Set(tool.inputSchema?.required ?? []);
  const args: Record<string, unknown> = {};
  const sent: string[] = [];
  let idArgCount = 0;
  const idArgNames: string[] = [];
  for (const [name, schema] of Object.entries(props)) {
    if (MCP_NOT_ROW_IDS.has(name)) {
      if (required.has(name)) args[name] = sampleValue(schema);
      continue;
    }
    let key: RowKey | undefined;
    let many = false;
    if (name === 'id') {
      key = MCP_ID_BY_TOOL_NOUN.find(([re]) => re.test(tool.name))?.[1];
      if (!key) throw new Error(`no row for argument "id"`);
    } else if (/Id$/.test(name)) {
      key = MCP_ID_ARGS[name];
      if (!key) throw new Error(`no row for argument "${name}"`);
    } else if (/Ids$/.test(name)) {
      key = MCP_ID_ARGS[name.slice(0, -1)];
      if (!key) throw new Error(`no row for argument "${name}"`);
      many = true;
    }
    if (key) {
      const index = idArgCount;
      idArgCount += 1;
      idArgNames.push(name);
      if (bAt !== null && index !== bAt && !required.has(name)) continue;
      const value = (index === bAt ? b : a)[key];
      args[name] = many ? [value] : value;
      sent.push(value);
    } else if (required.has(name)) {
      args[name] = sampleValue(schema);
    }
  }
  return { args, idArgCount, idArgNames, sent };
}
