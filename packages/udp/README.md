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

A UDP transport for the [Kalm](https://github.com/kalm/kalm.js) framework.

- Use fire-and-forget type messaging with the convenience of stateful interfaces
- Supports ipv4 and ipv6 addresses
- Adds timeouts for recycling instances


## Installing

`npm install @kalm/udp`

## Options

```typescript
{
    /** The udp socket family (default: udp4) */
    type?: 'udp4' | 'udp6'
    /** The local address to bind to. Clients default to all interfaces, servers default to the `host` option */
    localAddr?: string
    /** UDP reuse Address setting (default: false) */
    reuseAddr?: boolean
    /** Allows multiple processes to listen on the same port, with the OS balancing incoming datagrams between them (default: false). Server only. Requires Node 22.12+ and a supporting platform (ex: Linux, FreeBSD) */
    reusePort?: boolean
    /** The maximum idle time for the connection before it hangs up (default: 30000) */
    socketTimeout?: number
}
```

For more info, refer to the [Kalm Homepage](https://github.com/kalm/kalm.js) 

## Contribute

If you think of something that you want, [open an issue](//github.com/kalm/kalm.js/issues/new) or file a pull request, we'll be more than happy to take a look!

## License 

[Apache 2.0](LICENSE) (c) 2026 Frederic Charette
