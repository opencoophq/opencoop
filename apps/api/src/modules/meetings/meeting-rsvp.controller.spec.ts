// documents.service transitively imports @react-pdf/renderer (ESM-only) — mock it
// before any import that could trigger the chain.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { MeetingRsvpController } from './meeting-rsvp.controller';

describe('MeetingRsvpController.getDetails — hideBranding (CD-11)', () => {
  function attendance(plan: string, hideBranding: boolean) {
    return {
      rsvpStatus: 'PENDING',
      rsvpAt: null,
      meeting: {
        id: 'm-1',
        title: 'AV',
        scheduledAt: new Date('2026-05-09T08:00:00.000Z'),
        location: null,
        durationMinutes: 90,
        format: 'PHYSICAL',
        type: 'ANNUAL',
        agendaItems: [],
        coop: {
          id: 'c-1',
          name: 'Coop',
          slug: 'coop',
          logoUrl: null,
          coopEmail: 'info@coop.be',
          plan,
          hideBranding,
        },
      },
      shareholder: { id: 's-1', firstName: 'Jan', lastName: 'Peeters' },
    };
  }

  function controllerFor(att: unknown) {
    const rsvp = { resolveToken: jest.fn().mockResolvedValue(att) };
    return new MeetingRsvpController(rsvp as never, {} as never, {} as never);
  }

  it('returns hideBranding true for a Professional coop that hides branding', async () => {
    const r = await controllerFor(attendance('PROFESSIONAL', true)).getDetails('tok');
    expect(r.hideBranding).toBe(true);
  });

  it.each([
    ['PROFESSIONAL', false],
    ['ESSENTIALS', true],
    ['FREE', true],
  ])('returns hideBranding false for plan %s with stored %s', async (plan, stored) => {
    const r = await controllerFor(attendance(plan, stored)).getDetails('tok');
    expect(r.hideBranding).toBe(false);
  });

  it('keeps plan and the stored flag out of the coop object', async () => {
    const r = await controllerFor(attendance('PROFESSIONAL', true)).getDetails('tok');
    expect(r.coop).toEqual({
      id: 'c-1',
      name: 'Coop',
      slug: 'coop',
      logoUrl: null,
      coopEmail: 'info@coop.be',
    });
  });
});
