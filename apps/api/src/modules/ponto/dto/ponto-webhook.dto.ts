/**
 * Isabel webhook body. The event type is `data.type`; account, organization and
 * synchronization ids are in `data.relationships.*.data.id`.
 */
export interface PontoWebhookPayload {
  data: {
    id: string;
    type: string;
    attributes?: { createdAt?: string; count?: number };
    relationships?: {
      account?: { data?: { id?: string } };
      organization?: { data?: { id?: string } };
      synchronization?: { data?: { id?: string } };
    };
  };
}

export interface PontoWebhookEvent {
  id: string;
  type: string;
  accountId?: string;
  organizationId?: string;
  synchronizationId?: string;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,100}$/;

function relationshipId(
  relationships: Record<string, unknown> | undefined,
  name: string,
): string | undefined {
  const rel = relationships?.[name] as { data?: { id?: unknown } } | undefined;
  const id = rel?.data?.id;
  return typeof id === 'string' && SAFE_ID.test(id) ? id : undefined;
}

/** Reads the fields we use from a verified body. Null when the shape is wrong. */
export function parsePontoWebhookEvent(body: unknown): PontoWebhookEvent | null {
  const data = (body as { data?: unknown } | null)?.data as
    | { id?: unknown; type?: unknown; relationships?: unknown }
    | undefined;
  if (!data || typeof data !== 'object') return null;
  if (typeof data.id !== 'string' || typeof data.type !== 'string') return null;
  const relationships =
    data.relationships && typeof data.relationships === 'object'
      ? (data.relationships as Record<string, unknown>)
      : undefined;
  return {
    id: data.id,
    type: data.type,
    accountId: relationshipId(relationships, 'account'),
    organizationId: relationshipId(relationships, 'organization'),
    synchronizationId: relationshipId(relationships, 'synchronization'),
  };
}
