import { describe, expect, it } from 'vitest';
import { bindingKeys, createIdRemapper, errorMessage, fileSlug, groupsFirst } from './index.js';

describe('util helpers', () => {
  it('errorMessage handles errors and other thrown values', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage(42)).toBe('42');
  });

  it('fileSlug makes file-name-safe names', () => {
    expect(fileSlug('Web App (prod)')).toBe('web-app-prod');
    expect(fileSlug('  --Ünïcode--  ')).toBe('n-code');
    expect(fileSlug('???')).toBe('map');
  });

  it('createIdRemapper gives each old id one stable new id', () => {
    let n = 0;
    const remap = createIdRemapper(() => `new-${++n}`);
    expect(remap('a')).toBe('new-1');
    expect(remap('b')).toBe('new-2');
    expect(remap('a')).toBe('new-1');
  });

  it('groupsFirst moves groups to the front and keeps the order otherwise', () => {
    const nodes = [
      { id: '1', kind: 'object' },
      { id: '2', kind: 'group' },
      { id: '3', kind: 'label' },
      { id: '4', kind: 'group' },
    ];
    expect(groupsFirst(nodes).map((n) => n.id)).toEqual(['2', '4', '1', '3']);
  });

  it('bindingKeys returns distinct sorted keys of complete bindings', () => {
    expect(
      bindingKeys([
        { kind: 'service', host: 'web', service: 'http' },
        { kind: 'none' },
        { kind: 'host', host: 'db', includeServices: true },
        { kind: 'service', host: 'web', service: '' },
        { kind: 'service', host: 'web', service: 'http' },
      ]),
    ).toEqual(['db!*', 'web!http']);
  });
});
