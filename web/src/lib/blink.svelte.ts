/** How long what's missing blinks, in ms. */
const BLINK_MILLIS = 2400;

/** Whether a painter is blinking what's still missing before Submit. */
export class Blink {
  /** Whether it is blinking now. */
  on = $state(false);
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** Blink for a while; from the start again if it already is. */
  start(): void {
    this.stop();
    requestAnimationFrame(() => {
      this.on = true;
      this.#timer = setTimeout(() => this.stop(), BLINK_MILLIS);
    });
  }

  /** Stop blinking. */
  stop(): void {
    clearTimeout(this.#timer);
    this.on = false;
  }
}
