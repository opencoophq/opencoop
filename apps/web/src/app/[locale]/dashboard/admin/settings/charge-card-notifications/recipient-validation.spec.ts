import { recipientErrorKey, validateRecipientEmail } from './recipient-validation';

describe('validateRecipientEmail', () => {
  const list = ['a@example.com'];
  it.each([
    ['', 'required'],
    ['   ', 'required'],
    ['geen-adres', 'invalid'],
    ['a@b', 'invalid'],
    ['a b@example.com', 'invalid'],
    ['A@Example.com', 'duplicate'],
    [' a@example.com ', 'duplicate'],
  ])('%j -> %s', (input, key) => {
    expect(validateRecipientEmail(input, list, 10)).toBe(key);
  });

  it('accepts a new valid address', () => {
    expect(validateRecipientEmail('nieuw@example.com', list, 10)).toBeNull();
  });

  it('refuses an 11th address', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `r${i}@example.com`);
    expect(validateRecipientEmail('elf@example.com', ten, 10)).toBe('limit');
  });
});

describe('recipientErrorKey', () => {
  it('maps the API codes and treats anything else as a failed save', () => {
    expect(recipientErrorKey('EMAIL_REQUIRED')).toBe('required');
    expect(recipientErrorKey('INVALID_EMAIL')).toBe('invalid');
    expect(recipientErrorKey('DUPLICATE_RECIPIENT')).toBe('duplicate');
    expect(recipientErrorKey('RECIPIENT_LIMIT')).toBe('limit');
    expect(recipientErrorKey(undefined)).toBe('saveFailed');
    expect(recipientErrorKey('SOMETHING_ELSE')).toBe('saveFailed');
  });
});
