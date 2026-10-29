// Rebindable input state. The game forwards keydown/keyup into setKey and calls
// endFrame once per frame. Pure: no DOM, no clock, no globals.
//
// held keys and edge keys are tracked separately:
//  - held: which physical keys are down right now (independent of bindings, so
//    rebinding while a key is held keeps working)
//  - edges: which keys went down since the last endFrame

export class InputState {
  /** action -> keys that trigger it */
  private bindings: Map<string, string[]>;
  /** physical keys currently down */
  private held: Set<string>;
  /** keys that went down this frame, cleared by endFrame */
  private edges: Set<string>;

  constructor(bindings?: Record<string, string[]>) {
    this.bindings = new Map<string, string[]>();
    this.held = new Set<string>();
    this.edges = new Set<string>();

    if (bindings) {
      for (const action of Object.keys(bindings)) {
        const keys = bindings[action];
        if (Array.isArray(keys)) this.bindings.set(action, keys.slice());
      }
    }
  }

  /** Feed a key event from the game. Repeats are harmless. */
  setKey(key: string, down: boolean): void {
    if (down) {
      if (!this.held.has(key)) this.edges.add(key);
      this.held.add(key);
    } else {
      this.held.delete(key);
    }
  }

  /** Is any key bound to the action held right now? */
  isDown(action: string): boolean {
    const keys = this.bindings.get(action);
    if (!keys) return false;
    for (const key of keys) {
      if (this.held.has(key)) return true;
    }
    return false;
  }

  /** Did a key bound to the action go down since the last endFrame? */
  wasPressed(action: string): boolean {
    const keys = this.bindings.get(action);
    if (!keys) return false;
    for (const key of keys) {
      if (this.edges.has(key)) return true;
    }
    return false;
  }

  /** (Re)bind an action to a list of keys. Empty list unbinds it. */
  bind(action: string, keys: string[]): void {
    this.bindings.set(action, keys.slice());
  }

  /** End of frame: drop the pressed edges, keep the held keys. */
  endFrame(): void {
    this.edges.clear();
  }
}
