import type { Request, Response } from 'express';
import type { IcingaBinding } from '@icinga-monitoring-map/shared';
import { input } from '../middleware/validate.js';
import type { StatusService, StatusSink } from '../services/StatusService.js';

export class StatusController {
  constructor(private readonly status: StatusService) {}

  snapshot = async (_req: Request, res: Response): Promise<void> => {
    res.json(await this.status.snapshot(input<{ id: string }>(res, 'params').id));
  };

  query = async (_req: Request, res: Response): Promise<void> => {
    const { bindings } = input<{ bindings: IcingaBinding[] }>(res, 'body');
    res.json(await this.status.query(bindings));
  };

  /** SSE: `snapshot` on connect, then `status` (changed keys), `meta`, `mapchanged`. */
  stream = async (req: Request, res: Response): Promise<void> => {
    const { id } = input<{ id: string }>(res, 'params');
    // Headers go out with the first write (the snapshot). If the map does not
    // exist, subscribe() throws first and the client gets a plain 404, which
    // makes EventSource stop instead of reconnecting forever.
    const startStream = () => {
      if (res.headersSent) return;
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (nginx)
      res.write('retry: 5000\n\n');
    };

    const sink: StatusSink = {
      send: (event, data) => {
        startStream();
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      },
      comment: (text) => {
        startStream();
        res.write(`: ${text}\n\n`);
      },
    };
    let unsubscribe: (() => void) | null = null;
    let closed = false;
    req.on('close', () => {
      closed = true;
      unsubscribe?.();
    });
    try {
      unsubscribe = await this.status.subscribe(id, sink);
      if (closed) unsubscribe();
    } catch (err) {
      if (!res.headersSent) throw err; // → error handler (404 for a missing map)
      sink.send('error', { message: err instanceof Error ? err.message : 'Could not subscribe' });
      res.end();
    }
  };
}
