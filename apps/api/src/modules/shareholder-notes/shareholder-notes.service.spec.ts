import { HttpException } from '@nestjs/common';
import { mayModifyNote, normaliseNoteBody } from './shareholder-notes.service';

describe('shareholder notes service helpers', () => {
  const body = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return {
        status: (err as HttpException).getStatus(),
        body: (err as HttpException).getResponse(),
      };
    }
    throw new Error('expected an error');
  };

  it('answers a bad body with the contract shape { statusCode, code, message }', () => {
    expect(body(() => normaliseNoteBody(''))).toEqual({
      status: 400,
      body: expect.objectContaining({ statusCode: 400, code: 'NOTE_BODY_INVALID' }),
    });
  });

  it('trims before checking the 4000 limit', () => {
    expect(normaliseNoteBody(`  ${'a'.repeat(4000)}\n`)).toHaveLength(4000);
    expect(() => normaliseNoteBody('a'.repeat(4001))).toThrow();
  });

  it('gives edit rights to the author, canManageAdmins and SYSTEM_ADMIN only', () => {
    const base = { userId: 'u1', isSystemAdmin: false, canManageAdmins: false };
    expect(mayModifyNote({ authorUserId: 'u1' }, base)).toBe(true);
    expect(mayModifyNote({ authorUserId: 'u2' }, base)).toBe(false);
    expect(mayModifyNote({ authorUserId: null }, base)).toBe(false);
    expect(mayModifyNote({ authorUserId: 'u2' }, { ...base, canManageAdmins: true })).toBe(true);
    expect(mayModifyNote({ authorUserId: null }, { ...base, isSystemAdmin: true })).toBe(true);
  });
});
