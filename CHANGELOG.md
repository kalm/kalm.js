# Changelog

## [v9.0.0] - 2026-12-08

commit [#](https://github.com/kalm/kalm.js/commits)

### Breaking changes

- Updated bundling output to ES modules.
- Bumped engine requirements to Node 22.
- Changed the default host from 0.0.0.0 to 127.0.0.1 for [security reasons](https://superuser.com/a/949429).
- Renamed the `dynamic` routine's `maxBytes` option to `threshold`. It now triggers an emit once reached (instead of acting as a hard cap) and only counts binary payloads (Buffer, Uint8Array, ArrayBuffer...).
- The TCP transport now binds to the `host` option instead of all interfaces.
- Binary mode (`json: false`) now sends messages as base64 strings instead of arrays of numbers, reducing payload sizes by ~2.7x. Older peers can't decode them; legacy number arrays are still accepted when receiving.
- `payloadBytes` now reports the frame's size in bytes (excluding delimiters) for every transport, instead of the network chunk size (TCP, IPC) or the string length (WebSocket, WebTransport).
- The UDP transport's `localAddr` no longer defaults to 127.0.0.1: clients bind to all interfaces and servers bind to `host`.

### New features

- TCP, IPC and WebTransport parse incoming frames in linear time: large frames split across many chunks are no longer re-scanned on every chunk.
- The `tick` routine no longer builds frames on idle ticks.
- Added WebTransport support through the `@kalm/webtransport` module. This is experimental and uses a 3rd party module for the server side (node:quic is still unstable at the time of publishing).
- Routines can expose an optional `stop` method to release their timers when a client is destroyed or disconnected.
- Added a `reusePort` option to the TCP, UDP and WebSocket transports, to let multiple processes listen on the same port (Node 22.12+, platform dependent).
- The IPC transport removes stale socket files on startup and uses named pipes by default on Windows.
- Clients and servers expose a `listenerCount(event)` method. Events without listeners are no longer dispatched.

### Bug fixes

- Malformed frames no longer crash the process; they emit an `error` event instead.
- Channel names matching `Object.prototype` properties (ex: `toString`) no longer crash clients, and messages sent on a `__proto__` channel are no longer dropped.
- Server-side clients are now properly disconnected on `destroy` and `server.stop()`.
- Fixed routine timers leaking on connect/listen validation and after clients are destroyed.
- Fixed the `dynamic` routine leaving a packet unsent when reaching its bytes threshold.
- Fixed routine validation checking the transport instead of the routine.
- Fixed the `realtime` routine configuration object, which was defined at the wrong level.
- Exported the `manual` routine, which can now flush multiple clients (ex: all of a server's clients).
- Fixed `off`/`removeListener` not removing listeners. `on`, `once` and `off` now return the emitter.
- Fixed TCP and IPC idle timeouts not disconnecting outgoing clients. Idle connections now close between `socketTimeout` and 1.5x `socketTimeout` without activity.
- Fixed multi-byte characters split across TCP/IPC chunks being corrupted.
- Fixed the WebSocket transport leaking an interval per connection, crashing on a null handle and double-serializing queued messages.
- Fixed secure WebSocket servers, and remote address detection for WebSocket clients.
- Fixed UDP server-side clients never timing out, UDP client sockets never being closed, and `stop()` crashing on unbound servers.
- Fixed the WebTransport transport: writer locking, message framing, `ready` event and secret validation.
- Fixed generated labels occasionally being empty, and seeded `tick` routines starting off-boundary.


## [v8.2.1] - 2026-01-29

commit [094aa1c](https://github.com/kalm/kalm.js/commit/094aa1c0c64cf074d24e311e0096fc83af05ce90)

### Minor changes

- Added a optional generic type for `subscribe` methods' expected body.
- Allowing channel names to be of type `number`.

### Bug fixes

- Fixed an error preventing binary payloads in the browser.
- Added missing types definitions for `disconnect`.


## [v8.2.0] - 2026-01-06

commit [c8e4386](https://github.com/kalm/kalm.js/commits/c8e4386225fce46e620106d7b19c5674dcbaafca)

### Minor changes

- Added a `manual` routine for interop with external frame tick systems.
- Modified `udp` and `ws` socketTimeout logic, making it less accurate, but allowing a 2-5% throughput improvement.

## [v8.1.1] - 2025-10-28

commit [25b421f](https://github.com/kalm/kalm.js/commits/25b421fcb526be89c74412e7758ba19c8d31692b)

### Minor changes (QOL)

- added warning on misnamed config parameters
- added a client `disconnect()` method that is an alias for `destroy()`
- added a `secure` property on ws transport config for simpler wss
- throws an error on channel subscription with non-function handler

## [v8.1.0] - 2025-10-27

commit [4cd0855](https://github.com/kalm/kalm.js/commits/bd8676eb91e336bc05d2c697441c6048ec0cda09)

### Minor changes

- Allowing socket objects to be passed to the Client constructor, enabling compatibility with other socket libraries.

## [v8.0.1] - 2025-08-08

commit [b5569f2](https://github.com/kalm/kalm.js/commits/b5569f27fa497b5ae8edb730d9c4a29cac1219d4)

### Bug fixes

- No longer sending empty payloads, which was problematic with the tick routine. Frame Ids are still counted as if it were sent.
- Cleanup of typescript definitions

## [v8.0.0] - 2025-07-30

commit [f8816cc](https://github.com/kalm/kalm.js/commit/f8816cc003ef0938e3651d7f0f7a57871daea77c)

### Breaking changes

- Updated bundling for greater compatibility (exports *may* behave differently)
- Deprecated the WebRTC Transport (too convoluted to fit the Kalm model)
- Changed the signature of the `frame` event handler from `(frame: RawFrame, payloadBytes: number)` to `({ body: RawFrame, payloadBytes: number})` to ensure all event handlers only have one arguments.

### Minor changes

- Added support for the new native WS APIs in Node 22 and later
- Removed yarn from the toolchain. There's no reason to keep it now that NPM workspaces are more mature.
- Deprecated the `agent` property for the WS Transport
- Migrated the underlying Node EventEmitter to the cross-platform EventTarget system. A translation layer should keep end-user code intact.
- Fixed server connections not getting cleaned up
- Removed empty channels from frame payloads, saving bandwidth
- Changed the subscribe handler's second argument name from `frame` to `context`, to reduce confusion with its nested `frame` property.
- Fixed missing UDP client `connect` event. 
- Removed the potentially misleading argument in the `connect` event since it only exposes the unbound socket.
- Bumped engines requirement to Node 20.x 


## [v7.0.0] - 2023-03-17

commit [99a3ab9](https://github.com/kalm/kalm.js/commit/99a3ab9c495f6f50d7d4b4a0f478a213cc0ce484)

### Major changes

- Standardized parameter names and expected behavior
  - Removed `secure` WS option, instead checking if `cert` and `key` are set
  - Routines.dynamic option `hz` is now `maxInterval` and is measured in milliseconds
  - Renamed `provider` internally to `server` for easier understanding
  - Removed previously deprecated UDP `connectTimeout` option
- Added UDP idle timeout behavior
- Added WS idle timeout behavior
- Added WS Agent option for proxying
- frameId counter now goes up to 0xffffffff before cycling instead of 0xffff

### Bug fixes

- Fixed an issue in Routines.tick where all queues shared the same frameId counter
- Routines.tick option `seed` now correctly sets the `frameId` and starts the counter to match the expected pace
- Fixed references to Node modules in TS definitions

## [v6.1.0] - 2022-09-21

commit [a0e88e3](https://github.com/kalm/kalm.js/commit/a0e88e310d98646b53fbcc56f6efeea4db5e87d8)

### Major changes

- Removed SYN/ACK UDP handshake, which removes the socket timeout behaviour for that transport
- Added error event for UDP packet over the safe limit (16384 bytes), previous behaviour was to crash silently
- Routines are no longer event emitters, but have a size function


## [v6.0.0] - 2021-04-26

commit: [47b810d](https://github.com/kalm/kalm.js/commit/47b810d5ab212686c3194d53e781e1728bd735f9)

### Breaking changes

- Client.remote is now a const instead of a function (breaking change)
- Client.local is now a const instead of a function (breaking change)
- Engines config in package.json now only allows node >=14

### Added

- Client reference in subscribe callback is now fully featured instead of a shallow config object.
- Bumped `ws` version
- Added integration tests

### Bug fixes

- Fixed importing when using typescript (breaking change)
- Fixed socket remote info
- Fixed multiple types, including opening `port` value to be a string 

## [v5.0.0] - 2020-06-23

commit: [#](https://github.com/kalm/kalm.js/commit/527a245e4855f6ab7678ef4fe1ee9e7cd2ff3cb8)

### Breaking changes
- Changed default packet framing to be a pure json object
- Removed custom framing
- Added packet message cap
- Fixed multiplexing

### Added
- Added more error messages
- Added tests for transport packages
- Added CHANGELOG and LICENSE to all packages

## [v4.0.0] - 2020-03-28

commit: [731491d](https://github.com/kalm/kalm.js/commit/731491d7b98f3116e0491905c99f9ece29d24d65)

### Added
- Added more error messages
- Added tests for transport packages
- Added CHANGELOG and LICENSE to all packages
- Added 'framing' option to set packet framing to be a pure json object


## [v3.3.0] - 2020-01-30

commit: [af46059](https://github.com/kalm/kalm.js/commit/af4605958c567b5243887f911850a3c0eb6c6659)

### Added
- Added webrtc package and examples
- Added the getChannels method on Client

### Removed
- Removed home implementation of EventEmitter in favor of Node's

## [v3.2.3] - 2020-01-14

commit: [c188225](https://github.com/kalm/kalm.js/commit/c18822532a49f2026eddf44cfbe3cfc1521110f8)

### Added
- Added pre-hook for lint on commit

### Changed
- Cleaned up Types management and typings file accessibility
- Migrated test suite to Jest and centralized test tooling
- Removed output rollup, and using only tsc with none modules
- Fixed linting (was not targeting .ts files properly)
- Fixed stats events (were previously unreachable, now exposed through client emitter as .*)
- Fixed timeout behavior (only logged, now actually disconnects)

## [v3.1.2] - 2019-07-01

commit: [fac8047](https://github.com/kalm/kalm.js/commit/fac8047d4b7048d56803505103159e16d8f518a8)

### Changed
- Changed dev tooling from lerna to yarn workspaces
- Changed dev tooling from tslint to eslint + @typescript-eslint
- Housekeeping

## [v3.0.0] - 2019-01-18

commit: [a4c687d](https://github.com/kalm/kalm.js/commit/a4c687dd5786a70723d9d0964a9d189220d58418)

### Added
- New monorepo structure
- Massive new changes to the interface

### Changed
- Serialization is now a toggle for json/binary
- Re-written the entire codebase in Typescript

### Removed
- Transports are no longer bundled and must be installed separately and must be instantiated with options.
  - [ipc](https://www.npmjs.com/package/@kalm/ipc)
  - [tcp](https://www.npmjs.com/package/@kalm/tcp)
  - [udp](https://www.npmjs.com/package/@kalm/udp)
  - [ws](https://www.npmjs.com/package/@kalm/ws)
- Profiles become routines and must be instantiated with options.
- No more session stores
- No more encryption

## [v2.6.1] - 2018-01-27

commit: [7393d17](https://github.com/kalm/kalm.js/commit/7393d17efb02088d7283ba83108fd7ab15e3d39e)

### Added
- Added package-lock.json file
- Added server reference in the client object

## [v2.5.0] - 2017-09-21

commit: [2c687f6](https://github.com/kalm/kalm.js/commit/2c687f6074787af6b39c10abe19669fe20e7b02d)

### Added
- Added engines reqs

### Changed
- Some minor performance tuning

## [v2.4.0] - 2017-09-01

commit: [a7b8f95](https://github.com/kalm/kalm.js/commit/a7b8f950da56cbe35c538dc02e3dcc0e6d3a3db3)

### Changed
- Tuned performances
- Added build targets for Node 8.x and 6.x
- UDP client cache (tied with socketTimeout)
- Bumped dependencies
- Proper callback on disconnect

### Removed
- Dropped support for Node 4.x

## [v2.3.0] - 2017-07-25

commit: [f323bcd](https://github.com/kalm/kalm.js/commit/f323bcdc163faa40b0f8515fd4a8759e5180f516)

### Added
- Added realtime profile
- Added JSDoc
- Added parameter validation and error messages

### Changed
- Better performances (3x with default congestion)

## [v2.2.0] - 2017-06-21

commit: [b9f3bdd](https://github.com/kalm/kalm.js/commit/b9f3bdd50de8dae2b92a0866d234a0cb2e72f22b)

### Added
- Added support for node 8

## [v2.1.0] - 2017-06-20

commit: [129146f](https://github.com/kalm/kalm.js/commit/129146feeab14e94a540a4d9c54e05a4614fdb39)

### Changed
- Simplified and optimized queue system logic
- Now allowing 0 to be passed as tick value in profiles
- Added warning when non-serialized message are sent and serial config is `null`
- Fixed hanging packets on maxBytes just reached

## [v2.0.0] - 2017-03-02

commit: [b5209ec](https://github.com/kalm/kalm.js/commit/b5209ec4d3ab86000b72b502d120f0a5b4da85af)

### Added
- Migrated the codebase from the [original repo](https://github.com/fed135/kalm)
- Implemented new interface
