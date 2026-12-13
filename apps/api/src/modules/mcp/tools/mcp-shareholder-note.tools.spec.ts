import { Test } from '@nestjs/testing';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { BillingService } from '../../billing/billing.service';
import { CoopPermissionsService } from '../../../common/utils/coop-permissions';
import { ShareholderNotesService } from '../../shareholder-notes/shareholder-notes.service';
import { McpAuthStore } from '../mcp-auth.store';
import { McpToolkit } from '../mcp-toolkit';
import {
  addShareholderNoteParameters,
  listShareholderNotesParameters,
  McpShareholderNoteTools,
} from './mcp-shareholder-note.tools';

describe('McpShareholderNoteTools', () => {
  let tools: McpShareholderNoteTools;
  let keyScope: 'READ_ONLY' | 'READ_WRITE' = 'READ_WRITE';
  let keyCoopId: string | null = 'coop-from-auth';
  const auth = {
    getUserId: () => 'u1',
    getCoopId: () => keyCoopId,
    getApiKeyId: () => 'k1',
    getScope: () => keyScope,
  };
  const permissions = { permissionsWithRole: jest.fn() };
  const billing = { isReadOnly: jest.fn() };
  const notes = { list: jest.fn(), create: jest.fn(), labelForApiKey: jest.fn() };

  const view = {
    id: 'n1',
    shareholderId: 's1',
    body: 'Adreswijziging ontvangen.',
    authorLabel: 'Bot sleutel',
    isOwn: true,
    source: 'mcp',
    createdAt: '2026-12-13T10:00:00.000Z',
    updatedAt: '2026-12-13T10:00:00.000Z',
    edited: false,
    canEdit: true,
    canDelete: true,
  };

  const grant = (perms: Record<string, boolean>, role = 'COOP_ADMIN') =>
    permissions.permissionsWithRole.mockResolvedValue({ permissions: perms, role });

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        McpShareholderNoteTools,
        McpToolkit,
        { provide: McpAuthStore, useValue: auth },
        { provide: CoopPermissionsService, useValue: permissions },
        { provide: BillingService, useValue: billing },
        { provide: ShareholderNotesService, useValue: notes },
      ],
    }).compile();
    tools = module.get(McpShareholderNoteTools);
    jest.clearAllMocks();
    keyScope = 'READ_WRITE';
    keyCoopId = 'coop-from-auth';
    grant({ canManageShareholders: true, canViewPII: true });
    billing.isReadOnly.mockResolvedValue(false);
    notes.list.mockResolvedValue({ items: [view], nextCursor: null });
    notes.create.mockResolvedValue(view);
    notes.labelForApiKey.mockResolvedValue('Bot sleutel');
  });

  it('registers the tools under their exact names', () => {
    const names = ['listShareholderNotes', 'addShareholderNote'].map(
      (method) =>
        Reflect.getMetadata(
          'mcp:tool',
          McpShareholderNoteTools.prototype[method as keyof McpShareholderNoteTools],
        )?.name,
    );
    expect(names).toEqual(['list_shareholder_notes', 'add_shareholder_note']);
  });

  it('lists notes of the key coop without per-caller UI flags', async () => {
    const result = await tools.listShareholderNotes({ shareholderId: 's1', limit: 10 });

    expect(notes.list).toHaveBeenCalledWith(
      'coop-from-auth',
      's1',
      { userId: 'u1', isSystemAdmin: false, canManageAdmins: false },
      { limit: 10, cursor: undefined },
    );
    expect(result).toEqual({
      items: [
        {
          id: 'n1',
          shareholderId: 's1',
          body: 'Adreswijziging ontvangen.',
          authorLabel: 'Bot sleutel',
          source: 'mcp',
          createdAt: '2026-12-13T10:00:00.000Z',
          updatedAt: '2026-12-13T10:00:00.000Z',
          edited: false,
        },
      ],
      nextCursor: null,
    });
  });

  it('adds a note with source mcp and the key name as author', async () => {
    const result = await tools.addShareholderNote({ shareholderId: 's1', body: 'Belde terug.' });

    expect(notes.labelForApiKey).toHaveBeenCalledWith('k1');
    expect(notes.create).toHaveBeenCalledWith(
      'coop-from-auth',
      's1',
      { userId: 'u1', isSystemAdmin: false, canManageAdmins: false },
      'Belde terug.',
      { source: 'mcp', authorLabel: 'Bot sleutel' },
      { ipAddress: 'mcp', userAgent: 'mcp-api-key:k1' },
    );
    expect(result).not.toHaveProperty('canEdit');
    expect(result).toMatchObject({ source: 'mcp', authorLabel: 'Bot sleutel' });
  });

  it('refuses both tools for a READ_ONLY key, the list included', async () => {
    keyScope = 'READ_ONLY';

    for (const call of [
      tools.listShareholderNotes({ shareholderId: 's1' }),
      tools.addShareholderNote({ shareholderId: 's1', body: 'x' }),
    ]) {
      await expect(call).rejects.toBeInstanceOf(McpError);
      await expect(call).rejects.toThrow('This API key is read-only');
    }
    expect(notes.list).not.toHaveBeenCalled();
    expect(notes.create).not.toHaveBeenCalled();
  });

  it('refuses a platform key', async () => {
    keyCoopId = null;
    keyScope = 'READ_ONLY';
    await expect(tools.listShareholderNotes({ shareholderId: 's1' })).rejects.toThrow(
      'This API key is read-only',
    );
    expect(notes.list).not.toHaveBeenCalled();
  });

  it.each([
    ['canManageShareholders', { canViewPII: true }],
    ['canViewPII', { canManageShareholders: true, canViewPII: false }],
  ])('requires %s for both tools', async (_missing, perms) => {
    grant(perms);
    await expect(tools.listShareholderNotes({ shareholderId: 's1' })).rejects.toThrow(
      'Insufficient permissions',
    );
    await expect(tools.addShareholderNote({ shareholderId: 's1', body: 'x' })).rejects.toThrow(
      'Insufficient permissions',
    );
    expect(notes.list).not.toHaveBeenCalled();
    expect(notes.create).not.toHaveBeenCalled();
  });

  it('lists on a read-only subscription but refuses to add', async () => {
    billing.isReadOnly.mockResolvedValue(true);

    await expect(tools.listShareholderNotes({ shareholderId: 's1' })).resolves.toBeDefined();
    await expect(tools.addShareholderNote({ shareholderId: 's1', body: 'x' })).rejects.toThrow(
      'Your subscription has expired',
    );
    expect(notes.create).not.toHaveBeenCalled();
  });

  it('accepts no coopId or author argument', () => {
    expect(() =>
      listShareholderNotesParameters.parse({ shareholderId: 's1', coopId: 'other' }),
    ).toThrow();
    expect(() =>
      addShareholderNoteParameters.parse({ shareholderId: 's1', body: 'x', authorLabel: 'Jan' }),
    ).toThrow();
  });
});
