<h1 align="center">
  <a title="The socket optimizer" href="http://kalm.js.org">
    <img alt="Kalm" width="300px" src="https://kalm.js.org/images/kalmv3.png" />
    <br/>
  </a>
  Kalm
</h1>
<h3 align="center">
  The Socket Optimizer
  <br/><br/>
</h3>
<br/>

- **Easy-to-use syntax** unified across protocols
- Flexible and extensible, create your own transports and buffering strategies
- Can be used between servers or in the **browser**
- Lower resource footprint and **better throughput** than plain sockets
- **Zero dependencies** and can be bundled down to ~5kb (gzipped)!


## Performance

<img align="center" alt="perf" src="https://kalm.js.org/images/v8_perf.png" />

The performance gain comes from buffering packets before sending them, eventually sending batches instead of individual packets. The more traffic getting processed, the better the improvement. Many strategies are offered as routines. You can read more about the packet buffering algorithm [here](https://en.wikipedia.org/wiki/Nagle%27s_algorithm)

## Install

Install the core package

`npm install kalm`

Install a transport layer ('ws' for example, as used below)

`npm install @kalm/ws`

## Usage

**Server**

```typescript
import { listen, routines } from 'kalm';
import ws from '@kalm/ws';

const server = listen({
  port: 8800,
  transport: ws(),
  routine: routines.tick({ hz: 5 }), // Sends packets at a frequency of 5 Hz (200ms)
  host: '127.0.0.1',
});

server.on('connection', (client) => {
  client.subscribe('channel1', (body, context) => {
    // When receiving messages from this client on "channel1"
    console.log(body); // The message, as sent by the client
    console.log(context); // { client, frame: { channel, id, messageIndex, payloadBytes, payloadMessages } }
  });

  // Sends a message to all clients on "channel2"
  server.broadcast('channel2', 'some message');
});
```

**Client**

```typescript
import { connect, routines } from 'kalm';
import ws from '@kalm/ws';

const client = connect({
  host: '127.0.0.1',
  port: 8800,
  transport: ws(),
  routine: routines.realtime(),
  // socket: new WebSocket(...), // You can also pass a socket object, which unlocks compatibility with many other libraries, like https://github.com/joewalnes/reconnecting-websocket
});

client.on('connect', () => {
  client.subscribe('channel1', (body, context) => {
    // When receiving messages from the server on "channel1"
    console.log(body); // The message, as sent by the server
    console.log(context); // { client, frame: { channel, id, messageIndex, payloadBytes, payloadMessages } }
  });

  // Sends a message to the server on "channel2"
  client.write('channel2', 'hello world');
});

```
To see working implementations, check out our [examples](https://github.com/kalm/kalm.js/tree/master/examples) folder.

- [Peer to peer with WebRTC](https://github.com/kalm/kalm.js/tree/master/examples/browser_peer_to_peer)
- [Distributed Pub-Sub](https://github.com/kalm/kalm.js/tree/master/examples/distributed_pub_sub)
- [Binary packet compression](https://github.com/kalm/kalm.js/tree/master/examples/binary_compression)
- [Basic Typescript usage](https://github.com/kalm/kalm.js/tree/master/examples/typescript_websocket)
- [WebTransport usage](https://github.com/kalm/kalm.js/tree/master/examples/typescript_webtransport)
- [Manual routine](https://github.com/kalm/kalm.js/tree/master/examples/manual_routine)

## Documentation

[[Read more]](https://github.com/kalm/kalm.js/wiki/How-it-works)

- Transports [[wiki]](https://github.com/kalm/kalm.js/wiki/Transports)
  - [@kalm/ipc](https://www.npmjs.com/package/@kalm/ipc)
  - [@kalm/tcp](https://www.npmjs.com/package/@kalm/tcp)
  - [@kalm/udp](https://www.npmjs.com/package/@kalm/udp)
  - [@kalm/ws](https://www.npmjs.com/package/@kalm/ws)
  - [@kalm/webtransport](https://www.npmjs.com/package/@kalm/webtransport)
- Routines  [[wiki]](https://github.com/kalm/kalm.js/wiki/Routines)
  - realtime
  - dynamic
  - tick
  - manual

## Logging

Kalm uses the `NODE_DEBUG` environment variable. Just include `kalm` in your value.

Example:

`NODE_DEBUG=net,kalm node myApp.js`

In the browser, set `window.DEBUG = 'kalm'` before creating clients.

## Events

Kalm **servers** emit the following events:

| Server Event | Payload | Description |
| --- | --- | --- |
| `error` | Error | Emits on non-fatal errors. |
| `ready` | void | Indicates that the server is now actively listening for new connections |
| `connection` | [Client](https://github.com/kalm/kalm.js/blob/master/packages/kalm/types.d.ts#L183) | Indicates that a client has successfully connected |

Kalm **clients** (including the ones created by a server for each connection) emit the following events:

| Client Event | Payload | Description |
| --- | --- | --- |
| `error` | Error | Emits on non-fatal errors, ex: a malformed frame. |
| `connect` | void | Indicates that the client has successfully connected |
| `disconnect` | void | Indicates that the client has disconnected |
| `frame` | { body: [RawFrame](https://github.com/kalm/kalm.js/blob/master/packages/kalm/types.d.ts#L93), payloadBytes: number } | Triggered when a frame is received, before its messages are dispatched to subscribers. `payloadBytes` is the size of the frame in bytes. Can be used to intercept messages from non-kalm counterparts. |

## Testing

The integration tests and benchmarks run against the built packages, so build them first:

`npm run build`

`npm test`

`npm run bench`


## Contributors

### Code Contributors

This project exists thanks to all the people who contribute. [[Contribute](https://github.com/kalm/kalm.js/blob/master/CONTRIBUTING.md)].

<a href="https://github.com/kalm/kalm.js/graphs/contributors"><img src="https://opencollective.com/kalm/contributors.svg?width=890&button=false" /></a>

If you think of something that you want, [open an issue](//github.com/kalm/kalm.js/issues/new) or file a pull request, we'll be more than happy to take a look!

## License 

[Apache 2.0](https://github.com/kalm/kalm.js/blob/master/LICENSE) 2026 Frederic Charette
