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

A TCP transport for the [Kalm](https://github.com/kalm/kalm.js) framework.

- Send messages over TCP with ease

## Installing

`npm install @kalm/tcp`

## Options

```
{
    /** The maximum idle time for the connection before it hangs up (default: 30000) */
    socketTimeout?: number
    /** Allows multiple processes to listen on the same port, with the OS balancing connections between them (default: false). Server only. Requires Node 22.12+ and a supporting platform (ex: Linux, FreeBSD) */
    reusePort?: boolean
}
```

For more info, refer to the [Kalm Homepage](https://github.com/kalm/kalm.js)

## Contribute

If you think of something that you want, [open an issue](//github.com/kalm/kalm.js/issues/new) or file a pull request, we'll be more than happy to take a look!

## License 

[Apache 2.0](LICENSE) (c) 2026 Frederic Charette
