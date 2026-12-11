import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { IssuedHandoffCode } from '../../../application/models/desktop-handoff/issued-handoff-code.model.js';
import { RandomDesktopHandoffSecrets } from './random-desktop-handoff-secrets.adapter.js';

describe('RandomDesktopHandoffSecrets', () => {
  const secrets: RandomDesktopHandoffSecrets = new RandomDesktopHandoffSecrets();

  it('draws codes of 256 bits that the contract pattern accepts, keeping their SHA-256', () => {
    const issued: IssuedHandoffCode = secrets.issue();

    expect(issued.code).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u);
    expect(Buffer.from(issued.code, 'base64url')).toHaveLength(32);
    expect(issued.codeHash).toBe(createHash('sha256').update(issued.code).digest('hex'));
    expect(new Set(Array.from({ length: 50 }, () => secrets.issue().code)).size).toBe(50);
  });

  it('checks a verifier against its S256 challenge, the example of RFC 7636 included', () => {
    expect(
      secrets.verifies(
        'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
        'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      ),
    ).toBe(true);
    expect(
      secrets.verifies(
        'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXl',
        'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      ),
    ).toBe(false);
    expect(secrets.verifies('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', 'short')).toBe(false);
  });
});
