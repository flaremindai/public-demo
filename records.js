(() => {
  const motion = window.DemoMotion;
  const root = document.getElementById('records');
  root.innerHTML = `<div class="section-head"><p class="kicker">Saved Decisions</p><h2 id="records-heading">Decision Records</h2><p class="note">Save the current example and simulator settings in this browser.</p></div>
    <div class="record-toolbar"><span><span id="record-count">0</span> saved records</span><div><button type="button" class="btn-primary" id="record-save"><span>Save current result</span><span class="button-spinner" aria-hidden="true"></span></button><button type="button" class="btn-secondary" id="record-clear" disabled>Clear records</button></div></div>
    <p id="record-notice" role="status" aria-live="polite"></p><ol id="record-list" class="record-list" aria-label="Saved decisions"></ol><p id="record-empty" class="record-empty">No saved records.</p>`;
  const list = root.querySelector('#record-list');
  const save = root.querySelector('#record-save');
  const clear = root.querySelector('#record-clear');
  const notice = root.querySelector('#record-notice');
  const empty = root.querySelector('#record-empty');
  let records = [];
  let database;
  let mutating = true;
  let drag = null;
  let detail = null;
  let confirmation = null;
  let hold = null;
  let navigation = Promise.resolve();

  function report(error) {
    notice.textContent = error ? `Browser storage failed: ${error.message}. Records remain unchanged.` : '';
  }

  function setBusy(button, busy) {
    button.dataset.loading = String(busy);
    button.setAttribute('aria-busy', String(busy));
    button.disabled = busy;
  }

  async function storage(mode, action) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('records', mode);
      const store = transaction.objectStore('records');
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error || new Error('The transaction was cancelled'));
      transaction.onerror = () => reject(transaction.error || new Error('The transaction failed'));
      const request = action(store);
      if (request) request.onsuccess = () => { result = request.result; };
    });
  }

  function positions() {
    return new Map(Array.from(list.children, row => [row.dataset.id, row.getBoundingClientRect()]));
  }

  function arrange(previous) {
    Array.from(list.children).forEach(row => {
      const before = previous.get(row.dataset.id);
      if (!before) return;
      const after = row.getBoundingClientRect();
      const delta = before.top - after.top;
      if (delta) void motion.animate(row, [{ translate: `0 ${delta}px` }, { translate: '0 0' }], { duration: 300 });
    });
  }

  function rowFor(record) {
    const row = document.createElement('li');
    row.className = 'record-row';
    row.dataset.id = record.id;
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'record-handle';
    handle.dataset.action = 'drag';
    handle.textContent = '⠿';
    handle.setAttribute('aria-label', `Reorder ${record.title}. Use Arrow Up or Arrow Down.`);
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'record-open';
    open.dataset.action = 'open';
    const title = document.createElement('strong');
    title.className = 'record-title';
    title.textContent = record.title;
    const metadata = document.createElement('span');
    metadata.className = 'record-meta';
    metadata.textContent = `${record.status} · ${new Date(record.createdAt).toLocaleString('en-US')}`;
    open.append(title, metadata);
    const actions = document.createElement('div');
    actions.className = 'record-actions';
    [['up', '↑', 'Move up'], ['down', '↓', 'Move down'], ['delete', '×', 'Delete']].forEach(([action, label, name]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = action;
      button.textContent = label;
      button.setAttribute('aria-label', `${name}: ${record.title}`);
      actions.append(button);
    });
    row.append(handle, open, actions);
    return row;
  }

  function renderList({ enter = false } = {}) {
    const existing = new Map(Array.from(list.children, row => [row.dataset.id, row]));
    const added = [];
    records.forEach((record, index) => {
      let row = existing.get(record.id);
      if (!row) { row = rowFor(record); added.push(row); }
      list.append(row);
      existing.delete(record.id);
      row.querySelector('[data-action="up"]').disabled = index === 0;
      row.querySelector('[data-action="down"]').disabled = index === records.length - 1;
    });
    existing.forEach(row => row.remove());
    empty.hidden = records.length > 0;
    clear.disabled = records.length === 0 || mutating;
    motion.rollNumber(root.querySelector('#record-count'), String(records.length));
    if (enter) motion.stagger(added);
  }

  save.addEventListener('click', async () => {
    if (mutating || drag) return;
    mutating = true;
    clear.disabled = true;
    setBusy(save, true);
    report(null);
    const record = { ...captureDecision(), id: crypto.randomUUID(), createdAt: new Date().toISOString(), position: records.reduce((max, item) => Math.max(max, item.position), -1) + 1 };
    try {
      await storage('readwrite', store => store.put(record));
      records.push(record);
      renderList({ enter: true });
      notice.textContent = 'Decision saved in this browser.';
    } catch (error) { report(error); }
    finally { mutating = false; setBusy(save, false); clear.disabled = records.length === 0; }
  });

  async function removeRecord(id, trigger) {
    if (mutating) return;
    mutating = true;
    clear.disabled = true;
    setBusy(trigger, true);
    report(null);
    const row = trigger.closest('.record-row');
    try {
      await storage('readwrite', store => store.delete(id));
      await motion.animate(row, [{ translate: '0 0', opacity: 1 }, { translate: '40px 0', opacity: 0 }], { duration: 180 });
      const previous = positions();
      const index = records.findIndex(record => record.id === id);
      records.splice(index, 1);
      renderList();
      arrange(previous);
      const next = list.children[Math.min(index, records.length - 1)];
      (next?.querySelector('.record-open') || save).focus({ preventScroll: true });
      notice.textContent = 'Record deleted.';
    } catch (error) { report(error); setBusy(trigger, false); }
    finally { mutating = false; clear.disabled = records.length === 0; }
  }

  async function reorder(ids, focusId) {
    if (mutating || ids.every((id, index) => records[index]?.id === id)) return;
    mutating = true;
    clear.disabled = true;
    const byId = new Map(records.map(record => [record.id, record]));
    const next = ids.map((id, position) => ({ ...byId.get(id), position }));
    try {
      await storage('readwrite', store => { next.forEach(record => store.put(record)); });
      const previous = positions();
      records = next;
      renderList();
      arrange(previous);
      if (focusId) list.querySelector(`[data-id="${focusId}"] .record-handle`)?.focus({ preventScroll: true });
      notice.textContent = 'Record order saved.';
    } catch (error) { report(error); renderList(); }
    finally { mutating = false; clear.disabled = records.length === 0; }
  }

  function moveRecord(id, direction) {
    const index = records.findIndex(record => record.id === id);
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= records.length) return;
    const ids = records.map(record => record.id);
    [ids[index], ids[nextIndex]] = [ids[nextIndex], ids[index]];
    void reorder(ids, id);
  }

  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    const row = button?.closest('.record-row');
    if (!row || mutating || drag) return;
    const { action } = button.dataset;
    if (action === 'delete') void removeRecord(row.dataset.id, button);
    if (action === 'up' || action === 'down') moveRecord(row.dataset.id, action === 'up' ? -1 : 1);
    if (action === 'open') openRecord(row.dataset.id, true);
  });
  list.addEventListener('keydown', event => {
    if (mutating || drag) return;
    if (!event.target.matches('.record-handle') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    moveRecord(event.target.closest('.record-row').dataset.id, event.key === 'ArrowUp' ? -1 : 1);
  });

  list.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.record-handle');
    if (!handle || event.button !== 0 || !event.isPrimary || mutating || drag) return;
    event.preventDefault();
    handle.focus();
    const row = handle.closest('.record-row');
    const rect = row.getBoundingClientRect();
    const floating = row.cloneNode(true);
    floating.classList.add('record-floating');
    floating.inert = true;
    floating.setAttribute('aria-hidden', 'true');
    Object.assign(floating.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    document.body.append(floating);
    row.classList.add('is-placeholder');
    document.documentElement.classList.add('record-dragging');
    const controller = new AbortController();
    drag = { row, floating, offset: event.clientY - rect.top, pointer: event.pointerId, controller };
    window.addEventListener('pointermove', move => {
      if (!drag || move.pointerId !== drag.pointer) return;
      move.preventDefault();
      floating.style.top = `${move.clientY - drag.offset}px`;
      const previous = positions();
      const others = Array.from(list.children).filter(item => item !== row);
      const target = others.find(item => move.clientY < item.getBoundingClientRect().top + item.offsetHeight / 2);
      if (target !== row.nextElementSibling) {
        list.insertBefore(row, target || null);
        arrange(previous);
      }
      if (move.clientY < 90) window.scrollBy({ top: -14, behavior: 'instant' });
      if (move.clientY > window.innerHeight - 70) window.scrollBy({ top: 14, behavior: 'instant' });
    }, { signal: controller.signal, passive: false });
    const finish = async cancelled => {
      if (!drag) return;
      const current = drag;
      controller.abort();
      const destination = row.getBoundingClientRect();
      await motion.animate(floating, [{ left: floating.style.left, top: floating.style.top, scale: 1.025 }, { left: `${destination.left}px`, top: `${destination.top}px`, scale: 1 }], { duration: 180 });
      floating.remove();
      row.classList.remove('is-placeholder');
      document.documentElement.classList.remove('record-dragging');
      drag = null;
      if (cancelled) renderList();
      else await reorder(Array.from(list.children, item => item.dataset.id), current.row.dataset.id);
    };
    window.addEventListener('pointerup', up => { if (up.pointerId === event.pointerId) void finish(false); }, { signal: controller.signal });
    window.addEventListener('pointercancel', () => void finish(true), { signal: controller.signal });
    window.addEventListener('blur', () => void finish(true), { signal: controller.signal });
    window.addEventListener('keydown', key => { if (key.key === 'Escape') void finish(true); }, { signal: controller.signal });
    document.addEventListener('visibilitychange', () => { if (document.hidden) void finish(true); }, { signal: controller.signal });
  });

  function transition(update, direction, panel) {
    navigation = navigation.then(async () => {
      document.documentElement.dataset.recordDirection = direction;
      try {
        if (document.startViewTransition) {
          const view = document.startViewTransition(update);
          await view.updateCallbackDone;
          await view.finished;
        } else if (direction === 'back') {
          await motion.animate(panel, [{ translate: '0 0' }, { translate: '100% 0' }], { duration: 280 });
          update();
        } else {
          update();
          await motion.animate(panel, [{ translate: '100% 0' }, { translate: '0 0' }], { duration: 360 });
        }
      } finally { delete document.documentElement.dataset.recordDirection; }
    }).catch(error => { notice.textContent = `The record view could not finish: ${error.message}.`; });
    return navigation;
  }

  function openRecord(id, push) {
    const record = records.find(item => item.id === id);
    if (!record || detail) return;
    const row = list.querySelector(`[data-id="${id}"]`);
    const source = row?.querySelector('.record-title');
    const dialog = document.createElement('dialog');
    dialog.className = 'record-detail';
    dialog.setAttribute('aria-labelledby', 'record-detail-title');
    dialog.innerHTML = '<article class="record-detail-panel"><header><button type="button" class="btn-secondary record-back">← Back to records</button><span class="record-detail-status"></span></header><h2 id="record-detail-title" tabindex="-1"></h2><p class="record-detail-summary"></p><h3>Input facts</h3><ul class="facts-list"></ul><h3>Constraint</h3><p class="code-box"></p><h3>Evidence trace</h3><p class="record-detail-evidence"></p><h3>Simulator settings</h3><p class="record-detail-settings"></p></article>';
    const title = dialog.querySelector('h2');
    title.textContent = record.title;
    dialog.querySelector('.record-detail-status').textContent = record.status;
    dialog.querySelector('.record-detail-summary').textContent = record.summary;
    record.facts.forEach(fact => { const li = document.createElement('li'); li.textContent = fact; dialog.querySelector('ul').append(li); });
    dialog.querySelector('.code-box').textContent = record.constraint;
    dialog.querySelector('.record-detail-evidence').textContent = record.evidence;
    dialog.querySelector('.record-detail-settings').textContent = `${record.qps.toLocaleString('en-US')} decisions/sec · ${record.nodes} gateway nodes`;
    document.body.append(dialog);
    detail = { id, dialog, source, row };
    source?.style.setProperty('view-transition-name', 'record-title');
    if (push) history.pushState({ ...history.state, demoRecord: id }, '', `#record=${id}`);
    dialog.querySelector('.record-back').addEventListener('click', () => {
      if (history.state?.demoRecord === id) history.back();
      else closeRecord();
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.querySelector('.record-back').click(); });
    void transition(() => {
      source?.style.removeProperty('view-transition-name');
      title.style.viewTransitionName = 'record-title';
      dialog.showModal();
      document.documentElement.classList.add('record-modal-open');
      title.focus();
    }, 'forward', dialog.querySelector('article'));
  }

  function closeRecord() {
    if (!detail) return;
    const { dialog, source, row } = detail;
    detail = null;
    void transition(() => {
      dialog.querySelector('h2').style.removeProperty('view-transition-name');
      source?.style.setProperty('view-transition-name', 'record-title');
      dialog.close();
      document.documentElement.classList.remove('record-modal-open');
      row?.querySelector('.record-open').focus({ preventScroll: true });
    }, 'back', dialog.querySelector('article')).then(() => { dialog.remove(); source?.style.removeProperty('view-transition-name'); });
  }
  window.addEventListener('popstate', () => {
    const id = history.state?.demoRecord;
    if (id) openRecord(id, false);
    else closeRecord();
  });

  function cancelHold() {
    if (!hold) return;
    cancelAnimationFrame(hold.frame);
    hold = null;
    const button = confirmation?.querySelector('.record-hold');
    button?.style.setProperty('--hold-progress', '0');
  }

  async function clearRecords(button) {
    if (mutating) return;
    mutating = true;
    setBusy(button, true);
    confirmation.querySelector('.record-cancel').disabled = true;
    report(null);
    try {
      await storage('readwrite', store => store.clear());
      await Promise.all(Array.from(list.children, row => motion.animate(row, [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '36px 0' }], { duration: 180 })));
      records = [];
      renderList();
      await closeConfirmation();
      save.focus({ preventScroll: true });
      notice.textContent = 'All records cleared.';
    } catch (error) {
      report(error);
      setBusy(button, false);
      confirmation?.querySelector('.record-cancel').removeAttribute('disabled');
    }
    finally { mutating = false; clear.disabled = records.length === 0; }
  }

  async function closeConfirmation() {
    cancelHold();
    if (!confirmation) return;
    const dialog = confirmation;
    confirmation = null;
    await motion.animate(dialog, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: .92 }], { duration: 140 });
    dialog.close();
    dialog.remove();
    clear.focus({ preventScroll: true });
  }

  clear.addEventListener('click', () => {
    if (mutating || drag || !records.length || confirmation) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'record-confirmation';
    dialog.setAttribute('aria-labelledby', 'record-clear-heading');
    dialog.innerHTML = '<h3 id="record-clear-heading">Clear saved records?</h3><p>This removes every saved decision from this browser.</p><p id="record-hold-hint">Hold for 1 second. Release to cancel.</p><div><button type="button" class="btn-secondary record-cancel">Cancel</button><button type="button" class="btn-primary record-hold" aria-describedby="record-hold-hint"><span>Hold to clear</span><span class="button-spinner" aria-hidden="true"></span><span class="hold-progress" aria-hidden="true"></span></button></div>';
    document.body.append(dialog);
    confirmation = dialog;
    const rect = clear.getBoundingClientRect();
    dialog.showModal();
    const left = Math.max(12, Math.min(window.innerWidth - dialog.offsetWidth - 12, rect.right - dialog.offsetWidth));
    const top = Math.max(12, Math.min(window.innerHeight - dialog.offsetHeight - 12, rect.bottom + 10));
    Object.assign(dialog.style, { left: `${left}px`, top: `${top}px`, transformOrigin: `${rect.left + rect.width / 2 - left}px ${rect.top + rect.height / 2 - top}px` });
    void motion.animate(dialog, [{ opacity: 0, scale: .86 }, { opacity: 1, scale: 1 }], { duration: 340, easing: motion.spring });
    const button = dialog.querySelector('.record-hold');
    const begin = source => {
      if (hold || mutating) return;
      const started = performance.now();
      hold = { source, frame: 0 };
      const tick = now => {
        if (!hold) return;
        const progress = Math.min(1, (now - started) / 1000);
        button.style.setProperty('--hold-progress', String(progress));
        if (progress === 1) {
          hold = null;
          void clearRecords(button);
        } else hold.frame = requestAnimationFrame(tick);
      };
      hold.frame = requestAnimationFrame(tick);
    };
    button.addEventListener('click', event => event.preventDefault());
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary) return;
      button.setPointerCapture(event.pointerId);
      begin(`pointer-${event.pointerId}`);
    });
    button.addEventListener('pointermove', event => {
      const bounds = button.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) cancelHold();
    });
    ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture', 'blur'].forEach(name => button.addEventListener(name, cancelHold));
    button.addEventListener('keydown', event => {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) begin(event.key);
    });
    button.addEventListener('keyup', event => { if (hold?.source === event.key) cancelHold(); });
    dialog.querySelector('.record-cancel').addEventListener('click', () => { if (!mutating) void closeConfirmation(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (!mutating) void closeConfirmation(); });
  });
  window.addEventListener('blur', cancelHold);
  window.addEventListener('pagehide', cancelHold);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelHold(); });

  save.disabled = true;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open('flaremind-demo-records', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('records', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Another page blocks browser storage'));
  });
  storage('readonly', store => store.getAll()).then(saved => {
    records = saved.sort((a, b) => a.position - b.position);
    mutating = false;
    save.disabled = false;
    renderList({ enter: true });
    if (history.state?.demoRecord) openRecord(history.state.demoRecord, false);
  }).catch(error => { mutating = false; save.disabled = false; report(error); });
})();
