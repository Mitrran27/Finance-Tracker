<script>
  import { onMount } from 'svelte';
  import { api } from '$lib/api.js';
  import { fmt, showToast } from '$lib/stores.js';
  import Modal from '$lib/components/Modal.svelte';
  import FunLoader from '$lib/components/FunLoader.svelte';
  import {
    INVESTMENT_TYPES, COMPOUNDING_OPTIONS, typeOf, isTerm,
    localISO, fmtDate, maturityOf, metrics, pctText,
  } from '$lib/investments.js';

  const TERM_PRESETS = [3, 6, 12, 24, 36, 60];

  let investments = [], loading = true;
  let showForm = false, editing = null;
  let showClosed = false;

  // Add / edit form
  let fType = 'fixed_deposit', fName = '', fInst = '', fAmount = '', fRate = '', fTerm = '12';
  let fStart = localISO(), fComp = 'none', fCurrent = '', fNotes = '';

  // Quick "update value" for tracked investments
  let showValue = false, valueFor = null, vAmount = '';

  const todayStr = localISO();

  onMount(load);

  async function load() {
    loading = true;
    try { investments = await api.get('/investments'); }
    catch(e) { showToast(e.message, 'error'); }
    finally { loading = false; }
  }

  function openAdd() {
    editing = null;
    fType = 'fixed_deposit'; fName = ''; fInst = ''; fAmount = ''; fRate = ''; fTerm = '12';
    fStart = localISO(); fComp = 'none'; fCurrent = ''; fNotes = '';
    showForm = true;
  }

  function openEdit(inv) {
    editing = inv;
    fType = inv.type; fName = inv.name; fInst = inv.institution || ''; fAmount = inv.amount;
    fRate = inv.rate ?? ''; fTerm = inv.term_months ?? '12';
    fStart = inv.start_date || (isTerm(inv.type) ? localISO() : '');
    fComp = inv.compounding || 'none'; fCurrent = inv.current_value ?? ''; fNotes = inv.notes || '';
    showForm = true;
  }

  // Switching to a term type needs a start date
  function onTypeChange() {
    if (isTerm(fType) && !fStart) fStart = localISO();
  }

  const blank = v => v == null || String(v).trim() === '';

  async function save() {
    const amount = parseFloat(fAmount);
    if (!fName.trim()) return showToast('Give this investment a name', 'error');
    if (isNaN(amount) || amount <= 0) return showToast('Enter the amount you put in', 'error');

    const body = { type: fType, name: fName, institution: fInst || null, amount, notes: fNotes || null };

    if (isTerm(fType)) {
      const rate = parseFloat(fRate), term = Number(fTerm);
      if (blank(fRate) || isNaN(rate) || rate < 0 || rate > 100) return showToast('Enter the return rate (0 to 100 % per year)', 'error');
      if (!Number.isInteger(term) || term < 1 || term > 600) return showToast('Enter the time in whole months (1 to 600)', 'error');
      if (!fStart) return showToast('Pick the start date', 'error');
      Object.assign(body, { rate, term_months: term, start_date: fStart, compounding: fComp });
    } else {
      let current = null;
      if (!blank(fCurrent)) {
        current = parseFloat(fCurrent);
        if (isNaN(current) || current < 0) return showToast('Current value must be 0 or more', 'error');
      }
      Object.assign(body, { current_value: current, start_date: fStart || null });
    }

    try {
      if (editing) await api.patch(`/investments/${editing.id}`, body);
      else await api.post('/investments', body);
      showToast(editing ? 'Investment updated!' : 'Investment added!');
      showForm = false; editing = null; load();
    } catch(e) { showToast(e.message, 'error'); }
  }

  async function toggleClosed(inv) {
    try {
      // Send the local date: the server's "today" is UTC, which can be a day behind for us
      await api.patch(`/investments/${inv.id}`, { closed: !inv.closed, closed_at: localISO() });
      showToast(inv.closed ? 'Moved back to active' : 'Marked as closed ✓');
      load();
    } catch(e) { showToast(e.message, 'error'); }
  }

  async function remove(inv) {
    if (!confirm(`Delete "${inv.name}"? This can't be undone.`)) return;
    try { await api.delete(`/investments/${inv.id}`); showToast('Deleted!'); load(); }
    catch(e) { showToast(e.message, 'error'); }
  }

  function openValue(inv) {
    valueFor = inv; vAmount = inv.current_value ?? inv.amount;
    showValue = true;
  }

  async function saveValue() {
    const v = parseFloat(vAmount);
    if (isNaN(v) || v < 0) return showToast('Enter the current value (0 or more)', 'error');
    try {
      await api.patch(`/investments/${valueFor.id}`, { current_value: v });
      showToast('Value updated!');
      showValue = false; valueFor = null; load();
    } catch(e) { showToast(e.message, 'error'); }
  }

  const sign = n => (n >= 0 ? '+' : '−');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  // Built here, not in the markup: Svelte drops the space around {#if} blocks, which glued "Bond / Sukuk· 4%"
  const subtitle = (inv, t, m) => [
    t.label, inv.institution,
    m.term ? `${Number(inv.rate)}% p.a.` : null,
    m.term ? plural(inv.term_months, 'month') : null,
  ].filter(Boolean).join(' · ');

  $: formIsTerm = isTerm(fType);
  $: formType   = typeOf(fType);
  $: preview    = formIsTerm
    ? maturityOf({ amount: fAmount, rate: fRate, term_months: fTerm, start_date: fStart, compounding: fComp })
    : null;

  $: active     = investments.filter(i => !i.closed);
  $: closedList = investments.filter(i => i.closed);
  $: rows       = active.map(inv => ({ inv, m: metrics(inv, todayStr), t: typeOf(inv.type) }));
  $: closedRows = closedList.map(inv => ({ inv, m: metrics(inv, inv.closed_at || todayStr), t: typeOf(inv.type) }));

  $: totalInvested = rows.reduce((s, r) => s + r.m.invested, 0);
  $: totalCurrent  = rows.reduce((s, r) => s + r.m.current, 0);
  $: totalGain     = totalCurrent - totalInvested;
  $: totalGainPct  = totalInvested > 0 ? totalGain / totalInvested * 100 : 0;

  $: upcoming = rows
    .filter(r => r.m.term && r.m.valid && !r.m.matured)
    .sort((a, b) => a.m.daysLeft - b.m.daysLeft)[0];
  $: maturedRows = rows.filter(r => r.m.term && r.m.valid && r.m.matured);

  // Share of the portfolio by type (active only, by current value)
  $: allocation = (() => {
    if (totalCurrent <= 0) return [];
    const byType = {};
    for (const r of rows) byType[r.inv.type] = (byType[r.inv.type] || 0) + r.m.current;
    return Object.entries(byType)
      .map(([id, value]) => ({ ...typeOf(id), value, pct: value / totalCurrent * 100 }))
      .sort((a, b) => b.value - a.value);
  })();
