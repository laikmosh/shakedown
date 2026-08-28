<script>
  /**
   * Set this voice's threshold from a window of real driving, with the driving
   * itself explained first.
   *
   * A calibration is only as good as the lap it watches: measuring impacts over
   * a lap with no kerbs, or screech over a lap with no wheelspin, produces a
   * confident number from evidence that never contained the thing. The driver is
   * the only one who can fix that, so the steps say what to do before it starts
   * and keep saying what is still missing while it runs.
   */
  import { begin, calibration, cancel } from '../../lib/calibrate.svelte.js';
  import { session } from '../../lib/session.svelte.js';

  let { voice } = $props();

  /** What each voice measures, why it cannot be guessed, and how to feed it. */
  const GUIDE = {
    impact: {
      measures: 'how much your suspension moves over this track',
      why: 'Every surface is different. A threshold that suits a smooth circuit fires constantly on a bumpy one — the current default turned out to fire about sixteen times a second on a real lap.',
      drive: [
        'Drive a normal lap at your usual pace.',
        'Ride at least one kerb the way you normally would.',
        'Include some plain straight, so it can tell a strike from ordinary road.',
      ],
      sets: 'Sensitivity, placed so only the hardest few percent of bumps fire.',
    },
    screech: {
      measures: 'how much your driven wheels slip when they are gripping',
      why: 'Driven wheels always turn a little faster than the car, and that baseline grows with speed and changes with the car. Set the threshold under it and the screech never stops.',
      drive: [
        'Get up to racing speed and hold it — this part measures normal grip.',
        'Then provoke one real slide: full throttle out of a slow corner.',
        'Both halves matter. It needs grip and slip to tell them apart.',
      ],
      sets: 'Threshold and full-slide, placed clear of your measured baseline.',
    },
    road: {
      measures: 'how rough your surfaces actually are, wheel by wheel',
      why: 'This is a bed that plays continuously, so its quiet end matters as much as its loud one. There is no number to reason from — it is however much your suspension happens to move, on your tracks, in this car — and a bed set below your smooth tarmac never stops, which masks every event underneath it.',
      drive: [
        'Drive a normal lap at your usual pace.',
        'Include your smoothest stretch of track — that sets the quiet end.',
        'And some genuinely coarse surface, kerbs or gravel, for the loud end.',
      ],
      sets: 'The texture range, and switches the voice on once it has a measurement.',
    },
    lockup: {
      measures: 'how much your wheels slow under the brakes relative to the car',
      why: 'A locked wheel is rare across a whole lap, so a threshold picked from ordinary driving sits under the noise of every corner entry and buzzes each time you touch the pedal. This counts only the packets where you are actually braking.',
      drive: [
        'Brake normally into several corners — this measures your usual stops.',
        'Then lock a wheel at least once, hard, in a straight line.',
        'Both halves matter. It needs a normal stop and a real lockup to tell them apart.',
      ],
      sets: 'Threshold and full-lock, placed above your ordinary braking.',
    },
    engine: {
      measures: 'the part of the rev range you actually drive in',
      why: 'A race car lives between its shift light and its limiter and never sees the bottom half of the tacho. Mapping from zero spends the whole effect on revs that never happen, which is what makes it feel constant.',
      drive: [
        'Drive a lap using the gears and shift points you normally use.',
        'Include a slow corner, so the low end of the range is represented.',
        'Do not labour it in top gear the whole way — it maps what it sees.',
      ],
      sets: 'The rev band, from the 5th to the 95th percentile of what you used.',
    },
  };

  const guide = GUIDE[voice];

  /** 0 idle · 1 what it fixes · 2 how to drive · 3 measuring · 4 done */
  let step = $state(0);

  let mine = $derived(calibration.voice === voice);
  let progress = $derived(mine ? calibration.samples / calibration.target : 0);

  // The module owns when a run ends, so follow it into the result step.
  $effect(() => {
    if (step === 3 && !mine && calibration.result) step = 4;
  });

  function start() {
    begin(voice);
    step = 3;
  }

  function stop() {
    cancel();
    step = 0;
  }
