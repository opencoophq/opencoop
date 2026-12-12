import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CoopScoped } from './coop-scoped';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let coopId = 'coop-a';
jest.mock('@/contexts/admin-context', () => ({
  useAdmin: () => ({ selectedCoop: { id: coopId } }),
}));

const unmounted: string[] = [];

// Stands in for a coop page: state loaded for the coop it was mounted for.
function Page() {
  const [rows] = useState(() => `rows of ${coopId}`);
  useEffect(() => {
    const mountedFor = coopId;
    return () => {
      unmounted.push(mountedFor);
    };
  }, []);
  return <p id="rows">{rows}</p>;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  coopId = 'coop-a';
  unmounted.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = () =>
  act(() =>
    root.render(
      <CoopScoped>
        <Page />
      </CoopScoped>,
    ),
  );

describe('CoopScoped', () => {
  it("drops coop A's page state when the admin switches to coop B", () => {
    render();
    expect(document.getElementById('rows')!.textContent).toBe('rows of coop-a');

    coopId = 'coop-b';
    render();

    expect(unmounted).toEqual(['coop-a']);
    expect(document.getElementById('rows')!.textContent).toBe('rows of coop-b');
  });

  it('keeps the page mounted while the coop stays the same', () => {
    render();
    render();
    expect(unmounted).toEqual([]);
  });
});
