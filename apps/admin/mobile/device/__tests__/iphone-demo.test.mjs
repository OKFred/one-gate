import assert from 'node:assert/strict';
import test from 'node:test';
import {
  basket,
  budget,
  endTick,
  frameIndex,
  frames,
  sample,
  stopTick,
} from '../components/iphone/demo/simulation.ts';

test('only captured shop frames are available for replay, even after checkout', () => {
  assert.equal(sample(-1), null);
  assert.equal(frameIndex(-1), -1);
  const captures = frames.map(({ tick }) => sample(tick));
  for (let tick = 0; tick <= endTick; tick++) {
    const index = frameIndex(tick);
    assert.ok(frames[index].tick <= tick);
    assert.ok(!frames[index + 1] || frames[index + 1].tick > tick);
    assert.ok(captures[index]);
    assert.equal(sample(tick) === null, tick >= stopTick);
    assert.deepEqual(sample(frames[index].tick), captures[index]);
  }
  assert.ok(stopTick < endTick);
});

test('the simulated phone and item list agree on the two additions and final budget', () => {
  const shots = frames.map(({ tick }) => sample(tick));
  assert.deepEqual(
    shots.map((shot) => shot.count),
    [0, 0, 0, 1, 2, 2],
  );
  assert.equal(shots[1].sheet, 'cart');
  assert.equal(shots[2].sheet, 'options');
  assert.equal(shots[3].lessIce, true);
  assert.equal(shots[5].sheet, 'cart');
  assert.equal(shots[5].total, 2800);
  assert.ok(shots[5].total < budget);
  assert.deepEqual(basket(endTick), { count: 2, total: shots[5].total });
});
