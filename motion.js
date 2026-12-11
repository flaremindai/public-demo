(() => {
  const numbers = new WeakMap();
  const easeOut = 'cubic-bezier(.22, 1, .36, 1)';
  const spring = 'cubic-bezier(.34, 1.35, .64, 1)';

  function animate(element, frames, options = {}) {
    const animation = element.animate(frames, { duration: 280, easing: easeOut, ...options });
    return animation.finished.catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
  }

  function rollNumber(element, text) {
    text = String(text);
    let state = numbers.get(element);
    if (state?.text === text) return;
    if (!state) {
      const spoken = document.createElement('span');
      spoken.className = 'visually-hidden';
      const visual = document.createElement('span');
      visual.className = 'number-track';
      visual.setAttribute('aria-hidden', 'true');
      element.replaceChildren(spoken, visual);
      state = { spoken, visual, slots: new Map(), literals: new Map() };
      numbers.set(element, state);
    }
    state.text = text;
    element.dataset.numberText = text;
    state.spoken.textContent = text;
    const next = new Map();
    const literals = new Map();
    const children = [];
    const parts = text.match(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?|\.[0-9]+|(?:[^0-9.]|\.(?![0-9]))+/g) || [];
    let run = 0;

    function appendLiteral(key, value) {
      const literal = state.literals.get(key) || document.createElement('span');
      if (literal.textContent !== value) literal.textContent = value;
      literals.set(key, literal);
      children.push(literal);
    }

    function cancelSlot(slot) {
      slot.animations.forEach(animation => animation.cancel());
      slot.outgoing?.remove();
      slot.outgoing = null;
      slot.animations = [];
    }

    parts.forEach(part => {
      if (!/[0-9]/.test(part)) {
        appendLiteral(`text-${run}`, part);
        return;
      }
      const decimal = part.indexOf('.');
      const integerEnd = decimal < 0 ? part.length : decimal;
      let remaining = part.slice(0, integerEnd).replace(/,/g, '').length;
      let fraction = 0;
      Array.from(part).forEach((character, index) => {
        if (!/[0-9]/.test(character)) {
          appendLiteral(`${run}-${character === '.' ? 'decimal' : `comma-${remaining}`}`, character);
          return;
        }
        const key = `${run}-${index < integerEnd ? `i${--remaining}` : `f${fraction++}`}`;
        let slot = state.slots.get(key);
        if (!slot) {
          const wrapper = document.createElement('span');
          wrapper.className = 'number-digit';
          const digit = document.createElement('span');
          digit.textContent = character;
          wrapper.append(digit);
          slot = { wrapper, digit, value: character, animations: [], outgoing: null };
        } else if (slot.value !== character) {
          cancelSlot(slot);
          const previous = slot.value;
          slot.value = character;
          slot.digit.textContent = character;
          const outgoing = document.createElement('span');
          outgoing.className = 'number-previous';
          outgoing.textContent = previous;
          slot.wrapper.prepend(outgoing);
          slot.outgoing = outgoing;
          const direction = Number(character) > Number(previous) ? 1 : -1;
          slot.animations = [
            outgoing.animate([{ translate: '0 0', opacity: 1 }, { translate: `0 ${-direction * 100}%`, opacity: 0 }], { duration: 280, easing: easeOut }),
            slot.digit.animate([{ translate: `0 ${direction * 100}%` }, { translate: '0 0' }], { duration: 280, easing: easeOut }),
          ];
          void Promise.all(slot.animations.map(animation => animation.finished)).catch(error => {
            if (error.name !== 'AbortError') throw error;
          }).finally(() => {
            outgoing.remove();
            if (slot.outgoing === outgoing) {
              slot.outgoing = null;
              slot.animations = [];
            }
          });
        }
        next.set(key, slot);
        children.push(slot.wrapper);
      });
      run += 1;
    });
    state.slots.forEach((slot, key) => {
      if (!next.has(key)) cancelSlot(slot);
    });
    // Reuse numeric places and separators instead of rebuilding unchanged digits.
    children.forEach((child, index) => {
      if (state.visual.children[index] !== child) state.visual.insertBefore(child, state.visual.children[index] || null);
    });
    while (state.visual.children.length > children.length) state.visual.lastChild.remove();
    state.slots = next;
    state.literals = literals;
  }

  function stagger(elements) {
    Array.from(elements).forEach((element, index) => {
      void animate(element, [{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], { duration: 360, delay: Math.min(index, 8) * 45 });
    });
  }

  window.DemoMotion = { animate, rollNumber, stagger, easeOut, spring };
})();
