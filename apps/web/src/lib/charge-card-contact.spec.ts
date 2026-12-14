import { deliveryAddressLines } from './charge-card-contact';

describe('deliveryAddressLines', () => {
  it('formats street, city and country lines', () => {
    expect(
      deliveryAddressLines({
        street: 'Kerkstraat',
        number: '12',
        box: '3',
        postalCode: '9000',
        city: 'Gent',
        country: 'BE',
      }),
    ).toEqual(['Kerkstraat 12 bus 3', '9000 Gent', 'BE']);
  });

  it('drops empty parts and uses the given box label', () => {
    expect(
      deliveryAddressLines(
        { street: ' Rue Haute ', number: null, box: 'B', city: 'Bruxelles' },
        'bte',
      ),
    ).toEqual(['Rue Haute bte B', 'Bruxelles']);
  });

  it('gives no lines for null, undefined, an empty or an invalid address', () => {
    expect(deliveryAddressLines(null)).toEqual([]);
    expect(deliveryAddressLines(undefined)).toEqual([]);
    expect(deliveryAddressLines({})).toEqual([]);
    expect(deliveryAddressLines({ street: '  ', city: 42 as unknown as string })).toEqual([]);
    expect(deliveryAddressLines('Kerkstraat 12' as never)).toEqual([]);
  });
});
