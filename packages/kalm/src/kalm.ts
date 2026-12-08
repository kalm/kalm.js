import { Client } from './components/client.ts';
import { Server } from './components/server.ts';

import { dynamic } from './routines/dynamic.ts';
import { manual } from './routines/manual.ts';
import { realtime } from './routines/realtime.ts';
import { tick } from './routines/tick.ts';

import { EventEmitter } from './utils/events.ts';
import { uniqueLabel } from './utils/label.ts';

const defaults: ServerConfig = {
  host: '127.0.0.1',
  json: true,
  port: 3000,
  routine: realtime(),
  transport: null,
};

function validateOptions(options: ServerConfig): void {
  if (options.transport === null || options.transport === undefined) {
    throw new Error(`Unable to create Kalm client, missing "transport" parameter.
      You may need to install one. ex: @kalm/tcp`);
  }

  if (typeof options.transport !== 'function') {
    throw new Error(`Transport is not a function (${options.transport}), see: https://github.com/kalm/kalm.js#documentation`);
  }

  if (!options.transport({}, {}).bind) {
    throw new Error('Transport is not valid, it may not have been invoked, see: https://github.com/kalm/kalm.js#documentation');
  }

  if (options.port && !isNaN(options.port)) options.port = +options.port;

  if (options.routine) {
    if (typeof options.routine !== 'function') {
      throw new Error(`Routine is not a function (${options.routine}), see: https://github.com/kalm/kalm.js#documentation`);
    }
    const testChannel = options.routine({}, () => 0);
    // Releases any timer or registration the probe queue may hold
    if (testChannel && typeof testChannel.stop === 'function') testChannel.stop();
    if (!testChannel || !testChannel.add) {
      throw new Error('Routine is not valid, it may not have been invoked, see: https://github.com/kalm/kalm.js#documentation');
    }
  }

  // Common misnamed parameters
  if (options['hostname'] && !options.host) {
    console.warn('Kalm: Option "hostname" does not exist, did you mean "host" ?');
  }
}

export function listen(options: ServerConfig): Server {
  validateOptions(options);
  return Server({ label: uniqueLabel(), ...defaults, ...options }, new EventEmitter());
}

export function connect(options: ClientConfig): Client {
  validateOptions(options);
  return Client({ label: uniqueLabel(), ...defaults, ...options }, new EventEmitter());
}

export const routines = {
  dynamic,
  manual,
  realtime,
  tick,
  manual,
};

export default {
  routines,
  listen,
  connect,
};
