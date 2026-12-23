import { dirname, resolve } from 'node:path';
import {
  compileFlagsFile,
  FlagsFileError,
  parseFlagsFile,
} from './dist/tooling.js';

const projects = new Map();

function handle(method, params) {
  const { projectHandle, fileName, content } = params;
  switch (method) {
    case 'initialize':
      return { positionEncoding: 'utf-16', diagnosticSource: 'flags' };
    case 'openProject':
      projects.set(
        projectHandle,
        resolve(dirname(params.configFileName), params.options?.dir ?? '.'),
      );
      return {};
    case 'closeProject':
      projects.delete(projectHandle);
      return null;
    case 'transform': {
      try {
        const { declaration: text } = compileFlagsFile(content, {
          emit: ['declarations'],
          fileName,
          explicitTypeExtensions: true,
          projectDir: projects.get(projectHandle),
        });
        // Map each exported name back to its definition for editor navigation.
        const mappings = parseFlagsFile(content).flags.map(
          ({ name, nameSpan }) => {
            const prefix = 'export declare const ';
            const virtualStart =
              text.indexOf(`${prefix + name}:`) + prefix.length;
            return [virtualStart, name.length, nameSpan.start, name.length, 0];
          },
        );
        return { text, extension: '.ts', mappings };
      } catch (error) {
        if (!(error instanceof FlagsFileError)) {
          throw error;
        }
        return {
          text: 'export {};',
          extension: '.ts',
          diagnostics: error.diagnostics.map(({ message, start, length }) => ({
            messageText: message,
            start,
            length,
            code: 1,
          })),
        };
      }
    }
    default:
      throw new Error(`Unknown method: ${method}`);
  }
}

// JSON-RPC messages use byte lengths. A chunk can contain partial or multiple frames.
let pending = Buffer.alloc(0);
for await (const chunk of process.stdin) {
  pending = Buffer.concat([pending, chunk]);
  while (true) {
    const boundary = pending.indexOf('\r\n\r\n');
    if (boundary < 0) {
      break;
    }
    const length = Number(
      /Content-Length: (\d+)/i.exec(pending.toString('ascii', 0, boundary))[1],
    );
    const end = boundary + 4 + length;
    if (pending.length < end) {
      break;
    }
    const { id, method, params } = JSON.parse(
      pending.toString('utf8', boundary + 4, end),
    );
    pending = pending.subarray(end);
    const response = { jsonrpc: '2.0', id };
    try {
      response.result = handle(method, params);
    } catch (error) {
      response.error = { code: -32603, message: String(error) };
    }
    const body = JSON.stringify(response);
    process.stdout.write(
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
  }
}
