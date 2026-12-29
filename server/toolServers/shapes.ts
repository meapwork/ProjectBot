import { z } from 'zod';

export const serverName = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9-]{0,29}$/, 'A name has small letters, digits and -, such as my-notes');

/** One line without characters that are not seen, or that change the order in which it is read. */
export const visibleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'It is empty')
    .max(max)
    .refine(
      (v) => !/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u2028\u2029]|[^\S ]/u.test(v),
      'It is one line of ordinary characters',
    );
