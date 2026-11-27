import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './dist/server/index.js';

export function makeDatabase() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('./drizzle/0000_rooms.sql', import.meta.url), 'utf8'));
  return {
    prepare(code) {
      return {
        bind(...values) {
          const statement = sql.prepare(code);
          return {
            first: () => statement.get(...values),
            all: () => ({ results: statement.all(...values) }),
            run: () => ({ meta: statement.run(...values) })
          };
        }
      };
    }
  };
}

export function makeServer() {
  const DB = makeDatabase();
  return createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const body = size && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
      const request = new Request(new URL(req.url, process.env.RENDER_EXTERNAL_URL || ('http://' + req.headers.host)), {
        method: req.method, headers: req.headers, body
      });
      const response = await worker.fetch(request, { DB });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      res.writeHead(500).end();
    }
  });
}

if (process.argv.includes('--serve')) {
  const port = Number(process.env.PORT ?? 4173);
  makeServer().listen(port, '0.0.0.0', () => {
    console.log('Neste computador: http://localhost:' + port);
    for (const [name, addresses] of Object.entries(networkInterfaces())) {
      for (const address of addresses) {
        if (address.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.')) {
          console.log('Rede ' + name + ': http://' + address.address + ':' + port);
        }
      }
    }
  });
}