</script>

<div class="fade-in space">
  <div class="page-hdr">
    <p class="count">{rows.length} active · {closedRows.length} closed</p>
    <button class="btn-primary" on:click={openAdd}>+ Add Investment</button>
  </div>

  <div class="stat-grid">
    <div class="stat-card glass card-purple">
      <p class="stat-label">Total invested</p>
      <p class="stat-val mono">{fmt(totalInvested)}</p>
      <p class="stat-sub">{plural(rows.length, 'investment')}</p>
    </div>
    <div class="stat-card glass card-green">
      <p class="stat-label">Current value</p>
      <p class="stat-val mono pos">{fmt(totalCurrent)}</p>
      <p class="stat-sub">incl. interest accrued</p>
    </div>
    <div class="stat-card glass" class:card-green={totalGain >= 0} class:card-red={totalGain < 0}>
      <p class="stat-label">Total gain / loss</p>
      <p class="stat-val mono" class:pos={totalGain >= 0} class:neg={totalGain < 0}>{sign(totalGain)}{fmt(Math.abs(totalGain))}</p>
      <p class="stat-sub">{pctText(totalGainPct)}</p>
    </div>
    <div class="stat-card glass card-orange">
      <p class="stat-label">Next maturity</p>
      <p class="stat-val mono small">{upcoming ? fmtDate(upcoming.m.maturityDate) : '—'}</p>
      <p class="stat-sub">{upcoming ? `${upcoming.inv.name} · ${plural(upcoming.m.daysLeft, 'day')}` : 'nothing maturing'}</p>
    </div>
  </div>

  {#if maturedRows.length}
    <div class="glass notice">
      🎉 <span><strong>{maturedRows.map(r => r.inv.name).join(', ')}</strong> {maturedRows.length === 1 ? 'has' : 'have'} matured.
      Once you've withdrawn the money, tick the circle ✓ to close {maturedRows.length === 1 ? 'it' : 'them'}.</span>
    </div>
  {/if}

  {#if loading}
    <FunLoader />
  {:else if investments.length === 0}
    <div class="glass empty-state">
      <p>No investments yet.</p>
      <p class="muted">Add a fixed deposit with its amount, time and return rate — or track ASB, stocks, crypto, gold, property and more.</p>
    </div>
  {:else}
    {#if allocation.length}
      <div class="glass alloc">
        <p class="stat-label">Allocation (by current value)</p>
        <div class="alloc-bar">
          {#each allocation as a (a.id)}
            <div style="width:{a.pct}%;background:{a.color}" title="{a.label}: {a.pct.toFixed(1)}%"></div>
          {/each}
        </div>
        <div class="alloc-legend">
          {#each allocation as a (a.id)}
            <span class="alloc-item"><i style="background:{a.color}"></i>{a.icon} {a.label} <b>{a.pct.toFixed(1)}%</b> <em class="mono">{fmt(a.value)}</em></span>
          {/each}
        </div>
      </div>
    {/if}

    {#if rows.length}
      <div class="glass list">
        {#each rows as { inv, m, t } (inv.id)}
          <div class="item">
            <div class="row">
              <button class="check" on:click={() => toggleClosed(inv)}
                title={m.term && m.matured ? 'Withdrawn — mark as closed' : 'Sold / withdrawn — mark as closed'}
                aria-label="Mark {inv.name} as closed"></button>
              <div class="type-badge" style="background:{t.color}22;color:{t.color}" aria-hidden="true">{t.icon}</div>
              <div class="info">
                <p class="name">{inv.name}</p>
                <p class="details">{subtitle(inv, t, m)}</p>
                {#if m.term && m.valid}
                  <div class="progress"><div class="bar" style="width:{m.elapsedPct}%;background:{t.color}"></div></div>
                  <p class="paid">
                    {#if m.matured}
                      <span class="chip ok">Matured {fmtDate(m.maturityDate)}</span>
                    {:else}
                      <span class="chip" class:soon={m.daysLeft <= 30}>Matures {fmtDate(m.maturityDate)} · {plural(m.daysLeft, 'day')} left</span>
                    {/if}
                    At maturity {fmt(m.maturityValue)} (+{fmt(m.interest)})
                  </p>
                {:else if inv.start_date}
                  <p class="details">Since {fmtDate(inv.start_date)}</p>
                {/if}
                {#if inv.notes}<p class="details">{inv.notes}</p>{/if}
              </div>
              <div class="amt-col">
                <p class="amt mono">{fmt(m.current)}</p>
                <p class="amt-sub mono" class:pos={m.gain >= 0} class:neg={m.gain < 0}>{sign(m.gain)}{fmt(Math.abs(m.gain))} ({pctText(m.gainPct)})</p>
                <p class="amt-sub">from {fmt(m.invested)}</p>
              </div>
              <div class="actions">
                {#if !m.term}<button class="pay-btn" on:click={() => openValue(inv)}>Update</button>{/if}
                <button class="icon-btn" on:click={() => openEdit(inv)} title="Edit" aria-label="Edit {inv.name}"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
                <button class="icon-btn danger" on:click={() => remove(inv)} title="Delete" aria-label="Delete {inv.name}"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
              </div>
            </div>
          </div>
        {/each}
      </div>
    {:else}
      <div class="glass empty-state">Nothing active right now.</div>
    {/if}

    {#if closedRows.length}
      <button class="toggle-closed" on:click={() => showClosed = !showClosed}>
        {showClosed ? '▾' : '▸'} Closed ({closedRows.length})
      </button>
      {#if showClosed}
        <div class="glass list">
          {#each closedRows as { inv, m, t } (inv.id)}
            <div class="row done">
              <button class="check on" on:click={() => toggleClosed(inv)} title="Move back to active" aria-label="Move {inv.name} back to active">✓</button>
              <div class="type-badge" style="background:{t.color}22;color:{t.color}" aria-hidden="true">{t.icon}</div>
              <div class="info">
                <p class="name">{inv.name}</p>
                <p class="details">{t.label} · Closed {fmtDate(inv.closed_at)}</p>
              </div>
              <div class="amt-col">
                <p class="amt mono">{fmt(m.current)}</p>
                <p class="amt-sub mono" class:pos={m.gain >= 0} class:neg={m.gain < 0}>{sign(m.gain)}{fmt(Math.abs(m.gain))} ({pctText(m.gainPct)})</p>
              </div>
              <div class="actions">
                <button class="icon-btn danger" on:click={() => remove(inv)} title="Delete" aria-label="Delete {inv.name}"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  {/if}
</div>

<!-- Add / Edit -->
<Modal title={editing ? 'Edit Investment' : 'Add Investment'} bind:show={showForm} onClose={() => showForm = false}>
  <div class="form-group">
    <label for="inv-type">Type</label>
    <select id="inv-type" class="input-field" bind:value={fType} on:change={onTypeChange}>
      {#each INVESTMENT_TYPES as t (t.id)}
        <option value={t.id}>{t.icon} {t.label}</option>
      {/each}
    </select>
    <p class="hint">{formType.hint}</p>
  </div>

  <div class="form-group">
    <label for="inv-name">Name</label>
    <input id="inv-name" class="input-field" placeholder={formIsTerm ? 'e.g. Maybank 12-month FD' : 'e.g. ASB, Apple shares, Bitcoin'} bind:value={fName}>
  </div>

  <div class="form-group">
    <label for="inv-inst">{formIsTerm ? 'Bank / institution' : 'Platform / institution'} (optional)</label>
    <input id="inv-inst" class="input-field" placeholder={formIsTerm ? 'e.g. Maybank' : 'e.g. Moomoo, Luno, PNB'} bind:value={fInst}>
  </div>

  {#if formIsTerm}
    <div class="form-row">
      <div class="form-group">
        <label for="inv-amt">Amount placed (RM)</label>
        <input id="inv-amt" class="input-field" type="number" step="0.01" min="0" placeholder="10000" bind:value={fAmount}>
      </div>
      <div class="form-group">
        <label for="inv-rate">Return (% per year)</label>
        <input id="inv-rate" class="input-field" type="number" step="0.01" min="0" max="100" placeholder="3.50" bind:value={fRate}>
      </div>
    </div>

    <div class="form-group">
      <label for="inv-term">Time (months)</label>
      <input id="inv-term" class="input-field" type="number" step="1" min="1" max="600" placeholder="12" bind:value={fTerm}>
      <div class="chips">
        {#each TERM_PRESETS as p}
          <button type="button" class="chip-btn" class:on={Number(fTerm) === p} on:click={() => fTerm = String(p)}>{p >= 12 && p % 12 === 0 ? `${p / 12}y` : `${p}m`}</button>
        {/each}
      </div>
    </div>

    <div class="form-row">
      <div class="form-group">
        <label for="inv-start">Start date</label>
        <input id="inv-start" class="input-field" type="date" bind:value={fStart}>
      </div>
      <div class="form-group">
        <label for="inv-comp">Interest</label>
        <select id="inv-comp" class="input-field" bind:value={fComp}>
          {#each COMPOUNDING_OPTIONS as c (c.id)}<option value={c.id}>{c.label}</option>{/each}
        </select>
      </div>
    </div>

    {#if preview}
      <div class="preview">
        <p class="preview-title">At maturity · {fmtDate(preview.maturityDate)}</p>
        <p class="preview-val mono">{fmt(preview.maturityValue)}</p>
        <p class="preview-sub">Interest earned <strong class="pos mono">+{fmt(preview.interest)}</strong> ({(preview.interest / Number(fAmount) * 100).toFixed(2)}% over the term)</p>
      </div>
    {/if}
  {:else}
    <div class="form-row">
      <div class="form-group">
        <label for="inv-amt2">Amount invested (RM)</label>
        <input id="inv-amt2" class="input-field" type="number" step="0.01" min="0" placeholder="5000" bind:value={fAmount}>
      </div>
      <div class="form-group">
        <label for="inv-cur">Current value (RM)</label>
        <input id="inv-cur" class="input-field" type="number" step="0.01" min="0" placeholder="same as invested" bind:value={fCurrent}>
      </div>
    </div>
    <div class="form-group">
      <label for="inv-buy">Purchase date (optional)</label>
      <input id="inv-buy" class="input-field" type="date" bind:value={fStart}>
    </div>
  {/if}

  <div class="form-group">
    <label for="inv-notes">Notes (optional)</label>
    <textarea id="inv-notes" class="input-field" rows="2" placeholder="Anything worth remembering — e.g. rollover instructions, account number…" bind:value={fNotes}></textarea>
  </div>

  <div class="modal-actions">
    <button class="btn-secondary" on:click={() => showForm = false}>Cancel</button>
    <button class="btn-primary" on:click={save}>{editing ? 'Update' : 'Add Investment'}</button>
  </div>
</Modal>

<!-- Quick update of current value -->
<Modal title={valueFor ? `Update ${valueFor.name}` : 'Update value'} bind:show={showValue} onClose={() => showValue = false}>
  {#if valueFor}
    <p class="muted pay-help">You put in {fmt(valueFor.amount)}. Enter what it is worth today and the gain or loss is worked out for you.</p>
  {/if}
  <div class="form-group">
    <label for="inv-val">Current value (RM)</label>
    <input id="inv-val" class="input-field" type="number" step="0.01" min="0" placeholder="0.00" bind:value={vAmount}>
  </div>
  <div class="modal-actions">
    <button class="btn-secondary" on:click={() => showValue = false}>Cancel</button>
    <button class="btn-primary" on:click={saveValue}>Save value</button>
  </div>
</Modal>

<style>
  .space{display:flex;flex-direction:column;gap:16px;}
  .page-hdr{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;}
  .count{font-size:14px;color:var(--text2);}
  .muted{color:var(--text2);font-size:13px;}
  .empty-state{padding:40px;text-align:center;color:var(--text2);display:flex;flex-direction:column;gap:6px;}

  .stat-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;}
  .stat-card{padding:16px;border-radius:12px;position:relative;overflow:hidden;min-width:0;}
  .stat-card::before{content:'';position:absolute;top:0;right:0;width:60px;height:60px;border-radius:50%;filter:blur(30px);opacity:.2;}
  .card-green::before{background:var(--accent);}
  .card-orange::before{background:var(--warning);}
  .card-red::before{background:var(--danger);}
  .card-purple::before{background:var(--accent2);}
  .stat-label{font-size:11px;color:var(--text2);margin-bottom:6px;}
  .stat-val{font-size:20px;font-weight:700;overflow-wrap:anywhere;}
  .stat-val.small{font-size:16px;line-height:1.5;}
  .stat-sub{font-size:11px;color:var(--text2);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .mono{font-family:'Space Mono',monospace;}
  .pos{color:var(--accent);}
  .neg{color:var(--danger);}

  .notice{padding:12px 16px;font-size:13px;display:flex;gap:10px;align-items:flex-start;border:1px solid rgba(0,229,160,.25);}

  .alloc{padding:16px;}
  .alloc-bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--surface2);margin:8px 0 12px;}
  .alloc-bar > div{height:100%;min-width:2px;}
  .alloc-legend{display:flex;flex-wrap:wrap;gap:6px 18px;}
  .alloc-item{font-size:12px;color:var(--text2);display:flex;align-items:center;gap:6px;}
  .alloc-item i{width:9px;height:9px;border-radius:3px;display:inline-block;}
  .alloc-item b{color:var(--text);}
  .alloc-item em{font-style:normal;font-size:11px;}

  .list{display:flex;flex-direction:column;overflow:hidden;}
  .row{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--border);}
  .item{border-bottom:1px solid var(--border);}
  .item:last-child, .list > .row:last-child{border-bottom:none;}
  .item .row{border-bottom:none;}
  .type-badge{width:36px;height:36px;border-radius:10px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:18px;}
  .progress{height:5px;background:var(--surface2);border-radius:3px;overflow:hidden;margin-top:8px;max-width:260px;}
  .bar{height:100%;border-radius:3px;transition:width .3s;}
  .paid{margin-top:6px;font-size:11px;color:var(--text2);}
  .chip{display:inline-block;margin-right:6px;font-size:10px;font-weight:700;padding:2px 8px;border-radius:10px;background:rgba(124,92,252,.15);color:#a48bff;}
  .chip.soon{background:rgba(255,179,71,.15);color:var(--warning);}
  .chip.ok{background:rgba(0,229,160,.15);color:var(--accent);}
  .amt-col{text-align:right;}
  .amt-sub{font-size:11px;color:var(--text2);margin-top:2px;white-space:nowrap;}
  .pay-btn{background:rgba(0,229,160,.12);color:var(--accent);border:none;border-radius:6px;padding:5px 12px;font-size:12px;font-weight:700;cursor:pointer;margin-right:4px;}
  .pay-btn:hover{background:rgba(0,229,160,.22);}
  .pay-help{margin-bottom:14px;}
  .row.done{opacity:.6;}
  .row.done .name{text-decoration:line-through;}
  .check{width:22px;height:22px;flex-shrink:0;border-radius:50%;border:2px solid var(--text2);background:none;cursor:pointer;color:#0a0e17;font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;transition:all .15s;}
  .check:hover{border-color:var(--accent);background:rgba(0,229,160,.15);}
  .check.on{background:var(--accent);border-color:var(--accent);}
  .info{flex:1;min-width:0;}
  .name{font-size:14px;font-weight:600;overflow-wrap:anywhere;}
  .details{margin-top:3px;font-size:12px;color:var(--text2);overflow-wrap:anywhere;white-space:pre-line;}
  .amt{font-weight:700;font-size:14px;white-space:nowrap;}
  .actions{display:flex;gap:2px;align-items:center;}
  .icon-btn{background:none;border:none;cursor:pointer;color:rgba(255,255,255,.45);padding:5px;border-radius:6px;display:flex;align-items:center;justify-content:center;transition:all .15s;}
  .icon-btn:hover{background:rgba(0,229,160,.12);color:var(--accent);}
  .icon-btn.danger:hover{background:rgba(255,92,124,.12);color:var(--danger);}
  .toggle-closed{align-self:flex-start;background:none;border:none;color:var(--text2);font-size:13px;font-weight:600;cursor:pointer;padding:4px 0;}

  .form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
  .form-group{margin-bottom:14px;}
  .hint{margin-top:6px;font-size:11px;color:var(--text2);}
  .modal-actions{display:flex;gap:8px;margin-top:20px;}
  textarea.input-field{resize:vertical;width:100%;font-family:inherit;}
  .chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;}
  .chip-btn{background:var(--surface2);border:1px solid var(--border);color:var(--text2);border-radius:14px;padding:3px 12px;font-size:12px;font-weight:600;cursor:pointer;transition:all .15s;}
  .chip-btn:hover{border-color:var(--accent);color:var(--accent);}
  .chip-btn.on{background:rgba(0,229,160,.12);border-color:var(--accent);color:var(--accent);}
  .preview{background:rgba(0,229,160,.06);border:1px solid rgba(0,229,160,.2);border-radius:10px;padding:12px 14px;margin-bottom:14px;}
  .preview-title{font-size:11px;color:var(--text2);}
  .preview-val{font-size:20px;font-weight:700;margin:4px 0;}
  .preview-sub{font-size:12px;color:var(--text2);}

  @media(max-width:900px){
    .stat-grid{grid-template-columns:1fr 1fr;}
  }
  @media(max-width:600px){
    .page-hdr > button{width:100%;justify-content:center;}
    .stat-grid{gap:10px;}
    .stat-card{padding:12px;}
    .row{padding:12px;gap:10px;flex-wrap:wrap;}
    .info{flex-basis:calc(100% - 100px);}
    .amt-col{margin-left:32px;text-align:left;}
    .actions{margin-left:auto;}
    .icon-btn{min-width:36px;min-height:36px;}
    .pay-btn{min-height:36px;padding:0 16px;}
    .form-row{grid-template-columns:1fr;gap:0;}
    .modal-actions > button{flex:1;justify-content:center;}
  }
</style>
