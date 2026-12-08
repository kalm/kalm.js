export function tick({ hz, seed = 0 }: { hz: number, seed?: number }): KalmRoutine {
  if (hz <= 0 || hz > 1000) {
    throw new Error(`Unable to set Hertz value of ${hz}. Must be above 0 and at most 1000`);
  }

  const interval = Math.max(1, Math.round(1000 / hz));

  return function queue(params: object, routineEmitter: (frameId: number) => any): Queue {
    const adjustedTime = seed ? Date.now() - seed : 0;
    // Waits until the next tick boundary relative to the seed, so that seeded servers emit in sync
    const delay = (interval - (adjustedTime % interval)) % interval;
    let frameId = Math.ceil(adjustedTime / interval) % 0x100000000;

    let timer: ReturnType<typeof setTimeout> = setTimeout(_init, delay);
    let numPackets = 0;

    function _step(): void {
      // Idle ticks skip the emit, but still advance the frame id to stay in sync with the clock
      if (numPackets > 0) routineEmitter(frameId);
      numPackets = 0;
      if (++frameId > 0xffffffff) frameId = 0;
    }

    function _init(): void {
      clearTimeout(timer);
      timer = setInterval(_step, interval);
      _step();
    }

    function add(): void {
      numPackets++;
    }

    function stop(): void {
      clearTimeout(timer);
      clearInterval(timer);
      timer = null;
    }

    return { add, flush: _step, size: () => numPackets, stop };
  };
}
