/** An answer that changes only after another one has lasted, so that nothing on the screen flickers. */
export class Steady<T> {
  private other?: { key: string; since: number }

  constructor(public value: T, private readonly lastsMs: number) {}

  look(next: T, now: number): T {
    const key = JSON.stringify(next)
    if (key === JSON.stringify(this.value)) this.other = undefined
    else if (this.other?.key !== key) this.other = { key, since: now }
    else if (now - this.other.since >= this.lastsMs) {
      this.value = next
      this.other = undefined
    }
    return this.value
  }
}