</script>

<div class="calibrate">
  {#if step === 0}
    <button class="toggle" onclick={() => (step = 1)}>Calibrate from driving</button>
    {#if calibration.result}
      <p class="hint done">{calibration.result}</p>
    {:else}
      <p class="hint">Measure {guide.measures} and set this from it.</p>
    {/if}

  {:else if step === 1}
    <div class="card">
      <span class="eyebrow">Step 1 of 2 · why</span>
      <p>{guide.why}</p>
      <p class="sets">This will set: {guide.sets}</p>
      <div class="row">
        <button onclick={() => (step = 0)}>Cancel</button>
        <button class="on" onclick={() => (step = 2)}>Next</button>
      </div>
    </div>

  {:else if step === 2}
    <div class="card">
      <span class="eyebrow">Step 2 of 2 · how to drive</span>
      <ol>
        {#each guide.drive as line}<li>{line}</li>{/each}
      </ol>
      <p class="sets">
        Takes about fifteen seconds of moving. Nothing is counted while parked,
        paused, or off track, so take as long as you like getting there.
      </p>
      <div class="row">
        <button onclick={() => (step = 1)}>Back</button>
        <button class="on" onclick={start}>Start measuring</button>
      </div>
    </div>

  {:else if step === 3}
    <div class="card live">
      <span class="eyebrow">Measuring · {Math.round(progress * 100)}%</span>
      <div class="bar"><div class="fill" style="width: {progress * 100}%"></div></div>
      <p class="status">
        {#if !session.gateOpen}
          Waiting for the car to move — nothing counts until you are driving.
        {:else if calibration.seen}
          {calibration.seen}
        {:else}
          Reading {guide.measures}…
        {/if}
      </p>
      {#if session.gateOpen && calibration.seen}
        <p class="sets" class:good={calibration.ready}>
          {calibration.ready ? 'Got what it needs — keep going.' : 'Still missing the part above.'}
        </p>
      {/if}
      <div class="row">
        <button onclick={stop}>Stop</button>
      </div>
    </div>

  {:else}
    <div class="card">
      <span class="eyebrow">Done</span>
      <p class="done">{calibration.result}</p>
      <p class="sets">
        Drive a lap and see how it feels. Every value is still a slider — this
        only moved it to somewhere your own telemetry supports.
      </p>
      <div class="row">
        <button class="on" onclick={() => (step = 0)}>Close</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .calibrate {
    margin: 0.6rem 0 0.2rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
  }
  .card {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    padding: 0.75rem 0.85rem 0.85rem;
  }
  .card.live {
    border-color: var(--accent);
  }
  .eyebrow {
    display: block;
    font-size: 0.62rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--accent);
    margin-bottom: 0.4rem;
  }
  p {
    margin: 0 0 0.5rem;
    font-size: 0.86rem;
    line-height: 1.5;
    color: var(--dim);
  }
  .status {
    color: var(--fg);
  }
  ol {
    margin: 0 0 0.6rem;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.35rem;
    font-size: 0.86rem;
    line-height: 1.45;
    color: var(--fg);
  }
  .sets {
    font-size: 0.78rem;
    margin-bottom: 0.6rem;
  }
  .sets.good {
    color: var(--accent);
  }
  .done {
    color: var(--accent);
  }
  .row {
    display: flex;
    gap: 0.4rem;
  }
  .row button {
    flex: 1;
  }
  .bar {
    height: 0.4rem;
    border-radius: 0.2rem;
    background: var(--panel);
    overflow: hidden;
    margin-bottom: 0.5rem;
  }
  .fill {
    height: 100%;
    background: var(--accent);
    box-shadow: 0 0 8px rgb(79 209 197 / 0.7);
    transition: width 120ms linear;
  }
</style>
