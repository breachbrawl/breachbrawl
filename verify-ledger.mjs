#!/usr/bin/env node
/**
 * `verify-ledger.mjs` — Zero-Dependency Offline Cryptographic Verifier for BREACHBRAWL `LEDGER.json`
 * Verifies:
 *   1. Strict monotonic sequence numbers (`0, 1, 2, ...`)
 *   2. Unbroken `prevReceiptHash` chain from Genesis (`0000...0000`)
 *   3. Exact deterministic SHA-256 `receiptHash` recomputation for every entry
 *   4. Optional Ed25519 digital signature verification when `publicKeyPem` & `signatureHex` are present
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function computeLedgerReceiptHash(entry) {
  const canonicalPayload = [
    String(entry.seq),
    String(entry.prevReceiptHash),
    String(entry.contributorHandle).trim(),
    String(entry.category).trim(),
    String(entry.severity).trim(),
    Number(entry.basePoints).toFixed(2),
    Number(entry.multiplier).toFixed(2),
    Number(entry.effectiveWeight).toFixed(2),
    String(entry.reportSha256).toLowerCase(),
    String(entry.verifiedAtIso).trim(),
  ].join('|');
  return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
}

export function verifyLedgerObject(ledger) {
  const errors = [];
  if (!ledger || !Array.isArray(ledger.entries) || ledger.entries.length === 0) {
    return { ok: false, checkedEntries: 0, totalEffectiveWeight: 0, headHash: null, errors: ['Ledger must contain at least Genesis entry #0'] };
  }

  let expectedPrev = '0'.repeat(64);
  let totalWeight = 0;

  for (let i = 0; i < ledger.entries.length; i++) {
    const e = ledger.entries[i];
    if (e.seq !== i) {
      errors.push(`Entry index ${i}: expected seq=${i}, got seq=${e.seq}`);
    }
    if (e.prevReceiptHash !== expectedPrev) {
      errors.push(`Entry #${e.seq}: broken hash chain (expected prev=${expectedPrev.slice(0, 12)}..., got ${String(e.prevReceiptHash).slice(0, 12)}...)`);
    }
    const expectedEffective = Number((Number(e.basePoints) * Number(e.multiplier)).toFixed(2));
    if (Math.abs(Number(e.effectiveWeight) - expectedEffective) > 1e-6) {
      errors.push(`Entry #${e.seq}: effectiveWeight mismatch (${e.effectiveWeight} !== ${expectedEffective})`);
    }
    const recomputed = computeLedgerReceiptHash(e);
    if (recomputed !== e.receiptHash) {
      errors.push(`Entry #${e.seq}: receiptHash tampered! expected=${recomputed}, got=${e.receiptHash}`);
    }
    if (ledger.publicKeyPem && e.signatureHex) {
      try {
        const sigOk = crypto.verify(
          null,
          Buffer.from(e.receiptHash, 'utf8'),
          ledger.publicKeyPem,
          Buffer.from(e.signatureHex, 'hex')
        );
        if (!sigOk) errors.push(`Entry #${e.seq}: Ed25519 signature verification FAILED`);
      } catch (err) {
        errors.push(`Entry #${e.seq}: Ed25519 verification error: ${err.message}`);
      }
    }
    totalWeight += Number(e.effectiveWeight || 0);
    expectedPrev = e.receiptHash;
  }

  return {
    ok: errors.length === 0,
    checkedEntries: ledger.entries.length,
    totalEffectiveWeight: Number(totalWeight.toFixed(2)),
    headHash: expectedPrev,
    errors,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const target = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : path.join(path.dirname(fileURLToPath(import.meta.url)), 'LEDGER.json');
  const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
  const res = verifyLedgerObject(raw);
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exitCode = 1;
}
