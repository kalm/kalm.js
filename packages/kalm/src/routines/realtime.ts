// The whole config defaults to {}, and `deferred` to false, so `realtime()` and `realtime({})` are equivalent
export function realtime({
  deferred = false,
}: RealtimeConfig = {}): KalmRoutine {
  return function queue(params: object, routineEmitter: (frameId: number) => any): Queue {
    let frameId = 0;

    function add(): void {
      if (deferred) {
        setTimeout(_step, 0);
      }
      else {
        _step();
      }
    }

    function _step() {
      routineEmitter(frameId);
      if (++frameId > 0xffffffff) frameId = 0;
    }

    function flush(): void {}

    return { add, flush, size: () => 0 };
  };
}
