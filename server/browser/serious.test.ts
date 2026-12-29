import { expect, it } from 'vitest';
import { type PressFacts, isPersonCheck, seriousPress } from './serious.js';

const facts = (name: string, more: Partial<PressFacts> = {}): PressFacts => ({
  names: name ? [name] : [],
  link: false,
  submits: false,
  form: null,
  writes: '',
  host: 'shop.com',
  url: 'https://shop.com/',
  ...more,
});
const form = { to: '/x', post: true, card: false, written: false };

it('asks before what pays, sends, publishes or deletes', () => {
  for (const name of [
    'Pay',
    'Pay 12.00 €',
    'Place order',
    'Place your order and pay',
    'Buy now',
    'Order',
    'Confirm purchase',
    'Send',
    'Send message',
    'Submit',
    'Post',
    'Publish changes',
    'Delete',
    'Delete account',
    'Yes, delete it',
    'Unsubscribe',
    'Cancel subscription',
    'Start free trial',
    'Zahlungspflichtig bestellen',
    'Löschen',
    'Envoyer',
    'Enviar',
    'Thanh toán',
    'Gửi',
    'Xóa',
  ])
    expect(seriousPress(facts(name)), name).toBe('press');
});

it('does not ask before ordinary presses', () => {
  for (const name of [
    '',
    'Search',
    'Sign in',
    'Next',
    'Continue',
    'Add to cart',
    'Remove from cart',
    'Order by price',
    'Order history',
    'Payment methods',
    'Posts',
    'Show more',
    'Accept all cookies',
    'Cancel',
    'Close',
    'Reply',
    'Sender',
    'A long card about how to buy a mug, what to look for, when to order it and how to pay for it later',
  ])
    expect(seriousPress(facts(name)), name).toBeNull();
  for (const name of ['Send a parcel', 'How to pay', 'Buy now', 'Order'])
    expect(seriousPress(facts(name, { link: true })), name).toBeNull();
  expect(
    seriousPress(facts('Submit', { submits: true, form: { ...form, post: false } })),
  ).toBeNull();
});

it('knows a form with a card, an answer that was written, and a message sent with Enter', () => {
  expect(seriousPress(facts('Go on', { submits: true, form: { ...form, card: true } }))).toBe(
    'press',
  );
  expect(seriousPress(facts('Show', { form: { ...form, card: true } }))).toBeNull();
  expect(seriousPress(facts('Reply', { form: { ...form, written: true } }))).toBe('press');
  expect(seriousPress(facts('', { writes: 'Type a message' }))).toBe('send');
  expect(seriousPress(facts('', { writes: 'Search messages, message' }))).toBeNull();
  expect(seriousPress(facts('Unsubscribe', { link: true }))).toBe('press');
});

it('knows where websites ask for proof of a person', () => {
  for (const url of [
    'https://www.google.com/recaptcha/api2/anchor?k=1',
    'https://www.recaptcha.net/recaptcha/api2/bframe',
    'https://newassets.hcaptcha.com/captcha/v1/x',
    'https://challenges.cloudflare.com/cdn-cgi/x',
    'https://client-api.arkoselabs.com/fc',
    'https://geo.captcha-delivery.com/captcha/',
  ])
    expect(isPersonCheck(url), url).toBe(true);
  for (const url of [
    'https://www.google.com/maps',
    'https://shop.com/recaptcha/',
    'about:blank',
    '',
  ])
    expect(isPersonCheck(url), url).toBe(false);
});
