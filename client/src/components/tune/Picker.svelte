<script>
  /**
   * A labelled row of mutually exclusive choices.
   *
   * `muted` dims the row when the current choice means this device will not play
   * the voice — assigning something to another phone is a legitimate setting,
   * not an error, but a voice you have configured and cannot feel needs to look
   * different from one you can.
   */
  let { value = $bindable(), label, options, muted = false, onchange = null } = $props();

  function pick(option) {
    value = option;
    // For settings that live outside the tuning document and so are not carried
    // by the save effect — the device zone is the only one.
    onchange?.(option);
  }
</script>

<div class="effectrow" class:muted>
  <span>{label}</span>
  <div class="btns">
    {#each options as option}
      <button class:on={value === option} onclick={() => pick(option)}>
        {option}
      </button>
    {/each}
  </div>
</div>

<style>
  span {
    font-size: 0.85rem;
    color: var(--dim);
  }
  .muted span {
    opacity: 0.55;
    text-decoration: line-through;
  }
  .btns button {
    padding: 0.5rem 0.6rem;
    font-size: 0.8rem;
    min-width: 2.4rem;
  }
</style>
