// documents.service transitively imports @react-pdf/renderer (ESM-only) — mock it
// before any import that could trigger the chain.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { MeetingRsvpController } from './meeting-rsvp.controller';
import type { ProEntitlementCoop } from '../custom-domains/pro-entitlement';
import { ENTITLEMENT, withPlan } from '../../test-utils/pro-entitlement';

describe('MeetingRsvpController.getDetails — hideBranding (CD-11)', () => {
  function attendance(entitlement: ProEntitlementCoop, hideBranding: boolean) {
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
          ...entitlement,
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
    const r = await controllerFor(attendance(withPlan('PROFESSIONAL'), true)).getDetails('tok');
    expect(r.hideBranding).toBe(true);
  });

  it.each([
    ['PROFESSIONAL', false, withPlan('PROFESSIONAL')],
    ['ESSENTIALS', true, withPlan('ESSENTIALS')],
    ['FREE', true, withPlan('FREE')],
    ['lapsed PROFESSIONAL', true, ENTITLEMENT.proLapsed],
    ['PROFESSIONAL with expired trial', true, ENTITLEMENT.proTrialExpired],
  ])(
    'returns hideBranding false for plan %s with stored %s',
    async (_label, stored, entitlement) => {
      const r = await controllerFor(attendance(entitlement, stored)).getDetails('tok');
      expect(r.hideBranding).toBe(false);
    },
  );

  it('keeps plan and the stored flag out of the coop object', async () => {
    const r = await controllerFor(attendance(withPlan('PROFESSIONAL'), true)).getDetails('tok');
    expect(r.coop).toEqual({
      id: 'c-1',
      name: 'Coop',
      slug: 'coop',
      logoUrl: null,
      coopEmail: 'info@coop.be',
    });
  });
});
