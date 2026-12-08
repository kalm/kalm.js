/** Returns the byte size of binary payloads. Other payload types are not counted towards the threshold. */
function _sizeOf(packet: unknown): number {
  if (ArrayBuffer.isView(packet)) return packet.byteLength;
  if (packet instanceof ArrayBuffer) return packet.byteLength;
  return 0;
}

export function dynamic({
  maxInterval,
  maxPackets = Infinity,
  threshold = Infinity,
}: { maxInterval: number, maxPackets?: number, threshold?: number }): KalmRoutine {
  if (maxInterval < 1) {
    throw new Error(`Unable to set millisecond value of ${maxInterval}. Must be above or equal to 1`);
  }

  return function queue(params: any, routineEmitter: (frameId: number) => any): Queue {
    let timer: ReturnType<typeof setTimeout> = null;
    let numPackets = 0;
    let totalBytes = 0;
    let frameId = 0;

    function _step(): void {
      clearTimeout(timer);
      timer = null;
      routineEmitter(frameId);
      if (++frameId > 0xffffffff) frameId = 0;
      numPackets = 0;
      totalBytes = 0;
    }

    function add(packet: unknown): void {
      numPackets++;
      totalBytes += _sizeOf(packet);

      // The packet is already queued by the client, so flushing now includes it in the frame
      if (numPackets >= maxPackets || totalBytes >= threshold) {
        _step();
        return;
      }

      if (timer === null) {
        timer = setTimeout(_step, maxInterval);
      }
    }

    function stop(): void {
      clearTimeout(timer);
      timer = null;
    }

    return { add, flush: _step, size: () => numPackets, stop };
  };
}
