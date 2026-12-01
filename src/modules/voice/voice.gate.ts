// Who is transcribing right now. Whisper runs on the CPU, so a member holds one
// place at a time and the server a few: a second request at once is refused,
// not queued. In memory, one per process (the API runs as one instance).
export class TranscribeGate {
  private readonly owners = new Set<string>();

  constructor(private readonly places: number) {}

  // A place for `ownerId`, or undefined when they hold one already or none is
  // left. The function it returns gives the place back (once).
  enter(ownerId: string): (() => void) | undefined {
    if (this.owners.has(ownerId) || this.owners.size >= this.places) {
      return undefined;
    }
    this.owners.add(ownerId);
    return () => {
      this.owners.delete(ownerId);
    };
  }
}
