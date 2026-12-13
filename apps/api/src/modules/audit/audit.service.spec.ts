import { AuditService, NOTE_TEXT_HIDDEN } from './audit.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('AuditService.findByCoop', () => {
  const prisma = {
    auditLog: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
  };

  const service = new AuditService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns Prisma JSON change rows as field, oldValue, and newValue objects', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      {
        id: 'audit-1',
        changes: [
          {
            field: 'email',
            oldValue: null,
            newValue: { primary: 'ada@example.com' },
          },
        ],
      },
    ]);
    prisma.auditLog.count.mockResolvedValue(1);

    const result = await service.findByCoop('coop-1');

    expect(result.items[0].changes).toEqual([
      {
        field: 'email',
        oldValue: null,
        newValue: { primary: 'ada@example.com' },
      },
    ]);
    expect(result).toMatchObject({ total: 1, page: 1, limit: 50, totalPages: 1 });
  });
});

describe('AuditService readers hide internal note text', () => {
  const rows = () => [
    {
      id: 'a1',
      entity: 'ShareholderNote',
      changes: [
        { field: 'shareholderId', oldValue: null, newValue: 's1' },
        { field: 'body', oldValue: 'Oude tekst', newValue: 'Nieuwe tekst' },
      ],
    },
    {
      id: 'a2',
      entity: 'ShareholderNote',
      changes: [{ field: 'body', oldValue: null, newValue: 'Eerste tekst' }],
    },
    {
      id: 'a3',
      entity: 'Message',
      changes: [{ field: 'body', oldValue: null, newValue: 'Gewone berichttekst' }],
    },
  ];
  const prisma = { auditLog: { findMany: jest.fn(), count: jest.fn() } };
  const service = new AuditService(prisma as unknown as PrismaService);

  it.each(['findByCoop', 'findAll'] as const)('%s replaces note body text only', async (method) => {
    prisma.auditLog.findMany.mockResolvedValue(rows());
    prisma.auditLog.count.mockResolvedValue(3);

    const result =
      method === 'findByCoop' ? await service.findByCoop('c1') : await service.findAll({});
    const json = JSON.stringify(result.items);

    expect(json).not.toContain('Oude tekst');
    expect(json).not.toContain('Nieuwe tekst');
    expect(json).not.toContain('Eerste tekst');
    expect(result.items[0].changes).toEqual([
      { field: 'shareholderId', oldValue: null, newValue: 's1' },
      { field: 'body', oldValue: NOTE_TEXT_HIDDEN, newValue: NOTE_TEXT_HIDDEN },
    ]);
    expect(result.items[1].changes).toEqual([
      { field: 'body', oldValue: null, newValue: NOTE_TEXT_HIDDEN },
    ]);
    expect(json).toContain('Gewone berichttekst');
  });
});
