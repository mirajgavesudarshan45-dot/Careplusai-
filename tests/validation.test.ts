import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hashPassword,
  timingSafeStringEqual,
  validateImageBuffer,
  verifyPassword,
} from '../server/security.ts';
import {
  createComplaintSchema,
  escapeCsvCell,
  isValidUuidFilename,
  registerSchema,
} from '../src/shared/validation.ts';

const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const VALID_WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from('VP8 ')]);

describe('Validation & Security Helpers', () => {
  it('strips unexpected fields like role from registerSchema', () => {
    const parsed = registerSchema.safeParse({
      fullName: 'Asha Kulkarni',
      email: '  Asha@Example.ORG ',
      password: 'Password123',
      role: 'admin',
    });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal(parsed.data.email, 'asha@example.org');
      assert.equal('role' in parsed.data, false);
    }
  });

  it('rejects weak passwords and invalid emails', () => {
    assert.equal(
      registerSchema.safeParse({ fullName: 'Asha', email: 'not-an-email', password: 'Password123' }).success,
      false,
    );
    assert.equal(
      registerSchema.safeParse({ fullName: 'Asha', email: 'asha@example.org', password: 'short' }).success,
      false,
    );
  });

  it('validates complaint latitude/longitude and category bounds', () => {
    const bad = createComplaintSchema.safeParse({
      title: 'Broken manhole near gate',
      description: 'The concrete cover is displaced and dangerous for pedestrians.',
      category: 'not_a_category',
      latitude: 18.5,
      longitude: 73.8,
      address: 'South Gate',
      wardZone: 'Zone A',
    });
    assert.equal(bad.success, false);

    const outOfRange = createComplaintSchema.safeParse({
      title: 'Broken manhole near gate',
      description: 'The concrete cover is displaced and dangerous for pedestrians.',
      category: 'open_manhole',
      latitude: 120,
      longitude: 73.8,
      address: 'South Gate',
      wardZone: 'Zone A',
    });
    assert.equal(outOfRange.success, false);
  });

  it('accepts genuine JPEG, PNG, and WebP buffers and rejects spoofed or oversized files', () => {
    const pngRes = validateImageBuffer(VALID_PNG, 'image/png');
    assert.equal(pngRes.ok, true);
    if (pngRes.ok) assert.equal(pngRes.value.extension, 'png');

    const jpgRes = validateImageBuffer(VALID_JPEG, 'image/jpeg');
    assert.equal(jpgRes.ok, true);

    const webpRes = validateImageBuffer(VALID_WEBP, 'image/webp');
    assert.equal(webpRes.ok, true);

    // Mismatched MIME
    assert.equal(validateImageBuffer(VALID_PNG, 'image/jpeg').ok, false);

    // SVG masquerading as PNG
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal(validateImageBuffer(svg, 'image/png').ok, false);
    assert.equal(validateImageBuffer(svg, 'image/svg+xml').ok, false);

    // HTML payload
    const html = Buffer.from('<!doctype html><html><body>xss</body></html>');
    assert.equal(validateImageBuffer(html, 'image/jpeg').ok, false);

    // Tiny buffer
    assert.equal(validateImageBuffer(Buffer.from([1, 2, 3]), 'image/png').ok, false);

    // Oversized (> 5 MB)
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 10);
    VALID_PNG.copy(oversized);
    assert.equal(validateImageBuffer(oversized, 'image/png').ok, false);
  });

  it('neutralizes CSV formula injection and escapes quotes/commas', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.equal(escapeCsvCell('+CMD|calc'), "'+CMD|calc");
    assert.equal(escapeCsvCell('-2+3'), "'-2+3");
    assert.equal(escapeCsvCell('@HYPERLINK("x")'), `"'@HYPERLINK(""x"")"`);
    assert.equal(escapeCsvCell('hello, "world"'), '"hello, ""world"""');
    assert.equal(escapeCsvCell(null), '');
  });

  it('accepts only strict UUID filenames with allowed image extensions', () => {
    assert.equal(isValidUuidFilename('123e4567-e89b-12d3-a456-426614174000.png'), true);
    assert.equal(isValidUuidFilename('123e4567-e89b-12d3-a456-426614174000.jpg'), true);
    assert.equal(isValidUuidFilename('123e4567-e89b-12d3-a456-426614174000.webp'), true);
    assert.equal(isValidUuidFilename('123e4567-e89b-12d3-a456-426614174000.svg'), false);
    assert.equal(isValidUuidFilename('../123e4567-e89b-12d3-a456-426614174000.png'), false);
    assert.equal(isValidUuidFilename('../../etc/passwd'), false);
    assert.equal(isValidUuidFilename('not-a-uuid.jpg'), false);
  });

  it('hashes and verifies passwords with scrypt and compares strings in constant time', () => {
    const hash1 = hashPassword('CivicPulse#2026');
    const hash2 = hashPassword('CivicPulse#2026');
    assert.notEqual(hash1, hash2); // unique random salts
    assert.equal(verifyPassword('CivicPulse#2026', hash1), true);
    assert.equal(verifyPassword('WrongPassword', hash1), false);
    assert.equal(verifyPassword('CivicPulse#2026', 'malformed'), false);
    assert.equal(verifyPassword('CivicPulse#2026', null), false);

    assert.equal(timingSafeStringEqual('secret-pass', 'secret-pass'), true);
    assert.equal(timingSafeStringEqual('secret-pass', 'secret-past'), false);
    assert.equal(timingSafeStringEqual('short', 'much-longer-string'), false);
  });
});
