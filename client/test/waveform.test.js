import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  envelopeAt,
  envelopeLength,
  SHAPES,
  waveSample,
} from '../src/lib/waveform.js';

const ENV = { attackMs: 10, decayMs: 40, sustain: 0.5, holdMs: 20, releaseMs: 30 };

test('every shape starts at zero and stays in range', () => {
  for (const shape of SHAPES) {
    // Square is the one discontinuity: it is already at full by definition.
    if (shape !== 'square') {
      assert.ok(Math.abs(waveSample(shape, 0)) < 1e-9, `${shape} should start at 0`);
    }
    for (let p = 0; p < 3; p += 0.017) {
      const v = waveSample(shape, p);
      assert.ok(v >= -1.0001 && v <= 1.0001, `${shape} out of range at ${p}: ${v}`);
    }
  }
});

test('shapes repeat every cycle', () => {
  for (const shape of SHAPES) {
    for (const p of [0.1, 0.35, 0.7, 0.99]) {
      assert.ok(
        Math.abs(waveSample(shape, p) - waveSample(shape, p + 3)) < 1e-9,
        `${shape} must be periodic`
      );
    }
  }
});

test('the shapes are actually different from each other', () => {
  const at = (shape) => waveSample(shape, 0.125);
  const values = SHAPES.map(at);
  assert.equal(new Set(values.map((v) => v.toFixed(4))).size, SHAPES.length);
});

test('the envelope walks its stages in order', () => {
  assert.equal(envelopeAt(-1, ENV), 0, 'nothing before the start');
  assert.equal(envelopeAt(0, ENV), 0);
  assert.ok(Math.abs(envelopeAt(5, ENV) - 0.5) < 1e-9, 'halfway up the attack');
  assert.ok(Math.abs(envelopeAt(10, ENV) - 1) < 1e-9, 'peak at the end of attack');
  assert.ok(Math.abs(envelopeAt(30, ENV) - 0.75) < 1e-9, 'halfway down the decay');
  assert.ok(Math.abs(envelopeAt(50, ENV) - 0.5) < 1e-9, 'settled at sustain');
  assert.ok(Math.abs(envelopeAt(65, ENV) - 0.5) < 1e-9, 'held flat');
  assert.ok(Math.abs(envelopeAt(85, ENV) - 0.25) < 1e-9, 'halfway through release');
  assert.equal(envelopeAt(100, ENV), 0, 'silent at the end');
  assert.equal(envelopeAt(500, ENV), 0, 'and stays silent');
});

test('a percussive envelope with no sustain still resolves', () => {
  const percussive = { attackMs: 4, decayMs: 60, sustain: 0, holdMs: 0, releaseMs: 0 };
  assert.ok(Math.abs(envelopeAt(4, percussive) - 1) < 1e-9);
  assert.ok(envelopeAt(34, percussive) < 0.6);
  assert.equal(envelopeAt(64, percussive), 0);
});

test('length is the sum of the stages', () => {
  assert.equal(envelopeLength(ENV), 100);
});
