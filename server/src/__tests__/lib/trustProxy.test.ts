import express from 'express';
import request from 'supertest';
import { trustProxyHops } from '../../lib/trustProxy';

describe('trustProxyHops', () => {
  it('reads a single-digit hop count', () => {
    expect(trustProxyHops('1')).toBe(1);
    expect(trustProxyHops(' 2 ')).toBe(2);
  });

  it('trusts nothing when unset or malformed', () => {
    for (const raw of ['', 'true', '-1', '1.5', '999', 'loopback']) {
      expect(trustProxyHops(raw)).toBe(0);
    }
  });

  it('makes req.ip the address the proxy saw, ignoring a forged prefix', async () => {
    const app = express();
    app.set('trust proxy', trustProxyHops('1'));
    app.get('/', (req, res) => { res.send(req.ip); });
    const res = await request(app).get('/').set('X-Forwarded-For', '1.2.3.4, 203.0.113.9');
    expect(res.text).toBe('203.0.113.9');
  });
});
