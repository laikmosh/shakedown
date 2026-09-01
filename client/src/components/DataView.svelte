<script>
  import Slider from './Slider.svelte';
  import * as graph from '../lib/audio/graph.js';
  import { params } from '../lib/params.svelte.js';
  import { derivedState, session, slipState, suspPeaks } from '../lib/session.svelte.js';
  import { wheelSpeeds } from '../lib/slip.js';
  import { conn } from '../lib/ws.svelte.js';

  /** Every field the wire protocol carries, as it arrives. */
  const WHEELS = ['FL', 'FR', 'RL', 'RR'];
  const GEAR_LABEL = { '-1': 'R (reverse)', 0: 'N (neutral)' };

  let packet = $derived(conn.display);

  // The peaks update at telemetry rate but are not reactive, so poll them.
  let peaks = $state([0, 0, 0, 0]);
  let slip = $state(null);
  let derived = $state(null);
  $effect(() => {
    const timer = setInterval(() => {
      peaks = suspPeaks();
      slip = slipState();
      derived = derivedState();
    }, 200);
    return () => clearInterval(timer);
  });

  let surface = $derived(
    packet && slip ? wheelSpeeds(packet, slip.factor) : null
  );

  let toneOn = $state(false);

  function toggleTone() {
    toneOn = !toneOn;
    graph.tone.setEnabled(toneOn, params);
  }

  // A diagnostic, not an effect — it must not outlive this screen.
  $effect(() => () => graph.tone.setEnabled(false, params));

  const num = (v, digits = 2) => (typeof v === 'number' ? v.toFixed(digits) : '—');
  const pct = (v) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : '—');
</script>

