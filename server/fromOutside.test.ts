import { expect, it } from 'vitest';
import { viaCloudflare } from './fromOutside.js';

it('knows a request that a tunnel brought to the port of this computer', () => {
  expect(viaCloudflare({ 'cf-ray': 'abc-AMS' })).toBe(true);
  expect(viaCloudflare({ 'cf-connecting-ip': '203.0.113.9' })).toBe(true);
  expect(viaCloudflare({ 'cf-access-jwt-assertion': 'x' })).toBe(true);
  expect(viaCloudflare({ host: 'localhost:5480', accept: '*/*' })).toBe(false);
});
