<script>
  import { onMount } from 'svelte';
  import { api } from '$lib/api.js';
  import { showToast } from '$lib/stores.js';
  import { pushSupported, needsInstall, permission, currentSubscription, enablePush, disablePush } from '$lib/push.js';

  /** compact: one-line banner for the Notifications page */
  export let compact = false;

  let state = 'loading';   // loading | unsupported | install | blocked | off | on
  let busy = false;

  async function refresh() {
    if (!pushSupported()) { state = needsInstall() ? 'install' : 'unsupported'; return; }
    if (needsInstall()) { state = 'install'; return; }
    if (permission() === 'denied') { state = 'blocked'; return; }
    state = permission() === 'granted' && await currentSubscription() ? 'on' : 'off';
  }
  onMount(refresh);

  async function turnOn() {
    busy = true;
    try {
      await enablePush();
      showToast('Notifications enabled on this device 🔔');
      await api.post('/push/test', {}).catch(() => {});
    } catch (e) { showToast(e.message, 'error'); }
    finally { busy = false; refresh(); }
  }

  async function turnOff() {
    busy = true;
    try { await disablePush(); showToast('Notifications turned off on this device'); }
    catch (e) { showToast(e.message, 'error'); }
    finally { busy = false; refresh(); }
  }

  async function test() {
    busy = true;
    try { const r = await api.post('/push/test', {}); showToast(`Test sent to ${r.devices} device${r.devices !== 1 ? 's' : ''}`); }
    catch (e) { showToast(e.message, 'error'); }
    finally { busy = false; }
  }

  async function checkNow() {
    busy = true;
    try {
      const r = await api.post('/push/check', {});
      showToast(r.sent ? `${r.sent} new reminder${r.sent !== 1 ? 's' : ''}` : 'Nothing new to remind you about');
    } catch (e) { showToast(e.message, 'error'); }
    finally { busy = false; }
  }
</script>

{#if compact}
  {#if state === 'off' || state === 'install' || state === 'blocked'}
    <div class="glass banner">
      <span>🔔</span>
      <p>
        {#if state === 'install'}
          To get reminders on iPhone/iPad, add DuitFlow to your Home Screen (Share → Add to Home Screen) and open it from there.
        {:else if state === 'blocked'}
          Notifications are blocked for this site — allow them in your browser settings to get reminders.
        {:else}
          Get reminders on this device, even when the app is closed.
        {/if}
      </p>
      {#if state === 'off'}<button class="btn-primary" on:click={turnOn} disabled={busy}>{busy ? 'Enabling…' : 'Enable'}</button>{/if}
    </div>
  {/if}
{:else}
  <div class="status">
    <span class="pill {state}">
      {#if state === 'on'}● On for this device
      {:else if state === 'off'}○ Off for this device
      {:else if state === 'blocked'}✕ Blocked in browser settings
      {:else if state === 'install'}Add to Home Screen first
      {:else if state === 'unsupported'}Not supported in this browser
      {:else}…{/if}
    </span>
  </div>
  {#if state === 'install'}
    <p class="hint">On iPhone/iPad, push notifications only work for the installed app: tap <b>Share → Add to Home Screen</b>, open DuitFlow from the Home Screen, then come back here.</p>
  {:else if state === 'blocked'}
    <p class="hint">You blocked notifications for this site. Allow them in the browser's site settings (the lock icon next to the address), then reload.</p>
  {/if}
  <div class="actions">
    {#if state === 'off'}
      <button class="btn-primary" on:click={turnOn} disabled={busy}>{busy ? 'Enabling…' : 'Enable notifications'}</button>
    {:else if state === 'on'}
      <button class="btn-secondary" on:click={test} disabled={busy}>Send test</button>
      <button class="btn-secondary" on:click={checkNow} disabled={busy}>Check reminders now</button>
      <button class="btn-secondary" on:click={turnOff} disabled={busy}>Turn off</button>
    {/if}
  </div>
{/if}

<style>
  .banner { display:flex; align-items:center; gap:12px; padding:12px 16px; }
  .banner p { flex:1; font-size:13px; color:var(--text2); line-height:1.4; }
  .status { margin-bottom:12px; }
  .pill { display:inline-block; font-size:12px; font-weight:600; padding:4px 10px; border-radius:999px; background:var(--surface2); color:var(--text2); border:1px solid var(--border); }
  .pill.on { color:var(--accent); border-color:rgba(0,229,160,.35); background:rgba(0,229,160,.08); }
  .pill.blocked { color:var(--danger); border-color:rgba(255,92,124,.35); }
  .hint { font-size:12px; color:var(--text2); margin-bottom:12px; line-height:1.6; }
  .actions { display:flex; flex-wrap:wrap; gap:8px; }
  @media (max-width:600px) {
    .banner { flex-wrap:wrap; }
    .banner .btn-primary, .actions button { width:100%; justify-content:center; }
  }
</style>
