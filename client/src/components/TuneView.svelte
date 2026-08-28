<script>
  /**
   * Tuning, one voice at a time.
   *
   * This was a single scroll of about thirty sliders, which meant the thing you
   * were adjusting and the thing it affected were rarely on screen together.
   * Now anything shared by every voice stays pinned at the top — profiles,
   * routing, the resonance sweep, ducking — and each voice owns a tab holding
   * its own state controls, its test, and its parameters.
   *
   * The three voices that predate the factories keep bespoke panels: the engine
   * because it maps a rev band, impacts because they scale with strike force,
   * screech because it carries the wheel-speed unit detection. Everything added
   * since is a descriptor against one of two shared panels — a voice that
   * tracks a condition, or one that chops. Ten voices with ten hand-written
   * panels is ten copies of the same scope drifting apart.
   */
  import Section from './tune/Section.svelte';
  import Slider from './Slider.svelte';
  import BoostTune from './tune/BoostTune.svelte';
  import EngineTune from './tune/EngineTune.svelte';
  import ImpactTune from './tune/ImpactTune.svelte';
  import Profiles from './tune/Profiles.svelte';
  import PulsedTune from './tune/PulsedTune.svelte';
  import Routing from './tune/Routing.svelte';
  import ScreechTune from './tune/ScreechTune.svelte';
  import ShiftTune from './tune/ShiftTune.svelte';
  import SustainedTune from './tune/SustainedTune.svelte';
  import * as graph from '../lib/audio/graph.js';
  import { params, profileDirty, profiles } from '../lib/params.svelte.js';
  import { derivedState, slipState } from '../lib/session.svelte.js';
  import { VOICES } from '../lib/voices.js';

  let { sound = $bindable('engine') } = $props();

  const pct = (v) => `${Math.round(v * 100)}%`;

  let anyPriority = $derived(
    graph.EFFECTS.some((k) => params[k].priority)
  );

  let dirty = $derived(profileDirty());
  let profileSummary = $derived(
    profiles.active
      ? `${profiles.active}${dirty ? ' · edited' : ''}`
      : dirty
        ? 'unsaved changes'
        : 'defaults'
  );

  const SURFACE_WORDS = { T: 'tarmac', C: 'kerb', D: 'dirt', G: 'grass', S: 'sand', s: 'snow' };
  const WHEELS = ['FL', 'FR', 'RL', 'RR'];

  // The derived signals update at telemetry rate and are not reactive, so the
  // panels that show them poll instead of re-rendering sixty times a second.
  let balance = $state({ available: false, calibrated: false, progress: 0, axis: 'y', ratio: null });
  let surfaces = $state(null);
  $effect(() => {
    const timer = setInterval(() => {
      const state = derivedState();
      balance = state.balance;
      surfaces = state.surfaces;
    }, 250);
    return () => clearInterval(timer);
  });

  let surfaceWords = $derived(
    surfaces
      ? [...surfaces].map((c, i) => `${WHEELS[i]} ${SURFACE_WORDS[c] ?? c}`).join(' · ')
      : ''
  );

  function balanceReading() {
    const b = derivedState().balance;
    if (!b.available) return 'no steering in this packet format';
    if (!b.calibrated) return `learning neutral — ${Math.round(b.progress * 100)}%`;
    if (b.ratio === null) return 'straight ahead';
    return `${Math.round(b.ratio * 100)}% of neutral rotation`;
  }

  let routed = $derived(
    graph.EFFECTS.filter((k) => params[k].enabled && params[k].channel !== 'both').length
  );
</script>

