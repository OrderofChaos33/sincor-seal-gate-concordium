import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ccdToMicroCcd, decodeMemo, encodeMemo, microCcdToCcdString } from '../src/helpers.js';

test('ccdToMicroCcd converts whole and fractional CCD', () => {
    assert.equal(ccdToMicroCcd('1'), 1_000_000n);
    assert.equal(ccdToMicroCcd('0'), 0n);
    assert.equal(ccdToMicroCcd('1.5'), 1_500_000n);
    assert.equal(ccdToMicroCcd('0.000001'), 1n);
    assert.equal(ccdToMicroCcd('123.456789'), 123_456_789n);
});

test('ccdToMicroCcd rejects invalid input', () => {
    assert.throws(() => ccdToMicroCcd('-1'));
    assert.throws(() => ccdToMicroCcd('abc'));
    assert.throws(() => ccdToMicroCcd('1.0000001')); // 7 decimal places
    assert.throws(() => ccdToMicroCcd(''));
});

test('microCcdToCcdString is the inverse of ccdToMicroCcd', () => {
    for (const s of ['0', '1', '1.5', '0.000001', '123.456789', '2000']) {
        assert.equal(microCcdToCcdString(ccdToMicroCcd(s)), s);
    }
    assert.equal(microCcdToCcdString(2_000_000_000n), '2000');
});

test('encodeMemo round-trips UTF-8 text', () => {
    const memo = encodeMemo('SEAL audit anchor: test');
    assert.equal(decodeMemo(memo), 'SEAL audit anchor: test');
    const unicode = encodeMemo('✓ anchored');
    assert.equal(decodeMemo(unicode), '✓ anchored');
});

test('encodeMemo enforces the 256-byte limit', () => {
    assert.doesNotThrow(() => encodeMemo('a'.repeat(256)));
    assert.throws(() => encodeMemo('a'.repeat(257)));
});