<div class="data">
  <!-- ---- the test tone ----
       Above the waiting-for-a-packet branch on purpose. It plays through the
       gate, so it is the one thing on this tab that works with no telemetry at
       all — and "is this rig making any sound?" is precisely the question asked
       when nothing is arriving. Hiding it behind a packet that is not coming
       would make it useless in the only case it is needed.

       Its sliders come with it: at the wrong frequency a working rig is silent,
       and level is the difference between no output and not enough to feel. -->
  <section class="panel">
    <h2>Test tone</h2>
    <button class="toggle" class:on={toneOn} onclick={toggleTone}>
      {toneOn ? 'Stop test tone' : 'Play test tone'}
    </button>
    <Slider label="Sweep" bind:value={params.tone.freq} min={20} max={80} step={0.5}
      unit=" Hz" format={(v) => v.toFixed(1)} />
    <Slider label="Level" bind:value={params.tone.volume} min={0} max={1} step={0.01} />
    <p class="hint">
      Sweep by feel until the seat buzzes hardest, then build the voice
      frequencies around that. Route it to one channel under Tune → Channels to
      find out which transducer is which.
    </p>
  </section>

  {#if !packet}
    <p class="empty">Waiting for the first packet…</p>
  {:else}
    <section class="panel">
      <h2>State</h2>
      <dl>
        <div><dt>On track</dt><dd class:flag={packet.on_track}>{packet.on_track}</dd></div>
        <div><dt>Paused</dt><dd class:flag={packet.paused}>{packet.paused}</dd></div>
        <div><dt>Effects gated</dt><dd>{session.gateOpen ? 'open' : 'muted'}</dd></div>
        <div><dt>Sequence</dt><dd>{packet.seq}</dd></div>
        <div><dt>Server stamp</dt><dd>{num(packet.t, 3)}</dd></div>
      </dl>
    </section>

    <section class="panel">
      <h2>Drivetrain</h2>
      <dl>
        <div><dt>RPM</dt><dd>{num(packet.rpm, 0)}</dd></div>
        <div><dt>Rev limit</dt><dd>{num(packet.rpm_max, 0)}</dd></div>
        <div><dt>Shift light from</dt><dd>{packet.rpm_min ? num(packet.rpm_min, 0) : '—'}</dd></div>
        <div><dt>Load (rpm / limit)</dt><dd>{pct(packet.rpm / (packet.rpm_max || 8000))}</dd></div>
        <div><dt>Gear</dt><dd>{GEAR_LABEL[packet.gear] ?? packet.gear}</dd></div>
        <div><dt>Speed</dt><dd>{num(packet.speed)} m/s · {num(packet.speed * 3.6, 1)} km/h</dd></div>
        <div><dt>Throttle</dt><dd>{pct(packet.throttle)}</dd></div>
        <div><dt>Brake</dt><dd>{pct(packet.brake)}</dd></div>
      </dl>
    </section>

    {#if derived}
      <section class="panel">
        <h2>Packet format</h2>
        <dl>
          <div><dt>In use</dt><dd class:flag={derived.format !== 'A'}>{derived.format}</dd></div>
          <div><dt>Car class</dt><dd>{packet.car_class || '—'}</dd></div>
          <div><dt>Wheelbase</dt><dd>{packet.wheel_base ? `${num(packet.wheel_base)} m` : '—'}</dd></div>
        </dl>
        <p class="hint">
          The server asks for <strong>C</strong> and steps down if the console
          does not answer. <strong>A</strong> is a GT7 older than 1.42: everything
          the original voices need is there, but no steering angle and no surface
          type, so Push, Slide and the surface weights cannot work and stay
          silent rather than firing on zeros.
        </p>
      </section>

      <section class="panel">
        <h2>Balance</h2>
        <dl>
          <div><dt>Steering</dt><dd>{num(packet.steer, 3)} rad</dd></div>
          <div><dt>Front wheels</dt>
            <dd>{packet.wheel_angle ? packet.wheel_angle.map((v) => num(v, 3)).join(' / ') : '—'}</dd>
          </div>
          <div><dt>Angular velocity</dt>
            <dd>{packet.angvel ? packet.angvel.map((v) => num(v, 3)).join(' / ') : '—'}</dd>
          </div>
          <div><dt>Yaw axis</dt><dd>{derived.balance.axis}{params.balance.axis === 'auto' ? ' (auto)' : ''}</dd></div>
          <div><dt>Rotation vs neutral</dt>
            <dd class:flag={derived.balance.understeer > 0 || derived.balance.oversteer > 0}>
              {derived.balance.ratio === null ? '—' : pct(derived.balance.ratio)}
            </dd>
          </div>
          <div><dt>Push / slide</dt>
            <dd>{pct(derived.balance.understeer)} / {pct(derived.balance.oversteer)}</dd>
          </div>
        </dl>
        <p class="hint">
          The three angular velocities are shipped because GT7 does not say which
          is yaw — turn the wheel and watch which one moves with it; that is the
          axis, and <strong>auto</strong> should already have picked it.
          {#if !derived.balance.calibrated}
            Still learning this car's neutral ({Math.round(derived.balance.progress * 100)}%):
            drive ordinary corners, off the brakes, without sliding.
          {:else}
            Neutral is learned, so 100% is this car cornering as it normally
            does — not as a textbook says it should.
          {/if}
        </p>
      </section>

      <section class="panel">
        <h2>Derived</h2>
        <dl>
          <div>
            <dt>Deceleration</dt>
            <dd class:flag={derived.decelG >= params.brake.thresholdG}>
              {num(derived.decelG)} g
            </dd>
          </div>
          <div>
            <dt>Road texture (RMS)</dt>
            <dd class:flag={derived.textureMm >= params.road.thresholdMm}>
              {num(derived.textureMm)} mm
            </dd>
          </div>
          <div>
            <dt>Crash jolt (1s peak)</dt>
            <dd class:flag={derived.joltG >= params.impact.crashG}>
              {num(derived.joltG)} g
            </dd>
          </div>
          <div>
            <dt>Wheelspin / lockup</dt>
            <dd>{pct(slip?.spinRatio)} / {pct(slip?.lockRatio)}</dd>
          </div>
          <div>
            <dt>Surface per wheel</dt>
            <dd>{derived.surfaces ?? 'not sent'}</dd>
          </div>
        </dl>
        <p class="hint">
          {#if derived.surge === null}
            Deceleration is differentiated from road speed here, because this
            packet format carries no accelerometer.
          {:else}
            Deceleration is measured, not differentiated — this format carries
            real longitudinal acceleration ({num(derived.surge)} m/s²).
          {/if}
          Texture is the RMS of all four wheels' suspension movement. Crash jolt
          is the biggest one-frame change of the acceleration vector in the last
          second — driving keeps it in tenths of a g, contact does not — and it
          is what the Impact voice's crash trigger reads. Slip is
          split by sign — spin drives Screech, lockup drives Lockup. Highlighted
          past each voice's threshold, which is how those sliders get set from
          something real. Surface is FL FR RL RR: T tarmac, C kerb, D dirt,
          G grass, S sand, s snow.
        </p>
      </section>

      <section class="panel">
        <h2>Flags and car</h2>
        <dl>
          <div><dt>Car code</dt><dd>{derived.car || '—'}</dd></div>
          <div>
            <dt>Rev-limit flag</dt>
            <dd class:flag={derived.onLimiter}>{derived.onLimiter}</dd>
          </div>
          <div><dt>TCS</dt><dd class:flag={derived.tcs}>{derived.tcs}</dd></div>
          <div><dt>ASM</dt><dd class:flag={derived.asm}>{derived.asm}</dd></div>
          <div><dt>Turbo</dt><dd class:flag={derived.turbo}>{derived.turbo}</dd></div>
          <div><dt>Boost</dt><dd>{num(packet.boost)}</dd></div>
          <div><dt>Boost floor / last dump</dt>
            <dd>{num(derived.boostFloor)} / {num(derived.lastBoostDump)}</dd>
          </div>
        </dl>
        <p class="hint">
          Watch these before trusting the voices they drive. The
          <strong>rev-limit</strong> bit is documented ambiguously — if it sets
          well before the limiter it is the shift-light alert, and the Limiter
          voice should stay on its rev-fraction source. <strong>TCS</strong> and
          <strong>ASM</strong> settle the same way: blipping through a corner
          means intervention and the Assist voice will work; sitting on for a
          whole lap means it is reporting a setting, and pulsing on that would
          never stop. <strong>Boost</strong> has no documented unit, so the Turbo
          voice measures the rise above the floor shown here.
        </p>
      </section>
    {/if}

    <section class="panel">
      <h2>Per wheel</h2>
      <div class="scroller">
        <table>
          <thead>
            <tr><th></th>{#each WHEELS as wheel}<th>{wheel}</th>{/each}</tr>
          </thead>
          <tbody>
            <tr>
              <th>Suspension (m)</th>
              {#each packet.susp as value}<td>{num(value, 4)}</td>{/each}
            </tr>
            <tr class="peaks">
              <th>Peak travel (mm/s)</th>
              {#each peaks as value}
                <td class:over={value >= params.impact.thresholdMm}>{num(value, 2)}</td>
              {/each}
            </tr>
            <tr>
              <th>Wheel (rev/s)</th>
              {#each packet.wheel_rps as value}<td>{num(value, 1)}</td>{/each}
            </tr>
            <tr>
              <th>Tyre radius (m)</th>
              {#each packet.tire_radius as value}<td>{num(value, 3)}</td>{/each}
            </tr>
            {#if surface}
              <tr>
                <th>Surface speed (m/s)</th>
                {#each surface as value}<td>{num(value, 1)}</td>{/each}
              </tr>
              <tr class="peaks">
                <th>Sliding (m/s)</th>
                {#each slip.perWheel as value}
                  <td>{value > 0 ? '+' : ''}{num(value, 2)}</td>
                {/each}
              </tr>
              <tr class="peaks">
                <th>Slip (% of speed)</th>
                {#each slip.perWheel as value}
                  {@const ratio = packet.speed > 5 ? Math.abs(value) / packet.speed : 0}
                  <td class:over={ratio >= params.screech.thresholdPct}>
                    {packet.speed > 5 ? `${(ratio * 100).toFixed(0)}%` : '—'}
                  </td>
                {/each}
              </tr>
            {/if}
          </tbody>
        </table>
      </div>
      <p class="hint">
        Peak travel is the largest movement seen in the last second, at full
        telemetry rate. Highlighted when it crosses the impact threshold
        ({num(params.impact.thresholdMm, 1)} mm) — drive a kerb and a rough
        straight, then set the threshold between the two.
      </p>
      {#if slip}
        <p class="hint">
          Sliding is surface speed minus ground speed: <strong>+</strong> is the
          wheel outrunning the car (wheelspin), <strong>−</strong> is the car
          outrunning the wheel (lockup). Screech triggers on the percentage, not
          the m/s, because normal driven-wheel slip grows with speed — highlighted
          past the threshold ({Math.round(params.screech.thresholdPct * 100)}%),
          and ignored below 18 km/h where the ratio stops meaning anything.
          {#if slip.calibrated}
            Wheel speed read as <strong>{slip.unit}</strong>.
          {:else}
            Still working out the wheel-speed unit ({Math.round(slip.progress * 100)}%);
            surface speed should match ground speed while cruising straight.
          {/if}
        </p>
      {/if}
    </section>
  {/if}
</div>

<style>
  .data {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-bottom: 2rem;
  }
  .empty {
    color: var(--dim);
    text-align: center;
    padding: 2rem 0;
  }
  .panel {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 0.85rem;
    padding: 0.9rem 1rem;
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }
  dl {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  dl > div {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    font-size: 0.88rem;
  }
  dt {
    color: var(--dim);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  dd.flag {
    color: var(--accent);
  }
  /* Wide content scrolls inside its own box; the page must never scroll sideways. */
  .scroller {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.82rem;
  }
  th {
    text-align: right;
    font-weight: 400;
    color: var(--dim);
    padding: 0.25rem 0.4rem;
    white-space: nowrap;
  }
  thead th {
    text-align: center;
    color: var(--fg);
  }
  tbody th {
    text-align: left;
  }
  td {
    text-align: right;
    padding: 0.25rem 0.4rem;
    font-variant-numeric: tabular-nums;
  }
  .peaks td {
    color: var(--dim);
  }
  .peaks td.over {
    color: var(--accent);
    font-weight: 600;
  }
  .hint {
    color: var(--dim);
    font-size: 0.78rem;
    line-height: 1.45;
    margin: 0.6rem 0 0;
  }
</style>
