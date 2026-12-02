jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('./reports.service', () => ({
  ReportsService: class ReportsServiceMock {},
}));
jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import 'reflect-metadata';
import { CanActivate, ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminController } from './admin.controller';
import { CoopsService } from '../coops/coops.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';

/**
 * A coop admin must not change Coop.country: only PUT /system/coops/:id takes
 * it. The settings route binds UpdateCoopDto, which has no country, so the
 * global pipe (same options as main.ts) refuses the field with a 400.
 */
describe('PUT /admin/coops/:coopId/settings refuses country', () => {
  let app: INestApplication;
  let baseUrl: string;
  const coopsService = { update: jest.fn().mockResolvedValue({ id: 'coop-1' }) };

  const asCoopAdmin: CanActivate = {
    canActivate(ctx: ExecutionContext) {
      ctx.switchToHttp().getRequest().user = { id: 'admin-1', role: 'COOP_ADMIN' };
      return true;
    },
  };
  const allow: CanActivate = { canActivate: () => true };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [{ provide: CoopsService, useValue: coopsService }],
    })
      .useMocker(() => ({}))
      .overrideGuard(JwtAuthGuard)
      .useValue(asCoopAdmin)
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideGuard(CoopGuard)
      .useValue(allow)
      .overrideGuard(SubscriptionGuard)
      .useValue(allow)
      .overrideGuard(PermissionGuard)
      .useValue(allow)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  const put = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/admin/coops/coop-1/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('returns 400 and writes nothing when the body has country', async () => {
    const res = await put({ name: 'Zonnecoop', country: 'NL' });

    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('country');
    expect(coopsService.update).not.toHaveBeenCalled();
  });

  it('still saves a body without country', async () => {
    const res = await put({ name: 'Zonnecoop' });

    expect(res.status).toBe(200);
    expect(coopsService.update).toHaveBeenCalledWith(
      'coop-1',
      expect.objectContaining({ name: 'Zonnecoop' }),
      'admin-1',
      expect.anything(),
      expect.anything(),
    );
  });
});
