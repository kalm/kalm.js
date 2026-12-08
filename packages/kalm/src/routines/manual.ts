export function manual(): { flush: () => void, queue: KalmRoutine } {
  // A single manual routine can be shared by many clients (ex: all the clients of a server)
  const queues: Set<Queue> = new Set();

  function flush(): void {
    queues.forEach(q => q.flush());
  }

  function queue(params: object, routineEmitter: (frameId: number) => any): Queue {
    let frameId = 0;
    let numPackets = 0;

    function add(): void {
      numPackets++;
    }

    function flushQueue(): void {
      routineEmitter(frameId);
      numPackets = 0;
      if (++frameId > 0xffffffff) frameId = 0;
    }

    const instance: Queue = {
      add,
      flush: flushQueue,
      size: () => numPackets,
      stop: () => {
        queues.delete(instance);
      },
    };

    queues.add(instance);
    return instance;
  };

  return {
    flush,
    queue,
  };
}
