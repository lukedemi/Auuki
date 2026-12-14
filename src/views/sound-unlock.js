//
// The beeps, switched on (rider, Dec 14, 2026: "the volume isn't working").
//
// Chrome keeps a page silent until someone taps or types on it, and a ride
// that starts itself (devices reconnected on load, the workout starting on
// the first pedal stroke) may never get either: the Dec 14 ride's traces
// show every interval beep fired into a suspended audio context. sound.js
// says sound:blocked while a ride is under way and its sound cannot play;
// this is a pill at the bottom of the ride screen until then. Tapping it,
// or any tap or key press anywhere, opens the sound (sound.js unlock) and
// it goes. A volume of 0 is a choice, not a fault, so it never asks then.
//
import { xf } from '../functions.js';

const style = `
sound-unlock { position: fixed; z-index: 9988; left: 50%; bottom: 96px; transform: translateX(-50%);
    display: none; cursor: pointer; }
sound-unlock.on { display: block; }
sound-unlock .su--box { display: flex; align-items: center; gap: 12px; border-radius: 999px;
    padding: 12px 22px; color: #16181d; background: #ffd23f; box-shadow: 0 10px 34px rgba(0, 0, 0, 0.45);
    font-family: system-ui, sans-serif; font-size: clamp(15px, 1.25vw, 19px); font-weight: 700; line-height: 1.25;
    animation: su-pulse 2.4s ease-in-out infinite; }
sound-unlock .su--icon { font-size: 1.3em; }
sound-unlock .su--sub { font-weight: 600; opacity: 0.8; }
@keyframes su-pulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.03); } }
@media (prefers-reduced-motion: reduce) { sound-unlock .su--box { animation: none; } }
`;

class SoundUnlock extends HTMLElement {
    connectedCallback() {
        this.abortController = new AbortController();
        const signal = { signal: this.abortController.signal };
        if(!document.getElementById('sound-unlock-style')) {
            const el = document.createElement('style');
            el.id = 'sound-unlock-style';
            el.textContent = style;
            document.head.appendChild(el);
        }
        this.setAttribute('role', 'button');
        this.setAttribute('tabindex', '0');
        this.setAttribute('aria-label', 'Turn on the interval beeps');
        this.innerHTML = `<div class="su--box"><span class="su--icon">🔇</span>`
            + `<span><span>Tap here to turn on the beeps</span><br><span class="su--sub">The browser keeps the page silent until it is tapped</span></span></div>`;
        // the tap itself is the gesture sound.js listens for on window;
        // the pill only has to be somewhere safe to tap
        this.addEventListener('click', () => this.classList.remove('on'), signal);
        xf.sub('sound:blocked', (blocked) => this.classList.toggle('on', blocked === true), signal);
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
}

customElements.define('sound-unlock', SoundUnlock);
