declare module '@kalm/tcp' {
  interface TCPConfig {
    /** The maximum idle time for the connection before it hangs up (default: 30000) */
    socketTimeout?: number
    /** Allows multiple processes to listen on the same port, with the OS balancing connections between them (default: false). Server only. Requires Node 22.12+ and a supporting platform (ex: Linux, FreeBSD) */
    reusePort?: boolean
  }

  /**
     * Creates a TCP Transport
     */
  export default function tcp(config?: TCPConfig): (config?: TCPConfig) => any;
}