<div class="tune">
  <!-- ---- globals: everything not owned by one voice ----
       Collapsed by default. They sit above the voice tabs, so left open they
       are four panels to scroll past every time you switch voice. -->
  <section class="panel">
    <Section title="Profiles" summary={profileSummary} open={false}>
      <Profiles />
    </Section>

    <Section
      title="Channels"
      summary={routed ? `${routed} split` : 'all to both'}
      open={false}
    >
      <Routing voices={VOICES} />
    </Section>

    {#if anyPriority}
      <Section title="Ducking" summary="to {Math.round(params.duck.amount * 100)}%" open={false}>
        <p class="hint">
          How far the other voices drop while a prioritised one sounds. Shared by
          every voice, so it lives here rather than in any one of them.
        </p>
        <Slider label="Duck others to" bind:value={params.duck.amount} min={0} max={1} step={0.01}
          hint="0 silences them completely for the length of the event." />
        <Slider label="Duck release" bind:value={params.duck.releaseMs} min={20} max={500} step={10}
          unit=" ms" format={(v) => String(Math.round(v))}
          hint="How quickly they come back afterwards." />
      </Section>
    {/if}
  </section>

  <!-- ---- one voice at a time ---- -->
  <nav class="subtabs" aria-label="Voice">
    {#each VOICES as voice}
      <button
        class:on={sound === voice.key}
        class:muted={!params[voice.key].enabled}
        onclick={() => (sound = voice.key)}
        aria-current={sound === voice.key ? 'page' : undefined}
      >
        {voice.name}
        {#if params[voice.key].solo}<i class="dot" title="soloed"></i>{/if}
      </button>
    {/each}
  </nav>

  {#snippet balanceNotes()}
    {@const b = balance}
    <Section title="Balance reference" summary={b.calibrated ? `axis ${b.axis}` : 'learning'}>
      <p class="hint">
        Push and Slide are one measurement: how fast the car is actually rotating
        against how fast it should be for the steering and speed. What "should
        be" means is <strong>measured from your own cornering</strong>, not from
        a formula — every car understeers a little always, and a formula would
        report that forever.
      </p>
      {#if !b.available}
        <p class="hint muted-note">
          This console is sending packet A, which carries no steering angle at
          all. Both voices stay silent — there is nothing to compute from, and
          firing them on a guess is the one thing worse than not having them.
        </p>
      {:else if !b.calibrated}
        <p class="hint">
          Learning neutral — {Math.round(b.progress * 100)}%. Drive some ordinary
          corners above {params.balance.minSpeed} m/s, off the brakes and without
          sliding. It refuses to learn from a slide, because a slide is the thing
          it has to be able to notice.
        </p>
      {:else}
        <p class="hint">
          Neutral learned, using angular velocity axis
          <strong>{b.axis}</strong>. Right now: <strong>{balanceReading()}</strong>.
        </p>
      {/if}
      <div class="effectrow">
        <span>Yaw axis</span>
        <div class="btns">
          {#each ['auto', 'x', 'y', 'z'] as axis}
            <button class:on={params.balance.axis === axis}
                    onclick={() => (params.balance.axis = axis)}>{axis}</button>
          {/each}
        </div>
      </div>
      <p class="hint">
        GT7 ships three angular velocities and does not say which is yaw.
        <strong>auto</strong> picks the one that consistently rotates with your
        steering; the Data tab shows all three so you can check.
      </p>
      <Slider label="Minimum speed" bind:value={params.balance.minSpeed} min={5} max={40} step={1}
        unit=" m/s" format={(v) => String(Math.round(v))}
        hint="Below this the reference rotation is too small for the ratio to mean anything." />
    </Section>
  {/snippet}

  <section class="panel">
    {#if sound === 'engine'}
      <EngineTune />
    {:else if sound === 'impact'}
      <ImpactTune />
    {:else if sound === 'shift'}
      <ShiftTune />
    {:else if sound === 'screech'}
      <ScreechTune />
    {:else if sound === 'boost'}
      <BoostTune />
    {:else if sound === 'road'}
      <SustainedTune
        voice="road"
        priority={false}
        calibrate
        testLabel="Hold texture"
        live={() => `${derivedState().textureMm.toFixed(2)} mm`}
        trigger={{
          from: 'thresholdMm',
          to: 'fullMm',
          min: 0.02,
          max: 6,
          step: 0.02,
          format: (v) => `${v.toFixed(2)} mm`,
          fromLabel: 'Quiet below',
          toLabel: 'Full at',
          hint: 'Driven by how much all four wheels are moving at once — the RMS of suspension travel, not the worst wheel. That is the difference between a surface and a strike: a kerb spikes one corner, coarse tarmac moves everything a little, constantly.',
          fromHint: 'Your smoothest tarmac should sit under this, or the bed never stops.',
          toHint: 'The roughest surface you drive on. Calibrating sets both from a real lap.',
        }}
      >
        <p class="hint">
          This is the one voice meant to play continuously, so it is off until
          calibrated. There is no sensible default for it — the number is
          however much your suspension moves on your tracks, in this car.
        </p>
        <Section
          title="Surface"
          summary={surfaces ? surfaces : 'not sent'}
          open={false}
        >
          {#if surfaces}
            <p class="hint">
              This console sends what each tyre is standing on, so a kerb no
              longer has to be inferred from how hard the suspension moved.
              Right now: <strong>{surfaceWords}</strong>.
            </p>
          {:else}
            <p class="hint muted-note">
              This console is not sending surface type — it needs packet C, which
              means GT7 1.42 or newer. The voice still works from suspension
              movement alone; these weights simply have no effect.
            </p>
          {/if}
          <Slider label="On tarmac" bind:value={params.road.surfTarmac} min={0} max={2} step={0.05}
            format={pct}
            hint="Pulled down by default: it is what you are on almost all the time, and a bed you never stop noticing is one you stop feeling." />
          <Slider label="On kerbs" bind:value={params.road.surfKerb} min={0} max={2} step={0.05}
            format={pct} />
          <Slider label="Off track" bind:value={params.road.surfOff} min={0} max={2} step={0.05}
            format={pct} hint="Dirt, grass, sand and snow." />
        </Section>
      </SustainedTune>
    {:else if sound === 'lockup'}
      <SustainedTune
        voice="lockup"
        calibrate
        testLabel="Hold lockup"
        live={() => `${Math.round(slipState().lockRatio * 100)}% locked`}
        trigger={{
          from: 'thresholdPct',
          to: 'fullPct',
          min: 0.02,
          max: 1.2,
          step: 0.01,
          format: pct,
          hint: 'The braking half of wheel slip: a wheel the car is outrunning. Screech is the same measurement with the opposite sign, so the two never fight over one event.',
          fromHint: 'A locked wheel has no permanent margin the way a driven one does, so this sits lower than the screech threshold.',
          toHint: '100% is a wheel stopped dead while the car is still moving.',
        }}
      />
    {:else if sound === 'understeer'}
      <SustainedTune
        voice="understeer"
        testLabel="Hold push"
        live={() => balanceReading()}
        trigger={{
          from: 'threshold',
          to: 'full',
          min: 0.02,
          max: 1,
          step: 0.01,
          format: pct,
          fromLabel: 'Push from',
          toLabel: 'Full push at',
          hint: 'How far the car has fallen short of the rotation you asked for, as a fraction of its own neutral — not of a textbook. Every real car understeers somewhat all the time, so a textbook reference would have this running for whole laps.',
          fromHint: 'Below this the car is simply cornering.',
          toHint: '100% is no rotation at all, or rotating the wrong way entirely.',
        }}
      >
        {@render balanceNotes()}
      </SustainedTune>
    {:else if sound === 'oversteer'}
      <SustainedTune
        voice="oversteer"
        testLabel="Hold slide"
        live={() => balanceReading()}
        trigger={{
          from: 'threshold',
          to: 'full',
          min: 0.02,
          max: 1.5,
          step: 0.01,
          format: pct,
          fromLabel: 'Slide from',
          toLabel: 'Full slide at',
          hint: 'The same measurement as Push with the opposite sign — the car rotating more than it was asked to. The two can never sound at once, so they can share a frequency without ever colliding.',
          fromHint: 'Below this the rear is following, not stepping out.',
          toHint: 'How far past neutral counts as a full slide.',
        }}
      >
        {@render balanceNotes()}
      </SustainedTune>
    {:else if sound === 'brake'}
      <SustainedTune
        voice="brake"
        testLabel="Hold braking"
        live={() => `${derivedState().decelG.toFixed(2)} g`}
        trigger={{
          from: 'thresholdG',
          to: 'fullG',
          min: 0.1,
          max: 2.5,
          step: 0.05,
          format: (v) => `${v.toFixed(2)} g`,
          hint: 'Deceleration, differentiated from road speed — GT7 sends no accelerometer. In g rather than anything game-specific, which is why this one needs no calibration: 0.55 g is above any lift or engine braking and below any real stop, in every car.',
          fromHint: 'Engine braking runs about 0.2–0.3 g, so stay clear of that.',
          toHint: 'A hard stop on slicks reaches 1.5 g or so.',
        }}
      >
        <Section title="Gate" summary={params.brake.requireBrake ? 'pedal required' : 'any slowing'} open={false}>
          <div class="effectrow">
            <span>Require the brake pedal</span>
            <div class="btns">
              <button class:on={params.brake.requireBrake}
                onclick={() => (params.brake.requireBrake = true)}>On</button>
              <button class:on={!params.brake.requireBrake}
                onclick={() => (params.brake.requireBrake = false)}>Off</button>
            </div>
          </div>
          <p class="hint">
            With this off, coasting to a stop and a spin both feel like braking.
            With it on, only the pedal counts.
          </p>
        </Section>
      </SustainedTune>
    {:else if sound === 'revlimit'}
      <PulsedTune
        voice="revlimit"
        live={() =>
          derivedState().onLimiter ? 'game flag is SET' : 'game flag is clear'}
        sourceHint="Where 'on the limiter' comes from. These do not agree, and which one is right depends on what GT7's flag actually means in the cars you drive — the Data tab shows the raw bit."
        sources={[
          {
            key: 'rpm',
            name: 'Revs',
            hint: 'A share of this car\'s own rev limit. Unambiguous and precise, which is why it is the default.',
          },
          {
            key: 'flag',
            name: 'Game flag',
            hint: 'GT7\'s own bit. It is widely understood as the shift-light alert rather than the limiter, which would leave this buzzing through the top of every gear — check the Data tab before trusting it.',
          },
        ]}
      >
        {#if params.revlimit.source === 'rpm'}
          <Slider label="Limiter from" bind:value={params.revlimit.thresholdPct}
            min={0.8} max={1} step={0.005} format={pct}
            hint="As a fraction of the car's rev limit. 97% is on it; lower turns this into a shift light." />
        {/if}
      </PulsedTune>
    {:else if sound === 'assist'}
      <PulsedTune
        voice="assist"
        live={() => {
          const s = derivedState();
          return `TCS ${s.tcs ? 'on' : 'off'} · ASM ${s.asm ? 'on' : 'off'}`;
        }}
        sourceHint="The nearest thing GT7 offers to an ABS pulse — there is no ABS flag in the stream, and inventing one would be a lie the seat tells your feet. On real cars the TCS bit blips with the intervention; if it instead sits on for a whole lap on one of yours, it is reporting a setting — watch the live reading through one corner and it will be obvious."
        sources={[
          { key: 'tcs', name: 'TCS', hint: 'Traction control.' },
          { key: 'asm', name: 'ASM', hint: 'Stability management.' },
          { key: 'any', name: 'Either', hint: 'Pulses when either one is flagged.' },
        ]}
      />
    {/if}
  </section>
</div>

<style>
  .tune {
    /* Two rows of voice tabs, so the sticky scopes below clear them. */
    --subtab-h: 6.7rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-bottom: 2rem;
  }

  /* Sticky so the voice you are on stays identifiable while its own panel
     scrolls — the panels are long and look alike. */
  .subtabs {
    position: sticky;
    top: 0;
    z-index: 2;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 0.3rem;
    padding: 0.4rem 0;
    background: var(--bg);
  }
  .subtabs button {
    position: relative;
    padding: 0.7rem 0.15rem;
    font-size: 0.72rem;
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    background: transparent;
    color: var(--dim);
  }
  .subtabs button.on {
    background: var(--panel);
    color: var(--fg);
    border-color: var(--accent);
  }
  .subtabs button.muted {
    opacity: 0.5;
  }
  .dot {
    position: absolute;
    top: 0.3rem;
    right: 0.3rem;
    width: 0.4rem;
    height: 0.4rem;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
