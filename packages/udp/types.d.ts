declare module '@kalm/udp' {
  interface UDPConfig {
    /** The udp socket family (default: udp4) */
    type?: 'udp4' | 'udp6'
    /** The local address to bind to. Clients default to all interfaces, servers default to the `host` option */
    localAddr?: string
    /** UDP reuse address setting (default: false) */
    reuseAddr?: boolean
    /** Allows multiple processes to listen on the same port, with the OS balancing incoming datagrams between them (default: false). Server only. Requires Node 22.12+ and a supporting platform (ex: Linux, FreeBSD) */
    reusePort?: boolean
    /** The maximum idle time for the connection before it hangs up (default: 30000) */
    socketTimeout?: number
  }

  /**
     * Creates a UDP Transport
     */
  export default function udp(config?: UDPConfig): (config?: UDPConfig) => any;
}
